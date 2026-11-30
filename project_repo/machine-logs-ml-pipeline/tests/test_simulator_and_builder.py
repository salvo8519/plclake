from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pandas as pd
from dataset_builder.build_dataset import (
    BuilderCheckpoint,
    build_ml_features,
    compact_parquet_partitions,
    ingest_incremental_sources,
    load_checkpoint,
    resolve_expected_sample_sec,
    save_checkpoint,
    validate_and_load_events,
    write_partitioned_parquet,
    write_quarantine_idempotent,
)
from simulator.main import parse_topology, run_loop


def test_simulator_generates_valid_rotated_and_contract(tmp_path: Path) -> None:
    out_dir = tmp_path / "logs"
    quarantine_file = tmp_path / "quarantine.jsonl"
    profiles = parse_topology("M-01:line-01:plc-controller,M-02:line-02:cnc-mill")

    run_loop(
        interval_sec=0.0,
        out_dir=out_dir,
        quarantine_file=quarantine_file,
        profiles=profiles,
        max_events=60,
        rotate_max_lines=20,
        upload_s3=False,
        seed=42,
    )

    log_file = out_dir / "telemetry.jsonl"
    contract_file = out_dir / "telemetry_contract.json"
    segments_dir = out_dir / "segments"
    assert log_file.exists()
    assert contract_file.exists()
    assert len(list(segments_dir.glob("telemetry.*.jsonl"))) >= 1

    ckpt = BuilderCheckpoint(
        processed_segments=[], active_offset=0, active_inode=None, high_watermark_ts=None
    )
    ingestion, next_ckpt = ingest_incremental_sources(log_file, segments_dir, ckpt)
    assert not ingestion.valid_df.empty
    assert set(ingestion.valid_df["line_id"].unique()).issubset({"line-01", "line-02"})

    # Second incremental read with no new writes returns 0 new lines
    ingestion_empty, _ = ingest_incremental_sources(log_file, segments_dir, next_ckpt)
    assert ingestion_empty.total_raw_lines == 0


def test_builder_quarantines_malformed_lines_without_crashing(tmp_path: Path) -> None:
    log_file = tmp_path / "telemetry.jsonl"
    quarantine_file = tmp_path / "quarantine.jsonl"

    base_ts = datetime(2026, 1, 15, 10, 0, 0, tzinfo=UTC)
    lines = [
        json.dumps(
            {
                "event_id": "evt-1",
                "timestamp": base_ts.isoformat(),
                "machine_id": "M-01",
                "line_id": "line-01",
                "machine_type": "plc-controller",
                "state": "RUNNING",
                "error_code": None,
                "temp_c": 55.0,
                "vibration_mm_s": 1.2,
                "cycle_ms": 900,
            }
        ),
        "{broken json line",
        json.dumps(
            {
                "event_id": "evt-bad-type",
                "timestamp": (base_ts + timedelta(seconds=4)).isoformat(),
                "machine_id": "M-01",
                "state": "RUNNING",
                "temp_c": "NAN_STR",
                "vibration_mm_s": 1.1,
                "cycle_ms": 910,
            }
        ),
        json.dumps(
            {
                "event_id": "evt-out-of-range",
                "timestamp": (base_ts + timedelta(seconds=8)).isoformat(),
                "machine_id": "M-01",
                "state": "FAULT",
                "temp_c": 9999.0,
                "vibration_mm_s": -2.0,
                "cycle_ms": 950,
            }
        ),
    ]
    log_file.write_text("\n".join(lines) + "\n", encoding="utf-8")

    ingestion = validate_and_load_events(log_file)
    assert len(ingestion.valid_df) == 1
    assert len(ingestion.quarantine_records) == 3
    reasons = {r["error_reason"] for r in ingestion.quarantine_records}
    # Same reasons as the server: a temp_c that is not a number or is out of range.
    assert reasons == {"json_decode_error", "invalid_or_out_of_range_temp"}

    added_first = write_quarantine_idempotent(quarantine_file, ingestion.quarantine_records)
    added_second = write_quarantine_idempotent(quarantine_file, ingestion.quarantine_records)
    assert added_first == 3
    assert added_second == 0


def test_ml_features_horizon_target_and_idempotent_parquet_export(tmp_path: Path) -> None:
    log_file = tmp_path / "telemetry.jsonl"
    out_dir = tmp_path / "ml_dataset"
    base_ts = datetime(2026, 1, 15, 10, 0, 0, tzinfo=UTC)

    # Window 1 (10:00): nominal RUNNING; Window 2 (10:05): FAULT
    events = [
        {
            "event_id": "evt-w1-a",
            "timestamp": base_ts.isoformat(),
            "machine_id": "M-01",
            "line_id": "line-01",
            "machine_type": "plc-controller",
            "state": "RUNNING",
            "error_code": None,
            "temp_c": 54.0,
            "vibration_mm_s": 1.1,
            "cycle_ms": 940,
        },
        {
            "event_id": "evt-w2-b",
            "timestamp": (base_ts + timedelta(minutes=5, seconds=10)).isoformat(),
            "machine_id": "M-01",
            "line_id": "line-01",
            "machine_type": "plc-controller",
            "state": "FAULT",
            "error_code": "ERR-101",
            "temp_c": 81.5,
            "vibration_mm_s": 5.2,
            "cycle_ms": 1500,
        },
        {
            "event_id": "evt-w2-a",
            "timestamp": (base_ts + timedelta(minutes=5)).isoformat(),
            "machine_id": "M-01",
            "line_id": "line-01",
            "machine_type": "plc-controller",
            "state": "RUNNING",
            "error_code": None,
            "temp_c": 56.0,
            "vibration_mm_s": 1.3,
            "cycle_ms": 950,
        },
    ]
    log_file.write_text("\n".join(json.dumps(e) for e in events) + "\n", encoding="utf-8")

    ingestion = validate_and_load_events(log_file)
    assert len(ingestion.valid_df) == 3

    features = build_ml_features(
        ingestion.valid_df,
        window_minutes=5,
        expected_sample_sec=4.0,
        horizon_windows=1,
    )
    assert len(features) == 2

    w1 = features.iloc[0]
    w2 = features.iloc[1]
    assert int(w1["is_anomalous_window"]) == 0
    assert int(w1["will_fail_next_window"]) == 1  # Anti-leakage lead target points to w2!
    assert int(w2["is_anomalous_window"]) == 1
    assert pd.isna(w2["will_fail_next_window"])

    files_run1 = write_partitioned_parquet(features, out_dir)
    files_run2 = write_partitioned_parquet(features, out_dir)
    assert len(files_run1) == 1
    assert files_run1 == files_run2

    expected_path = out_dir / "dt=2026-01-15" / "machine_id=M-01" / "part-00000.parquet"
    assert expected_path.exists()
    persisted = pd.read_parquet(expected_path)
    assert len(persisted) == 2


def test_checkpoint_and_contract_persistence(tmp_path: Path) -> None:
    ckpt_file = tmp_path / "state" / "ckpt.json"
    ckpt = BuilderCheckpoint(
        ["telemetry.20260115.0001.jsonl"], 1024, 99, "2026-01-15T10:05:00+00:00"
    )
    save_checkpoint(ckpt_file, ckpt)
    loaded = load_checkpoint(ckpt_file)
    assert loaded.active_offset == 1024
    assert loaded.processed_segments == ["telemetry.20260115.0001.jsonl"]

    contract = tmp_path / "telemetry_contract.json"
    contract.write_text(json.dumps({"expected_sample_sec": 2.0}), encoding="utf-8")
    assert resolve_expected_sample_sec(contract) == 2.0


def test_multi_domain_envelope_and_duckdb_compaction(tmp_path: Path) -> None:
    log_file = tmp_path / "telemetry.jsonl"
    out_dir = tmp_path / "lakehouse"
    base_ts = datetime(2026, 2, 10, 8, 0, 0, tzinfo=UTC)

    batch1 = [
        {
            "event_id": "evt-gas-1",
            "timestamp": base_ts.isoformat(),
            "machine_id": "M-10",
            "line_id": "line-gas-01",
            "machine_type": "gas-flow-meter",
            "domain": "gas-metering",
            "state": "RUNNING",
            "error_code": None,
            "metrics": {"temp_c": 24.5, "flow_nm3_h": 420.0, "pressure_bar": 12.1},
        },
        {
            "event_id": "evt-pwr-1",
            "timestamp": base_ts.isoformat(),
            "machine_id": "M-20",
            "line_id": "line-pwr-01",
            "machine_type": "power-meter",
            "domain": "power-generation",
            "state": "RUNNING",
            "error_code": None,
            "metrics": {"temp_c": 48.0, "power_kw": 350.0, "frequency_hz": 50.01},
        },
    ]
    log_file.write_text("\n".join(json.dumps(e) for e in batch1) + "\n", encoding="utf-8")
    ing1 = validate_and_load_events(log_file)
    f1 = build_ml_features(ing1.valid_df, window_minutes=5, dataset_version="v1.1.0")
    write_partitioned_parquet(f1, out_dir, partition_layout="domain/dt", compression="zstd")

    # Second batch appends separate small parquet file into same domain/dt partition
    batch2 = [
        {
            "event_id": "evt-gas-2",
            "timestamp": (base_ts + timedelta(minutes=5)).isoformat(),
            "machine_id": "M-10",
            "line_id": "line-gas-01",
            "machine_type": "gas-flow-meter",
            "domain": "gas-metering",
            "state": "RUNNING",
            "error_code": None,
            "metrics": {"temp_c": 25.0, "flow_nm3_h": 450.0, "pressure_bar": 12.4},
        }
    ]
    log_file.write_text("\n".join(json.dumps(e) for e in batch2) + "\n", encoding="utf-8")
    ing2 = validate_and_load_events(log_file)
    f2 = build_ml_features(ing2.valid_df, window_minutes=5, dataset_version="v1.1.0")
    write_partitioned_parquet(f2, out_dir, partition_layout="domain/dt", compression="zstd")

    gas_dir = out_dir / "domain=gas-metering" / "dt=2026-02-10"
    assert len(list(gas_dir.glob("*.parquet"))) == 2

    compacted = compact_parquet_partitions(out_dir, compression="zstd")
    assert len(compacted) == 2
    assert len(list(gas_dir.glob("*.parquet"))) == 1
    gas_df = pd.read_parquet(gas_dir / "part-compacted-00000.parquet")
    assert len(gas_df) == 2
    assert set(gas_df["primary_metric_name"]) == {"flow_nm3_h"}


def test_checkpoint_does_not_advance_when_the_database_write_fails(
    tmp_path: Path, monkeypatch
) -> None:
    """A failed PostgreSQL write must leave the readings unprocessed so the next run retries them."""
    import argparse

    import pytest
    from dataset_builder import build_dataset

    log_file = tmp_path / "telemetry.jsonl"
    base_ts = datetime(2026, 1, 15, 10, 0, 0, tzinfo=UTC)
    log_file.write_text(
        json.dumps(
            {
                "event_id": "evt-ckpt-1",
                "timestamp": base_ts.isoformat(),
                "machine_id": "M-01",
                "line_id": "line-01",
                "machine_type": "plc-controller",
                "state": "RUNNING",
                "temp_c": 55.0,
                "vibration_mm_s": 1.2,
                "cycle_ms": 900,
            }
        )
        + "\n",
        encoding="utf-8",
    )
    checkpoint_file = tmp_path / "state" / "checkpoint.json"
    args = argparse.Namespace(
        log_file=log_file,
        segments_dir=tmp_path / "segments",
        quarantine_file=tmp_path / "quarantine.jsonl",
        checkpoint_file=checkpoint_file,
        out_dir=tmp_path / "out",
        contract_file=None,
        expected_sample_sec=5.0,
        window_minutes=5,
        horizon_windows=1,
        dataset_version="v-test",
        partition_layout="domain/dt",
        compression="zstd",
        compact=False,
        upload_s3=False,
        write_postgres=True,
        mark_simulated=False,
        watermark_lookback_minutes=10,
        local_segment_retention_hours=48,
    )

    def failing_write(**_kwargs: object) -> None:
        raise ConnectionError("database unavailable")

    monkeypatch.setattr(build_dataset, "write_to_postgres", failing_write)
    with pytest.raises(ConnectionError):
        build_dataset.run_once(args)
    assert load_checkpoint(checkpoint_file).high_watermark_ts is None

    monkeypatch.setattr(build_dataset, "write_to_postgres", lambda **_kwargs: None)
    summary = build_dataset.run_once(args)
    assert summary["new_valid_events"] == 1
    assert load_checkpoint(checkpoint_file).high_watermark_ts is not None


def _builder_args(tmp_path: Path, log_file: Path, **overrides: object):
    import argparse

    values: dict[str, object] = {
        "log_file": log_file,
        "segments_dir": tmp_path / "segments",
        "quarantine_file": tmp_path / "quarantine.jsonl",
        "checkpoint_file": tmp_path / "state" / "checkpoint.json",
        "out_dir": tmp_path / "out",
        "contract_file": None,
        "expected_sample_sec": 5.0,
        "window_minutes": 5,
        "horizon_windows": 1,
        "dataset_version": "v-test",
        "partition_layout": "domain/dt",
        "compression": "zstd",
        "compact": False,
        "upload_s3": False,
        "write_postgres": True,
        "mark_simulated": False,
        "watermark_lookback_minutes": 0,
        "local_segment_retention_hours": 48,
    }
    values.update(overrides)
    return argparse.Namespace(**values)


def _event_line(event_id: str, ts: datetime, state: str = "RUNNING") -> str:
    return (
        json.dumps(
            {
                "event_id": event_id,
                "timestamp": ts.isoformat(),
                "machine_id": "M-01",
                "line_id": "line-01",
                "machine_type": "plc-controller",
                "state": state,
                "temp_c": 55.0,
                "cycle_ms": 900,
            }
        )
        + "\n"
    )


def test_label_uses_the_window_horizon_later_in_time_not_the_next_row(
    tmp_path: Path, monkeypatch
) -> None:
    """After a gap the next row is not the next window: its label stays unknown."""
    from dataset_builder import build_dataset

    base = datetime(2026, 1, 15, 10, 0, 0, tzinfo=UTC)
    log_file = tmp_path / "telemetry.jsonl"
    log_file.write_text(
        _event_line("g1", base)
        + _event_line("g2", base + timedelta(minutes=5), state="FAULT")
        # Gateway offline for two hours, then a faulty window.
        + _event_line("g3", base + timedelta(hours=2), state="FAULT"),
        encoding="utf-8",
    )
    captured: dict[str, pd.DataFrame] = {}
    monkeypatch.setattr(
        build_dataset, "write_to_postgres", lambda **kw: captured.update(features=kw["features"])
    )
    build_dataset.run_once(_builder_args(tmp_path, log_file))
    labels = captured["features"].sort_values("window_start")["will_fail_next_window"].tolist()
    assert labels[0] == 1  # 10:00 -> 10:05 is anomalous
    assert pd.isna(labels[1])  # 10:05 -> 10:10 does not exist (gap), not the 12:00 window
    assert pd.isna(labels[2])


def test_the_window_before_new_data_gets_its_label_on_the_next_run(
    tmp_path: Path, monkeypatch
) -> None:
    from dataset_builder import build_dataset

    base = datetime(2026, 1, 15, 10, 0, 0, tzinfo=UTC)
    log_file = tmp_path / "telemetry.jsonl"
    log_file.write_text(_event_line("r1", base), encoding="utf-8")
    captured: list[pd.DataFrame] = []
    monkeypatch.setattr(
        build_dataset, "write_to_postgres", lambda **kw: captured.append(kw["features"])
    )
    args = _builder_args(tmp_path, log_file)
    build_dataset.run_once(args)
    assert pd.isna(captured[-1].iloc[0]["will_fail_next_window"])

    with log_file.open("a", encoding="utf-8") as fh:
        fh.write(_event_line("r2", base + timedelta(minutes=5), state="FAULT"))
    build_dataset.run_once(args)
    second = captured[-1].set_index("window_start")
    assert second.loc[pd.Timestamp(base), "will_fail_next_window"] == 1

    # An idle cycle (no new readings) recomputes nothing.
    summary = build_dataset.run_once(args)
    assert summary["recomputed_events"] == 0
