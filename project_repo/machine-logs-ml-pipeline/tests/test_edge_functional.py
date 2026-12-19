"""Edge gateway functional fixes: machine state from data (F1), sampling interval (F1) and
per-connection device credentials (F18)."""

from __future__ import annotations

import json
import os
import sys
import types
from typing import Any
from unittest import mock

import pytest
from edge_gateway import drivers
from edge_gateway.collector import (
    ConnectionSpec,
    TagBinding,
    normalize_raw_sample,
    parse_connections_payload,
)
from edge_gateway.drivers import (
    MqttSubscriptionBuffer,
    connection_env,
    connection_env_suffix,
    poll_http_rest_meter,
)


def _conn(**overrides: Any) -> ConnectionSpec:
    base: dict[str, Any] = {
        "id": "conn-press-01",
        "name": "Press 01",
        "machine_id": "M-1",
        "line_id": "line-01",
        "machine_type": "plc-controller",
        "protocol": "opcua",
        "host": "10.0.0.9",
        "port": 4840,
        "endpoint_or_topic": "/",
        "poll_interval_sec": 2.0,
        "tag_bindings": [TagBinding("t", "temp_c")],
    }
    base.update(overrides)
    return ConnectionSpec(**base)


def _doc(bindings: list[dict[str, Any]], **conn: Any) -> dict[str, Any]:
    item = {
        "id": "conn-press-01",
        "machine_id": "M-1",
        "protocol": "opcua",
        "host": "10.0.0.9",
        "port": 4840,
        "poll_interval_sec": 5,
        "tag_bindings": bindings,
    }
    item.update(conn)
    return {"connections": [item]}


# ---------------------------------------------------------------- F1 machine state


def test_state_is_omitted_when_no_tag_provides_it() -> None:
    env = normalize_raw_sample(_conn(), {"t": 41.5})
    assert "state" not in env
    assert env["error_code"] is None
    assert env["level"] == "INFO"
    assert env["metrics"] == {"temp_c": 41.5}


def test_sample_interval_is_the_connection_polling_interval() -> None:
    assert (
        normalize_raw_sample(_conn(poll_interval_sec=2.0), {"t": 1})["sample_interval_ms"] == 2000
    )
    assert normalize_raw_sample(_conn(poll_interval_sec=0.5), {"t": 1})["sample_interval_ms"] == 500
    # 0 = poll at every cycle: no declared interval, the server must not divide by it.
    assert "sample_interval_ms" not in normalize_raw_sample(_conn(poll_interval_sec=0), {"t": 1})


def test_source_fields_are_kept() -> None:
    env = normalize_raw_sample(_conn(), {"t": 1})
    assert env["source_protocol"] == "opcua"
    assert env["source_host"] == "10.0.0.9:4840"


@pytest.mark.parametrize(
    ("raw", "expected"),
    [(0, "IDLE"), (1, "RUNNING"), (1.0, "RUNNING"), (2, "FAULT"), (True, "RUNNING")],
)
def test_state_tag_with_explicit_value_map(raw: Any, expected: str) -> None:
    _, conns = parse_connections_payload(
        _doc(
            [
                {"source_tag": "t", "target_metric": "temp_c"},
                {
                    "source_tag": "s",
                    "target_metric": "state",
                    "value_map": {"0": "IDLE", "1": "RUNNING", "2": "FAULT"},
                },
            ]
        )
    )
    env = normalize_raw_sample(conns[0], {"t": 20.0, "s": raw})
    assert env["state"] == expected
    assert "state" not in env["metrics"]
    assert env["level"] == ("ERROR" if expected == "FAULT" else "INFO")


def test_state_tag_with_ranges_and_text_values() -> None:
    _, conns = parse_connections_payload(
        _doc(
            [
                {
                    "source_tag": "s",
                    "target_metric": "state",
                    "value_map": {
                        "0": "IDLE",
                        "1..9": "RUNNING",
                        "100..199": "FAULT",
                        "M": "maintenance",
                    },
                }
            ]
        )
    )
    conn = conns[0]
    assert normalize_raw_sample(conn, {"s": 7})["state"] == "RUNNING"
    assert normalize_raw_sample(conn, {"s": 150})["state"] == "FAULT"
    assert normalize_raw_sample(conn, {"s": "M"})["state"] == "MAINTENANCE"
    # A text value that is already a state name is accepted as is.
    assert normalize_raw_sample(conn, {"s": "degraded"})["state"] == "DEGRADED"

    errors: list[dict[str, str]] = []
    env = normalize_raw_sample(conn, {"s": 42}, value_errors=errors)
    assert "state" not in env
    assert errors and errors[0]["source_tag"] == "s"
    assert "no state mapped" in errors[0]["error"]


def test_state_tag_without_map_uses_the_documented_default() -> None:
    _, conns = parse_connections_payload(
        _doc([{"source_tag": "s", "target_metric": "state", "scale_factor": 10}])
    )
    conn = conns[0]
    # Scale factors never apply to state codes.
    assert [normalize_raw_sample(conn, {"s": v})["state"] for v in range(5)] == [
        "IDLE",
        "RUNNING",
        "FAULT",
        "DEGRADED",
        "MAINTENANCE",
    ]


def test_invalid_state_map_skips_the_connection() -> None:
    doc = _doc([{"source_tag": "s", "target_metric": "state", "value_map": {"1": "BROKEN"}}])
    doc["connections"].append({**doc["connections"][0], "id": "ok", "tag_bindings": []})
    _, conns = parse_connections_payload(doc)
    assert [c.id for c in conns] == ["ok"]


def test_value_map_must_be_an_object_of_strings() -> None:
    for bad in (["0", "IDLE"], {"0": 1}, {"1..x": "RUNNING"}):
        doc = _doc([{"source_tag": "s", "target_metric": "state", "value_map": bad}])
        with pytest.raises(ValueError):
            parse_connections_payload(doc)


def test_error_code_tag() -> None:
    _, conns = parse_connections_payload(
        _doc(
            [
                {"source_tag": "s", "target_metric": "state"},
                {"source_tag": "e", "target_metric": "error_code"},
            ]
        )
    )
    conn = conns[0]
    ok = normalize_raw_sample(conn, {"s": 1, "e": 0})
    assert ok["error_code"] is None
    assert ok["level"] == "INFO"
    alarm = normalize_raw_sample(conn, {"s": 1, "e": 1042.0})
    assert alarm["error_code"] == "1042"
    assert alarm["level"] == "WARN"
    text = normalize_raw_sample(conn, {"s": 2, "e": "  E-OVERTEMP " + "x" * 80})
    assert text["error_code"].startswith("E-OVERTEMP")
    assert len(text["error_code"]) == 64
    assert text["level"] == "ERROR"
    assert normalize_raw_sample(conn, {"s": 1, "e": ""})["error_code"] is None
    assert normalize_raw_sample(conn, {"s": 1, "e": False})["error_code"] is None


def test_error_code_tag_with_value_map() -> None:
    _, conns = parse_connections_payload(
        _doc(
            [
                {
                    "source_tag": "e",
                    "target_metric": "error_code",
                    "value_map": {"0": "", "17": "E_DOOR_OPEN", "20..29": "E_DRIVE"},
                }
            ]
        )
    )
    conn = conns[0]
    assert normalize_raw_sample(conn, {"e": 0})["error_code"] is None
    assert normalize_raw_sample(conn, {"e": 17})["error_code"] == "E_DOOR_OPEN"
    assert normalize_raw_sample(conn, {"e": 23})["error_code"] == "E_DRIVE"
    # Unmapped codes are still reported, as the raw value.
    assert normalize_raw_sample(conn, {"e": 99})["error_code"] == "99"


def test_explicit_state_argument_still_wins() -> None:
    env = normalize_raw_sample(_conn(), {"t": 1}, state="maintenance")
    assert env["state"] == "MAINTENANCE"


def test_envelope_is_strict_json() -> None:
    _, conns = parse_connections_payload(
        _doc(
            [
                {"source_tag": "s", "target_metric": "state"},
                {"source_tag": "t", "target_metric": "temp_c"},
            ]
        )
    )
    env = normalize_raw_sample(conns[0], {"s": 1, "t": 3.5})
    json.dumps(env, allow_nan=False)


# ---------------------------------------------------------------- F18 per-connection credentials


def test_connection_env_suffix() -> None:
    assert connection_env_suffix("conn-plc-line01") == "CONN_PLC_LINE01"
    assert connection_env_suffix("conn.gas line 02") == "CONN_GAS_LINE_02"
    assert connection_env_suffix("--a--") == "A"


def test_connection_env_override_and_fallback() -> None:
    env = {
        "EDGE_OPCUA_USERNAME": "global",
        "EDGE_OPCUA_USERNAME__CONN_A": " press-a ",
        "EDGE_OPCUA_USERNAME__CONN_EMPTY": "  ",
    }
    with mock.patch.dict(os.environ, env, clear=True):
        assert connection_env("EDGE_OPCUA_USERNAME", "conn-a") == "press-a"
        assert connection_env("EDGE_OPCUA_USERNAME", "conn-b") == "global"
        # An empty override is treated as unset.
        assert connection_env("EDGE_OPCUA_USERNAME", "conn-empty") == "global"
        assert connection_env("EDGE_OPCUA_USERNAME", None) == "global"
        assert connection_env("EDGE_OPCUA_PASSWORD", "conn-a") == ""


class _RecordingUaClient:
    def __init__(self) -> None:
        self.calls: list[tuple[str, str]] = []

    def set_user(self, user: str) -> None:
        self.calls.append(("user", user))

    def set_password(self, password: str) -> None:
        self.calls.append(("password", password))

    def set_security_string(self, value: str) -> None:
        self.calls.append(("security", value))


def test_opcua_credentials_per_connection(tmp_path: Any) -> None:
    pin_a = tmp_path / "server-a.der"
    pin_a.write_bytes(b"x")
    env = {
        "EDGE_OPCUA_USERNAME": "shared",
        "EDGE_OPCUA_PASSWORD": "shared-pw",
        "EDGE_OPCUA_USERNAME__CONN_A": "press-a",
        "EDGE_OPCUA_PASSWORD__CONN_A": "pw-a",
        "EDGE_OPCUA_CERT_PATH": "/certs/gw.der",
        "EDGE_OPCUA_KEY_PATH": "/certs/gw.pem",
        "EDGE_OPCUA_CERT_PATH__CONN_A": "/certs/a.der",
        "EDGE_OPCUA_KEY_PATH__CONN_A": "/certs/a.pem",
        "EDGE_OPCUA_SERVER_CERT_PATH__CONN_A": str(pin_a),
    }
    with mock.patch.dict(os.environ, env, clear=True):
        client = _RecordingUaClient()
        drivers._configure_opcua_auth(client, "username-password", "opc.tcp://a", "conn-a")
        assert client.calls == [("user", "press-a"), ("password", "pw-a")]

        client = _RecordingUaClient()
        drivers._configure_opcua_auth(client, "username-password", "opc.tcp://b", "conn-b")
        assert client.calls == [("user", "shared"), ("password", "shared-pw")]

        client = _RecordingUaClient()
        pinned = drivers._configure_opcua_auth(client, "x509-cert", "opc.tcp://a", "conn-a")
        assert pinned == str(pin_a)
        assert client.calls == [
            ("security", f"Basic256Sha256,SignAndEncrypt,/certs/a.der,/certs/a.pem,{pin_a}")
        ]

        # conn-b has no pin of its own and no global pin: refused (fail closed).
        with pytest.raises(ValueError, match="EDGE_OPCUA_SERVER_CERT_PATH"):
            drivers._configure_opcua_auth(
                _RecordingUaClient(), "x509-cert", "opc.tcp://b", "conn-b"
            )


def test_http_meter_token_per_connection() -> None:
    seen: list[str | None] = []

    class _Resp:
        def __enter__(self) -> _Resp:
            return self

        def __exit__(self, *_: Any) -> None:
            return None

        def read(self) -> bytes:
            return b'{"kw": 3.5}'

    def fake_urlopen(req: Any, timeout: float) -> _Resp:
        seen.append(req.get_header("Authorization"))
        return _Resp()

    env = {"EDGE_HTTP_METER_TOKEN": "global-token", "EDGE_HTTP_METER_TOKEN__METER_7": "token-7"}
    binding = TagBinding("kw", "power_kw")
    with (
        mock.patch.dict(os.environ, env, clear=True),
        mock.patch.object(drivers.safe_http, "safe_urlopen", fake_urlopen),
    ):
        args = ("10.0.0.7", 8443, "/m", "bearer-token", [binding])
        poll_http_rest_meter(*args, use_tls=True, connection_id="meter-7")
        poll_http_rest_meter(*args, use_tls=True, connection_id="meter-8")
    assert seen == ["Bearer token-7", "Bearer global-token"]


class _FakeMqtt:
    instances: list[_FakeMqtt] = []

    def __init__(self, *_: Any, **__: Any) -> None:
        self.credentials: tuple[str, str] | None = None
        self.ca: str | None = None
        _FakeMqtt.instances.append(self)

    def username_pw_set(self, user: str, password: str) -> None:
        self.credentials = (user, password)

    def tls_set(self, ca_certs: str | None = None, **_: Any) -> None:
        self.ca = ca_certs

    def connect_async(self, *_: Any, **__: Any) -> None:
        return None

    def loop_start(self) -> None:
        return None

    def loop_stop(self) -> None:
        return None

    def disconnect(self) -> None:
        return None


def test_mqtt_credentials_per_connection() -> None:
    _FakeMqtt.instances = []
    client_mod = types.ModuleType("paho.mqtt.client")
    client_mod.Client = _FakeMqtt  # type: ignore[attr-defined]
    client_mod.CallbackAPIVersion = types.SimpleNamespace(VERSION2=2)  # type: ignore[attr-defined]
    paho = types.ModuleType("paho")
    paho_mqtt = types.ModuleType("paho.mqtt")
    paho_mqtt.client = client_mod  # type: ignore[attr-defined]
    paho.mqtt = paho_mqtt  # type: ignore[attr-defined]
    env = {
        "EDGE_MQTT_USERNAME": "shared",
        "EDGE_MQTT_PASSWORD": "shared-pw",
        "EDGE_MQTT_USERNAME__BROKER_A": "line-a",
        "EDGE_MQTT_PASSWORD__BROKER_A": "pw-a",
        "EDGE_MQTT_CA_CERT__BROKER_A": "/certs/ca-a.pem",
    }
    mods = {"paho": paho, "paho.mqtt": paho_mqtt, "paho.mqtt.client": client_mod}
    with mock.patch.dict(sys.modules, mods), mock.patch.dict(os.environ, env, clear=True):
        buf = MqttSubscriptionBuffer()
        common = {"protocol": "mqtt-sparkplug", "port": 8883, "auth_mode": "username-password"}
        buf.ensure_started(_conn(id="broker-a", **common))
        buf.ensure_started(_conn(id="broker-b", **common))
    a, b = _FakeMqtt.instances
    assert a.credentials == ("line-a", "pw-a")
    assert a.ca == "/certs/ca-a.pem"
    assert b.credentials == ("shared", "shared-pw")
    assert b.ca is None


# ---------------------------------------------------------------- F16 sync interval precedence


def _collector(tmp_path: Any, **kw: Any) -> Any:
    from edge_gateway.collector import EdgeCollector, HttpBatchSink, SpoolStore

    sink = HttpBatchSink("https://ingest.example/api/v1/ingest/batch", token="t")
    return EdgeCollector([], SpoolStore(tmp_path / "s.db", max_mb=64), sink, **kw)


def test_pinned_sync_interval_wins_over_the_console(tmp_path: Any) -> None:
    col = _collector(tmp_path, sync_interval_sec=120, sync_interval_pinned=True)
    col.apply_console_settings({"sync_interval_sec": 30})
    assert col.sync_interval_sec == 120.0
    assert "pinned" in col.settings_warnings["sync_interval_sec"]
    # Same value as the pin: nothing to report.
    col.apply_console_settings({"sync_interval_sec": 120})
    assert "sync_interval_sec" not in col.settings_warnings


def test_unpinned_sync_interval_follows_the_console_and_absence_keeps_it(tmp_path: Any) -> None:
    col = _collector(tmp_path, sync_interval_sec=30)
    col.apply_console_settings({"spool_max_mb": 64})
    assert col.sync_interval_sec == 30.0
    col.apply_console_settings({"sync_interval_sec": 15})
    assert col.sync_interval_sec == 15.0
    assert col.settings_warnings == {}


@pytest.mark.parametrize(
    ("argv", "env", "expected"),
    [
        ([], {}, (30.0, False)),
        ([], {"EDGE_CONFIG_SYNC_SEC": "90"}, (90.0, True)),
        ([], {"EDGE_CONFIG_SYNC_SEC": " "}, (30.0, False)),
        (["--config-sync-sec", "12"], {"EDGE_CONFIG_SYNC_SEC": "90"}, (12.0, True)),
    ],
)
def test_sync_interval_pin_detection(argv: list[str], env: dict[str, str], expected: Any) -> None:
    from edge_gateway.collector import resolve_sync_interval

    with mock.patch.dict(os.environ, env, clear=True):
        cli = float(argv[1]) if argv else None
        assert resolve_sync_interval(cli) == expected


def test_example_connection_file_parses_with_state_bindings() -> None:
    from pathlib import Path

    from edge_gateway.collector import load_connections_config

    example = (
        Path(__file__).resolve().parents[1] / "deploy" / "on-premise" / "connections.example.json"
    )
    _, conns = load_connections_config(example)
    plc = next(c for c in conns if c.id == "conn-plc-line01")
    env = normalize_raw_sample(
        plc,
        {b.source_tag: 2 for b in plc.tag_bindings if b.target_metric in ("state", "error_code")},
    )
    assert env["state"] == "FAULT"
    assert env["error_code"] == "2"


# ---------------------------------------------------------------- F20 a dead device backs off


def test_f20_dead_device_backs_off_and_does_not_slow_the_others(tmp_path: Any) -> None:
    """A device that does not answer is retried with a growing delay, up to one minute.

    Found in the 1.3.1 contingency run: three devices that did not answer cost their timeout
    at every poll, and two healthy machines polled every 2 s were read every 5 s instead.
    """
    from edge_gateway import collector as col

    clock = {"now": 1000.0}
    calls: dict[str, int] = {"dead": 0, "ok": 0}

    def fake_poll(conn: Any, timeout_sec: float = 2.5) -> dict[str, Any]:
        calls[conn.id] += 1
        if conn.id == "dead":
            raise TimeoutError()  # an empty message, as asyncua raises it
        return {"t": 20.0}

    dead = _conn(id="dead", poll_interval_sec=2)
    ok = _conn(id="ok", poll_interval_sec=2)
    collector = _collector(tmp_path)
    collector.connections = [dead, ok]
    with (
        mock.patch.object(col, "poll_connection", fake_poll),
        mock.patch.object(col.time, "monotonic", lambda: clock["now"]),
        mock.patch.object(collector, "sync_config_if_due", lambda force=False: False),
        mock.patch.object(
            collector,
            "flush_spool",
            lambda: {
                "flushed": 0,
                "failed_batches": 0,
                "dead_lettered": 0,
                "server_quarantined": 0,
                "server_deduplicated": 0,
                "remaining_spool": 0,
            },
        ),
    ):
        errors = []
        for _ in range(60):  # two minutes, one cycle every 2 s
            out = collector.run_once()
            errors.extend(out["poll_errors"])
            clock["now"] += 2.0

    assert calls["ok"] == 60  # never delayed by the dead device
    # Attempts at 0, 2, 6, 14, 30 and 62 s: 6 in two minutes instead of 60.
    assert calls["dead"] == 6
    assert errors[0]["error"] == "TimeoutError"
    assert [e["retry_in_sec"] for e in errors[:6]] == ["2", "4", "8", "16", "32", "60"]
    assert col.poll_retry_delay_sec(5, 1) == 5
    assert col.poll_retry_delay_sec(5, 50) == 60


# ---------------------------------------------------------------- F21 gateway clock offset


def test_f21_gateway_clock_offset_is_measured_and_reported(tmp_path: Any, capsys: Any) -> None:
    """A gateway clock far from the server clock is reported, at most every 10 minutes.

    Found in the 1.3.1 contingency run: a gateway that restarted at 2000-01-01 sent readings
    that landed, accepted, in windows of that year. The server now quarantines them as too old;
    the gateway says why.
    """
    from datetime import UTC, datetime

    from edge_gateway import collector as col

    server = "Wed, 16 Dec 2026 10:00:00 GMT"
    assert (
        col.clock_offset_from_date_header(server, now=datetime(2026, 12, 16, 10, 0, 30, tzinfo=UTC))
        == 30
    )
    assert (
        col.clock_offset_from_date_header(server, now=datetime(2000, 1, 1, tzinfo=UTC))
        < -26 * 365 * 86400
    )
    assert col.clock_offset_from_date_header(None) is None
    assert col.clock_offset_from_date_header("not a date") is None

    collector = _collector(tmp_path)
    clock = {"now": 1000.0}
    with mock.patch.object(col.time, "monotonic", lambda: clock["now"]):
        collector._warn_clock_offset(-900_000_000.0)
        collector._warn_clock_offset(-900_000_000.0)  # within 10 minutes: not repeated
        clock["now"] += 601
        collector._warn_clock_offset(-900_000_000.0)
        collector._warn_clock_offset(30.0)  # a small offset is not reported
    warnings = [line for line in capsys.readouterr().out.splitlines() if "Gateway clock" in line]
    assert len(warnings) == 2
    assert "behind the server clock" in warnings[0]


# ---------------------------------------------------------------- F22 gateway id


def test_f22_gateway_id_is_stable_and_sent_with_every_batch(tmp_path: Any, capsys: Any) -> None:
    """Each gateway names itself, so the server can refuse the copies of a second gateway.

    Found in the 1.3.1 contingency run: two gateways with the same token and configuration
    delivered every reading twice (290 samples in a window that expects 145, data quality 1.0).
    """
    from edge_gateway import collector as col_mod
    from edge_gateway.collector import HttpBatchSink, load_gateway_id

    spool_db = tmp_path / "spool" / "spool.db"
    first = load_gateway_id(spool_db)
    assert first is not None and first.startswith("gw-") and len(first) == 35
    # Same spool folder (a restart): same id. Another spool folder (another gateway): another id.
    assert load_gateway_id(spool_db) == first
    assert load_gateway_id(tmp_path / "other" / "spool.db") != first
    # EDGE_GATEWAY_ID wins when valid; an invalid one is reported and no id is sent.
    assert load_gateway_id(spool_db, "line-2.gateway:01") == "line-2.gateway:01"
    assert load_gateway_id(spool_db, "bad id") is None
    assert "EDGE_GATEWAY_ID ignored" in capsys.readouterr().out

    sent: list[dict[str, str]] = []

    class _Resp:
        headers: dict[str, str] = {}

        def __enter__(self) -> Any:
            return self

        def __exit__(self, *exc: Any) -> None:
            return None

        def read(self) -> bytes:
            return b'{"accepted": 0, "quarantined": 1, "duplicateGateway": 1}'

    def fake_urlopen(req: Any, timeout: float) -> Any:
        sent.append({k.lower(): v for k, v in req.header_items()})
        return _Resp()

    with mock.patch.object(col_mod.safe_http, "safe_urlopen", fake_urlopen):
        HttpBatchSink("https://ingest.example/api/v1/ingest/batch", gateway_id=first).push_batch([])
        HttpBatchSink("https://ingest.example/api/v1/ingest/batch").push_batch([])
    assert sent[0]["x-plclake-gateway-id"] == first
    assert "x-plclake-gateway-id" not in sent[1]

    # The refused gateway says why, once per 10 minutes.
    col = _collector(tmp_path)
    col._warn_duplicate_gateway(3)
    col._warn_duplicate_gateway(2)
    out = capsys.readouterr().out
    assert out.count("Another edge gateway is delivering the same machines") == 1
    assert col.duplicate_gateway_total == 5


# ---------------------------------------------------------------- F23 spool connections


@pytest.mark.skipif(not os.path.isdir("/proc/self/fd"), reason="needs /proc (Linux)")
def test_f23_spool_operations_do_not_leave_connections_open(tmp_path: Any) -> None:
    """Every spool operation closes its SQLite connection.

    Found in the 1.3.1 long-running test: after one minute a gateway with two devices held more
    than 200 file descriptors on its spool, because ``with sqlite3.connect(...)`` does not close.
    """
    import gc

    from edge_gateway.collector import SpoolStore

    spool = SpoolStore(tmp_path / "s.db", max_mb=64)

    def spool_fds() -> int:
        count = 0
        for fd in os.listdir("/proc/self/fd"):
            try:
                target = os.readlink(f"/proc/self/fd/{fd}")
            except OSError:
                continue
            count += target.startswith(str(tmp_path))
        return count

    # The collector keeps references alive between garbage collections; with the collector
    # switched off, any connection left open stays open and is counted.
    gc.disable()
    try:
        for n in range(40):
            spool.enqueue([{"event_id": f"e{n}", "machine_id": "M-01"}])
            spool.count()
            spool.live_bytes()
        assert spool_fds() == 0
    finally:
        gc.enable()


# ---------------------------------------------------------------- F24 stable batch id


def test_f24_a_batch_keeps_its_id_and_readings_until_it_is_acknowledged(tmp_path: Any) -> None:
    """A resend carries the same id and the same readings, also after a gateway restart.

    Found in the 1.3.1 long-running test: after a hard stop of the server, a batch that was
    stored but not acknowledged was sent again and counted twice. The server now recognises the
    batch by its id, which therefore must not change between attempts.
    """
    from edge_gateway.collector import SpoolStore

    def ev(n: int) -> dict[str, Any]:
        return {"event_id": f"e{n}", "machine_id": "M-01"}

    db = tmp_path / "s.db"
    spool = SpoolStore(db, max_mb=64)
    spool.enqueue([ev(1), ev(2)])
    first_id, first = spool.claim_batch(200)
    assert first_id is not None and [e["event_id"] for _, e in first] == ["e1", "e2"]

    # The push fails; meanwhile new readings arrive and the gateway restarts.
    spool.enqueue([ev(3), ev(4)])
    restarted = SpoolStore(db, max_mb=64)
    again_id, again = restarted.claim_batch(200)
    assert again_id == first_id
    assert [e["event_id"] for _, e in again] == ["e1", "e2"]

    # Acknowledged: the next batch holds the new readings and has a new id.
    restarted.ack_seqs([seq for seq, _ in again])
    next_id, nxt = restarted.claim_batch(200)
    assert next_id not in (None, first_id)
    assert [e["event_id"] for _, e in nxt] == ["e3", "e4"]

    # Refused as a whole (HTTP 413 or 400): released, then split into smaller batches.
    restarted.release_batch()
    half_id, half = restarted.claim_batch(1)
    assert half_id not in (None, next_id) and [e["event_id"] for _, e in half] == ["e3"]
    # Parked in the dead letters: the following batch is a new one.
    restarted.dead_letter([seq for seq, _ in half], "HTTP 400")
    last_id, last = restarted.claim_batch(200)
    assert last_id != half_id and [e["event_id"] for _, e in last] == ["e4"]
