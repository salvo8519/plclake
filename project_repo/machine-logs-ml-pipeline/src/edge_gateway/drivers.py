"""
Production-grade Industrial OT Protocol Drivers for Edge Gateway Collector.

Supported protocols:
  - modbus-tcp: Supports pymodbus (when installed) plus a built-in zero-dependency
    binary Modbus TCP (MBAP) client supporting FC01 (Coils), FC02 (Discrete Inputs),
    FC03 (Holding Registers), and FC04 (Input Registers) with uint16/int16/uint32/
    int32/float32/float32_le decoding and automatic Modicon 40001/30001 addressing.
  - opcua: Supports asyncua (sync) and legacy python-opcua with anonymous,
    username-password, and X.509 certificate (Basic256Sha256) authentication. A declared
    auth mode whose credentials are missing fails the poll (never falls back to anonymous).
  - mqtt-sparkplug: Supports paho-mqtt v2 with TLS (port 8883 / EDGE_MQTT_TLS),
    username/password auth, nested JSON dot-paths, and JSON-encoded Sparkplug-style
    metric arrays. Binary Sparkplug B (protobuf) payloads are not decoded: they are
    counted and logged as dropped.
  - http-rest-meter: Supports HTTP/HTTPS GET with optional Bearer token auth and
    nested JSON dot-path extraction.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import math
import os
import re
import socket
import ssl
import struct
import threading
import urllib.request
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from edge_gateway import safe_http
from edge_gateway.logs import log_event

# Reserved readings key: when a driver knows when the values were measured (a payload
# "timestamp" field, MQTT arrival time) it stores an aware UTC
# datetime here, and the collector stamps the event with it instead of the poll time.
SOURCE_TIMESTAMP_KEY = "@source_timestamp"

# Reserved readings key: {source_tag: error} for tags the device refused while the other tags
# of the same connection were read. The collector reports them in ``invalid_values``.
TAG_ERRORS_KEY = "@tag_errors"


class ModbusExceptionResponse(RuntimeError):
    """The device answered with a Modbus exception (for example an illegal data address).

    It concerns one register range, not the link: the other tags of the poll are still read.
    """


_ENV_SUFFIX_RE = re.compile(r"[^A-Za-z0-9]+")


def connection_env_suffix(connection_id: str) -> str:
    """Environment-variable suffix of a connection id: upper case, other characters as ``_``.

    ``conn-plc-line01`` becomes ``CONN_PLC_LINE01``.
    """
    return _ENV_SUFFIX_RE.sub("_", connection_id).strip("_").upper()


def connection_env(name: str, connection_id: str | None = None) -> str:
    """Device setting ``name`` for one connection (stripped; ``""`` when unset).

    ``<name>__<CONNECTION_ID_SUFFIX>`` (for example ``EDGE_OPCUA_USERNAME__CONN_PLC_LINE01``)
    wins when set and not empty; otherwise the gateway-wide ``<name>`` applies. This lets one
    gateway hold different credentials for each PLC, broker or meter.
    """
    if connection_id:
        suffix = connection_env_suffix(connection_id)
        if suffix:
            override = os.getenv(f"{name}__{suffix}", "").strip()
            if override:
                return override
    return os.getenv(name, "").strip()


# Epoch values below this (2000-01-01) are counters or uninitialised clocks, not timestamps.
_MIN_PLAUSIBLE_EPOCH_SEC = 946_684_800


def parse_source_timestamp(value: Any) -> datetime | None:
    """Parse a device timestamp into aware UTC, or None when absent/ambiguous.

    Accepts datetimes (naive ones are UTC, as OPC UA DateTime is by definition), epoch numbers
    in seconds or milliseconds, and ISO 8601 strings *with* an offset. A string without offset
    is ignored: its time zone is unknown (meters often report plant local time).
    """
    if isinstance(value, datetime):
        return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        seconds = float(value)
        if not math.isfinite(seconds):
            return None
        if seconds > 1e11:  # epoch milliseconds (Sparkplug convention)
            seconds /= 1000.0
        if seconds < _MIN_PLAUSIBLE_EPOCH_SEC:
            return None
        try:
            return datetime.fromtimestamp(seconds, tz=UTC)
        except (OverflowError, OSError, ValueError):
            return None
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value.strip())
        except ValueError:
            return None
        return parsed.astimezone(UTC) if parsed.tzinfo is not None else None
    return None


@dataclass(frozen=True)
class ParsedModbusTag:
    area: str  # HR | IR | COIL | DI
    address: int  # 0-based PDU address
    data_type: str  # uint16 | int16 | uint32 | int32 | float32 | float32_le | bool
    register_count: int


_MODBUS_TAG_RE = re.compile(
    r"^(HR|IR|COIL|DI):(\d+)(?::(uint16|int16|uint32|int32|float32|float32_le|bool))?$",
    re.IGNORECASE,
)


def parse_modbus_tag(source_tag: str) -> ParsedModbusTag:
    """
    Parse industrial Modbus tag notation into PDU address & data type.

    Examples:
      HR:40001          -> area=HR, address=0, uint16 (Modicon 1-based offset)
      HR:40003:float32  -> area=HR, address=2, float32 (2 registers, big-endian)
      HR:100:int16      -> area=HR, address=100, int16 (direct 0-based address)
      IR:30001:float32  -> area=IR, address=0, float32
      COIL:1            -> area=COIL, address=0, bool
      DI:10001          -> area=DI, address=0, bool
    """
    match = _MODBUS_TAG_RE.match(source_tag.strip())
    if not match:
        raise ValueError(f"Unsupported Modbus tag format: '{source_tag}'")

    area = match.group(1).upper()
    raw_addr = int(match.group(2))
    dtype = (match.group(3) or ("bool" if area in ("COIL", "DI") else "uint16")).lower()

    # Normalize Modicon 1-based register conventions to 0-based PDU offsets: 5-digit
    # (40001-49999) and 6-digit extended (400001-465536) notation.
    if area == "HR" and 40001 <= raw_addr <= 49999:
        pdu_addr = raw_addr - 40001
    elif area == "HR" and 400001 <= raw_addr <= 465536:
        pdu_addr = raw_addr - 400001
    elif area == "IR" and 30001 <= raw_addr <= 39999:
        pdu_addr = raw_addr - 30001
    elif area == "IR" and 300001 <= raw_addr <= 365536:
        pdu_addr = raw_addr - 300001
    elif area == "DI" and 10001 <= raw_addr <= 19999:
        pdu_addr = raw_addr - 10001
    elif area == "DI" and 100001 <= raw_addr <= 165536:
        pdu_addr = raw_addr - 100001
    elif area == "COIL" and 1 <= raw_addr <= 9999:
        pdu_addr = raw_addr - 1
    else:
        pdu_addr = raw_addr

    reg_count_needed = 2 if dtype in ("uint32", "int32", "float32", "float32_le") else 1
    if pdu_addr + reg_count_needed - 1 > 0xFFFF:
        raise ValueError(
            f"Modbus address out of range in '{source_tag}': a PDU address is 0-65535 "
            "(Modicon notation 40001-49999 or 400001-465536)"
        )

    reg_count = 2 if dtype in ("uint32", "int32", "float32", "float32_le") else 1
    return ParsedModbusTag(
        area=area,
        address=pdu_addr,
        data_type=dtype,
        register_count=reg_count,
    )


def decode_modbus_registers(registers: list[int], data_type: str) -> float | int:
    """Decode raw 16-bit Modbus register words into numeric telemetry values."""
    if not registers:
        raise ValueError("Empty Modbus register list")
    r0 = registers[0] & 0xFFFF
    if data_type == "uint16":
        return r0
    if data_type == "int16":
        return struct.unpack(">h", struct.pack(">H", r0))[0]
    if data_type == "bool":
        return 1 if r0 else 0
    if len(registers) < 2:
        raise ValueError(
            f"Data type '{data_type}' requires 2 Modbus registers, got {len(registers)}"
        )
    r1 = registers[1] & 0xFFFF
    if data_type == "uint32":
        return struct.unpack(">I", struct.pack(">HH", r0, r1))[0]
    if data_type == "int32":
        return struct.unpack(">i", struct.pack(">HH", r0, r1))[0]
    if data_type == "float32":
        return round(struct.unpack(">f", struct.pack(">HH", r0, r1))[0], 6)
    if data_type == "float32_le":
        # Word-swapped CDAB float32 common on Siemens / Schneider / Endress+Hauser meters
        return round(struct.unpack(">f", struct.pack(">HH", r1, r0))[0], 6)
    raise ValueError(f"Unsupported Modbus data type: '{data_type}'")


_UNIT_ID_RE = re.compile(r"\b(?:unit|slave)(?:[_-]?id)?\s*[=:/]\s*([^;,&\s/]*)", re.IGNORECASE)
DEFAULT_MODBUS_UNIT_ID = 1


def extract_unit_id(endpoint_or_topic: str) -> int:
    """Extract the Modbus unit/slave ID from the endpoint string.

    Accepted forms: ``unit=3``, ``slave=2``, ``unit/1``, ``unitid=3``, ``unit_id: 4``. Values
    0-255 are valid (255 and 0 are used by many Modbus TCP devices addressed directly). Without
    any unit setting the default is 1. An explicit but invalid value raises ``ValueError``:
    silently talking to unit 1 behind a gateway would read another device's registers.
    """
    m = _UNIT_ID_RE.search(endpoint_or_topic or "")
    if not m:
        return DEFAULT_MODBUS_UNIT_ID
    raw = m.group(1)
    if not raw.isdigit() or not 0 <= int(raw) <= 255:
        raise ValueError(
            f"Invalid Modbus unit id {raw!r} in {endpoint_or_topic!r}: expected an integer 0-255"
        )
    return int(raw)


def extract_nested_value(payload: Any, path_expr: str) -> Any:
    """
    Extract a metric from nested JSON dicts or Sparkplug B metric lists.

    Supports:
      - Direct key: 'temp_c'
      - Dot path: 'metrics.pressure_bar' or 'device.sensors.temp_c'
      - Sparkplug B metric list: {'metrics': [{'name': 'flow_nm3_h', 'value': 420.5}]}
    """
    if not isinstance(payload, dict):
        return None
    if path_expr in payload:
        return payload[path_expr]

    # Check Sparkplug B array format: {"metrics": [{"name": "...", "value": ...}]}
    metrics_field = payload.get("metrics")
    if isinstance(metrics_field, list):
        target_name = path_expr.split(".")[-1]
        for item in metrics_field:
            if isinstance(item, dict) and item.get("name") in (path_expr, target_name):
                return item.get("value")

    # Dot-path traversal
    current: Any = payload
    for segment in path_expr.split("."):
        if isinstance(current, dict) and segment in current:
            current = current[segment]
        else:
            current = None
            break
    if current is not None:
        return current

    # Fallback: check inside payload['metrics'] dict with stripped prefix
    if isinstance(metrics_field, dict):
        leaf = path_expr.split(".")[-1]
        if leaf in metrics_field:
            return metrics_field[leaf]
    return None


class NativeModbusTcpClient:
    """
    Zero-dependency RFC-compliant Modbus TCP (MBAP) client over raw TCP sockets.
    Acts as a rock-solid fallback when pymodbus is not installed and allows
    deterministic wire-level testing in CI without binary wheels.
    """

    def __init__(
        self, host: str, port: int = 502, timeout_sec: float = 2.5, unit_id: int = 1
    ) -> None:
        self.host = host
        self.port = port
        self.timeout_sec = timeout_sec
        self.unit_id = unit_id
        self._sock: socket.socket | None = None
        self._tx_id = 0

    def __enter__(self) -> NativeModbusTcpClient:
        self._sock = socket.create_connection((self.host, self.port), timeout=self.timeout_sec)
        self._sock.settimeout(self.timeout_sec)
        return self

    def __exit__(self, _exc_type: Any, _exc: Any, _tb: Any) -> None:
        if self._sock is not None:
            try:
                self._sock.close()
            finally:
                self._sock = None

    def _recv_exact(self, n: int) -> bytes:
        if self._sock is None:
            raise ConnectionError("Modbus TCP socket is not connected")
        chunks: list[bytes] = []
        remaining = n
        while remaining > 0:
            chunk = self._sock.recv(remaining)
            if not chunk:
                raise ConnectionError("Modbus TCP peer closed connection unexpectedly")
            chunks.append(chunk)
            remaining -= len(chunk)
        return b"".join(chunks)

    def _transact(self, function_code: int, address: int, count: int) -> bytes:
        if self._sock is None:
            raise ConnectionError("Modbus TCP socket is not connected")
        self._tx_id = (self._tx_id + 1) & 0xFFFF
        pdu = struct.pack(">BHH", function_code, address, count)
        mbap = struct.pack(">HHHB", self._tx_id, 0, len(pdu) + 1, self.unit_id)
        self._sock.sendall(mbap + pdu)

        resp_header = self._recv_exact(7)
        rx_tx_id, proto_id, length, _rx_unit = struct.unpack(">HHHB", resp_header)
        if proto_id != 0 or rx_tx_id != self._tx_id:
            raise RuntimeError(f"Modbus MBAP mismatch (tx={rx_tx_id}, expected={self._tx_id})")
        body = self._recv_exact(max(0, length - 1))
        if not body:
            raise RuntimeError("Empty Modbus PDU response")
        rx_fc = body[0]
        if rx_fc & 0x80:
            exc_code = body[1] if len(body) > 1 else 0
            raise ModbusExceptionResponse(f"Modbus exception FC={rx_fc & 0x7F} code={exc_code}")
        return body

    def read_tag(self, parsed: ParsedModbusTag) -> float | int:
        if parsed.area in ("HR", "IR"):
            fc = 3 if parsed.area == "HR" else 4
            body = self._transact(fc, parsed.address, parsed.register_count)
            byte_count = body[1]
            data = body[2 : 2 + byte_count]
            regs = list(struct.unpack(f">{len(data) // 2}H", data))
            return decode_modbus_registers(regs, parsed.data_type)

        fc = 1 if parsed.area == "COIL" else 2
        body = self._transact(fc, parsed.address, 1)
        bit_val = body[2] & 0x01 if len(body) >= 3 else 0
        return bit_val


def poll_modbus_tcp(
    host: str,
    port: int,
    endpoint_or_topic: str,
    tag_bindings: list[Any],
    timeout_sec: float = 2.5,
) -> dict[str, Any]:
    """Poll Modbus TCP registers using pymodbus if available, otherwise NativeModbusTcpClient."""
    unit_id = extract_unit_id(endpoint_or_topic)
    parsed_tags = [(b.source_tag, parse_modbus_tag(b.source_tag)) for b in tag_bindings]

    try:
        from pymodbus.client import ModbusTcpClient  # type: ignore[import-not-found]

        # retries=0: a silent device would otherwise cost (1 + 3 retries) x timeout per tag and
        # delay every other connection of the cycle; the next poll is the retry.
        client = ModbusTcpClient(host=host, port=port, timeout=timeout_sec, retries=0)
        if not client.connect():
            raise ConnectionError(f"Modbus TCP connect failed: {host}:{port}")
        try:
            readings: dict[str, Any] = {}
            tag_errors: dict[str, str] = {}
            for raw_tag, parsed in parsed_tags:
                kwargs: dict[str, Any] = {"address": parsed.address, "count": parsed.register_count}
                # pymodbus 3.7+ uses device_id, 3.0-3.6 uses slave
                if parsed.area == "HR":
                    try:
                        res = client.read_holding_registers(**kwargs, device_id=unit_id)
                    except TypeError:
                        res = client.read_holding_registers(**kwargs, slave=unit_id)
                elif parsed.area == "IR":
                    try:
                        res = client.read_input_registers(**kwargs, device_id=unit_id)
                    except TypeError:
                        res = client.read_input_registers(**kwargs, slave=unit_id)
                elif parsed.area == "COIL":
                    try:
                        res = client.read_coils(address=parsed.address, count=1, device_id=unit_id)
                    except TypeError:
                        res = client.read_coils(address=parsed.address, count=1, slave=unit_id)
                else:
                    try:
                        res = client.read_discrete_inputs(
                            address=parsed.address, count=1, device_id=unit_id
                        )
                    except TypeError:
                        res = client.read_discrete_inputs(
                            address=parsed.address, count=1, slave=unit_id
                        )

                if res.isError():
                    tag_errors[raw_tag] = f"Modbus read error: {res}"
                    continue
                if parsed.area in ("COIL", "DI"):
                    readings[raw_tag] = 1 if res.bits[0] else 0
                else:
                    readings[raw_tag] = decode_modbus_registers(
                        list(res.registers), parsed.data_type
                    )
            return _with_tag_errors(readings, tag_errors)
        finally:
            client.close()
    except ImportError:
        with NativeModbusTcpClient(
            host=host, port=port, timeout_sec=timeout_sec, unit_id=unit_id
        ) as native:
            readings = {}
            tag_errors = {}
            for raw_tag, parsed in parsed_tags:
                try:
                    readings[raw_tag] = native.read_tag(parsed)
                except ModbusExceptionResponse as exc:
                    tag_errors[raw_tag] = str(exc)
            return _with_tag_errors(readings, tag_errors)


def _with_tag_errors(
    readings: dict[str, Any], tag_errors: dict[str, str], device: str = "Modbus device"
) -> dict[str, Any]:
    """Readings plus the refused tags; a poll in which every tag was refused is a failure."""
    if tag_errors and not readings:
        first_tag, first_error = next(iter(tag_errors.items()))
        raise RuntimeError(
            f"{device} refused every tag ({len(tag_errors)}), first {first_tag}: {first_error}"
        )
    if tag_errors:
        readings[TAG_ERRORS_KEY] = tag_errors
    return readings


_OPCUA_SETTING_NAMES = (
    "EDGE_OPCUA_USERNAME",
    "EDGE_OPCUA_PASSWORD",
    "EDGE_OPCUA_CERT_PATH",
    "EDGE_OPCUA_KEY_PATH",
    "EDGE_OPCUA_SERVER_CERT_PATH",
    "EDGE_OPCUA_ALLOW_UNPINNED_SERVER_CERT",
)

# Open OPC UA sessions, one per connection: key -> (settings fingerprint, client).
_OPCUA_SESSIONS: dict[str, tuple[str, Any]] = {}
_OPCUA_SESSIONS_LOCK = threading.Lock()


def _opcua_settings_fingerprint(
    url: str, auth_mode: str, timeout_sec: float, connection_id: str | None
) -> str:
    """What the session was opened with; a change (URL, auth, credentials) means a new session.

    Hashed, so that the password is never kept in clear next to the session.
    """
    material = json.dumps(
        [url, auth_mode, timeout_sec]
        + [connection_env(name, connection_id) for name in _OPCUA_SETTING_NAMES]
    )
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


def _drop_opcua_session(key: str) -> None:
    with _OPCUA_SESSIONS_LOCK:
        entry = _OPCUA_SESSIONS.pop(key, None)
    if entry is not None:
        with contextlib.suppress(Exception):
            entry[1].disconnect()


def close_opcua_sessions(keep: set[str] | None = None) -> int:
    """Close the open OPC UA sessions whose connection is not in ``keep``; all when None.

    Called after a configuration sync (removed or disabled connections) and when the gateway
    stops, so that the PLC gets its sessions back. Returns how many were closed.
    """
    with _OPCUA_SESSIONS_LOCK:
        keys = [k for k in _OPCUA_SESSIONS if keep is None or k not in keep]
    for key in keys:
        _drop_opcua_session(key)
    return len(keys)


def open_opcua_session_count() -> int:
    with _OPCUA_SESSIONS_LOCK:
        return len(_OPCUA_SESSIONS)


def poll_opcua(
    host: str,
    port: int,
    endpoint_or_topic: str,
    auth_mode: str,
    tag_bindings: list[Any],
    timeout_sec: float = 2.5,
    connection_id: str | None = None,
) -> dict[str, Any]:
    """Poll OPC-UA server nodes with anonymous, username-password, or X.509 certificate auth.

    Credentials come from the ``EDGE_OPCUA_*`` variables, per connection when
    ``<VAR>__<CONNECTION_ID>`` is set (see ``connection_env``).

    The session stays open between polls, one per connection: a PLC allows few sessions, and
    a new session at every poll (with the secure-channel handshake of SignAndEncrypt) costs it
    time and can exhaust them. A read that fails on the open session (PLC restarted, network
    cut) closes it and connects again once in the same poll; a change of URL, auth mode or
    credentials opens a new session.
    """
    url = (
        endpoint_or_topic
        if endpoint_or_topic.startswith("opc.tcp://")
        else f"opc.tcp://{host}:{port}{endpoint_or_topic if endpoint_or_topic.startswith('/') else ''}"
    )
    key = connection_id or url
    fingerprint = _opcua_settings_fingerprint(url, auth_mode, timeout_sec, connection_id)
    with _OPCUA_SESSIONS_LOCK:
        cached = _OPCUA_SESSIONS.get(key)
    if cached is not None and cached[0] != fingerprint:
        _drop_opcua_session(key)
        cached = None
    if cached is not None:
        try:
            readings, tag_errors = _read_opcua_nodes(cached[1], tag_bindings)
        except Exception:  # noqa: BLE001 - the session is gone: connect again below
            _drop_opcua_session(key)
        else:
            return _with_tag_errors(readings, tag_errors, device=f"OPC UA server {url}")

    client = _connect_opcua(url, auth_mode, timeout_sec, connection_id)
    try:
        # No source timestamp: an OPC UA server keeps the SourceTimestamp (and often the
        # ServerTimestamp) of the last value change, so a value that holds steady would stamp
        # every poll with the same old time. A polled read is valid at the moment of the poll,
        # and the collector uses the gateway time, as for Modbus.
        readings, tag_errors = _read_opcua_nodes(client, tag_bindings)
    except BaseException:
        with contextlib.suppress(Exception):
            client.disconnect()
        raise
    with _OPCUA_SESSIONS_LOCK:
        _OPCUA_SESSIONS[key] = (fingerprint, client)
    return _with_tag_errors(readings, tag_errors, device=f"OPC UA server {url}")


def _connect_opcua(url: str, auth_mode: str, timeout_sec: float, connection_id: str | None) -> Any:
    """A connected OPC UA client, or an exception with nothing left running."""
    ClientCls: Any = None
    try:
        from asyncua.sync import Client as AsyncUaSyncClient  # type: ignore[import-not-found]

        ClientCls = AsyncUaSyncClient
    except ImportError:
        try:
            from opcua import Client as LegacyOpcUaClient  # type: ignore[import-not-found]

            ClientCls = LegacyOpcUaClient
        except ImportError as exc:
            raise RuntimeError(
                "Install optional [edge] extra ('asyncua') to poll live OPC-UA nodes."
            ) from exc

    client = ClientCls(url, timeout=timeout_sec)
    # The asyncua sync client owns a background thread + event loop from construction on;
    # only disconnect() stops it: a failed connect must not leave it running.
    try:
        pinned_cert = _configure_opcua_auth(client, auth_mode, url, connection_id)
        try:
            client.connect()
        except Exception as exc:
            if pinned_cert:
                # With a pinned certificate the channel is encrypted to that key: a server
                # holding another key cannot answer, which surfaces as a timeout/decrypt error.
                raise RuntimeError(
                    f"OPC UA {url}: secure connect failed with the pinned server certificate "
                    f"{pinned_cert} (server certificate mismatch, or server unreachable): "
                    f"{type(exc).__name__}: {exc}"
                ) from exc
            raise
    except BaseException:
        with contextlib.suppress(Exception):
            client.disconnect()
        raise
    return client


def _read_opcua_nodes(
    client: Any, tag_bindings: list[Any]
) -> tuple[dict[str, Any], dict[str, str]]:
    """Read every bound node; a node that cannot give a good value fails alone.

    A PLC reports a disconnected sensor or a missing variable through the status of that one
    node (BadSensorFailure, BadNodeIdUnknown, ...): the other nodes of the machine are still
    valid readings. Only values with a Good status are kept; any other status, a node id that
    does not parse, or a node the server does not know becomes a tag error, never a value.
    asyncua reads all nodes in one request (``read_attributes``); the legacy ``opcua`` client
    is read node by node.
    """
    readings: dict[str, Any] = {}
    tag_errors: dict[str, str] = {}
    nodes: list[tuple[str, Any]] = []
    for binding in tag_bindings:
        try:
            nodes.append((binding.source_tag, client.get_node(binding.source_tag)))
        except Exception as exc:  # noqa: BLE001 - a malformed NodeId string
            tag_errors[binding.source_tag] = f"invalid OPC UA node id: {exc}"
    if not nodes:
        return readings, tag_errors

    read_attributes = getattr(client, "read_attributes", None)
    if callable(read_attributes):
        data_values = list(read_attributes([node for _, node in nodes]))
    else:
        data_values = []
        for source_tag, node in nodes:
            try:
                data_values.append(node.get_data_value())
            except Exception as exc:  # noqa: BLE001 - legacy client raises on a bad status
                tag_errors[source_tag] = f"OPC UA read failed: {exc}"
                data_values.append(None)

    for (source_tag, _), data_value in zip(nodes, data_values, strict=True):
        if data_value is None:
            continue
        status = getattr(data_value, "StatusCode", None)
        if status is not None and hasattr(status, "is_good") and not status.is_good():
            tag_errors[source_tag] = f"OPC UA status {getattr(status, 'name', status)}"
            continue
        variant = getattr(data_value, "Value", None)
        readings[source_tag] = getattr(variant, "Value", None)
    return readings, tag_errors


_UNPINNED_WARNED: set[str] = set()


def _configure_opcua_auth(
    client: Any, auth_mode: str, url: str, connection_id: str | None = None
) -> str | None:
    """Apply the declared auth mode or fail closed: never fall back to anonymous/no security.

    Returns the pinned server certificate path when one is used.

    ``x509-cert`` opens a Basic256Sha256/SignAndEncrypt channel and pins the server
    certificate from ``EDGE_OPCUA_SERVER_CERT_PATH``: the channel is encrypted to that key and
    asyncua rejects a session whose certificate differs, so a man in the middle cannot pose as
    the PLC. Without the pin the client would trust whatever certificate the endpoint listing
    returns; that is refused unless ``EDGE_OPCUA_ALLOW_UNPINNED_SERVER_CERT=true``.
    ``anonymous`` and ``username-password`` use SecurityPolicy None: no secure channel, so the
    server identity cannot be verified in those modes.

    Every variable can be set per connection as ``<VAR>__<CONNECTION_ID>`` (``connection_env``).
    """
    if auth_mode == "anonymous":
        return None
    if auth_mode == "username-password":
        user = connection_env("EDGE_OPCUA_USERNAME", connection_id)
        if not user:
            raise ValueError(
                f"OPC UA {url}: auth_mode username-password requires EDGE_OPCUA_USERNAME"
            )
        client.set_user(user)
        client.set_password(connection_env("EDGE_OPCUA_PASSWORD", connection_id))
        return None
    if auth_mode == "x509-cert":
        cert_path = connection_env("EDGE_OPCUA_CERT_PATH", connection_id)
        key_path = connection_env("EDGE_OPCUA_KEY_PATH", connection_id)
        if not (cert_path and key_path):
            raise ValueError(
                f"OPC UA {url}: auth_mode x509-cert requires EDGE_OPCUA_CERT_PATH and "
                "EDGE_OPCUA_KEY_PATH"
            )
        server_cert = connection_env("EDGE_OPCUA_SERVER_CERT_PATH", connection_id)
        security = f"Basic256Sha256,SignAndEncrypt,{cert_path},{key_path}"
        if server_cert:
            if not os.path.isfile(server_cert):
                raise ValueError(
                    f"OPC UA {url}: EDGE_OPCUA_SERVER_CERT_PATH {server_cert!r} is not a file"
                )
            client.set_security_string(f"{security},{server_cert}")
            return server_cert
        allow_unpinned = (
            connection_env("EDGE_OPCUA_ALLOW_UNPINNED_SERVER_CERT", connection_id).lower() == "true"
        )
        if not allow_unpinned:
            raise ValueError(
                f"OPC UA {url}: auth_mode x509-cert requires EDGE_OPCUA_SERVER_CERT_PATH (the "
                "trusted server certificate) or EDGE_OPCUA_ALLOW_UNPINNED_SERVER_CERT=true"
            )
        if url not in _UNPINNED_WARNED:
            _UNPINNED_WARNED.add(url)
            log_event(
                "WARN",
                "OPC UA server certificate is not pinned: the server identity is not verified",
                url=url,
            )
        client.set_security_string(security)
        return None
    raise ValueError(f"OPC UA {url}: unsupported auth_mode {auth_mode!r}")


def poll_http_rest_meter(
    host: str,
    port: int,
    endpoint_or_topic: str,
    auth_mode: str,
    tag_bindings: list[Any],
    timeout_sec: float = 2.5,
    use_tls: bool | None = None,
    connection_id: str | None = None,
) -> dict[str, Any]:
    """Poll HTTP/HTTPS smart meters with optional Bearer token auth & dot-path extraction.

    ``use_tls`` comes from the console connection; ``None`` (legacy configuration without the
    field) keeps the previous rule: HTTPS only on port 443. The token comes from
    ``EDGE_HTTP_METER_TOKEN``, per connection when ``EDGE_HTTP_METER_TOKEN__<CONNECTION_ID>`` is
    set (``connection_env``).
    """
    scheme = "https" if (use_tls if use_tls is not None else port == 443) else "http"
    suffix = endpoint_or_topic if endpoint_or_topic.startswith("/") else f"/{endpoint_or_topic}"
    url = f"{scheme}://{host}:{port}{suffix}"
    headers = {"Accept": "application/json"}
    if auth_mode == "bearer-token":
        meter_token = connection_env("EDGE_HTTP_METER_TOKEN", connection_id)
        if meter_token:
            # Never leak the meter credential over clear-text HTTP unless explicitly accepted
            # (e.g. an isolated OT segment where the meter has no TLS).
            allow_plaintext = (
                connection_env("EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN", connection_id).lower()
                == "true"
            )
            if scheme != "https" and not allow_plaintext:
                raise ValueError(
                    f"Refusing to send bearer token over plain HTTP to {host}:{port}; "
                    "enable TLS on the connection (useTls) or set EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN=true"
                )
            headers["Authorization"] = f"Bearer {meter_token}"

    req = urllib.request.Request(url, headers=headers, method="GET")  # noqa: S310
    with safe_http.safe_urlopen(req, timeout=timeout_sec) as resp:
        payload = json.loads(resp.read().decode("utf-8"))

    if not isinstance(payload, dict):
        return {}

    readings: dict[str, Any] = {}
    for binding in tag_bindings:
        val = extract_nested_value(payload, binding.source_tag)
        if val is not None:
            readings[binding.source_tag] = val

    # Preserve direct temp_c if present and not bound explicitly
    if "temp_c" not in readings:
        temp_val = extract_nested_value(payload, "temp_c")
        if temp_val is not None:
            readings["temp_c"] = temp_val

    measured = parse_source_timestamp(payload.get("timestamp"))
    if readings and measured is not None:
        readings[SOURCE_TIMESTAMP_KEY] = measured
    return readings


class MqttSubscriptionBuffer:
    """Background paho-mqtt topic cache supporting TLS, auth, nested JSON, and Sparkplug-style JSON.

    One paho client per connection id. A client is replaced when the connection's broker, topic,
    TLS or credential settings change (console hot reload) and stopped when the connection is
    removed. Payloads that cannot be decoded (e.g. binary Sparkplug B protobuf, which is not
    decoded here) are counted per connection and logged instead of being dropped silently.
    """

    # Log the first undecodable payload of a connection, then one line every N drops.
    DROP_LOG_EVERY = 1000

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._latest_by_conn: dict[str, dict[str, Any]] = {}
        self._clients: dict[str, tuple[tuple[Any, ...], Any]] = {}
        self._dropped_by_conn: dict[str, int] = {}
        # Tag bindings of each connection, read on every message: a binding edited in the
        # console applies without restarting the MQTT session.
        self._bindings_by_conn: dict[str, list[Any]] = {}
        # Reason the broker gave for refusing the last connection attempt (bad credentials, not
        # authorised), reported by every poll until a connection succeeds.
        self._refused_by_conn: dict[str, str] = {}
        # Newest payload timestamp collected per connection. The broker sends its retained message
        # again at every reconnection: without this check the same reading would be published
        # once more each time (the event_id is new, so the server cannot tell it is a repeat).
        self._last_payload_ts_by_conn: dict[str, datetime] = {}

    def ingest_payload(
        self,
        conn_id: str,
        payload: dict[str, Any],
        tag_bindings: list[Any],
        received_at: datetime | None = None,
    ) -> dict[str, Any]:
        """Normalize an incoming MQTT JSON payload into tag-keyed readings.

        The sample is stamped with the payload ``timestamp`` field when present, otherwise
        with the message arrival time (``received_at``), never with the later poll time.
        """
        readings: dict[str, Any] = {}
        for binding in tag_bindings:
            val = extract_nested_value(payload, binding.source_tag)
            if val is not None:
                readings[binding.source_tag] = val
        if not readings and isinstance(payload.get("metrics"), dict):
            readings = dict(payload["metrics"])
        payload_ts = parse_source_timestamp(payload.get("timestamp"))
        measured = payload_ts or received_at
        if readings and measured is not None:
            readings[SOURCE_TIMESTAMP_KEY] = measured
        with self._lock:
            self._latest_by_conn[conn_id] = readings
            if readings and payload_ts is not None:
                previous = self._last_payload_ts_by_conn.get(conn_id)
                if previous is None or payload_ts > previous:
                    self._last_payload_ts_by_conn[conn_id] = payload_ts
        return readings

    @staticmethod
    def _fingerprint(conn: Any) -> tuple[Any, ...]:
        return (
            conn.host,
            conn.port,
            conn.endpoint_or_topic,
            conn.auth_mode,
            connection_env("EDGE_MQTT_USERNAME", conn.id),
            connection_env("EDGE_MQTT_PASSWORD", conn.id),
            connection_env("EDGE_MQTT_TLS", conn.id).lower(),
            connection_env("EDGE_MQTT_CA_CERT", conn.id),
        )

    def _record_drop(self, conn_id: str, topic: str, reason: str) -> None:
        with self._lock:
            total = self._dropped_by_conn.get(conn_id, 0) + 1
            self._dropped_by_conn[conn_id] = total
        if total == 1 or total % self.DROP_LOG_EVERY == 0:
            hint = (
                " (Sparkplug B protobuf payloads are not decoded: publish JSON on this topic)"
                if topic.startswith("spBv1.0/")
                else ""
            )
            log_event(
                "WARN",
                f"MQTT payload dropped: {reason}{hint}",
                connection_id=conn_id,
                topic=topic,
                dropped_total=total,
            )

    def dropped_counts(self) -> dict[str, int]:
        with self._lock:
            return dict(self._dropped_by_conn)

    def _raise_if_refused(self, conn_id: str) -> None:
        with self._lock:
            reason = self._refused_by_conn.get(conn_id)
        if reason:
            raise RuntimeError(f"MQTT broker refused the connection: {reason}")

    def _stop(self, conn_id: str) -> None:
        entry = self._clients.pop(conn_id, None)
        with self._lock:
            self._latest_by_conn.pop(conn_id, None)
            self._refused_by_conn.pop(conn_id, None)
        if entry is not None:
            client = entry[1]
            with contextlib.suppress(Exception):
                client.loop_stop()
            with contextlib.suppress(Exception):
                client.disconnect()

    def retain_only(self, active_ids: set[str]) -> None:
        """Stop the clients of connections that are no longer configured."""
        for conn_id in [cid for cid in self._clients if cid not in active_ids]:
            self._stop(conn_id)
            with self._lock:
                self._bindings_by_conn.pop(conn_id, None)
                self._last_payload_ts_by_conn.pop(conn_id, None)

    def ensure_started(self, conn: Any) -> None:
        with self._lock:
            self._bindings_by_conn[conn.id] = list(conn.tag_bindings)
        fingerprint = self._fingerprint(conn)
        current = self._clients.get(conn.id)
        if current is not None and current[0] == fingerprint:
            self._raise_if_refused(conn.id)
            return
        try:
            import paho.mqtt.client as mqtt  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError(
                "MQTT connection configured but paho-mqtt is not installed "
                "(install the optional [edge] extra)"
            ) from exc

        # Broker, topic or credentials changed (hot reload): drop the old session first.
        self._stop(conn.id)
        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
        try:
            if conn.auth_mode == "username-password":
                user = connection_env("EDGE_MQTT_USERNAME", conn.id)
                if not user:
                    raise ValueError("auth_mode username-password requires EDGE_MQTT_USERNAME")
                client.username_pw_set(user, connection_env("EDGE_MQTT_PASSWORD", conn.id))

            if conn.port == 8883 or connection_env("EDGE_MQTT_TLS", conn.id).lower() == "true":
                ca_certs = connection_env("EDGE_MQTT_CA_CERT", conn.id) or None
                client.tls_set(ca_certs=ca_certs, tls_version=ssl.PROTOCOL_TLS_CLIENT)

            topic = conn.endpoint_or_topic
            conn_id = conn.id

            def on_connect(
                cli: Any, _userdata: Any, _flags: Any, reason_code: Any, _props: Any
            ) -> None:
                if reason_code == 0:
                    with self._lock:
                        self._refused_by_conn.pop(conn_id, None)
                    cli.subscribe(topic)
                    return
                reason = str(reason_code)
                with self._lock:
                    first = self._refused_by_conn.get(conn_id) != reason
                    self._refused_by_conn[conn_id] = reason
                if first:
                    log_event(
                        "ERROR",
                        f"MQTT broker refused the connection: {reason}",
                        connection_id=conn_id,
                    )

            def on_message(_cli: Any, _userdata: Any, msg: Any) -> None:
                try:
                    payload = json.loads(msg.payload.decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError):
                    self._record_drop(conn_id, str(msg.topic), "payload is not UTF-8 JSON")
                    return
                if not isinstance(payload, dict):
                    self._record_drop(conn_id, str(msg.topic), "JSON payload is not an object")
                    return
                if getattr(msg, "retain", False):
                    retained_ts = parse_source_timestamp(payload.get("timestamp"))
                    if retained_ts is None:
                        # A retained message is the broker's last stored value, of unknown age:
                        # publishing it as a fresh reading would fake current data.
                        self._record_drop(
                            conn_id,
                            str(msg.topic),
                            "retained message without timestamp (age unknown)",
                        )
                        return
                    with self._lock:
                        last = self._last_payload_ts_by_conn.get(conn_id)
                    if last is not None and retained_ts <= last:
                        # Sent again by the broker after a reconnection: already collected.
                        return
                with self._lock:
                    bindings = self._bindings_by_conn.get(conn_id, [])
                self.ingest_payload(conn_id, payload, bindings, received_at=datetime.now(UTC))

            client.on_connect = on_connect
            client.on_message = on_message
            client.connect_async(conn.host, conn.port, keepalive=30)
            client.loop_start()
        except Exception as exc:
            with contextlib.suppress(Exception):
                client.loop_stop()
            # Not marked as started: the next poll retries (e.g. after the CA file is fixed).
            raise RuntimeError(f"MQTT client setup failed for {conn.id}: {exc}") from exc
        self._clients[conn.id] = (fingerprint, client)

    def pop_latest(self, conn_id: str) -> dict[str, Any]:
        with self._lock:
            return dict(self._latest_by_conn.pop(conn_id, {}))
