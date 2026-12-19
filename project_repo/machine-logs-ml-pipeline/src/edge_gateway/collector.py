from __future__ import annotations

import argparse
import http.client
import json
import math
import os
import random
import signal
import socket
import sqlite3
import threading
import time
import urllib.error
import urllib.request
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any

from edge_gateway import safe_http
from edge_gateway.drivers import (
    SOURCE_TIMESTAMP_KEY,
    TAG_ERRORS_KEY,
    MqttSubscriptionBuffer,
    close_opcua_sessions,
    extract_unit_id,
    parse_modbus_tag,
    poll_http_rest_meter,
    poll_modbus_tcp,
    poll_opcua,
)
from edge_gateway.logs import log_event

DOMAIN_BY_MACHINE_TYPE: dict[str, str] = {
    "plc-controller": "manufacturing",
    "siemens-s7-1500": "manufacturing",
    "rockwell-controllogix": "manufacturing",
    "cnc-mill": "manufacturing",
    "gas-flow-meter": "gas-metering",
    "methane-compressor": "gas-metering",
    "power-meter": "power-generation",
    "turbine-generator": "power-generation",
}


# Machine states accepted by the ingest API (``state`` field of the envelope).
MACHINE_STATES = frozenset({"IDLE", "RUNNING", "DEGRADED", "FAULT", "MAINTENANCE"})

# Binding targets that are envelope fields, not entries of ``metrics``.
STATE_TARGET = "state"
ERROR_CODE_TARGET = "error_code"

# Value map of a ``state`` binding without an explicit ``value_map``.
DEFAULT_STATE_VALUE_MAP: dict[str, str] = {
    "0": "IDLE",
    "1": "RUNNING",
    "2": "FAULT",
    "3": "DEGRADED",
    "4": "MAINTENANCE",
}

MAX_ERROR_CODE_LENGTH = 64

_RANGE_SEPARATOR = ".."


@dataclass(frozen=True)
class ValueMap:
    """Raw tag value to text: exact keys (``"1"``, ``"M"``) and inclusive numeric ranges
    (``"10..19"``). Exact keys are tried first, then ranges in the configured order."""

    exact: dict[str, str]
    ranges: tuple[tuple[float, float, str], ...] = ()

    @classmethod
    def parse(cls, raw: Any, allowed_values: frozenset[str] | None = None) -> ValueMap:
        if not isinstance(raw, dict):
            raise TypeError(f"value_map must be an object, got {type(raw).__name__}")
        exact: dict[str, str] = {}
        ranges: list[tuple[float, float, str]] = []
        for key, value in raw.items():
            if not isinstance(value, str):
                raise TypeError(f"value_map[{key!r}] must be a string")
            text = value.strip()
            if allowed_values is not None:
                text = text.upper()
                if text not in allowed_values:
                    raise ValueError(
                        f"value_map[{key!r}] = {value!r} is not one of {sorted(allowed_values)}"
                    )
            key_text = str(key).strip()
            if _RANGE_SEPARATOR in key_text:
                low_text, high_text = key_text.split(_RANGE_SEPARATOR, 1)
                try:
                    low, high = _finite_float(low_text), _finite_float(high_text)
                except (TypeError, ValueError, OverflowError) as exc:
                    raise ValueError(f"value_map range {key_text!r} is not numeric") from exc
                if low > high:
                    raise ValueError(f"value_map range {key_text!r} is empty")
                ranges.append((low, high, text))
            else:
                exact[_value_key(key_text)] = text
        return cls(exact=exact, ranges=tuple(ranges))

    def lookup(self, value: Any) -> str | None:
        key = _value_key(value)
        if key in self.exact:
            return self.exact[key]
        number = _as_number(value)
        if number is not None:
            for low, high, text in self.ranges:
                if low <= number <= high:
                    return text
        return None


def _as_number(value: Any) -> float | None:
    if isinstance(value, bool):
        return 1.0 if value else 0.0
    if isinstance(value, (int, float)):
        return float(value) if math.isfinite(float(value)) else None
    if isinstance(value, str):
        try:
            number = float(value.strip())
        except ValueError:
            return None
        return number if math.isfinite(number) else None
    return None


def _value_key(value: Any) -> str:
    """Canonical text of a raw value: ``1``, ``1.0``, ``"1"`` and ``True`` share the key ``"1"``."""
    number = _as_number(value)
    if number is not None:
        return str(int(number)) if number.is_integer() else repr(number)
    return str(value).strip()


@dataclass
class TagBinding:
    source_tag: str
    target_metric: str
    scale_factor: float = 1.0
    unit: str = ""
    # Only for the ``state`` and ``error_code`` targets.
    value_map: ValueMap | None = None


_DEFAULT_STATE_MAP = ValueMap.parse(DEFAULT_STATE_VALUE_MAP, MACHINE_STATES)


@dataclass
class ConnectionSpec:
    id: str
    name: str
    machine_id: str
    line_id: str
    machine_type: str
    protocol: str
    host: str
    port: int
    endpoint_or_topic: str
    poll_interval_sec: float = 5.0
    auth_mode: str = "anonymous"
    # HTTP REST meters: explicit TLS flag from the console. None = legacy config (port 443 rule).
    use_tls: bool | None = None
    domain: str | None = None
    tag_bindings: list[TagBinding] = field(default_factory=list)


# Device clocks may run ahead of the gateway; beyond this the source timestamp is not trusted.
MAX_SOURCE_CLOCK_SKEW_SEC = 60.0


def _finite_float(value: Any, scale: float = 1.0) -> float:
    """Numeric reading as a finite float; raises ValueError/TypeError/OverflowError otherwise.

    NaN/Infinity are not valid JSON numbers: one of them would make the ingest API reject the
    whole batch, so they are refused here, per value.
    """
    if isinstance(value, (list, tuple, dict)):
        raise TypeError(f"expected a scalar number, got {type(value).__name__}")
    result = float(value) * float(scale)
    if not math.isfinite(result):
        raise ValueError(f"non-finite value {value!r}")
    return result


def _resolve_state(
    binding: TagBinding, value: Any, conn: ConnectionSpec, errors: list[dict[str, str]] | None
) -> str | None:
    mapped = (binding.value_map or _DEFAULT_STATE_MAP).lookup(value)
    if mapped is None and isinstance(value, str) and value.strip().upper() in MACHINE_STATES:
        mapped = value.strip().upper()
    if mapped is None and errors is not None:
        errors.append(
            {
                "connection_id": conn.id,
                "source_tag": binding.source_tag,
                "error": f"no state mapped to value {value!r}; state left unknown",
            }
        )
    return mapped


def _resolve_error_code(binding: TagBinding, value: Any) -> str | None:
    """Error code text, or None for "no error" (0, false, empty, or mapped to "")."""
    mapped = binding.value_map.lookup(value) if binding.value_map else None
    if mapped is None:
        number = _as_number(value)
        if isinstance(value, str) and number is None:
            mapped = value.strip()
        elif number is not None:
            mapped = "" if number == 0 else _value_key(number)
        else:
            mapped = ""
    return mapped[:MAX_ERROR_CODE_LENGTH] or None


def normalize_raw_sample(
    conn: ConnectionSpec,
    raw_readings: dict[str, Any],
    state: str | None = None,
    error_code: str | None = None,
    ts: datetime | None = None,
    value_errors: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """Map PLC registers/OPC-UA nodes/JSON fields into Common Telemetry Envelope v2.

    A tag whose value is not a finite number (NaN, Infinity, "N/A", arrays, out of float
    range) is left out of ``metrics``; the rest of the sample is kept. Each skipped tag is
    appended to ``value_errors`` when a list is given.

    ``state`` and ``error_code`` are taken from the bindings with those targets (through their
    ``value_map``), unless passed explicitly. Without a ``state`` binding the field is omitted:
    the gateway does not know the machine state, and the server treats it as unknown instead of
    counting the reading as running time. ``sample_interval_ms`` is the connection polling
    interval, used by the server to compute how complete the data of a window is.

    The event time is ``ts`` if given, else the measurement time reported by the driver
    (``SOURCE_TIMESTAMP_KEY``), else now. A source time more than
    ``MAX_SOURCE_CLOCK_SKEW_SEC`` ahead of the gateway clock is replaced by now (and reported):
    the ingest API quarantines events stamped in the future.
    """
    event_time = ts
    if event_time is None:
        now = datetime.now(UTC)
        measured = raw_readings.get(SOURCE_TIMESTAMP_KEY)
        event_time = now
        if isinstance(measured, datetime):
            if measured <= now + timedelta(seconds=MAX_SOURCE_CLOCK_SKEW_SEC):
                event_time = measured
            elif value_errors is not None:
                value_errors.append(
                    {
                        "connection_id": conn.id,
                        "source_tag": SOURCE_TIMESTAMP_KEY,
                        "error": f"device clock ahead of gateway ({measured.isoformat()}); "
                        "event stamped with gateway time",
                    }
                )
    metrics: dict[str, float] = {}
    invalid_tags: set[str] = set()

    def add_metric(source_tag: str, target: str, scale: float, digits: int) -> None:
        try:
            metrics[target] = round(_finite_float(raw_readings[source_tag], scale), digits)
        except (ValueError, TypeError, OverflowError) as exc:
            invalid_tags.add(source_tag)
            if value_errors is not None:
                value_errors.append(
                    {"connection_id": conn.id, "source_tag": source_tag, "error": str(exc)}
                )

    derived_state: str | None = None
    derived_error: str | None = None
    for binding in conn.tag_bindings:
        value = raw_readings.get(binding.source_tag)
        if value is None:
            continue
        if binding.target_metric == STATE_TARGET:
            derived_state = _resolve_state(binding, value, conn, value_errors)
        elif binding.target_metric == ERROR_CODE_TARGET:
            derived_error = _resolve_error_code(binding, value)
        else:
            add_metric(binding.source_tag, binding.target_metric, binding.scale_factor, 6)

    if (
        "temp_c" not in metrics
        and "temp_c" not in invalid_tags
        and raw_readings.get("temp_c") is not None
    ):
        add_metric("temp_c", "temp_c", 1.0, 2)

    normalized_state = state.upper() if state else derived_state
    if error_code is None:
        error_code = derived_error
    if normalized_state == "FAULT":
        level = "ERROR"
    elif normalized_state == "DEGRADED" or error_code:
        level = "WARN"
    else:
        level = "INFO"
    domain = conn.domain or DOMAIN_BY_MACHINE_TYPE.get(conn.machine_type, "manufacturing")

    envelope: dict[str, Any] = {
        # Full 122-bit uuid4: the server and the dataset builder deduplicate on event_id.
        "event_id": f"gw-{conn.machine_id}-{uuid.uuid4().hex}",
        "timestamp": event_time.isoformat(),
        "machine_id": conn.machine_id,
        "line_id": conn.line_id,
        "machine_type": conn.machine_type,
        "domain": domain,
        "level": level,
        "error_code": error_code,
        "metrics": metrics,
        "source_protocol": conn.protocol,
        "source_host": f"{conn.host}:{conn.port}",
    }
    if normalized_state is not None:
        envelope["state"] = normalized_state
    if conn.poll_interval_sec > 0:
        envelope["sample_interval_ms"] = round(conn.poll_interval_sec * 1000)
    return envelope


def _parse_binding(raw: Any) -> TagBinding:
    if not isinstance(raw, dict):
        raise TypeError(f"tag binding must be an object, got {type(raw).__name__}")
    target = str(raw["target_metric"])
    value_map: ValueMap | None = None
    raw_map = raw.get("value_map")
    if raw_map is not None:
        if target not in (STATE_TARGET, ERROR_CODE_TARGET):
            raise ValueError(
                f"value_map is only valid for the {STATE_TARGET!r} and "
                f"{ERROR_CODE_TARGET!r} targets, not {target!r}"
            )
        value_map = ValueMap.parse(raw_map, MACHINE_STATES if target == STATE_TARGET else None)
    return TagBinding(
        source_tag=str(raw["source_tag"]),
        target_metric=target,
        scale_factor=_finite_float(raw.get("scale_factor", 1.0)),
        unit=str(raw.get("unit", "")),
        value_map=value_map,
    )


def _parse_connection(item: Any) -> ConnectionSpec:
    if not isinstance(item, dict):
        raise TypeError(f"connection entry must be an object, got {type(item).__name__}")
    bindings_raw = item.get("tag_bindings", [])
    if not isinstance(bindings_raw, list):
        raise TypeError("tag_bindings must be a list")
    bindings = [_parse_binding(b) for b in bindings_raw]
    port = int(item["port"])
    if not 1 <= port <= 65535:
        raise ValueError(f"port {port} out of range 1-65535")
    poll_interval = _finite_float(item.get("poll_interval_sec", 5.0))
    if poll_interval < 0:
        raise ValueError("poll_interval_sec must be >= 0")
    spec = ConnectionSpec(
        id=str(item["id"]),
        name=str(item.get("name", item["machine_id"])),
        machine_id=str(item["machine_id"]),
        line_id=str(item.get("line_id", "line-01")),
        machine_type=str(item.get("machine_type", "plc-controller")),
        protocol=str(item.get("protocol", "opcua")),
        host=str(item["host"]),
        port=port,
        endpoint_or_topic=str(item.get("endpoint_or_topic", "/")),
        poll_interval_sec=poll_interval,
        auth_mode=str(item.get("auth_mode", "anonymous")),
        use_tls=item["use_tls"] if isinstance(item.get("use_tls"), bool) else None,
        domain=str(item["domain"]) if item.get("domain") else None,
        tag_bindings=bindings,
    )
    if spec.protocol == "modbus-tcp":
        # Fail at load time, with the connection named, instead of at every poll.
        extract_unit_id(spec.endpoint_or_topic)
        for binding in spec.tag_bindings:
            parse_modbus_tag(binding.source_tag)
    return spec


def parse_connections_payload(raw: Any) -> tuple[dict[str, Any], list[ConnectionSpec]]:
    """Validate an edge config document.

    A structurally invalid document (not an object, ``connections`` not a list, or entries
    present but none usable) raises ``ValueError``. A single invalid connection is skipped
    with a warning, so one bad console edit does not stop the rest of the plant.
    """
    if not isinstance(raw, dict):
        raise ValueError(f"edge config must be a JSON object, got {type(raw).__name__}")
    items = raw.get("connections", [])
    if not isinstance(items, list):
        raise ValueError("edge config 'connections' must be a list")
    conns: list[ConnectionSpec] = []
    for index, item in enumerate(items):
        try:
            conns.append(_parse_connection(item))
        except (KeyError, TypeError, ValueError, OverflowError) as exc:
            reason = f"missing field {exc}" if isinstance(exc, KeyError) else str(exc)
            conn_id = item.get("id") if isinstance(item, dict) else None
            log_event(
                "WARN",
                f"Skipping invalid connection #{index}: {reason}",
                connection_id=conn_id,
            )
    if items and not conns:
        raise ValueError(f"edge config has {len(items)} connections and none is valid")
    return raw, conns


def load_connections_config(config_path: Path) -> tuple[dict[str, Any], list[ConnectionSpec]]:
    raw = json.loads(config_path.read_text(encoding="utf-8"))
    return parse_connections_payload(raw)


class EdgeConfigSyncClient:
    """
    Plug & Play remote topology sync: pulls GET /api/v1/edge/config, checks config_hash,
    persists an atomic local cache for offline restarts, and returns hot-reloaded connections.
    """

    def __init__(
        self,
        config_url: str,
        token: str | None = None,
        cache_path: Path | None = None,
        timeout_sec: float = 4.0,
    ) -> None:
        self.config_url = config_url
        self.token = token.strip() if token else None
        self.cache_path = cache_path
        self.timeout_sec = timeout_sec
        self.last_hash: str | None = None

    def fetch_if_changed(self) -> tuple[bool, dict[str, Any] | None, list[ConnectionSpec] | None]:
        headers = {"Accept": "application/json"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        if not self.config_url.startswith(("http://", "https://")):
            raise ValueError(f"Unsupported config URL scheme: {self.config_url}")
        req = urllib.request.Request(self.config_url, headers=headers, method="GET")  # noqa: S310
        with safe_http.safe_urlopen(req, timeout=self.timeout_sec) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        if not isinstance(raw, dict):
            raise ValueError(f"edge config must be a JSON object, got {type(raw).__name__}")

        new_hash = str(raw.get("config_hash", ""))
        if self.last_hash and new_hash == self.last_hash:
            return False, None, None

        # Validate before persisting: the cache is what the gateway boots from when the console
        # is unreachable, so an invalid document must never replace the last good one.
        meta, conns = parse_connections_payload(raw)

        if self.cache_path is not None:
            self.cache_path.parent.mkdir(parents=True, exist_ok=True)
            tmp_path = self.cache_path.with_suffix(".tmp")
            tmp_path.write_text(json.dumps(raw, indent=2), encoding="utf-8")
            tmp_path.replace(self.cache_path)

        self.last_hash = new_hash
        return True, meta, conns


# HTTP statuses meaning "this payload will never be accepted": retrying would block the spool.
# 401/403/408/429 and 5xx are transient or configuration issues and are retried.
PERMANENT_REJECTION_STATUSES = frozenset({400, 413, 422})


def _is_strict_json(event: dict[str, Any]) -> bool:
    try:
        json.dumps(event, allow_nan=False)
    except (ValueError, TypeError):
        return False
    return True


class SpoolStore:
    """Crash-safe SQLite WAL store-and-forward queue for VPN/WAN outages.

    The size cap applies to live data (pages in use, WAL included), not to the file size: a
    SQLite file never shrinks after DELETE, so a file-size check would keep evicting forever
    once the cap had been reached a single time. When full, the oldest dead-letter rows go
    first, then the oldest queued events, and only as many as needed for the new batch; every
    eviction is logged and counted (``evicted_total``, ``evicted_dead_letter_total``).
    """

    _MAX_EVICTION_ROUNDS = 20

    def __init__(self, db_path: Path, max_mb: int = 1024) -> None:
        self.db_path = db_path
        self.max_bytes = max(16, max_mb) * 1024 * 1024
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.evicted_total = 0
        self.evicted_dead_letter_total = 0
        self.rejected_total = 0
        self._init_schema()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        """One transaction on a connection that is closed at the end.

        ``with sqlite3.connect(...)`` commits or rolls back but does not close: each spool
        operation left a connection open (three file descriptors: database, WAL and shared
        memory) until the garbage collector ran. A gateway with two devices held more than 200
        descriptors; with more devices it could reach the limit of the process and stop.
        """
        con = sqlite3.connect(str(self.db_path), timeout=10.0)
        try:
            con.execute("PRAGMA journal_mode=WAL;")
            # FULL: a committed reading survives a power cut (it cannot be polled again). The
            # extra fsync per commit is negligible at one small transaction per poll cycle.
            con.execute("PRAGMA synchronous=FULL;")
            with con:
                yield con
        finally:
            con.close()

    @staticmethod
    def _live_bytes(con: sqlite3.Connection) -> int:
        page_size = con.execute("PRAGMA page_size;").fetchone()[0]
        page_count = con.execute("PRAGMA page_count;").fetchone()[0]
        freelist = con.execute("PRAGMA freelist_count;").fetchone()[0]
        return int((page_count - freelist) * page_size)

    def live_bytes(self) -> int:
        with self._connect() as con:
            return self._live_bytes(con)

    def _init_schema(self) -> None:
        with self._connect() as con:
            con.execute(
                """
                CREATE TABLE IF NOT EXISTS spooled_events (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_id TEXT UNIQUE NOT NULL,
                    payload_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )
            con.execute(
                """
                CREATE TABLE IF NOT EXISTS dead_letter_events (
                    seq INTEGER PRIMARY KEY,
                    event_id TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    rejected_at TEXT NOT NULL
                );
                """
            )
            # At most one row: the batch being sent (see claim_batch).
            con.execute(
                """
                CREATE TABLE IF NOT EXISTS inflight_batch (
                    slot INTEGER PRIMARY KEY CHECK (slot = 1),
                    batch_id TEXT NOT NULL,
                    first_seq INTEGER NOT NULL,
                    last_seq INTEGER NOT NULL
                );
                """
            )
            con.commit()

    def count(self) -> int:
        with self._connect() as con:
            row = con.execute("SELECT COUNT(*) FROM spooled_events;").fetchone()
            return int(row[0]) if row else 0

    def enqueue(self, events: list[dict[str, Any]]) -> int:
        """Spool events; returns how many were accepted (non-JSON-safe events are rejected)."""
        if not events:
            return 0
        now_iso = datetime.now(UTC).isoformat()
        rows: list[tuple[str, str, str]] = []
        for ev in events:
            try:
                payload = json.dumps(ev, separators=(",", ":"), allow_nan=False)
            except (ValueError, TypeError) as exc:
                self.rejected_total += 1
                log_event(
                    "ERROR",
                    f"Event not spooled: payload is not valid JSON ({exc})",
                    event_id=ev.get("event_id"),
                    rejected_total=self.rejected_total,
                )
                continue
            rows.append((str(ev["event_id"]), payload, now_iso))
        if not rows:
            return 0

        with self._connect() as con:
            con.executemany(
                "INSERT OR IGNORE INTO spooled_events (event_id, payload_json, created_at) VALUES (?, ?, ?);",
                rows,
            )
            # Trim in the same transaction, on measured pages rather than an estimate of the
            # batch size (row/page overhead varies with payload size).
            self._trim_to_cap(con)
            con.commit()
        return len(rows)

    def _trim_to_cap(self, con: sqlite3.Connection) -> None:
        """Evict the oldest rows until live data fits under the cap."""
        evicted = {"dead_letter_events": 0, "spooled_events": 0}
        for _ in range(self._MAX_EVICTION_ROUNDS):
            live = self._live_bytes(con)
            excess = live - self.max_bytes
            if excess <= 0:
                break
            rows_total = sum(
                con.execute(f"SELECT COUNT(*) FROM {table};").fetchone()[0]  # noqa: S608
                for table in evicted
            )
            if rows_total == 0:
                break
            avg_row = max(1, live // rows_total)
            to_delete = excess // avg_row + 1
            # Dead letters are diagnostics; queued telemetry is evicted only after them.
            for table in evicted:
                if to_delete <= 0:
                    break
                deleted = con.execute(
                    f"DELETE FROM {table} WHERE seq IN (SELECT seq FROM {table} ORDER BY seq ASC LIMIT ?);",  # noqa: S608, E501
                    (to_delete,),
                ).rowcount
                evicted[table] += deleted
                to_delete -= deleted
        if any(evicted.values()):
            self.evicted_total += evicted["spooled_events"]
            self.evicted_dead_letter_total += evicted["dead_letter_events"]
            log_event(
                "WARN",
                "Spool full: evicted oldest rows to make room for new telemetry",
                evicted_events=evicted["spooled_events"],
                evicted_dead_letters=evicted["dead_letter_events"],
                evicted_total=self.evicted_total,
                evicted_dead_letter_total=self.evicted_dead_letter_total,
                max_bytes=self.max_bytes,
            )

    def claim_batch(
        self, batch_size: int = 200
    ) -> tuple[str | None, list[tuple[int, dict[str, Any]]]]:
        """The next batch to send and its id; the same batch and id until it is acknowledged.

        A batch whose acknowledgement is lost (the server stopped after storing it, or the answer
        timed out) is sent again. The server recognises it by its id, so the id and the readings
        of the batch must not change between attempts, also across a restart of the gateway:
        the id and the range of the batch are kept in the spool (table ``inflight_batch``) until
        the batch is acknowledged, parked or released.
        """
        with self._connect() as con:
            marker = con.execute(
                "SELECT batch_id, first_seq, last_seq FROM inflight_batch WHERE slot = 1;"
            ).fetchone()
            if marker:
                rows = con.execute(
                    "SELECT seq, payload_json FROM spooled_events WHERE seq BETWEEN ? AND ? ORDER BY seq ASC;",
                    (marker[1], marker[2]),
                ).fetchall()
                if rows:
                    return str(marker[0]), [(int(s), json.loads(p)) for s, p in rows]
                # Every reading of the batch was evicted by the spool cap: nothing to resend.
                con.execute("DELETE FROM inflight_batch;")
            rows = con.execute(
                "SELECT seq, payload_json FROM spooled_events ORDER BY seq ASC LIMIT ?;",
                (batch_size,),
            ).fetchall()
            if not rows:
                return None, []
            batch_id = uuid.uuid4().hex
            con.execute(
                "INSERT OR REPLACE INTO inflight_batch (slot, batch_id, first_seq, last_seq) VALUES (1, ?, ?, ?);",
                (batch_id, int(rows[0][0]), int(rows[-1][0])),
            )
        return batch_id, [(int(s), json.loads(p)) for s, p in rows]

    def release_batch(self) -> None:
        """Forgets the batch in flight: the server refused it as a whole, so it is split."""
        with self._connect() as con:
            con.execute("DELETE FROM inflight_batch;")

    def peek_batch(self, batch_size: int = 200) -> list[tuple[int, dict[str, Any]]]:
        with self._connect() as con:
            rows = con.execute(
                "SELECT seq, payload_json FROM spooled_events ORDER BY seq ASC LIMIT ?;",
                (batch_size,),
            ).fetchall()
        return [(int(seq), json.loads(payload_json)) for seq, payload_json in rows]

    def dead_letter(self, seqs: list[int], reason: str) -> int:
        """Moves rejected events out of the live queue so they cannot block later telemetry."""
        if not seqs:
            return 0
        # Only "?" placeholders are interpolated; every value is a bound parameter.
        in_clause = f"seq IN ({','.join('?' for _ in seqs)})"
        move_sql = f"INSERT OR REPLACE INTO dead_letter_events (seq, event_id, payload_json, reason, rejected_at) SELECT seq, event_id, payload_json, ?, ? FROM spooled_events WHERE {in_clause};"  # noqa: S608, E501
        delete_sql = f"DELETE FROM spooled_events WHERE {in_clause};"  # noqa: S608
        now_iso = datetime.now(UTC).isoformat()
        with self._connect() as con:
            con.execute(move_sql, [reason[:500], now_iso, *seqs])
            moved = con.execute(delete_sql, seqs).rowcount
            con.execute("DELETE FROM inflight_batch;")
            con.commit()
        return int(moved)

    def dead_letter_count(self) -> int:
        with self._connect() as con:
            row = con.execute("SELECT COUNT(*) FROM dead_letter_events;").fetchone()
            return int(row[0]) if row else 0

    def ack_seqs(self, seqs: list[int]) -> None:
        if not seqs:
            return
        placeholders = ",".join("?" for _ in seqs)
        with self._connect() as con:
            con.execute(f"DELETE FROM spooled_events WHERE seq IN ({placeholders});", seqs)  # noqa: S608
            # Same transaction: the batch is acknowledged, the next one gets a new id.
            con.execute("DELETE FROM inflight_batch;")
            con.commit()


class HttpBatchSink:
    """Pushes normalized event batches to POST /api/v1/ingest/batch with optional Bearer token auth."""

    def __init__(
        self,
        ingest_url: str,
        token: str | None = None,
        timeout_sec: float = 5.0,
        gateway_id: str | None = None,
    ) -> None:
        self.ingest_url = ingest_url
        self.token = token.strip() if token else None
        self.timeout_sec = timeout_sec
        # Names this gateway to the server, which refuses the copies of a second gateway
        # reading the same machines (see load_gateway_id).
        self.gateway_id = gateway_id
        # Gateway clock minus server clock, from the Date header of the last answer (seconds).
        self.clock_offset_sec: float | None = None

    def push_batch(
        self, events: list[dict[str, Any]], batch_id: str | None = None
    ) -> dict[str, Any]:
        # allow_nan=False: NaN/Infinity are not JSON and would get the whole batch rejected.
        body = json.dumps({"events": events}, allow_nan=False).encode("utf-8")
        headers = {"Content-Type": "application/json"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        if self.gateway_id:
            headers[GATEWAY_ID_HEADER] = self.gateway_id
        if batch_id:
            # The same id on every attempt: the server recognises a batch it already stored.
            headers[BATCH_ID_HEADER] = batch_id

        if not self.ingest_url.startswith(("http://", "https://")):
            raise ValueError(f"Unsupported ingest URL scheme: {self.ingest_url}")
        req = urllib.request.Request(self.ingest_url, data=body, headers=headers, method="POST")  # noqa: S310
        with safe_http.safe_urlopen(req, timeout=self.timeout_sec) as resp:
            self.clock_offset_sec = clock_offset_from_date_header(resp.headers.get("Date"))
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {"accepted": len(events)}


CLOCK_OFFSET_WARN_SEC = 120.0

GATEWAY_ID_HEADER = "X-PLCLake-Gateway-Id"
BATCH_ID_HEADER = "X-PLCLake-Batch-Id"
_GATEWAY_ID_CHARS = frozenset("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.:-")


def _valid_gateway_id(value: str) -> bool:
    return (
        8 <= len(value) <= 64 and value[0].isalnum() and all(c in _GATEWAY_ID_CHARS for c in value)
    )


def load_gateway_id(spool_db: Path, configured: str | None = None) -> str | None:
    """Stable id of this gateway, sent with every batch.

    Two gateways started with the same token and configuration (a test gateway left running
    next to the production one) both read every device, and the server would store each reading
    twice. With an id per gateway the server keeps the readings of one and quarantines the
    copies of the other as ``duplicate_gateway``.

    The id is ``EDGE_GATEWAY_ID`` when set, otherwise a random one created at the first start and
    kept in ``gateway-id`` next to the spool, so it survives restarts with the spool volume. An
    invalid configured id, or a spool folder that cannot be written, gives None: the gateway
    then runs without an id, as before, and the server does not check it.
    """
    if configured and configured.strip():
        value = configured.strip()
        if _valid_gateway_id(value):
            return value
        log_event(
            "ERROR",
            "EDGE_GATEWAY_ID ignored: use 8 to 64 letters, digits, '_', '.', ':' or '-'",
        )
        return None
    id_file = spool_db.parent / "gateway-id"
    try:
        stored = id_file.read_text(encoding="utf-8").strip()
        if _valid_gateway_id(stored):
            return stored
    except OSError:
        pass
    value = f"gw-{uuid.uuid4().hex}"
    try:
        id_file.parent.mkdir(parents=True, exist_ok=True)
        id_file.write_text(value + "\n", encoding="utf-8")
    except OSError as exc:
        log_event("WARN", "Gateway id not saved: running without one", error=str(exc))
        return None
    return value


def clock_offset_from_date_header(
    date_header: str | None, now: datetime | None = None
) -> float | None:
    """Gateway clock minus server clock in seconds, from an HTTP ``Date`` header (1 s resolution).

    Readings are stamped with the gateway clock. A gateway without a battery-backed clock or
    NTP can restart at 1970 or 2000 after a power cut: the server then quarantines its readings
    as too old (or in the future), and this offset tells the operator why.
    """
    if not date_header:
        return None
    try:
        server_now = parsedate_to_datetime(date_header)
    except (TypeError, ValueError):
        return None
    if server_now.tzinfo is None:
        server_now = server_now.replace(tzinfo=UTC)
    return ((now or datetime.now(UTC)) - server_now).total_seconds()


class LocalSegmentSink:
    """Writes normalized events directly into local JSONL segments when installed on-premise alongside builder."""

    def __init__(self, out_dir: Path, rotate_max_lines: int = 2000) -> None:
        self.out_dir = out_dir
        self.segments_dir = out_dir / "segments"
        self.log_path = out_dir / "telemetry.jsonl"
        self.rotate_max_lines = rotate_max_lines
        self.out_dir.mkdir(parents=True, exist_ok=True)
        self.segments_dir.mkdir(parents=True, exist_ok=True)
        self._seq = 0

    def push_batch(self, events: list[dict[str, Any]]) -> dict[str, Any]:
        if not events:
            return {"accepted": 0}
        lines = "".join(json.dumps(ev, allow_nan=False) + "\n" for ev in events)
        with self.log_path.open("ab") as f:
            # A kill mid-write can leave a last line without newline: start on a fresh line so
            # the next event is not glued to the torn one.
            if f.tell() > 0:
                with self.log_path.open("rb") as rf:
                    rf.seek(-1, os.SEEK_END)
                    if rf.read(1) != b"\n":
                        lines = "\n" + lines
            f.write(lines.encode("utf-8"))
            f.flush()
            # The caller deletes these events from the spool once this returns.
            os.fsync(f.fileno())

        with self.log_path.open("r", encoding="utf-8") as lf:
            line_count = sum(1 for _ in lf)
        if line_count >= self.rotate_max_lines:
            self._seq += 1
            stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
            rotated = self.segments_dir / f"telemetry.{stamp}.{self._seq:04d}.jsonl"
            self.log_path.replace(rotated)
            self.log_path.touch()
        return {"accepted": len(events)}


_MQTT_BUFFER = MqttSubscriptionBuffer()


POLL_RETRY_MAX_SEC = 60.0


def poll_retry_delay_sec(poll_interval_sec: float, consecutive_failures: int) -> float:
    """Wait before polling again a connection that failed ``consecutive_failures`` times.

    The polls of one gateway run one after the other, and each failed poll of a device that
    does not answer costs its timeout: at the poll interval, one dead machine would slow every
    other machine of the gateway. The delay doubles from the poll interval up to one minute,
    and goes back to the poll interval at the first good poll.
    """
    exponent = min(max(consecutive_failures - 1, 0), 10)
    return min(max(poll_interval_sec, 1.0) * (2**exponent), POLL_RETRY_MAX_SEC)


def poll_connection(conn: ConnectionSpec, timeout_sec: float = 2.5) -> dict[str, Any]:
    """
    Poll an industrial endpoint via its configured protocol using production OT drivers.
    Supports HTTP/REST (Bearer + dot-paths), Modbus TCP (pymodbus or zero-dep MBAP with
    uint16/int16/float32), OPC-UA (anonymous/user-pass/X.509), and MQTT with JSON payloads
    (TLS/auth). Device credentials are resolved per connection (``connection_env``).
    """
    if conn.protocol == "http-rest-meter":
        return poll_http_rest_meter(
            host=conn.host,
            port=conn.port,
            endpoint_or_topic=conn.endpoint_or_topic,
            auth_mode=conn.auth_mode,
            tag_bindings=conn.tag_bindings,
            timeout_sec=timeout_sec,
            use_tls=conn.use_tls,
            connection_id=conn.id,
        )

    if conn.protocol == "modbus-tcp":
        return poll_modbus_tcp(
            host=conn.host,
            port=conn.port,
            endpoint_or_topic=conn.endpoint_or_topic,
            tag_bindings=conn.tag_bindings,
            timeout_sec=timeout_sec,
        )

    if conn.protocol == "opcua":
        return poll_opcua(
            host=conn.host,
            port=conn.port,
            endpoint_or_topic=conn.endpoint_or_topic,
            auth_mode=conn.auth_mode,
            tag_bindings=conn.tag_bindings,
            timeout_sec=timeout_sec,
            connection_id=conn.id,
        )

    if conn.protocol == "mqtt-sparkplug":
        _MQTT_BUFFER.ensure_started(conn)
        cached = _MQTT_BUFFER.pop_latest(conn.id)
        if cached:
            return cached
        with socket.create_connection((conn.host, conn.port), timeout=timeout_sec):
            return {}

    with socket.create_connection((conn.host, conn.port), timeout=timeout_sec):
        return {}


# Errors on the push/sync path that mean "try again later" (urllib wraps most of them, but
# http.client protocol errors such as IncompleteRead/BadStatusLine pass through unwrapped).
TRANSIENT_HTTP_ERRORS = (
    urllib.error.URLError,
    http.client.HTTPException,
    TimeoutError,
    OSError,
    ValueError,
)


def _response_count(result: Any, key: str) -> int:
    """Non-negative integer count from the ingest API response, 0 when absent or malformed."""
    if not isinstance(result, dict):
        return 0
    value = result.get(key)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return 0
    return max(0, int(value))


def _retry_after_seconds(exc: urllib.error.HTTPError) -> float | None:
    """``Retry-After`` in seconds (429/503), when the server sends it as a number."""
    raw = exc.headers.get("Retry-After") if exc.headers is not None else None
    try:
        value = float(raw) if raw is not None else None
    except ValueError:
        return None
    return value if value is not None and math.isfinite(value) and value >= 0 else None


class EdgeCollector:
    """Polls OT connections, auto-syncs console topology, spools into SQLite WAL, and flushes to Ingest API."""

    def __init__(
        self,
        connections: list[ConnectionSpec],
        spool: SpoolStore,
        sink: HttpBatchSink | LocalSegmentSink,
        batch_size: int = 200,
        config_sync: EdgeConfigSyncClient | None = None,
        sync_interval_sec: float = 30.0,
        max_flush_sec: float = 2.0,
        ingest_url_pinned: bool = False,
        sync_interval_pinned: bool = False,
        spool_max_pinned: bool = False,
        flush_backoff_initial_sec: float = 2.0,
        flush_backoff_max_sec: float = 60.0,
    ) -> None:
        self.connections = connections
        self.spool = spool
        self.sink = sink
        self.batch_size = batch_size
        self.config_sync = config_sync
        self.sync_interval_sec = max(5.0, sync_interval_sec)
        # Time budget for draining the spool in one cycle: after an outage the backlog is
        # pushed over several cycles instead of stopping PLC polling until it is empty.
        self.max_flush_sec = max(0.0, max_flush_sec)
        # The operator set the ingest URL explicitly (--ingest-url / EDGE_INGEST_URL): the
        # console value does not override it.
        self.ingest_url_pinned = ingest_url_pinned
        # Same rule for the sync interval (--config-sync-sec / EDGE_CONFIG_SYNC_SEC).
        self.sync_interval_pinned = sync_interval_pinned
        # Same rule for the spool cap (EDGE_SPOOL_MAX_MB).
        self.spool_max_pinned = spool_max_pinned
        # While the ingest API is unreachable, flush attempts back off exponentially (with
        # jitter, capped) instead of costing a connect timeout every cycle. Polling and
        # spooling continue at their normal cadence in the meantime.
        self.flush_backoff_initial_sec = max(0.0, flush_backoff_initial_sec)
        self.flush_backoff_max_sec = max(self.flush_backoff_initial_sec, flush_backoff_max_sec)
        self._flush_backoff_sec = 0.0
        self._next_flush_mono = 0.0
        self._retry_after_hint: float | None = None
        self.server_quarantined_total = 0
        self.server_deduplicated_total = 0
        self.settings_warnings: dict[str, str] = {}
        self._last_sync_mono = 0.0
        self._next_poll_mono: dict[str, float] = {}
        # Consecutive failed polls per connection: a device that does not answer is retried
        # with a growing delay, so its timeouts do not slow the polls of the other machines.
        self._poll_failures: dict[str, int] = {}
        self._clock_warned_mono = -math.inf
        self._duplicate_warned_mono = -math.inf
        self.duplicate_gateway_total = 0

    # ------------------------------------------------------------ console settings (meta)

    def _settings_warning(self, key: str, warning: str | None) -> None:
        if warning is None:
            self.settings_warnings.pop(key, None)
            return
        if self.settings_warnings.get(key) != warning:
            log_event("WARN", f"Console setting {key} not applied: {warning}")
        self.settings_warnings[key] = warning

    def apply_console_settings(self, meta: dict[str, Any]) -> None:
        """Apply gateway-wide settings from the console document without a restart.

        - ``sync_interval_sec``: applied live (minimum 5 s), unless the operator pinned the
          interval locally; absent from the document, the current interval is kept.
        - ``spool_max_mb``: applied live (minimum 16 MB), unless the operator pinned the cap
          locally; a smaller cap evicts the oldest rows at the next enqueue, as any full
          spool does.
        - ``ingest_api_url``: applied live to the HTTP sink, except when the operator pinned
          the URL locally, when the gateway writes local segments, or when the change would
          send the bearer token from HTTPS to plain HTTP. Those cases are logged once and
          listed in ``settings_warnings`` (cycle stats) until resolved.
        """
        if "sync_interval_sec" in meta:
            try:
                interval = max(5.0, _finite_float(meta["sync_interval_sec"]))
            except (TypeError, ValueError, OverflowError):
                self._settings_warning(
                    "sync_interval_sec", f"invalid value {meta['sync_interval_sec']!r}"
                )
            else:
                if self.sync_interval_pinned and interval != self.sync_interval_sec:
                    self._settings_warning(
                        "sync_interval_sec",
                        f"{interval:g} s ignored: the sync interval is pinned locally by "
                        f"--config-sync-sec/EDGE_CONFIG_SYNC_SEC ({self.sync_interval_sec:g} s); "
                        "remove the pin to follow the console",
                    )
                    interval = self.sync_interval_sec
                else:
                    self._settings_warning("sync_interval_sec", None)
                if interval != self.sync_interval_sec:
                    log_event("INFO", f"Config sync interval set to {interval:g} s by console")
                    self.sync_interval_sec = interval

        if "spool_max_mb" in meta:
            try:
                max_mb = int(_finite_float(meta["spool_max_mb"]))
            except (TypeError, ValueError, OverflowError):
                self._settings_warning("spool_max_mb", f"invalid value {meta['spool_max_mb']!r}")
            else:
                max_bytes = max(16, max_mb) * 1024 * 1024
                if self.spool_max_pinned and max_bytes != self.spool.max_bytes:
                    self._settings_warning(
                        "spool_max_mb",
                        f"{max_bytes // (1024 * 1024)} MB ignored: the spool cap is pinned "
                        f"locally by EDGE_SPOOL_MAX_MB ({self.spool.max_bytes // (1024 * 1024)} "
                        "MB); remove the pin to follow the console",
                    )
                    max_bytes = self.spool.max_bytes
                else:
                    self._settings_warning("spool_max_mb", None)
                if max_bytes != self.spool.max_bytes:
                    log_event(
                        "WARN" if max_bytes < self.spool.max_bytes else "INFO",
                        f"Spool cap set to {max_bytes // (1024 * 1024)} MB by console",
                        previous_mb=self.spool.max_bytes // (1024 * 1024),
                    )
                    self.spool.max_bytes = max_bytes

        if "ingest_api_url" in meta:
            self._apply_ingest_url(str(meta["ingest_api_url"]).strip())

    def _apply_ingest_url(self, url: str) -> None:
        key = "ingest_api_url"
        if not isinstance(self.sink, HttpBatchSink):
            self._settings_warning(key, None)  # local segment mode: the URL is not used
            return
        if url == self.sink.ingest_url:
            self._settings_warning(key, None)
            return
        if self.ingest_url_pinned:
            self._settings_warning(
                key,
                f"{url!r} ignored: the ingest URL is pinned locally by --ingest-url/"
                f"EDGE_INGEST_URL ({self.sink.ingest_url!r}); remove the pin to follow the console",
            )
            return
        if not url.startswith(("http://", "https://")):
            self._settings_warning(key, f"{url!r} ignored: unsupported URL scheme")
            return
        if (
            self.sink.token
            and self.sink.ingest_url.startswith("https://")
            and url.startswith("http://")
        ):
            self._settings_warning(
                key, f"{url!r} ignored: would send the gateway token over plain HTTP"
            )
            return
        self._settings_warning(key, None)
        log_event(
            "INFO", "Ingest URL changed by console", previous=self.sink.ingest_url, current=url
        )
        self.sink.ingest_url = url
        # New target: retry at once instead of waiting out the old target's backoff.
        self._schedule_flush(failed=False)

    # ------------------------------------------------------------ flush backoff

    def _schedule_flush(self, failed: bool) -> None:
        if not failed:
            self._flush_backoff_sec = 0.0
            self._next_flush_mono = 0.0
            return
        base = (
            self._flush_backoff_sec * 2
            if self._flush_backoff_sec
            else self.flush_backoff_initial_sec
        )
        self._flush_backoff_sec = min(self.flush_backoff_max_sec, base)
        # "Equal jitter": half fixed, half random, so many gateways recovering from the same
        # outage do not retry in lockstep.
        half = self._flush_backoff_sec / 2
        delay = half + random.uniform(0.0, half)  # noqa: S311 - jitter, not cryptography
        if self._retry_after_hint is not None:
            delay = max(delay, min(self.flush_backoff_max_sec, self._retry_after_hint))
        self._next_flush_mono = time.monotonic() + delay

    def sync_config_if_due(self, force: bool = False) -> bool:
        if self.config_sync is None:
            return False
        now_mono = time.monotonic()
        if not force and (now_mono - self._last_sync_mono) < self.sync_interval_sec:
            return False
        self._last_sync_mono = now_mono
        try:
            changed, meta, new_conns = self.config_sync.fetch_if_changed()
        except Exception as exc:  # noqa: BLE001 - any failure keeps the last good topology
            log_event(
                "WARN",
                f"Config auto-sync skipped (keeping active list): {type(exc).__name__}: {exc}",
            )
            return False
        if changed and new_conns is not None:
            self.connections = new_conns
            # A new configuration may have fixed the address of a failing device: poll it now.
            for conn_id in self._poll_failures:
                self._next_poll_mono.pop(conn_id, None)
            self._poll_failures.clear()
            _MQTT_BUFFER.retain_only({c.id for c in new_conns})
            # A removed or disabled OPC UA connection gives its session back to the PLC.
            close_opcua_sessions(keep={c.id for c in new_conns if c.protocol == "opcua"})
            self.apply_console_settings(meta or {})
            log_event(
                "INFO",
                f"Hot-reloaded {len(new_conns)} PLC/meter connections from console",
                config_hash=self.config_sync.last_hash,
            )
            return True
        return False

    def flush_spool(self) -> dict[str, int]:
        flushed = 0
        failed_batches = 0
        dead_lettered = 0
        server_quarantined = 0
        duplicate_gateway = 0
        server_deduplicated = 0
        pushes = 0
        self._retry_after_hint = None
        size_cap = self.batch_size  # lowered for good by HTTP 413
        batch_size = size_cap  # lowered temporarily to bisect a rejected batch
        deadline = time.monotonic() + self.max_flush_sec
        while pushes == 0 or time.monotonic() < deadline:
            batch_id, batch = self.spool.claim_batch(batch_size)
            if not batch:
                break
            # Rows spooled by older versions may hold NaN/Infinity: park them individually.
            unsendable = [seq for seq, ev in batch if not _is_strict_json(ev)]
            if unsendable:
                dead_lettered += self.spool.dead_letter(
                    unsendable, "payload contains NaN/Infinity (not valid JSON)"
                )
                log_event(
                    "ERROR",
                    f"Moved {len(unsendable)} spooled events with non-finite values to dead-letter table",
                )
                continue
            seqs = [seq for seq, _ in batch]
            events = [ev for _, ev in batch]
            pushes += 1
            try:
                if isinstance(self.sink, HttpBatchSink):
                    result = self.sink.push_batch(events, batch_id=batch_id)
                else:
                    result = self.sink.push_batch(events)
                self.spool.ack_seqs(seqs)
                flushed += len(events)
                batch_size = min(size_cap, batch_size * 2)
                server_quarantined += _response_count(result, "quarantined")
                server_deduplicated += _response_count(result, "deduplicated")
                duplicate_gateway += _response_count(result, "duplicateGateway")
            except urllib.error.HTTPError as exc:
                if exc.code == 413 and len(batch) > 1:
                    # Payload too large: retry the same events in smaller batches.
                    size_cap = batch_size = max(1, len(batch) // 2)
                    self.spool.release_batch()
                    continue
                if exc.code in PERMANENT_REJECTION_STATUSES and len(batch) > 1:
                    # One bad event fails the whole batch: bisect until it is isolated, so only
                    # that event is parked and the valid ones are delivered.
                    batch_size = max(1, len(batch) // 2)
                    self.spool.release_batch()
                    continue
                if exc.code in PERMANENT_REJECTION_STATUSES:
                    # The server will never accept this event: park it in the dead-letter
                    # table instead of blocking every later batch at the head of the queue.
                    dead_lettered += self.spool.dead_letter(seqs, f"HTTP {exc.code}: {exc.reason}")
                    log_event(
                        "ERROR",
                        f"Ingest rejected {len(seqs)} events (HTTP {exc.code}); moved to dead-letter table",
                        event_ids=[str(ev.get("event_id")) for ev in events],
                    )
                    continue
                failed_batches += 1
                self._retry_after_hint = _retry_after_seconds(exc)
                log_event(
                    "WARN",
                    f"Ingest returned HTTP {exc.code}; retained {self.spool.count()} events in SQLite spool",
                )
                break
            except TRANSIENT_HTTP_ERRORS as exc:
                failed_batches += 1
                log_event(
                    "WARN",
                    f"Ingest unreachable; retained {self.spool.count()} events in SQLite spool "
                    f"({type(exc).__name__}: {exc})",
                )
                break
        if duplicate_gateway:
            self._warn_duplicate_gateway(duplicate_gateway)
        if server_quarantined or server_deduplicated:
            self.server_quarantined_total += server_quarantined
            self.server_deduplicated_total += server_deduplicated
            log_event(
                "WARN" if server_quarantined else "INFO",
                f"Ingest accepted the push but quarantined {server_quarantined} and "
                f"deduplicated {server_deduplicated} events (see the server quarantine log)",
                server_quarantined_total=self.server_quarantined_total,
                server_deduplicated_total=self.server_deduplicated_total,
            )
        return {
            "flushed": flushed,
            "failed_batches": failed_batches,
            "dead_lettered": dead_lettered,
            "server_quarantined": server_quarantined,
            "server_deduplicated": server_deduplicated,
            "remaining_spool": self.spool.count(),
        }

    def _warn_clock_offset(self, offset: float | None) -> None:
        """Log, at most every 10 minutes, a gateway clock far from the server clock."""
        if offset is None or abs(offset) < CLOCK_OFFSET_WARN_SEC:
            return
        now = time.monotonic()
        if now < self._clock_warned_mono + 600:
            return
        self._clock_warned_mono = now
        direction = "behind" if offset < 0 else "ahead of"
        log_event(
            "WARN",
            f"Gateway clock is {abs(offset):.0f} s {direction} the server clock: readings are "
            "stamped with the gateway clock, so the server quarantines them as too old or in the "
            "future. Set the clock and enable NTP on the gateway host.",
            clock_offset_sec=round(offset),
        )

    def _warn_duplicate_gateway(self, refused: int) -> None:
        """Log, at most every 10 minutes, that another gateway is delivering the same machines."""
        self.duplicate_gateway_total += refused
        now = time.monotonic()
        if now < self._duplicate_warned_mono + 600:
            return
        self._duplicate_warned_mono = now
        log_event(
            "ERROR",
            "Another edge gateway is delivering the same machines: the server keeps its readings "
            "and quarantines the ones of this gateway as duplicate_gateway. Stop one of the two "
            "gateways. If this one replaces a failed gateway, it takes over by itself 20 seconds "
            "after the other stops.",
            duplicate_gateway_total=self.duplicate_gateway_total,
        )

    def seconds_until_next_poll(self) -> float:
        """Seconds until the earliest connection is due (0 if one is due now)."""
        if not self.connections:
            return math.inf
        now = time.monotonic()
        return max(0.0, min(self._next_poll_mono.get(c.id, 0.0) - now for c in self.connections))

    def run_once(self, force_sync: bool = False) -> dict[str, Any]:
        config_reloaded = self.sync_config_if_due(force=force_sync)
        collected: list[dict[str, Any]] = []
        poll_errors: list[dict[str, str]] = []
        invalid_values: list[dict[str, str]] = []
        for conn in self.connections:
            now = time.monotonic()
            # Each connection is polled on its own console interval (poll_interval_sec).
            if now < self._next_poll_mono.get(conn.id, 0.0):
                continue
            self._next_poll_mono[conn.id] = now + conn.poll_interval_sec
            try:
                raw = poll_connection(conn) or {}
                self._poll_failures.pop(conn.id, None)
                for source_tag, error in (raw.pop(TAG_ERRORS_KEY, None) or {}).items():
                    invalid_values.append(
                        {"connection_id": conn.id, "source_tag": source_tag, "error": error}
                    )
                if raw:
                    collected.append(normalize_raw_sample(conn, raw, value_errors=invalid_values))
            except Exception as exc:  # noqa: BLE001
                failures = self._poll_failures.get(conn.id, 0) + 1
                self._poll_failures[conn.id] = failures
                retry_in = poll_retry_delay_sec(conn.poll_interval_sec, failures)
                self._next_poll_mono[conn.id] = time.monotonic() + retry_in
                poll_errors.append(
                    {
                        "connection_id": conn.id,
                        # A timeout has an empty message: the type is what tells the integrator.
                        "error": str(exc) or type(exc).__name__,
                        "consecutive_failures": str(failures),
                        "retry_in_sec": f"{retry_in:.0f}",
                    }
                )

        self.spool.enqueue(collected)
        now = time.monotonic()
        if now >= self._next_flush_mono:
            flush_stats: dict[str, Any] = self.flush_spool()
            self._schedule_flush(failed=flush_stats["failed_batches"] > 0)
        else:
            flush_stats = {
                "flushed": 0,
                "failed_batches": 0,
                "dead_lettered": 0,
                "server_quarantined": 0,
                "server_deduplicated": 0,
                "remaining_spool": self.spool.count(),
            }
        flush_stats["flush_retry_in_sec"] = round(
            max(0.0, self._next_flush_mono - time.monotonic()), 1
        )
        clock_offset = getattr(self.sink, "clock_offset_sec", None)
        self._warn_clock_offset(clock_offset)
        return {
            "clock_offset_sec": None if clock_offset is None else round(clock_offset),
            "collected": len(collected),
            "config_reloaded": config_reloaded,
            "active_connections": len(self.connections),
            "poll_errors": poll_errors,
            "invalid_values": invalid_values,
            "spool_evicted_total": self.spool.evicted_total,
            "spool_rejected_total": self.spool.rejected_total,
            "mqtt_dropped_total": sum(_MQTT_BUFFER.dropped_counts().values()),
            "server_quarantined_total": self.server_quarantined_total,
            "server_deduplicated_total": self.server_deduplicated_total,
            "settings_warnings": [
                {"setting": key, "warning": text} for key, text in self.settings_warnings.items()
            ],
            **flush_stats,
        }


DEFAULT_SYNC_INTERVAL_SEC = 30.0


def resolve_sync_interval(cli_value: float | None) -> tuple[float, bool]:
    """Configuration sync interval and whether the operator pinned it.

    ``--config-sync-sec`` wins, then a non-empty ``EDGE_CONFIG_SYNC_SEC``; either pins the value
    (the console cannot change it). Otherwise the default applies and the console may set it.
    """
    if cli_value is not None:
        return float(cli_value), True
    raw = os.getenv("EDGE_CONFIG_SYNC_SEC", "").strip()
    if raw:
        return float(raw), True
    return DEFAULT_SYNC_INTERVAL_SEC, False


def load_startup_config(
    config_path: Path, cache_path: Path, use_cache: bool
) -> tuple[dict[str, Any], list[ConnectionSpec]]:
    """Boot topology: the sync cache (only when config sync is enabled), else the local file.

    An unreadable or invalid file is logged and skipped, so a bad cache cannot crash-loop the
    gateway: it starts on the operator file and the next sync replaces the cache.
    """
    candidates = ([cache_path] if use_cache else []) + [config_path]
    for path in candidates:
        if not path.exists():
            continue
        try:
            return load_connections_config(path)
        except Exception as exc:  # noqa: BLE001
            log_event(
                "ERROR",
                f"Ignoring unusable edge config {path}: {type(exc).__name__}: {exc}",
            )
    return {}, []


def install_stop_signal_handlers(stop_event: threading.Event) -> dict[int, Any]:
    """SIGTERM/SIGINT set ``stop_event`` (graceful stop); returns the previous handlers."""

    def _handler(signum: int, _frame: Any) -> None:
        log_event("INFO", f"Received signal {signum}; stopping after the current cycle")
        stop_event.set()

    previous: dict[int, Any] = {}
    for sig in (signal.SIGTERM, signal.SIGINT):
        previous[sig] = signal.signal(sig, _handler)
    return previous


def run_forever(
    collector: EdgeCollector,
    interval_sec: float,
    stop_event: threading.Event,
    min_sleep_sec: float = 0.2,
) -> None:
    """Main loop. ``interval_sec`` is the longest wait between cycles; the loop wakes earlier
    when a connection with a shorter ``poll_interval_sec`` is due. An unexpected error in one
    cycle is logged and retried after ``interval_sec``: it never ends the process."""
    while not stop_event.is_set():
        try:
            print(json.dumps(collector.run_once(), default=str), flush=True)
            wait = min(interval_sec, max(min_sleep_sec, collector.seconds_until_next_poll()))
        except Exception as exc:  # noqa: BLE001 - last-resort guard of the polling loop
            log_event("ERROR", f"Collector cycle failed: {type(exc).__name__}: {exc}")
            wait = interval_sec
        stop_event.wait(wait)
    closed = close_opcua_sessions()
    log_event("INFO", "Edge collector stopped", opcua_sessions_closed=closed)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="On-Premise Industrial Edge Gateway Collector (Plug & Play)"
    )
    parser.add_argument("--config", type=Path, default=Path("/etc/edge-gateway/connections.json"))
    parser.add_argument("--config-url", type=str, default=os.getenv("EDGE_CONFIG_URL", ""))
    parser.add_argument(
        "--config-sync-sec",
        type=float,
        default=None,
        help="Seconds between config syncs (default: EDGE_CONFIG_SYNC_SEC, else 30). "
        "Set here or in the environment, it is pinned: the console value is ignored",
    )
    parser.add_argument(
        "--config-cache", type=Path, default=Path("/var/spool/edge-gateway/connections.cache.json")
    )
    parser.add_argument(
        "--spool-db",
        type=Path,
        default=Path(os.getenv("EDGE_SPOOL_DB", "/var/spool/edge-gateway/spool.db")),
    )
    parser.add_argument("--ingest-url", type=str, default=os.getenv("EDGE_INGEST_URL", ""))
    parser.add_argument(
        "--local-out-dir",
        type=Path,
        default=None,
        help="Write JSONL segments locally instead of HTTP push",
    )
    parser.add_argument(
        "--interval-sec",
        type=float,
        default=5.0,
        help="Longest wait between cycles; connections are polled on their own poll_interval_sec",
    )
    parser.add_argument(
        "--max-flush-sec",
        type=float,
        default=float(os.getenv("EDGE_MAX_FLUSH_SEC", "2")),
        help="Time budget per cycle for draining the spool (at least one batch is always sent)",
    )
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()

    meta, conns = load_startup_config(
        args.config, args.config_cache, use_cache=bool(args.config_url)
    )
    if not conns and not args.config_url:
        log_event("ERROR", "No usable connections and config sync disabled: nothing to poll")

    token = os.getenv("EDGE_GATEWAY_TOKEN")
    sync_client = (
        EdgeConfigSyncClient(config_url=args.config_url, token=token, cache_path=args.config_cache)
        if args.config_url
        else None
    )

    spool_max_raw = os.getenv("EDGE_SPOOL_MAX_MB", "").strip()
    spool = SpoolStore(args.spool_db, max_mb=int(spool_max_raw or "1024"))
    if args.local_out_dir is not None:
        sink: HttpBatchSink | LocalSegmentSink = LocalSegmentSink(args.local_out_dir)
    else:
        gateway_id = load_gateway_id(args.spool_db, os.getenv("EDGE_GATEWAY_ID"))
        log_event("INFO", "Gateway id", gateway_id=gateway_id)
        sink = HttpBatchSink(
            ingest_url=args.ingest_url or "http://localhost:3000/api/v1/ingest/batch",
            token=token,
            gateway_id=gateway_id,
        )

    sync_interval_sec, sync_interval_pinned = resolve_sync_interval(args.config_sync_sec)
    collector = EdgeCollector(
        connections=conns,
        spool=spool,
        sink=sink,
        config_sync=sync_client,
        sync_interval_sec=sync_interval_sec,
        sync_interval_pinned=sync_interval_pinned,
        max_flush_sec=args.max_flush_sec,
        ingest_url_pinned=bool(args.ingest_url),
        spool_max_pinned=bool(spool_max_raw),
    )
    # Same code path at boot (cached/local document) and on every console hot reload.
    collector.apply_console_settings(meta)
    if args.once:
        print(json.dumps(collector.run_once(force_sync=True), default=str), flush=True)
        return

    stop_event = threading.Event()
    install_stop_signal_handlers(stop_event)
    run_forever(collector, interval_sec=max(0.5, args.interval_sec), stop_event=stop_event)


if __name__ == "__main__":
    main()
