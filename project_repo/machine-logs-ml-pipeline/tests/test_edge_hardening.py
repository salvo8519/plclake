"""Regression tests for the edge gateway reliability/security findings (E1-E13)."""

from __future__ import annotations

import http.client
import http.server
import json
import math
import os
import signal
import sqlite3
import sys
import tempfile
import threading
import time
import types
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any
from unittest import mock

import pytest
from edge_gateway import collector as collector_mod
from edge_gateway.collector import (
    ConnectionSpec,
    EdgeCollector,
    EdgeConfigSyncClient,
    HttpBatchSink,
    LocalSegmentSink,
    SpoolStore,
    TagBinding,
    install_stop_signal_handlers,
    load_startup_config,
    normalize_raw_sample,
    parse_connections_payload,
    run_forever,
)
from edge_gateway.drivers import MqttSubscriptionBuffer, extract_unit_id, poll_opcua
from edge_gateway.safe_http import CredentialSafeRedirectHandler


def _conn(**overrides: Any) -> ConnectionSpec:
    base: dict[str, Any] = {
        "id": "c1",
        "name": "n",
        "machine_id": "M-1",
        "line_id": "line-01",
        "machine_type": "plc-controller",
        "protocol": "http-rest-meter",
        "host": "127.0.0.1",
        "port": 1,
        "endpoint_or_topic": "/",
        "tag_bindings": [
            TagBinding("a", "metric_a"),
            TagBinding("b", "metric_b"),
            TagBinding("c", "metric_c"),
        ],
    }
    base.update(overrides)
    return ConnectionSpec(**base)


class _ListSink:
    def __init__(self, delay_sec: float = 0.0, fail_with: BaseException | None = None) -> None:
        self.accepted: list[str] = []
        self.calls = 0
        self.delay_sec = delay_sec
        self.fail_with = fail_with

    def push_batch(self, events: list[dict[str, Any]]) -> dict[str, Any]:
        self.calls += 1
        if self.fail_with is not None:
            raise self.fail_with
        if self.delay_sec:
            time.sleep(self.delay_sec)
        # Same contract as the real sink: the body must be strict JSON.
        json.dumps({"events": events}, allow_nan=False)
        self.accepted.extend(str(ev["event_id"]) for ev in events)
        return {"accepted": len(events)}


class _PoisonSink(_ListSink):
    def __init__(self, poison: str) -> None:
        super().__init__()
        self.poison = poison

    def push_batch(self, events: list[dict[str, Any]]) -> dict[str, Any]:
        if any(ev["event_id"] == self.poison for ev in events):
            raise urllib.error.HTTPError("http://ingest", 400, "Bad Request", {}, None)  # type: ignore[arg-type]
        return super().push_batch(events)


def _drain(spool: SpoolStore) -> None:
    while batch := spool.peek_batch(1000):
        spool.ack_seqs([seq for seq, _ in batch])


# ---------------------------------------------------------------- E1 spool size accounting


def test_e1_spool_keeps_its_capacity_after_a_full_outage_and_drain(capsys: Any) -> None:
    payload = "x" * 2000
    with tempfile.TemporaryDirectory() as tmp:
        spool = SpoolStore(Path(tmp) / "spool.db", max_mb=16)
        n = 0
        for _ in range(20):  # ~40 MB offered to a 16 MB spool
            spool.enqueue([{"event_id": f"a-{n + i}", "p": payload} for i in range(500)])
            n += 500
        assert spool.evicted_total > 0
        # Eviction trims only the excess: live data stays under the cap but close to it.
        assert 0.8 * spool.max_bytes <= spool.live_bytes() <= spool.max_bytes
        full_count = spool.count()
        assert full_count > 3000
        assert "evict" in capsys.readouterr().out.lower()

        _drain(spool)
        evicted_before = spool.evicted_total
        # Second, shorter outage: 2,000 events (~4 MB) fit easily in the cap.
        for k in range(200):
            spool.enqueue([{"event_id": f"b-{k}-{i}", "p": payload} for i in range(10)])
        assert spool.count() == 2000
        assert spool.evicted_total == evicted_before


# ---------------------------------------------------------------- E2 non-finite values


def test_e2_normalize_drops_only_the_bad_values() -> None:
    errors: list[dict[str, str]] = []
    env = normalize_raw_sample(
        _conn(), {"a": float("nan"), "b": "inf", "c": 3.5}, value_errors=errors
    )
    assert env["metrics"] == {"metric_c": 3.5}
    assert {e["source_tag"] for e in errors} == {"a", "b"}


def test_e2_spool_never_stores_nan_and_legacy_nan_rows_are_isolated() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db = Path(tmp) / "spool.db"
        spool = SpoolStore(db, max_mb=16)
        assert spool.enqueue([{"event_id": "bad", "v": float("nan")}, {"event_id": "ok"}]) == 1
        assert spool.rejected_total == 1
        # A row written by an older gateway version, with a NaN token in the stored JSON.
        with sqlite3.connect(db) as con:
            con.execute(
                "INSERT INTO spooled_events (event_id, payload_json, created_at) VALUES (?, ?, ?)",
                ("legacy", '{"event_id":"legacy","metrics":{"t":NaN}}', "x"),
            )
        spool.enqueue([{"event_id": f"e{i}"} for i in range(3)])
        sink = _ListSink()
        stats = EdgeCollector([], spool, sink).flush_spool()  # type: ignore[arg-type]
        assert stats["dead_lettered"] == 1
        assert sorted(sink.accepted) == ["e0", "e1", "e2", "ok"]


def test_e2_http_400_bisects_the_batch_and_parks_only_the_poison_event() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        spool = SpoolStore(Path(tmp) / "spool.db", max_mb=16)
        spool.enqueue([{"event_id": f"e{i}"} for i in range(8)])
        sink = _PoisonSink("e5")
        stats = EdgeCollector([], spool, sink, batch_size=8).flush_spool()  # type: ignore[arg-type]
        assert stats["dead_lettered"] == 1
        assert stats["flushed"] == 7
        assert spool.dead_letter_count() == 1


def test_e2_http_sink_refuses_to_emit_nan() -> None:
    sink = HttpBatchSink("http://127.0.0.1:9/api/v1/ingest/batch")
    with pytest.raises(ValueError):
        sink.push_batch([{"event_id": "x", "metrics": {"t": float("inf")}}])


# ---------------------------------------------------------------- E3 config cache poisoning


def _serve_json(payloads: list[Any]) -> tuple[http.server.ThreadingHTTPServer, str]:
    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            body = json.dumps(payloads[0]).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args: object) -> None:
            return

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}/api/v1/edge/config"


_GOOD_ITEM = {"id": "ok", "machine_id": "M-1", "host": "10.0.0.1", "port": 502}


def test_e3_bad_items_are_skipped_and_bad_payload_keeps_last_good_config() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        cache = Path(tmp) / "cache.json"
        payloads: list[Any] = [
            {"config_hash": "h1", "connections": [_GOOD_ITEM, {"id": "nohost", "machine_id": "X"}]}
        ]
        srv, url = _serve_json(payloads)
        try:
            col = EdgeCollector(
                [],
                SpoolStore(Path(tmp) / "s.db", max_mb=16),
                _ListSink(),  # type: ignore[arg-type]
                config_sync=EdgeConfigSyncClient(url, cache_path=cache),
            )
            assert col.sync_config_if_due(force=True) is True
            assert [c.id for c in col.connections] == ["ok"]
            good_cache = cache.read_text(encoding="utf-8")

            payloads[0] = [1, 2, 3]  # not an object at all
            assert col.sync_config_if_due(force=True) is False
            payloads[0] = {"config_hash": "h3", "connections": "nope"}
            assert col.sync_config_if_due(force=True) is False
            assert [c.id for c in col.connections] == ["ok"]
            assert cache.read_text(encoding="utf-8") == good_cache
        finally:
            srv.shutdown()
            srv.server_close()


def test_e3_poisoned_cache_falls_back_to_operator_config() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        cache = Path(tmp) / "cache.json"
        cfg = Path(tmp) / "connections.json"
        cache.write_text("[null]", encoding="utf-8")
        cfg.write_text(json.dumps({"connections": [_GOOD_ITEM]}), encoding="utf-8")
        _meta, conns = load_startup_config(cfg, cache, use_cache=True)
        assert [c.id for c in conns] == ["ok"]
        # Without config sync the operator-edited file always wins over a stale cache.
        cache.write_text(json.dumps({"connections": []}), encoding="utf-8")
        _meta, conns = load_startup_config(cfg, cache, use_cache=False)
        assert [c.id for c in conns] == ["ok"]


# ---------------------------------------------------------------- E4 / E10 OPC UA


class _FakeUaClient:
    instances: list[_FakeUaClient] = []
    fail_connect = True

    def __init__(self, url: str, timeout: float) -> None:
        self.url = url
        self.connected = False
        self.disconnected = False
        self.security: str | None = None
        _FakeUaClient.instances.append(self)

    def set_user(self, user: str) -> None: ...
    def set_password(self, pwd: str) -> None: ...

    def set_security_string(self, s: str) -> None:
        self.security = s

    def connect(self) -> None:
        if _FakeUaClient.fail_connect:
            raise ConnectionRefusedError("offline")
        self.connected = True

    def disconnect(self) -> None:
        self.disconnected = True


@pytest.fixture
def fake_ua() -> Any:
    _FakeUaClient.instances = []
    _FakeUaClient.fail_connect = True
    with mock.patch("asyncua.sync.Client", _FakeUaClient):
        yield _FakeUaClient


def test_e4_failed_opcua_connect_releases_the_client(fake_ua: Any) -> None:
    with pytest.raises(ConnectionRefusedError):
        poll_opcua("10.0.0.9", 4840, "/", "anonymous", [])
    assert fake_ua.instances[0].disconnected is True


def test_e10_opcua_auth_fails_closed_when_credentials_are_missing(fake_ua: Any) -> None:
    env = {k: v for k, v in os.environ.items() if not k.startswith("EDGE_OPCUA_")}
    with mock.patch.dict(os.environ, env, clear=True):
        for mode in ("username-password", "x509-cert", "bearer-token"):
            with pytest.raises(ValueError, match="OPC UA"):
                poll_opcua("10.0.0.9", 4840, "/", mode, [])
    assert all(not c.connected for c in fake_ua.instances)
    assert all(c.disconnected for c in fake_ua.instances)


# ---------------------------------------------------------------- E5 http.client exceptions


def test_e5_flush_survives_http_client_protocol_errors() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        spool = SpoolStore(Path(tmp) / "s.db", max_mb=16)
        spool.enqueue([{"event_id": "e1"}])
        for exc in (http.client.IncompleteRead(b"abc", 10), http.client.BadStatusLine("x")):
            sink = _ListSink(fail_with=exc)
            stats = EdgeCollector([], spool, sink).flush_spool()  # type: ignore[arg-type]
            assert stats["failed_batches"] == 1
            assert spool.count() == 1


def test_e5_config_sync_survives_http_client_protocol_errors() -> None:
    sync = mock.MagicMock()
    sync.fetch_if_changed.side_effect = http.client.BadStatusLine("garbage")
    col = EdgeCollector([], mock.MagicMock(), _ListSink(), config_sync=sync)  # type: ignore[arg-type]
    assert col.sync_config_if_due(force=True) is False


# ---------------------------------------------------------------- E6 redirects


def test_e6_authorization_is_not_forwarded_to_another_origin() -> None:
    seen: list[str] = []

    class Target(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            seen.append(self.headers.get("Authorization", ""))
            body = json.dumps({"config_hash": "h", "connections": []}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args: object) -> None:
            return

    target = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Target)
    target_url = f"http://127.0.0.1:{target.server_address[1]}/elsewhere"

    class Redirect(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            self.send_response(302)
            self.send_header("Location", target_url)
            self.send_header("Content-Length", "0")
            self.end_headers()

        def log_message(self, format: str, *args: object) -> None:
            return

    redirect = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Redirect)
    for srv in (target, redirect):
        threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        sync = EdgeConfigSyncClient(
            f"http://127.0.0.1:{redirect.server_address[1]}/cfg", token="SECRET-EDGE-TOKEN"
        )
        sync.fetch_if_changed()
        assert seen == [""]
    finally:
        for srv in (target, redirect):
            srv.shutdown()
            srv.server_close()


def test_e6_https_to_http_redirect_is_refused_for_token_bearing_requests() -> None:
    handler = CredentialSafeRedirectHandler()
    req = urllib.request.Request("https://ingest.local/api", headers={"Authorization": "Bearer t"})
    with pytest.raises(urllib.error.HTTPError):
        handler.redirect_request(req, None, 302, "Found", {}, "http://ingest.local/api")
    # Same origin keeps the credential.
    same = handler.redirect_request(req, None, 302, "Found", {}, "https://ingest.local/v2")
    assert same is not None and same.get_header("Authorization") == "Bearer t"


# ---------------------------------------------------------------- E7 bounded drain


def test_e7_flush_is_time_bounded_so_polling_continues() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        spool = SpoolStore(Path(tmp) / "s.db", max_mb=16)
        spool.enqueue([{"event_id": f"e{i}"} for i in range(50)])
        sink = _ListSink(delay_sec=0.05)
        col = EdgeCollector([], spool, sink, batch_size=5, max_flush_sec=0.12)  # type: ignore[arg-type]
        stats = col.flush_spool()
        assert 1 <= sink.calls < 10
        assert stats["remaining_spool"] > 0


# ---------------------------------------------------------------- E8 MQTT hot reload / drops


class _FakeMqttClient:
    instances: list[_FakeMqttClient] = []
    tls_error: Exception | None = None

    def __init__(self, *_a: Any, **_k: Any) -> None:
        self.host: str | None = None
        self.stopped = False
        self.on_message: Any = None
        self.on_connect: Any = None
        _FakeMqttClient.instances.append(self)

    def username_pw_set(self, *_a: Any) -> None: ...

    def tls_set(self, **_k: Any) -> None:
        if _FakeMqttClient.tls_error is not None:
            raise _FakeMqttClient.tls_error

    def connect_async(self, host: str, port: int, keepalive: int) -> None:
        self.host = host

    def loop_start(self) -> None: ...

    def loop_stop(self) -> None:
        self.stopped = True

    def disconnect(self) -> None:
        self.stopped = True


@pytest.fixture
def fake_paho() -> Any:
    _FakeMqttClient.instances = []
    _FakeMqttClient.tls_error = None
    client_mod = types.ModuleType("paho.mqtt.client")
    client_mod.Client = _FakeMqttClient  # type: ignore[attr-defined]
    client_mod.CallbackAPIVersion = types.SimpleNamespace(VERSION2=2)  # type: ignore[attr-defined]
    paho = types.ModuleType("paho")
    paho_mqtt = types.ModuleType("paho.mqtt")
    paho_mqtt.client = client_mod  # type: ignore[attr-defined]
    paho.mqtt = paho_mqtt  # type: ignore[attr-defined]
    mods = {"paho": paho, "paho.mqtt": paho_mqtt, "paho.mqtt.client": client_mod}
    with mock.patch.dict(sys.modules, mods):
        yield _FakeMqttClient


def _mqtt_conn(**kw: Any) -> ConnectionSpec:
    return _conn(**{"protocol": "mqtt-sparkplug", "host": "10.0.0.5", "port": 1883, **kw})


def test_e8_mqtt_client_restarts_on_change_and_stops_when_removed(fake_paho: Any) -> None:
    buf = MqttSubscriptionBuffer()
    buf.ensure_started(_mqtt_conn())
    buf.ensure_started(_mqtt_conn())  # unchanged: no new client
    assert len(fake_paho.instances) == 1
    buf.ensure_started(_mqtt_conn(host="10.0.0.6"))
    old, new = fake_paho.instances
    assert old.stopped and not new.stopped and new.host == "10.0.0.6"
    buf.retain_only(set())
    assert new.stopped


def test_e8_mqtt_setup_failure_is_reported_and_retried(fake_paho: Any) -> None:
    buf = MqttSubscriptionBuffer()
    fake_paho.tls_error = FileNotFoundError("ca.pem")
    with pytest.raises(RuntimeError, match="MQTT"):
        buf.ensure_started(_mqtt_conn(port=8883))
    fake_paho.tls_error = None
    buf.ensure_started(_mqtt_conn(port=8883))
    assert fake_paho.instances[-1].host == "10.0.0.5"


def test_e8_undecodable_mqtt_payloads_are_counted_and_logged(fake_paho: Any, capsys: Any) -> None:
    buf = MqttSubscriptionBuffer()
    buf.ensure_started(_mqtt_conn(endpoint_or_topic="spBv1.0/plant/DDATA/node/dev"))
    on_message = fake_paho.instances[0].on_message
    msg = types.SimpleNamespace(topic="spBv1.0/plant/DDATA/node/dev", payload=b"\x08\x96\x01\xff")
    on_message(None, None, msg)
    on_message(None, None, msg)
    assert buf.dropped_counts() == {"c1": 2}
    assert "sparkplug" in capsys.readouterr().out.lower()


def test_e8_mqtt_binding_edits_apply_without_a_new_session(fake_paho: Any) -> None:
    buf = MqttSubscriptionBuffer()
    buf.ensure_started(_mqtt_conn(tag_bindings=[TagBinding("a", "metric_a")]))
    buf.ensure_started(_mqtt_conn(tag_bindings=[TagBinding("z", "metric_z")]))
    assert len(fake_paho.instances) == 1  # same broker and topic: the session is kept
    msg = types.SimpleNamespace(topic="t", payload=b'{"a": 1, "z": 2}', retain=False)
    fake_paho.instances[0].on_message(None, None, msg)
    readings = buf.pop_latest("c1")
    assert readings.get("z") == 2 and "a" not in readings


def test_e8_mqtt_broker_refusal_is_reported_by_the_poll(fake_paho: Any) -> None:
    buf = MqttSubscriptionBuffer()
    buf.ensure_started(_mqtt_conn())
    client = fake_paho.instances[0]
    client.on_connect(client, None, None, "Not authorized", None)
    with pytest.raises(RuntimeError, match="refused the connection: Not authorized"):
        buf.ensure_started(_mqtt_conn())
    client.subscribe = lambda _topic: None
    client.on_connect(client, None, None, 0, None)
    buf.ensure_started(_mqtt_conn())


def test_e8_retained_message_sent_again_after_reconnect_is_not_collected_twice(
    fake_paho: Any,
) -> None:
    buf = MqttSubscriptionBuffer()
    buf.ensure_started(_mqtt_conn(tag_bindings=[TagBinding("a", "metric_a")]))
    client = fake_paho.instances[0]
    retained = types.SimpleNamespace(
        topic="t", payload=b'{"a": 1, "timestamp": "2026-11-30T10:00:00Z"}', retain=True
    )
    client.on_message(None, None, retained)
    assert buf.pop_latest("c1").get("a") == 1
    client.on_message(None, None, retained)  # broker resends it after a reconnection
    assert buf.pop_latest("c1") == {}
    newer = types.SimpleNamespace(
        topic="t", payload=b'{"a": 2, "timestamp": "2026-11-30T10:05:00Z"}', retain=True
    )
    client.on_message(None, None, newer)
    assert buf.pop_latest("c1").get("a") == 2


def test_e8_missing_paho_is_an_explicit_error() -> None:
    with mock.patch.dict(sys.modules, {"paho": None, "paho.mqtt": None, "paho.mqtt.client": None}):
        with pytest.raises(RuntimeError, match="paho-mqtt"):
            MqttSubscriptionBuffer().ensure_started(_mqtt_conn())


# ---------------------------------------------------------------- E9 Modbus unit id


def test_e9_modbus_unit_id_accepts_0_to_255_and_rejects_the_rest() -> None:
    assert extract_unit_id("unit=255") == 255
    assert extract_unit_id("unit=0") == 0
    assert extract_unit_id("slave/7") == 7
    assert extract_unit_id("unitid=3") == 3
    assert extract_unit_id("unit_id: 4;hr=1") == 4
    assert extract_unit_id("") == 1
    for bad in ("unit=300", "unit=abc", "slave=-1", "unit="):
        with pytest.raises(ValueError, match="unit"):
            extract_unit_id(bad)


def test_e9_bad_unit_id_is_rejected_at_config_load() -> None:
    item = {**_GOOD_ITEM, "protocol": "modbus-tcp", "endpoint_or_topic": "unit=300"}
    _raw, conns = parse_connections_payload({"connections": [item, {**_GOOD_ITEM, "id": "ok2"}]})
    assert [c.id for c in conns] == ["ok2"]


# ---------------------------------------------------------------- E11 per-tag / intervals


def test_e11_non_numeric_tag_keeps_the_rest_of_the_sample() -> None:
    errors: list[dict[str, str]] = []
    env = normalize_raw_sample(
        _conn(), {"a": "N/A", "b": [1, 2], "c": 10**400}, value_errors=errors
    )
    assert env["metrics"] == {}
    assert len(errors) == 3
    env = normalize_raw_sample(_conn(), {"a": "N/A", "b": "2.5", "c": True})
    assert env["metrics"] == {"metric_b": 2.5, "metric_c": 1.0}


def test_e11_connections_are_polled_on_their_own_interval() -> None:
    fast = _conn(id="fast", poll_interval_sec=0.0)
    slow = _conn(id="slow", poll_interval_sec=30.0)
    with tempfile.TemporaryDirectory() as tmp:
        col = EdgeCollector(
            [fast, slow],
            SpoolStore(Path(tmp) / "s.db", max_mb=16),
            _ListSink(),  # type: ignore[arg-type]
        )
        with mock.patch.object(collector_mod, "poll_connection", return_value={"a": 1}) as poll:
            col.run_once()
            col.run_once()
        assert [c.args[0].id for c in poll.call_args_list] == ["fast", "slow", "fast"]
        assert col.seconds_until_next_poll() == 0.0
        col.connections = [slow]
        assert 29.0 < col.seconds_until_next_poll() <= 30.0


# ---------------------------------------------------------------- E12 event id


def test_e12_event_id_carries_a_full_uuid() -> None:
    event_id = normalize_raw_sample(_conn(), {"a": 1})["event_id"]
    assert len(event_id.rsplit("-", 1)[1]) == 32
    assert len(event_id) <= 128


# ---------------------------------------------------------------- E13 durability / shutdown


def test_e13_spool_uses_synchronous_full() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        spool = SpoolStore(Path(tmp) / "s.db", max_mb=16)
        con = spool._connect()
        try:
            assert con.execute("PRAGMA synchronous;").fetchone()[0] == 2
        finally:
            con.close()


def test_e13_sigterm_stops_the_loop_gracefully() -> None:
    stop = threading.Event()
    previous = install_stop_signal_handlers(stop)
    try:
        os.kill(os.getpid(), signal.SIGTERM)
        assert stop.wait(2.0)
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)

    col = mock.MagicMock()
    col.run_once.return_value = {}
    col.seconds_until_next_poll.return_value = 60.0
    started = time.monotonic()
    run_forever(col, interval_sec=60.0, stop_event=stop)
    assert time.monotonic() - started < 1.0
    assert col.run_once.call_count <= 1


def test_e13_loop_survives_unexpected_cycle_errors() -> None:
    stop = threading.Event()
    col = mock.MagicMock()
    col.seconds_until_next_poll.return_value = 0.0

    def cycle() -> dict[str, Any]:
        if col.run_once.call_count >= 3:
            stop.set()
        raise RuntimeError("boom")

    col.run_once.side_effect = cycle
    run_forever(col, interval_sec=0.01, stop_event=stop, min_sleep_sec=0.0)
    assert col.run_once.call_count == 3


def test_e13_local_sink_repairs_a_torn_last_line() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        sink = LocalSegmentSink(Path(tmp), rotate_max_lines=100)
        sink.log_path.write_text('{"event_id": "torn"', encoding="utf-8")
        sink.push_batch([{"event_id": "e1", "v": 1.0}])
        lines = sink.log_path.read_text(encoding="utf-8").splitlines()
        assert json.loads(lines[-1])["event_id"] == "e1"
        assert not math.isnan(json.loads(lines[-1])["v"])


# ================================================================ second round (E10/E11/E13)

from datetime import UTC, datetime, timedelta  # noqa: E402

from edge_gateway.drivers import (  # noqa: E402
    SOURCE_TIMESTAMP_KEY,
    parse_source_timestamp,
    poll_http_rest_meter,
)


def _x509_env(tmp: str, **extra: str) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("EDGE_OPCUA_")}
    env.update(EDGE_OPCUA_CERT_PATH=f"{tmp}/client.der", EDGE_OPCUA_KEY_PATH=f"{tmp}/client.pem")
    env.update(extra)
    return env


def test_e10_x509_pins_the_server_certificate(fake_ua: Any) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        pin = Path(tmp) / "server.der"
        pin.write_bytes(b"x")
        with mock.patch.dict(
            os.environ, _x509_env(tmp, EDGE_OPCUA_SERVER_CERT_PATH=str(pin)), clear=True
        ):
            with pytest.raises(RuntimeError, match="pinned server certificate"):
                poll_opcua("10.0.0.9", 4840, "/", "x509-cert", [])
        assert fake_ua.instances[-1].security.endswith(f",{pin}")
        assert fake_ua.instances[-1].disconnected


def test_e10_x509_without_pin_fails_closed_unless_explicitly_allowed(
    fake_ua: Any, capsys: Any
) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        with mock.patch.dict(os.environ, _x509_env(tmp), clear=True):
            with pytest.raises(ValueError, match="EDGE_OPCUA_SERVER_CERT_PATH"):
                poll_opcua("10.0.0.9", 4840, "/", "x509-cert", [])
        assert fake_ua.instances[-1].security is None
        missing = _x509_env(tmp, EDGE_OPCUA_SERVER_CERT_PATH=f"{tmp}/nope.der")
        with mock.patch.dict(os.environ, missing, clear=True):
            with pytest.raises(ValueError, match="is not a file"):
                poll_opcua("10.0.0.9", 4840, "/", "x509-cert", [])
        allowed = _x509_env(tmp, EDGE_OPCUA_ALLOW_UNPINNED_SERVER_CERT="true")
        with mock.patch.dict(os.environ, allowed, clear=True):
            with pytest.raises(ConnectionRefusedError):
                poll_opcua("10.0.0.77", 4840, "/", "x509-cert", [])
        assert fake_ua.instances[-1].security.count(",") == 3
        assert "not pinned" in capsys.readouterr().out


def _self_signed(directory: Path, name: str, uri: str) -> tuple[Path, Path]:
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)])
    now = datetime.now(UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=30))
        .add_extension(
            x509.SubjectAlternativeName(
                [x509.UniformResourceIdentifier(uri), x509.DNSName("localhost")]
            ),
            critical=False,
        )
        .add_extension(
            x509.KeyUsage(True, False, True, True, False, False, False, False, False),
            critical=True,
        )
        .add_extension(
            x509.ExtendedKeyUsage(
                [ExtendedKeyUsageOID.SERVER_AUTH, ExtendedKeyUsageOID.CLIENT_AUTH]
            ),
            critical=False,
        )
        .sign(key, hashes.SHA256())
    )
    cert_path, key_path = directory / f"{name}.der", directory / f"{name}.pem"
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.DER))
    key_path.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.TraditionalOpenSSL,
            serialization.NoEncryption(),
        )
    )
    return cert_path, key_path


def test_e10_real_opcua_server_pin_match_and_mismatch() -> None:
    pytest.importorskip("asyncua")
    pytest.importorskip("cryptography")
    from asyncua import ua
    from asyncua.sync import Server

    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp)
        server_cert, server_key = _self_signed(d, "server", "urn:plclake:test:server")
        other_cert, _ = _self_signed(d, "other", "urn:plclake:test:other")
        client_cert, client_key = _self_signed(d, "client", "urn:freeopcua:client")
        server = Server()
        port = _free_port_py()
        server.set_endpoint(f"opc.tcp://127.0.0.1:{port}/")
        server.set_security_policy([ua.SecurityPolicyType.Basic256Sha256_SignAndEncrypt])
        server.load_certificate(str(server_cert))
        server.load_private_key(str(server_key))
        idx = server.register_namespace("plclake-test")
        node = server.nodes.objects.add_variable(idx, "flow", 42.5)
        server.start()
        try:
            binding = TagBinding(node.nodeid.to_string(), "flow")
            env = {
                "EDGE_OPCUA_CERT_PATH": str(client_cert),
                "EDGE_OPCUA_KEY_PATH": str(client_key),
                "EDGE_OPCUA_SERVER_CERT_PATH": str(server_cert),
            }
            with mock.patch.dict(os.environ, env):
                readings = poll_opcua(
                    "127.0.0.1", port, "/", "x509-cert", [binding], timeout_sec=3.0
                )
            assert readings[binding.source_tag] == 42.5
            # A steady OPC UA value keeps the timestamp of its last change: the poll time is used.
            assert SOURCE_TIMESTAMP_KEY not in readings

            env["EDGE_OPCUA_SERVER_CERT_PATH"] = str(other_cert)
            with mock.patch.dict(os.environ, env):
                with pytest.raises(RuntimeError, match="mismatch"):
                    poll_opcua("127.0.0.1", port, "/", "x509-cert", [binding], timeout_sec=1.5)
        finally:
            server.stop()


def test_e14_opcua_bad_node_fails_alone_on_a_real_server() -> None:
    """A disconnected sensor, a missing node or a typo in one node id loses only that tag.

    Found in the interoperability run of 1.4: one node with status BadSensorFailure made the
    whole poll of the machine fail, so its valid readings were lost too.
    """
    pytest.importorskip("asyncua")
    from asyncua import ua
    from asyncua.sync import Server
    from edge_gateway.drivers import TAG_ERRORS_KEY

    server = Server()
    port = _free_port_py()
    server.set_endpoint(f"opc.tcp://127.0.0.1:{port}/")
    server.set_security_policy([ua.SecurityPolicyType.NoSecurity])
    idx = server.register_namespace("plclake-test")
    good = server.nodes.objects.add_variable(idx, "temp", 61.5)
    broken = server.nodes.objects.add_variable(idx, "vibration", 0.0)
    server.start()
    try:
        broken.write_value(
            ua.DataValue(
                ua.Variant(0.0, ua.VariantType.Double),
                StatusCode=ua.StatusCode(ua.StatusCodes.BadSensorFailure),
            )
        )
        bindings = [
            TagBinding(good.nodeid.to_string(), "temp_c"),
            TagBinding(broken.nodeid.to_string(), "vibration_mm_s"),
            TagBinding(f"ns={idx};s=DoesNotExist", "pressure_bar"),
            TagBinding("NotANodeId", "flow_nm3_h"),
        ]
        readings = poll_opcua("127.0.0.1", port, "/", "anonymous", bindings, timeout_sec=3.0)
        assert readings[good.nodeid.to_string()] == 61.5
        errors = readings[TAG_ERRORS_KEY]
        assert errors[broken.nodeid.to_string()] == "OPC UA status BadSensorFailure"
        assert errors[f"ns={idx};s=DoesNotExist"] == "OPC UA status BadNodeIdUnknown"
        assert errors["NotANodeId"].startswith("invalid OPC UA node id")
        assert broken.nodeid.to_string() not in readings  # a bad value is never kept

        with pytest.raises(RuntimeError, match="refused every tag"):
            poll_opcua("127.0.0.1", port, "/", "anonymous", bindings[1:], timeout_sec=3.0)
    finally:
        server.stop()


def test_e15_opcua_keeps_one_session_and_survives_a_server_restart(monkeypatch) -> None:
    """One session per connection across polls; a restarted PLC is read again in the same poll.

    Issue #38: a new session at every poll (connect, read, disconnect) costs a PLC a
    handshake each time and can exhaust its few sessions.
    """
    pytest.importorskip("asyncua")
    from asyncua.sync import Client, Server
    from edge_gateway import drivers

    connects: list[str] = []
    real_connect = Client.connect

    def counting_connect(self: Any) -> None:
        connects.append("connect")
        real_connect(self)

    monkeypatch.setattr(Client, "connect", counting_connect)
    port = _free_port_py()

    def start_server(value: float) -> tuple[Any, str]:
        server = Server()
        server.set_endpoint(f"opc.tcp://127.0.0.1:{port}/")
        idx = server.register_namespace("plclake-test")
        node = server.nodes.objects.add_variable(idx, "temp", value)
        server.start()
        return server, node.nodeid.to_string()

    server, node_id = start_server(20.0)
    bindings = [TagBinding(node_id, "temp_c")]
    try:
        for _ in range(5):
            readings = poll_opcua(
                "127.0.0.1",
                port,
                "/",
                "anonymous",
                bindings,
                timeout_sec=3.0,
                connection_id="conn-press",
            )
            assert readings[node_id] == 20.0
        assert len(connects) == 1
        assert drivers.open_opcua_session_count() == 1

        server.stop()
        server, node_id = start_server(21.0)
        readings = poll_opcua(
            "127.0.0.1",
            port,
            "/",
            "anonymous",
            bindings,
            timeout_sec=3.0,
            connection_id="conn-press",
        )
        assert readings[node_id] == 21.0  # reconnected within the same poll
        assert len(connects) == 2

        # New credentials for the connection mean a new session.
        monkeypatch.setenv("EDGE_OPCUA_ALLOW_UNPINNED_SERVER_CERT", "true")
        poll_opcua(
            "127.0.0.1",
            port,
            "/",
            "anonymous",
            bindings,
            timeout_sec=3.0,
            connection_id="conn-press",
        )
        assert len(connects) == 3

        assert drivers.close_opcua_sessions(keep=set()) == 1
        assert drivers.open_opcua_session_count() == 0
    finally:
        drivers.close_opcua_sessions()
        server.stop()


def _free_port_py() -> int:
    import socket

    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


# ---------------------------------------------------------------- E13 source timestamps


def test_e13_parse_source_timestamp_accepts_only_unambiguous_values() -> None:
    ms = parse_source_timestamp(1763800000000)
    assert ms == datetime.fromtimestamp(1763800000, tz=UTC)
    assert parse_source_timestamp(1763800000) == ms
    assert parse_source_timestamp("2026-11-29T10:00:00Z") == datetime(2026, 11, 29, 10, tzinfo=UTC)
    naive = datetime(2026, 11, 29, 10)  # OPC UA DateTime is UTC by definition
    assert parse_source_timestamp(naive) == naive.replace(tzinfo=UTC)
    for bad in ("2026-11-29T10:00:00", "soon", 42, True, float("nan"), None):
        assert parse_source_timestamp(bad) is None


def test_e13_event_uses_source_time_unless_the_device_clock_is_ahead() -> None:
    measured = datetime.now(UTC) - timedelta(minutes=10)
    env = normalize_raw_sample(_conn(), {"a": 1, SOURCE_TIMESTAMP_KEY: measured})
    assert env["timestamp"] == measured.isoformat()

    errors: list[dict[str, str]] = []
    ahead = datetime.now(UTC) + timedelta(hours=1)
    env = normalize_raw_sample(_conn(), {"a": 1, SOURCE_TIMESTAMP_KEY: ahead}, value_errors=errors)
    stamped = datetime.fromisoformat(env["timestamp"])
    assert abs((stamped - datetime.now(UTC)).total_seconds()) < 5
    assert errors and errors[0]["source_tag"] == SOURCE_TIMESTAMP_KEY
    assert SOURCE_TIMESTAMP_KEY not in env["metrics"]


def test_e13_http_meter_payload_timestamp_is_used() -> None:
    response = mock.MagicMock()
    response.read.return_value = json.dumps(
        {"power_kw": 5.0, "timestamp": "2026-11-29T10:00:00+01:00"}
    ).encode()
    response.__enter__.return_value = response
    with mock.patch("edge_gateway.safe_http.safe_urlopen", return_value=response):
        readings = poll_http_rest_meter(
            "10.0.0.5", 8080, "/data", "anonymous", [TagBinding("power_kw", "power_kw")]
        )
    assert readings[SOURCE_TIMESTAMP_KEY] == datetime(2026, 11, 29, 9, tzinfo=UTC)


def test_e13_mqtt_retained_and_arrival_timestamps(fake_paho: Any) -> None:
    conn = _mqtt_conn(tag_bindings=[TagBinding("flow", "flow")])
    buf = MqttSubscriptionBuffer()
    buf.ensure_started(conn)
    on_message = fake_paho.instances[0].on_message

    def msg(payload: dict[str, Any], retain: bool) -> Any:
        return types.SimpleNamespace(
            topic="plant/m1", payload=json.dumps(payload).encode(), retain=retain
        )

    on_message(None, None, msg({"flow": 1.0}, retain=True))
    assert buf.pop_latest("c1") == {}
    assert buf.dropped_counts() == {"c1": 1}

    on_message(None, None, msg({"flow": 2.0, "timestamp": 1763800000000}, retain=True))
    assert buf.pop_latest("c1")[SOURCE_TIMESTAMP_KEY] == datetime.fromtimestamp(1763800000, tz=UTC)

    before = datetime.now(UTC)
    on_message(None, None, msg({"flow": 3.0}, retain=False))
    arrival = buf.pop_latest("c1")[SOURCE_TIMESTAMP_KEY]
    assert before <= arrival <= datetime.now(UTC)


# ---------------------------------------------------------------- E13 server counts / backoff


class _CountingSink(_ListSink):
    def push_batch(self, events: list[dict[str, Any]]) -> dict[str, Any]:
        super().push_batch(events)
        return {"accepted": len(events), "quarantined": 1, "deduplicated": 2}


def test_e13_server_quarantine_and_dedup_counts_are_surfaced(capsys: Any) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        spool = SpoolStore(Path(tmp) / "s.db", max_mb=16)
        spool.enqueue([{"event_id": f"e{i}"} for i in range(3)])
        col = EdgeCollector([], spool, _CountingSink())  # type: ignore[arg-type]
        stats = col.run_once()
        assert (stats["server_quarantined"], stats["server_deduplicated"]) == (1, 2)
        assert (stats["server_quarantined_total"], stats["server_deduplicated_total"]) == (1, 2)
        assert "quarantined 1" in capsys.readouterr().out


def test_e13_flush_backs_off_while_polling_continues() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        spool = SpoolStore(Path(tmp) / "s.db", max_mb=16)
        sink = _ListSink(fail_with=urllib.error.URLError("down"))
        conn = _conn(poll_interval_sec=0.0)
        col = EdgeCollector([conn], spool, sink)  # type: ignore[arg-type]
        with mock.patch.object(collector_mod, "poll_connection", return_value={"a": 1}):
            first = col.run_once()
            second = col.run_once()
        assert sink.calls == 1  # second cycle did not wait on the unreachable server
        assert first["collected"] == second["collected"] == 1
        assert spool.count() == 2
        assert 1.0 <= second["flush_retry_in_sec"] <= 2.0

        backoffs = []
        for _ in range(8):
            col._next_flush_mono = 0.0
            col.run_once()
            backoffs.append(col._flush_backoff_sec)
        assert backoffs[:3] == [4.0, 8.0, 16.0] and backoffs[-1] == 60.0

        sink.fail_with = None
        col._next_flush_mono = 0.0
        col.run_once()
        assert col._flush_backoff_sec == 0.0 and spool.count() == 0


def test_e13_retry_after_is_honoured() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        spool = SpoolStore(Path(tmp) / "s.db", max_mb=16)
        spool.enqueue([{"event_id": "e1"}])
        busy = urllib.error.HTTPError("http://x", 503, "Busy", {"Retry-After": "30"}, None)  # type: ignore[arg-type]
        col = EdgeCollector([], spool, _ListSink(fail_with=busy))  # type: ignore[arg-type]
        assert col.run_once()["flush_retry_in_sec"] >= 29.0


# ---------------------------------------------------------------- E11 console settings


def _http_collector(tmp: str, **kw: Any) -> EdgeCollector:
    sink = HttpBatchSink("https://ingest.example/api/v1/ingest/batch", token="t")
    return EdgeCollector([], SpoolStore(Path(tmp) / "s.db", max_mb=64), sink, **kw)


def test_e11_console_settings_apply_without_restart() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        col = _http_collector(tmp)
        col.apply_console_settings(
            {
                "sync_interval_sec": 12,
                "spool_max_mb": 32,
                "ingest_api_url": "https://ingest2.example/api/v1/ingest/batch",
            }
        )
        assert col.sync_interval_sec == 12.0
        assert col.spool.max_bytes == 32 * 1024 * 1024
        assert col.sink.ingest_url == "https://ingest2.example/api/v1/ingest/batch"  # type: ignore[union-attr]
        assert col.settings_warnings == {}


def test_e11_unsafe_or_pinned_ingest_url_changes_are_reported() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        col = _http_collector(tmp)
        col.apply_console_settings({"ingest_api_url": "http://ingest.example/api/v1/ingest/batch"})
        assert "plain HTTP" in col.settings_warnings["ingest_api_url"]
        col.apply_console_settings({"spool_max_mb": "lots", "sync_interval_sec": None})
        assert set(col.settings_warnings) == {"ingest_api_url", "spool_max_mb", "sync_interval_sec"}
        assert col.spool.max_bytes == 64 * 1024 * 1024

        pinned = _http_collector(tmp, ingest_url_pinned=True)
        pinned.apply_console_settings({"ingest_api_url": "https://elsewhere/api/v1/ingest/batch"})
        assert pinned.sink.ingest_url.startswith("https://ingest.example")  # type: ignore[union-attr]
        stats = pinned.run_once()
        assert stats["settings_warnings"][0]["setting"] == "ingest_api_url"
        assert "pinned" in stats["settings_warnings"][0]["warning"]


def test_e11_hot_reload_applies_console_settings() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        payloads: list[Any] = [
            {"config_hash": "h1", "sync_interval_sec": 45, "spool_max_mb": 20, "connections": []}
        ]
        srv, url = _serve_json(payloads)
        try:
            col = EdgeCollector(
                [],
                SpoolStore(Path(tmp) / "s.db", max_mb=64),
                _ListSink(),  # type: ignore[arg-type]
                config_sync=EdgeConfigSyncClient(url),
            )
            assert col.sync_config_if_due(force=True) is True
            assert col.sync_interval_sec == 45.0
            assert col.spool.max_bytes == 20 * 1024 * 1024
        finally:
            srv.shutdown()
            srv.server_close()


def test_pinned_spool_cap_ignores_the_console() -> None:
    """EDGE_SPOOL_MAX_MB set locally wins over the console, like EDGE_INGEST_URL."""
    with tempfile.TemporaryDirectory() as tmp:
        col = _http_collector(tmp, spool_max_pinned=True)
        col.apply_console_settings({"spool_max_mb": 32})
        assert col.spool.max_bytes == 64 * 1024 * 1024
        assert "pinned" in col.settings_warnings["spool_max_mb"]
        # Same value as the pin: nothing to report.
        col.apply_console_settings({"spool_max_mb": 64})
        assert "spool_max_mb" not in col.settings_warnings
