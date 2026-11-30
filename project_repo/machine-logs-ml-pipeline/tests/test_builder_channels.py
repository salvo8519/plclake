"""Channel rules of the dataset builder, aligned with the PLCLake server.

The server (src/simulationRunner.ts: validateEventChannels, readOptionalChannel) requires only the
primary channel of the machine type, keeps temp_c optional (range-checked when present), treats a
missing state as unknown and never invents a value for an optional channel. The builder writes the
same table (ml_machine_features), so it must apply the same rules.
"""

from __future__ import annotations

import json
import math
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import duckdb
import pandas as pd
import pytest
from dataset_builder import build_dataset
from dataset_builder.build_dataset import (
    FEATURE_COLUMNS,
    MACHINE_SPECS,
    build_ml_features,
    compact_parquet_partitions,
    merge_and_prune_event_store,
    resolve_machine_spec,
    validate_and_load_events,
    write_partitioned_parquet,
    write_to_postgres,
)

KIT_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = KIT_DIR.parent.parent
SERVER_DB_TS = REPO_ROOT / "src" / "db.ts"
SERVER_CATALOG_TS = REPO_ROOT / "src" / "machineCatalog.ts"
KIT_INIT_SQL = KIT_DIR / "deploy" / "postgres" / "init.sql"

BASE_TS = datetime(2026, 3, 2, 9, 0, 0, tzinfo=UTC)

OPTIONAL_CHANNEL_COLUMNS = [
    "secondary_metric_mean",
    "temp_mean",
    "temp_max",
    "vibration_mean",
    "vibration_p95",
    "vibration_max",
    "cycle_ms_mean",
    "cycle_ms_std",
]
CHANNEL_COUNT_COLUMNS = [
    "temp_sample_count",
    "secondary_sample_count",
    "vibration_sample_count",
    "cycle_sample_count",
]


def _ev(event_id: str, seconds: float, machine_type: str = "plc-controller", **fields: Any) -> dict:
    event: dict[str, Any] = {
        "event_id": event_id,
        "timestamp": (BASE_TS + timedelta(seconds=seconds)).isoformat(),
        "machine_id": fields.pop("machine_id", "M-01"),
        "line_id": "line-01",
        "machine_type": machine_type,
    }
    event.update(fields)
    return event


def _load(tmp_path: Path, events: list[dict | str]) -> build_dataset.IngestionResult:
    log_file = tmp_path / "telemetry.jsonl"
    lines = [e if isinstance(e, str) else json.dumps(e) for e in events]
    log_file.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return validate_and_load_events(log_file)


def _reasons(result: build_dataset.IngestionResult) -> dict[str, str]:
    """Quarantine reason per event_id (or per raw line when the line has no event_id)."""
    out: dict[str, str] = {}
    for rec in result.quarantine_records:
        try:
            key = json.loads(rec["raw_payload"]).get("event_id", rec["raw_payload"])
        except (json.JSONDecodeError, AttributeError):
            key = rec["raw_payload"]
        out[str(key)] = rec["error_reason"]
    return out


# --- validation and quarantine reasons ------------------------------------------------------


def test_quarantine_reasons_match_the_server(tmp_path: Path) -> None:
    no_ts = _ev("no-ts", 0, metrics={"cycle_ms": 900})
    del no_ts["timestamp"]
    result = _load(
        tmp_path,
        [
            # Primary channel of plc-controller is cycle_ms.
            _ev("no-primary", 0, metrics={"temp_c": 50.0, "vibration_mm_s": 1.0}),
            _ev("null-primary", 1, metrics={"cycle_ms": None}),
            _ev("neg-primary", 2, metrics={"cycle_ms": -5}),
            _ev("text-primary", 3, metrics={"cycle_ms": "fast"}),
            _ev("bool-primary", 4, metrics={"cycle_ms": True}),
            _ev("hot", 5, metrics={"cycle_ms": 900, "temp_c": 9999.0}),
            _ev("cold", 6, metrics={"cycle_ms": 900, "temp_c": -51}),
            _ev("text-temp", 7, metrics={"cycle_ms": 900, "temp_c": "NAN_STR"}),
            # temp_c is checked before the primary channel, as on the server.
            _ev("hot-no-primary", 8, metrics={"temp_c": 300}),
            _ev("bad-state", 9, state="EXPLODED", metrics={"cycle_ms": 900}),
            _ev("bad-ts", 10, timestamp="yesterday", metrics={"cycle_ms": 900}),
            _ev("empty-id", 11, machine_id="  ", metrics={"cycle_ms": 900}),
            no_ts,
            # cnc-mill: the primary channel is vibration_mm_s, cycle_ms is secondary.
            _ev("cnc-no-primary", 12, "cnc-mill", metrics={"cycle_ms": 1300}),
            # Flat (permissive) event without the primary channel of a gas meter.
            _ev("gas-flat", 13, "gas-flow-meter", temp_c=20.0, pressure_bar=12.0),
            "[1, 2, 3]",
            "{broken json line",
        ],
    )
    assert result.valid_df.empty
    reasons = _reasons(result)
    assert reasons == {
        "no-primary": "missing_primary_metric",
        "null-primary": "missing_primary_metric",
        "neg-primary": "invalid_primary_metric",
        "text-primary": "invalid_primary_metric",
        "bool-primary": "invalid_primary_metric",
        "hot": "invalid_or_out_of_range_temp",
        "cold": "invalid_or_out_of_range_temp",
        "text-temp": "invalid_or_out_of_range_temp",
        "hot-no-primary": "invalid_or_out_of_range_temp",
        "bad-state": "missing_or_invalid_envelope",
        "bad-ts": "missing_or_invalid_envelope",
        "empty-id": "missing_or_invalid_envelope",
        "no-ts": "missing_or_invalid_envelope",
        "cnc-no-primary": "missing_primary_metric",
        "gas-flat": "missing_primary_metric",
        "[1, 2, 3]": "invalid_json_object",
        "{broken json line": "json_decode_error",
    }


def test_only_the_primary_channel_is_required(tmp_path: Path) -> None:
    result = _load(
        tmp_path,
        [
            _ev("only-primary", 0, metrics={"cycle_ms": 900}),
            _ev("temp-edge-low", 1, metrics={"cycle_ms": 900, "temp_c": -50}),
            _ev("temp-edge-high", 2, metrics={"cycle_ms": 900, "temp_c": "250"}),
            _ev("flat", 3, cycle_ms=910),
            # Invalid optional channels are dropped (null), never a reason to quarantine.
            _ev("bad-optional", 4, metrics={"cycle_ms": 920, "vibration_mm_s": -2.0}),
            _ev("gas", 5, "gas-flow-meter", metrics={"flow_nm3_h": 420.0}),
        ],
    )
    assert result.quarantine_records == []
    df = result.valid_df.set_index("event_id")
    assert set(df.index) == {
        "only-primary",
        "temp-edge-low",
        "temp-edge-high",
        "flat",
        "bad-optional",
        "gas",
    }
    assert pd.isna(df.loc["only-primary", "temp_c"])
    assert df.loc["temp-edge-low", "temp_c"] == -50.0
    assert df.loc["temp-edge-high", "temp_c"] == 250.0
    for event_id in ("only-primary", "flat", "bad-optional"):
        # No invented vibration (0) or secondary value.
        assert pd.isna(df.loc[event_id, "vibration_mm_s"]), event_id
        assert pd.isna(df.loc[event_id, "secondary_metric_value"]), event_id
    assert df.loc["flat", "primary_metric_value"] == 910.0
    assert pd.isna(df.loc["gas", "cycle_ms"])  # no invented 1000 ms
    assert pd.isna(df.loc["gas", "secondary_metric_value"])
    assert df.loc["gas", "primary_metric_name"] == "flow_nm3_h"
    assert df.loc["gas", "domain"] == "gas-metering"


def test_optional_channel_values_follow_read_optional_channel(tmp_path: Path) -> None:
    result = _load(
        tmp_path,
        [
            _ev("a", 0, metrics={"cycle_ms": 900, "vibration_mm_s": 0.0}),
            _ev("b", 1, metrics={"cycle_ms": 900, "vibration_mm_s": "1.5"}),
            _ev("c", 2, metrics={"cycle_ms": 900, "vibration_mm_s": "x"}),
            _ev("d", 3, "cnc-mill", metrics={"vibration_mm_s": 1.2, "cycle_ms": 0}),
            _ev("e", 4, "cnc-mill", metrics={"vibration_mm_s": 1.2, "cycle_ms": 1300.6}),
        ],
    )
    df = result.valid_df.set_index("event_id")
    assert df.loc["a", "vibration_mm_s"] == 0.0  # a real zero is kept
    assert df.loc["b", "vibration_mm_s"] == 1.5
    assert pd.isna(df.loc["c", "vibration_mm_s"])
    assert pd.isna(df.loc["d", "cycle_ms"])  # cycle time must be above zero
    assert pd.isna(df.loc["d", "secondary_metric_value"])
    assert df.loc["e", "cycle_ms"] == 1301
    assert df.loc["e", "secondary_metric_value"] == pytest.approx(1300.6)


# --- machine catalog ------------------------------------------------------------------------


def test_machine_type_resolution_matches_the_server_rules() -> None:
    assert resolve_machine_spec("CNC-Mill ")["primary_key"] == "vibration_mm_s"
    assert resolve_machine_spec("siemens-s7-1200")["type_id"] == "siemens-s7-1500"
    assert resolve_machine_spec("gas-meter-north")["type_id"] == "gas-flow-meter"
    assert resolve_machine_spec("main-compressor")["type_id"] == "methane-compressor"
    assert resolve_machine_spec("gt-generator")["type_id"] == "turbine-generator"
    assert resolve_machine_spec("power-panel")["type_id"] == "power-meter"
    assert resolve_machine_spec("unknown")["type_id"] == "plc-controller"


def _server_builtin_catalog() -> dict[str, dict[str, str]]:
    text = SERVER_CATALOG_TS.read_text(encoding="utf-8")
    start = text.index("export const BUILTIN_MACHINE_CATALOG")
    block = text[start : text.index("\n};", start)]
    profiles: dict[str, dict[str, str]] = {}
    for chunk in re.split(r"\n  '[a-z0-9-]+': \{", block)[1:]:
        fields = dict(re.findall(r"^    (\w+): '([^']*)',$", chunk, re.MULTILINE))
        fields.update(re.findall(r"^    (\w+): (-?[0-9.]+),$", chunk, re.MULTILINE))
        profiles[fields["typeId"]] = fields
    return profiles


@pytest.mark.skipif(not SERVER_CATALOG_TS.exists(), reason="server sources not available")
def test_machine_specs_match_the_server_builtin_catalog() -> None:
    server = _server_builtin_catalog()
    assert len(server) >= 8
    assert set(MACHINE_SPECS) == set(server)
    for type_id, profile in server.items():
        spec = MACHINE_SPECS[type_id]
        assert spec["type_id"] == type_id
        assert {
            "domain": spec["domain"],
            "primaryKey": spec["primary_key"],
            "primaryUnit": spec["primary_unit"],
            "secondaryKey": spec["secondary_key"],
            "secondaryUnit": spec["secondary_unit"],
        } == {
            k: profile[k]
            for k in ("domain", "primaryKey", "primaryUnit", "secondaryKey", "secondaryUnit")
        }, type_id


@pytest.mark.skipif(not SERVER_CATALOG_TS.exists(), reason="server sources not available")
def test_anomaly_thresholds_match_the_server() -> None:
    """Same thresholds as the server, so both flag the same windows as anomalous (issue #18).

    The kit simulator generates values around the same nominals, so its fault scenarios cross
    the same limits.
    """
    from simulator.main import MACHINE_SPECS as SIMULATOR_SPECS

    server = _server_builtin_catalog()
    for type_id, profile in server.items():
        spec = MACHINE_SPECS[type_id]
        assert spec["primary_fault"] == float(profile["primaryFaultThreshold"]), type_id
        assert spec["temp_fault_c"] == float(profile["tempFaultThresholdC"]), type_id
        sim = SIMULATOR_SPECS.get(type_id)
        if sim is not None:
            assert sim["primary_nominal"] == float(profile["primaryNominal"]), type_id
            assert sim["primary_fault"] == float(profile["primaryFaultThreshold"]), type_id
            assert sim["temp_nominal_c"] == float(profile["tempNominalC"]), type_id
            assert sim["temp_fault_c"] == float(profile["tempFaultThresholdC"]), type_id

    server_config = (REPO_ROOT / "src" / "serverConfig.ts").read_text(encoding="utf-8")
    temp_default = re.search(r"^  tempAnomalyThresholdC: ([0-9.]+),$", server_config, re.MULTILINE)
    vib_default = re.search(r"^  vibrationP95Threshold: ([0-9.]+),$", server_config, re.MULTILINE)
    assert temp_default and vib_default
    assert build_dataset.MANUFACTURING_TEMP_ANOMALY_C == float(temp_default.group(1))
    assert build_dataset.VIB_P95_ANOMALY_MM_S == float(vib_default.group(1))


@pytest.mark.skipif(not SERVER_CATALOG_TS.exists(), reason="server sources not available")
def test_machine_type_fuzzy_rules_match_the_server_resolver() -> None:
    text = SERVER_CATALOG_TS.read_text(encoding="utf-8")
    start = text.index("export function resolveMachineSpec")
    body = text[start : text.index("\n}\n", start)]
    server_rules = [
        (tuple(re.findall(r"includes\('([^']+)'\)", cond)), target)
        for cond, target in re.findall(
            r"if \((normalized\.includes[^)]*\)(?:\s*\|\|\s*normalized\.includes[^)]*\))*)\) \{\s*"
            r"return liveCatalogMap\.get\('([^']+)'\)",
            body,
        )
    ]
    assert server_rules, "resolveMachineSpec rules not found"
    assert list(build_dataset.FUZZY_TYPE_RULES) == server_rules
    fallback = re.findall(r"return liveCatalogMap\.get\('([^']+)'\)", body)[-1]
    assert build_dataset.DEFAULT_MACHINE_TYPE == fallback


# --- feature windows ------------------------------------------------------------------------


def test_features_keep_optional_channels_null_with_per_channel_counts(tmp_path: Path) -> None:
    result = _load(
        tmp_path,
        [
            # Gas meter with the primary channel only.
            _ev("g1", 0, "gas-flow-meter", machine_id="G-01", metrics={"flow_nm3_h": 400.0}),
            _ev("g2", 4, "gas-flow-meter", machine_id="G-01", metrics={"flow_nm3_h": 410.0}),
            # PLC: cycle in every reading, vibration in two, temperature in one.
            _ev("p1", 0, metrics={"cycle_ms": 900, "vibration_mm_s": 1.0, "temp_c": 50.0}),
            _ev("p2", 4, metrics={"cycle_ms": 1000, "vibration_mm_s": 3.0}),
            _ev("p3", 8, metrics={"cycle_ms": 1100}),
        ],
    )
    features = build_ml_features(result.valid_df, window_minutes=5, expected_sample_sec=4.0)
    rows = features.set_index("machine_id")

    gas = rows.loc["G-01"]
    for column in OPTIONAL_CHANNEL_COLUMNS:
        assert pd.isna(gas[column]), column
    assert [int(gas[c]) for c in CHANNEL_COUNT_COLUMNS] == [0, 0, 0, 0]
    assert gas["primary_metric_mean"] == 405.0
    assert int(gas["is_anomalous_window"]) == 0

    plc = rows.loc["M-01"]
    assert plc["temp_mean"] == 50.0
    assert plc["temp_max"] == 50.0
    assert plc["vibration_mean"] == 2.0  # over the two readings that carry it, not 4/3
    assert plc["secondary_metric_mean"] == 2.0
    assert plc["cycle_ms_mean"] == 1000.0
    assert plc["cycle_ms_std"] == pytest.approx(81.65, abs=0.01)
    assert [int(plc[c]) for c in CHANNEL_COUNT_COLUMNS] == [1, 2, 2, 3]
    assert int(plc["sample_count"]) == 3


def test_p95_uses_the_server_nearest_lower_rank(tmp_path: Path) -> None:
    events = [
        _ev(f"e{i}", i * 4, metrics={"cycle_ms": 900 + i * 10, "vibration_mm_s": float(i)})
        for i in range(10)
    ]
    features = build_ml_features(_load(tmp_path, events).valid_df, window_minutes=5)
    row = features.iloc[0]
    # Server: sorted[floor(0.95 * (n - 1))] = sorted[8].
    assert row["primary_metric_p95"] == 980.0
    assert row["vibration_p95"] == 8.0


def test_state_known_count_and_availability(tmp_path: Path) -> None:
    result = _load(
        tmp_path,
        [
            _ev("s1", 0, state="FAULT", metrics={"cycle_ms": 900}),
            _ev("s2", 4, metrics={"cycle_ms": 900}),
            _ev("s3", 8, state="running", metrics={"cycle_ms": 900}),
            _ev("s4", 12, state=None, metrics={"cycle_ms": 900}),
            _ev("u1", 0, machine_id="M-02", metrics={"cycle_ms": 900}),
            _ev("u2", 4, machine_id="M-02", metrics={"cycle_ms": 900}),
        ],
    )
    features = build_ml_features(result.valid_df, window_minutes=5, expected_sample_sec=4.0)
    rows = features.set_index("machine_id")

    known = rows.loc["M-01"]
    assert int(known["state_known_count"]) == 2
    assert known["time_in_fault_sec"] == 4.0
    # 100 x (1 - 4 / (300 s x 2 known / 4 readings)) = 97.33
    assert known["availability_pct"] == pytest.approx(97.33)
    assert known["expected_sample_interval_sec"] == 4.0
    assert int(known["fault_count"]) == 1

    unknown = rows.loc["M-02"]
    assert int(unknown["state_known_count"]) == 0
    assert pd.isna(unknown["availability_pct"])
    assert int(unknown["fault_count"]) == 0


def test_anomaly_rules_ignore_missing_channels_and_gate_vibration_by_domain(
    tmp_path: Path,
) -> None:
    result = _load(
        tmp_path,
        [
            # Gas meter with a high vibration reading: vibration is a manufacturing rule only.
            _ev(
                "g1",
                0,
                "gas-flow-meter",
                machine_id="G-01",
                metrics={"flow_nm3_h": 400.0, "vibration_mm_s": 9.0},
            ),
            # PLC with a high vibration p95.
            _ev("p1", 0, metrics={"cycle_ms": 900, "vibration_mm_s": 9.0}),
        ],
    )
    rows = build_ml_features(result.valid_df, window_minutes=5).set_index("machine_id")
    assert int(rows.loc["G-01", "is_anomalous_window"]) == 0
    assert int(rows.loc["M-01", "is_anomalous_window"]) == 1


# --- Parquet and staging store --------------------------------------------------------------


@pytest.mark.parametrize("layout", ["domain/dt", "dt/machine_id"])
def test_parquet_keeps_nulls_readable_by_pandas_and_duckdb(tmp_path: Path, layout: str) -> None:
    out_dir = tmp_path / "lakehouse"
    log_file = tmp_path / "telemetry.jsonl"
    batches = [
        # First batch: no optional channel at all (all-null columns in the file).
        [_ev("a1", 0, metrics={"cycle_ms": 900})],
        # Second batch, next window: every channel present.
        [_ev("a2", 300, metrics={"cycle_ms": 950, "vibration_mm_s": 1.1, "temp_c": 55.0})],
    ]
    for batch in batches:
        log_file.write_text("\n".join(json.dumps(e) for e in batch) + "\n", encoding="utf-8")
        features = build_ml_features(validate_and_load_events(log_file).valid_df, window_minutes=5)
        write_partitioned_parquet(features, out_dir, partition_layout=layout)
    compact_parquet_partitions(out_dir)

    df = pd.read_parquet(out_dir).sort_values("window_start").reset_index(drop=True)
    assert len(df) == 2
    assert pd.isna(df.loc[0, "temp_mean"])
    assert pd.isna(df.loc[0, "vibration_p95"])
    assert df.loc[1, "temp_mean"] == 55.0
    assert list(df["temp_sample_count"]) == [0, 1]
    assert list(df["cycle_sample_count"]) == [1, 1]

    con = duckdb.connect()
    try:
        source = f"read_parquet('{out_dir / '**' / '*.parquet'}', hive_partitioning = true)"
        counts = con.execute(
            f"SELECT count(*), count(temp_mean), count(vibration_mean), sum(temp_sample_count) FROM {source}"  # noqa: S608
        ).fetchone()
        described = con.execute(
            f"DESCRIBE SELECT temp_mean, vibration_p95, cycle_ms_std, availability_pct FROM {source}"  # noqa: S608
        ).fetchall()
        types = {row[0]: row[1] for row in described}
    finally:
        con.close()
    assert counts == (2, 1, 1, 1)
    assert set(types.values()) == {"DOUBLE"}


def test_staging_store_keeps_missing_channels_numeric(tmp_path: Path) -> None:
    log_file = tmp_path / "telemetry.jsonl"
    staging = tmp_path / "state" / "normalized_events.parquet"
    log_file.write_text(
        json.dumps(_ev("n1", 0, metrics={"cycle_ms": 900})) + "\n", encoding="utf-8"
    )
    merge_and_prune_event_store(validate_and_load_events(log_file).valid_df, staging, None)

    full = _ev("n2", 4, metrics={"cycle_ms": 950, "vibration_mm_s": 2.0, "temp_c": 40.0})
    log_file.write_text(json.dumps(full) + "\n", encoding="utf-8")
    merged = merge_and_prune_event_store(validate_and_load_events(log_file).valid_df, staging, None)
    assert len(merged) == 2
    for column in ("temp_c", "vibration_mm_s", "cycle_ms", "secondary_metric_value"):
        assert pd.api.types.is_numeric_dtype(merged[column]), column
    features = build_ml_features(merged, window_minutes=5)
    row = features.iloc[0]
    assert row["temp_mean"] == 40.0
    assert int(row["temp_sample_count"]) == 1
    assert row["vibration_mean"] == 2.0
    assert int(row["vibration_sample_count"]) == 1


# --- PostgreSQL -----------------------------------------------------------------------------


class _FakeCursor:
    def __init__(self, log: list[tuple[str, Any]]) -> None:
        self.log = log

    def __enter__(self) -> _FakeCursor:
        return self

    def __exit__(self, *exc: object) -> None:
        return None

    def execute(self, sql: str, params: Any = None) -> None:
        self.log.append((sql, params))

    def executemany(self, sql: str, rows: list[tuple]) -> None:
        self.log.append((sql, rows))


class _FakeConnection(_FakeCursor):
    def cursor(self) -> _FakeCursor:
        return _FakeCursor(self.log)

    def commit(self) -> None:
        self.log.append(("COMMIT", None))


def test_postgres_rows_carry_nulls_counts_and_real_data_flag(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    result = _load(
        tmp_path,
        [
            _ev("g1", 0, "gas-flow-meter", machine_id="G-01", metrics={"flow_nm3_h": 400.0}),
            _ev("p1", 0, state="RUNNING", metrics={"cycle_ms": 900, "temp_c": 50.0}),
        ],
    )
    features = build_ml_features(result.valid_df, window_minutes=5, expected_sample_sec=4.0)

    log: list[tuple[str, Any]] = []
    monkeypatch.setenv("PG_DSN", "postgresql://fake")
    monkeypatch.setattr(build_dataset.psycopg, "connect", lambda _dsn: _FakeConnection(log))
    now = datetime.now(UTC)
    write_to_postgres(features, "run-1", now, now, 5, 2, 2, 2, 0, None, "v1", None)

    upsert_sql, rows = next((sql, p) for sql, p in log if "ml_machine_features" in sql)
    columns_sql = upsert_sql[upsert_sql.index("(") + 1 : upsert_sql.index(")")]
    columns = [c.strip() for c in columns_sql.split(",")]
    for column in [*CHANNEL_COUNT_COLUMNS, "state_known_count", "availability_pct", "is_simulated"]:
        assert column in columns
    assert upsert_sql.count("%s") == len(columns)
    # Same conflict rule as the server: a simulated row never replaces a real one.
    assert "WHERE NOT (EXCLUDED.is_simulated AND NOT ml_machine_features.is_simulated)" in " ".join(
        upsert_sql.split()
    )

    by_machine = {
        row[columns.index("machine_id")]: dict(zip(columns, row, strict=True)) for row in rows
    }
    gas = by_machine["G-01"]
    for column in OPTIONAL_CHANNEL_COLUMNS:
        assert gas[column] is None, column
    assert gas["availability_pct"] is None
    assert gas["state_known_count"] == 0
    assert [gas[c] for c in CHANNEL_COUNT_COLUMNS] == [0, 0, 0, 0]
    assert gas["is_simulated"] is False

    plc = by_machine["M-01"]
    assert plc["temp_mean"] == 50.0
    assert plc["temp_sample_count"] == 1
    assert plc["availability_pct"] == 100.0
    assert plc["is_simulated"] is False
    for value in plc.values():
        assert not (isinstance(value, float) and math.isnan(value))


# --- DDL parity -----------------------------------------------------------------------------


def _feature_table_columns(sql: str) -> dict[str, tuple[str, bool, str | None]]:
    """Effective ml_machine_features columns (type, NOT NULL, default) after CREATE and ALTERs."""
    sql = re.sub(r"--[^\n]*", "", sql)
    match = re.search(r"CREATE TABLE IF NOT EXISTS ml_machine_features \((.*?)\n\)", sql, re.DOTALL)
    assert match is not None
    columns: dict[str, tuple[str, bool, str | None]] = {}

    def parse(definition: str) -> tuple[str, tuple[str, bool, str | None]]:
        definition = " ".join(definition.split()).rstrip(",")
        name, rest = definition.split(" ", 1)
        col_type = re.split(r"\s+(?:NOT NULL|DEFAULT|NULL)\b", rest)[0].strip().upper()
        default = re.search(r"DEFAULT\s+('[^']*'(?:::\w+)?|[\w.]+(?:\(\))?)", rest)
        return name, (col_type, "NOT NULL" in rest, default.group(1) if default else None)

    for line in match.group(1).splitlines():
        if line.strip() and not line.strip().startswith("PRIMARY KEY"):
            name, spec = parse(line)
            columns[name] = spec
    for stmt in re.findall(r"ALTER TABLE ml_machine_features\s+(.*?);", sql, re.DOTALL):
        stmt = " ".join(stmt.split())
        if add := re.match(r"ADD COLUMN IF NOT EXISTS (.*)", stmt):
            name, spec = parse(add.group(1))
            columns.setdefault(name, spec)
        elif alter := re.match(
            r"ALTER COLUMN (\w+) (DROP NOT NULL|SET NOT NULL|DROP DEFAULT)", stmt
        ):
            name, action = alter.groups()
            col_type, not_null, default = columns[name]
            if action == "DROP NOT NULL":
                not_null = False
            elif action == "SET NOT NULL":
                not_null = True
            else:
                default = None
            columns[name] = (col_type, not_null, default)
    return columns


@pytest.mark.skipif(not SERVER_DB_TS.exists(), reason="server sources not available")
def test_kit_ddl_matches_the_server_feature_table() -> None:
    server = _feature_table_columns(SERVER_DB_TS.read_text(encoding="utf-8"))
    kit = _feature_table_columns(KIT_INIT_SQL.read_text(encoding="utf-8"))
    assert "temp_sample_count" in server
    assert kit == server


def test_kit_ddl_create_table_is_already_the_final_shape() -> None:
    """A fresh kit database gets the final columns from CREATE TABLE; ALTERs only upgrade old ones."""
    sql = KIT_INIT_SQL.read_text(encoding="utf-8")
    without_alters = re.sub(r"ALTER TABLE ml_machine_features\s+.*?;", "", sql, flags=re.DOTALL)
    assert _feature_table_columns(without_alters) == _feature_table_columns(sql)


def test_parquet_columns_are_the_table_columns_written_by_the_builder() -> None:
    table = _feature_table_columns(KIT_INIT_SQL.read_text(encoding="utf-8"))
    not_in_parquet = {"custom_metrics_json", "site_id", "is_simulated", "updated_at"}
    assert set(FEATURE_COLUMNS) == set(table) - not_in_parquet


def test_postgres_rows_are_real_unless_marked_simulated() -> None:
    """Plant data is stored as real; only the kit simulator run passes --mark-simulated."""
    columns = build_dataset.PG_FEATURE_COLUMNS
    row = {column: None for column in columns if column != "is_simulated"}
    flag = columns.index("is_simulated")
    assert build_dataset._postgres_feature_row(row)[flag] is False
    assert build_dataset._postgres_feature_row(row, simulated=True)[flag] is True


def test_declared_sample_interval_sets_the_expected_readings_of_the_window() -> None:
    """sample_interval_ms of the gateway wins over the kit-wide expected interval, as on the server."""
    import pandas as pd
    from dataset_builder.build_dataset import build_ml_features

    base = pd.Timestamp("2026-11-29T10:00:00Z")
    df = pd.DataFrame(
        {
            "event_id": [f"e{i}" for i in range(6)],
            "timestamp": [base + pd.Timedelta(seconds=10 * i) for i in range(6)],
            "machine_id": ["M-01"] * 6,
            "line_id": ["line-01"] * 6,
            "machine_type": ["plc-controller"] * 6,
            "domain": ["manufacturing"] * 6,
            "state": ["RUNNING"] * 6,
            "error_code": [None] * 6,
            "temp_c": [40.0] * 6,
            "vibration_mm_s": [None] * 6,
            "cycle_ms": pd.array([900] * 6, dtype="Int64"),
            "primary_metric_name": ["cycle_ms"] * 6,
            "primary_metric_value": [900.0] * 6,
            "primary_metric_unit": ["ms"] * 6,
            "secondary_metric_name": ["vibration_mm_s"] * 6,
            "secondary_metric_value": [None] * 6,
            "secondary_metric_unit": ["mm/s"] * 6,
            "sample_interval_ms": [10_000.0] * 6,
        }
    )
    row = build_ml_features(df, window_minutes=1, expected_sample_sec=1.0).iloc[0]
    assert row["expected_sample_interval_sec"] == 10.0
    assert row["valid_sample_ratio"] == 1.0
    assert row["missing_heartbeat_count"] == 0

    without = build_ml_features(
        df.drop(columns=["sample_interval_ms"]), window_minutes=1, expected_sample_sec=1.0
    )
    assert without.iloc[0]["missing_heartbeat_count"] == 54
