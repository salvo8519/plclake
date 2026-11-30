"""Dataset readability (F9) and events without a machine state (F1) in the dataset builder."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import duckdb
import pandas as pd
import pyarrow.parquet as pq
import pytest
from dataset_builder.build_dataset import (
    build_ml_features,
    compact_parquet_partitions,
    validate_and_load_events,
    write_partitioned_parquet,
)

BASE_TS = datetime(2026, 2, 10, 8, 0, 0, tzinfo=UTC)


def _event(event_id: str, minutes: int, machine_id: str = "M-10", **extra: object) -> dict:
    event: dict[str, object] = {
        "event_id": event_id,
        "timestamp": (BASE_TS + timedelta(minutes=minutes)).isoformat(),
        "machine_id": machine_id,
        "line_id": "line-gas-01",
        "machine_type": "gas-flow-meter",
        "domain": "gas-metering",
        "state": "RUNNING",
        "error_code": None,
        "metrics": {"temp_c": 24.5, "flow_nm3_h": 420.0 + minutes, "pressure_bar": 12.1},
    }
    event.update(extra)
    return event


def _write_batches(tmp_path: Path, layout: str) -> Path:
    log_file = tmp_path / "telemetry.jsonl"
    out_dir = tmp_path / "lakehouse"
    # Two builder runs into the same partition, then compaction: the path the dataset takes
    # in production (append-only batches, periodic compaction).
    for batch in ([_event("e1", 0), _event("e2", 0, "M-11")], [_event("e3", 5)]):
        log_file.write_text("\n".join(json.dumps(e) for e in batch) + "\n", encoding="utf-8")
        features = build_ml_features(validate_and_load_events(log_file).valid_df, window_minutes=5)
        write_partitioned_parquet(features, out_dir, partition_layout=layout)
    compact_parquet_partitions(out_dir)
    return out_dir


@pytest.mark.parametrize(
    ("layout", "partition_columns"),
    [("domain/dt", {"domain", "dt"}), ("dt/machine_id", {"dt", "machine_id"})],
)
def test_compacted_dataset_has_no_partition_columns_inside_files(
    tmp_path: Path, layout: str, partition_columns: set[str]
) -> None:
    out_dir = _write_batches(tmp_path, layout)
    files = sorted(out_dir.rglob("*.parquet"))
    assert files
    for file in files:
        # Hive layout: the partition values live in the directory names only. A copy inside
        # the file makes pyarrow/pandas fail with a duplicate-field error on the dataset root.
        assert not partition_columns & set(pq.read_schema(file).names), file


@pytest.mark.parametrize("layout", ["domain/dt", "dt/machine_id"])
def test_compacted_dataset_reads_with_pandas_and_duckdb(tmp_path: Path, layout: str) -> None:
    out_dir = _write_batches(tmp_path, layout)

    df = pd.read_parquet(out_dir)
    assert len(df) == 3
    assert {"domain", "dt", "machine_id"} <= set(df.columns)
    assert set(df["machine_id"].astype(str)) == {"M-10", "M-11"}
    assert set(df["dt"].astype(str)) == {"2026-02-10"}

    con = duckdb.connect()
    try:
        rows = con.execute(
            "SELECT count(*), count(DISTINCT machine_id), min(dt) FROM read_parquet(?, "
            "hive_partitioning = true)",
            [str(out_dir / "**" / "*.parquet")],
        ).fetchone()
    finally:
        con.close()
    assert rows is not None
    assert rows[0] == 3
    assert rows[1] == 2
    assert str(rows[2]) == "2026-02-10"


def test_builder_accepts_events_without_state_and_keeps_it_unknown(tmp_path: Path) -> None:
    """The edge gateway omits ``state`` when no tag provides it: the reading is still valid."""
    log_file = tmp_path / "telemetry.jsonl"
    without_state = _event("e-nostate", 0)
    del without_state["state"]
    lines = [
        without_state,
        _event("e-null-state", 1, state=None),
        _event("e-fault", 2, state="FAULT", error_code="E42"),
        _event("e-bad", 3, state="EXPLODED"),
    ]
    log_file.write_text("\n".join(json.dumps(e) for e in lines) + "\n", encoding="utf-8")

    result = validate_and_load_events(log_file)
    by_id = result.valid_df.set_index("event_id")
    assert set(by_id.index) == {"e-nostate", "e-null-state", "e-fault"}
    assert pd.isna(by_id.loc["e-nostate", "state"])
    assert pd.isna(by_id.loc["e-null-state", "state"])
    assert by_id.loc["e-fault", "state"] == "FAULT"
    assert [r["error_reason"] for r in result.quarantine_records] == ["missing_or_invalid_envelope"]

    features = build_ml_features(result.valid_df, window_minutes=5)
    assert int(features["fault_count"].sum()) == 1
    assert int(features["error_count"].sum()) == 1
    # Unknown readings are not state changes (NaN != NaN must not count as a transition).
    assert int(features["state_transitions_count"].sum()) == 0


def test_staging_store_merges_unknown_and_known_states(tmp_path: Path) -> None:
    """A batch where every state is unknown, then a batch with states, through the staging store."""
    from dataset_builder.build_dataset import merge_and_prune_event_store

    log_file = tmp_path / "telemetry.jsonl"
    staging = tmp_path / "state" / "normalized_events.parquet"
    first = [_event("u1", 0, state=None), _event("u2", 1, state=None)]
    log_file.write_text("\n".join(json.dumps(e) for e in first) + "\n", encoding="utf-8")
    merge_and_prune_event_store(validate_and_load_events(log_file).valid_df, staging, None)

    log_file.write_text(json.dumps(_event("k1", 2, state="FAULT")) + "\n", encoding="utf-8")
    merged = merge_and_prune_event_store(validate_and_load_events(log_file).valid_df, staging, None)
    assert len(merged) == 3
    assert int(merged["state"].isna().sum()) == 2
    features = build_ml_features(merged, window_minutes=5)
    assert int(features["fault_count"].sum()) == 1


def test_compaction_repairs_files_written_with_partition_columns(tmp_path: Path) -> None:
    """Files compacted by earlier releases carry domain/dt inside: the next compaction fixes them."""
    out_dir = _write_batches(tmp_path, "domain/dt")
    part_dir = out_dir / "domain=gas-metering" / "dt=2026-02-10"
    (compacted,) = list(part_dir.glob("*.parquet"))
    legacy = pd.read_parquet(compacted)
    legacy["domain"] = "gas-metering"
    legacy["dt"] = "2026-02-10"
    legacy.to_parquet(compacted, index=False)
    with pytest.raises(Exception):  # noqa: B017, PT011 - pyarrow raises different types by version
        pd.read_parquet(out_dir)

    # Alone in its partition (no new batch): rewritten without the partition columns.
    compact_parquet_partitions(out_dir)
    assert not {"domain", "dt"} & set(pq.read_schema(compacted).names)
    assert len(pd.read_parquet(out_dir)) == 3

    # Legacy file plus a new batch: the merged file has no partition columns either.
    legacy.to_parquet(compacted, index=False)
    log_file = tmp_path / "telemetry.jsonl"
    log_file.write_text(json.dumps(_event("e4", 10)) + "\n", encoding="utf-8")
    features = build_ml_features(validate_and_load_events(log_file).valid_df, window_minutes=5)
    write_partitioned_parquet(features, out_dir, partition_layout="domain/dt")
    compact_parquet_partitions(out_dir)
    files = list(part_dir.glob("*.parquet"))
    assert len(files) == 1
    assert not {"domain", "dt"} & set(pq.read_schema(files[0]).names)
    assert len(pd.read_parquet(out_dir)) == 4
