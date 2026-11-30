from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import boto3
import duckdb
import pandas as pd
import psycopg
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

VALID_STATES = {"IDLE", "RUNNING", "DEGRADED", "FAULT", "MAINTENANCE"}

# Inclusive range of temp_c, as TEMP_C_RANGE in src/apiSchemas.ts of the server.
TEMP_C_MIN = -50.0
TEMP_C_MAX = 250.0
# Defaults of the server Job Configuration (src/serverConfig.ts): vibration p95 above which a
# manufacturing window is anomalous (vibrationP95Threshold) and temperature limit of the
# manufacturing domain (tempAnomalyThresholdC, which replaces the catalog limit there).
VIB_P95_ANOMALY_MM_S = 3.5
MANUFACTURING_TEMP_ANOMALY_C = 82.0

# Copy of the channel layout of the built-in machine catalog of the server
# (BUILTIN_MACHINE_CATALOG in src/machineCatalog.ts): type id, domain, primary and secondary
# channel with their units. tests/test_builder_channels.py fails when the two diverge.
# The fault thresholds (temp_fault_c, primary_fault) are those of the server catalog too, so the
# builder and the server flag the same windows as anomalous; the same test checks them.
MACHINE_SPECS: dict[str, dict[str, Any]] = {
    "plc-controller": {
        "type_id": "plc-controller",
        "domain": "manufacturing",
        "primary_key": "cycle_ms",
        "primary_unit": "ms",
        "secondary_key": "vibration_mm_s",
        "secondary_unit": "mm/s",
        "temp_fault_c": 82.0,
        "primary_fault": 1450.0,
    },
    "siemens-s7-1500": {
        "type_id": "siemens-s7-1500",
        "domain": "manufacturing",
        "primary_key": "cycle_ms",
        "primary_unit": "ms",
        "secondary_key": "vibration_mm_s",
        "secondary_unit": "mm/s",
        "temp_fault_c": 80.0,
        "primary_fault": 1280.0,
    },
    "rockwell-controllogix": {
        "type_id": "rockwell-controllogix",
        "domain": "manufacturing",
        "primary_key": "cycle_ms",
        "primary_unit": "ms",
        "secondary_key": "vibration_mm_s",
        "secondary_unit": "mm/s",
        "temp_fault_c": 82.0,
        "primary_fault": 1350.0,
    },
    "cnc-mill": {
        "type_id": "cnc-mill",
        "domain": "manufacturing",
        "primary_key": "vibration_mm_s",
        "primary_unit": "mm/s",
        "secondary_key": "cycle_ms",
        "secondary_unit": "ms",
        "temp_fault_c": 85.0,
        "primary_fault": 4.5,
    },
    "gas-flow-meter": {
        "type_id": "gas-flow-meter",
        "domain": "gas-metering",
        "primary_key": "flow_nm3_h",
        "primary_unit": "Nm3/h",
        "secondary_key": "pressure_bar",
        "secondary_unit": "bar",
        "temp_fault_c": 48.0,
        "primary_fault": 640.0,
    },
    "methane-compressor": {
        "type_id": "methane-compressor",
        "domain": "gas-metering",
        "primary_key": "pressure_bar",
        "primary_unit": "bar",
        "secondary_key": "flow_nm3_h",
        "secondary_unit": "Nm3/h",
        "temp_fault_c": 92.0,
        "primary_fault": 38.0,
    },
    "power-meter": {
        "type_id": "power-meter",
        "domain": "power-generation",
        "primary_key": "power_kw",
        "primary_unit": "kW",
        "secondary_key": "frequency_hz",
        "secondary_unit": "Hz",
        "temp_fault_c": 72.0,
        "primary_fault": 510.0,
    },
    "turbine-generator": {
        "type_id": "turbine-generator",
        "domain": "power-generation",
        "primary_key": "power_kw",
        "primary_unit": "kW",
        "secondary_key": "voltage_v",
        "secondary_unit": "V",
        "temp_fault_c": 96.0,
        "primary_fault": 1620.0,
    },
}

# Fallback rules of resolveMachineSpec (src/machineCatalog.ts) for a machine type that is not a
# catalog id: the first rule with a matching substring wins, in this order.
FUZZY_TYPE_RULES: tuple[tuple[tuple[str, ...], str], ...] = (
    (("s7", "siemens"), "siemens-s7-1500"),
    (("rockwell", "allen", "clx"), "rockwell-controllogix"),
    (("gas", "methane", "flow"), "gas-flow-meter"),
    (("comp",), "methane-compressor"),
    (("turb", "gen"), "turbine-generator"),
    (("power", "elec", "kwh"), "power-meter"),
    (("cnc", "mill"), "cnc-mill"),
)
DEFAULT_MACHINE_TYPE = "plc-controller"

# Optional channels: aggregated over the readings that carry them, null when none does.
FLOAT_FEATURE_COLUMNS = (
    "valid_sample_ratio",
    "primary_metric_mean",
    "primary_metric_p95",
    "primary_metric_max",
    "secondary_metric_mean",
    "temp_mean",
    "temp_max",
    "vibration_mean",
    "vibration_p95",
    "vibration_max",
    "cycle_ms_mean",
    "cycle_ms_std",
    "time_in_fault_sec",
    "availability_pct",
    "expected_sample_interval_sec",
)
INT_FEATURE_COLUMNS = (
    "window_minutes",
    "sample_count",
    "error_count",
    "fault_count",
    "degraded_count",
    "state_transitions_count",
    "missing_heartbeat_count",
    "is_anomalous_window",
    "will_fail_next_window",
    "state_known_count",
    "temp_sample_count",
    "secondary_sample_count",
    "vibration_sample_count",
    "cycle_sample_count",
)

FEATURE_COLUMNS = [
    "machine_id",
    "window_start",
    "window_minutes",
    "dt",
    "line_id",
    "machine_type",
    "domain",
    "sample_count",
    "valid_sample_ratio",
    "primary_metric_name",
    "primary_metric_unit",
    "primary_metric_mean",
    "primary_metric_p95",
    "primary_metric_max",
    "secondary_metric_name",
    "secondary_metric_unit",
    "secondary_metric_mean",
    "temp_mean",
    "temp_max",
    "vibration_mean",
    "vibration_p95",
    "vibration_max",
    "cycle_ms_mean",
    "cycle_ms_std",
    "error_count",
    "fault_count",
    "degraded_count",
    "state_transitions_count",
    "time_in_fault_sec",
    "missing_heartbeat_count",
    "is_anomalous_window",
    "will_fail_next_window",
    "dataset_version",
    "state_known_count",
    "availability_pct",
    "expected_sample_interval_sec",
    "temp_sample_count",
    "secondary_sample_count",
    "vibration_sample_count",
    "cycle_sample_count",
]


def resolve_machine_spec(machine_type: str) -> dict[str, Any]:
    """Catalog profile of a machine type, with the same fallback rules as the server."""
    normalized = machine_type.strip().lower()
    if normalized in MACHINE_SPECS:
        return MACHINE_SPECS[normalized]
    for needles, type_id in FUZZY_TYPE_RULES:
        if any(needle in normalized for needle in needles):
            return MACHINE_SPECS[type_id]
    return MACHINE_SPECS[DEFAULT_MACHINE_TYPE]


def _js_number(raw: Any) -> float:
    """``Number(raw)`` for a JSON number or a non-blank string, as the server reads channels."""
    if isinstance(raw, bool):
        return math.nan
    if isinstance(raw, int | float):
        return float(raw)
    if isinstance(raw, str) and raw.strip() and "_" not in raw:
        try:
            return float(raw.strip())
        except ValueError:
            return math.nan
    return math.nan


def validate_event_channels(
    machine_type: str, values: dict[str, Any]
) -> tuple[float, float | None] | str:
    """
    Channel rules of an event (server: validateEventChannels). The primary channel of the type
    is required and never replaced by another channel; temp_c is optional but range-checked
    when present. Returns ``(primary, temp)``, or the quarantine reason.
    """
    spec = resolve_machine_spec(machine_type)
    temp: float | None = None
    if values.get("temp_c") is not None:
        temp = _js_number(values["temp_c"])
        if not math.isfinite(temp) or not (TEMP_C_MIN <= temp <= TEMP_C_MAX):
            return "invalid_or_out_of_range_temp"
    raw_primary = values.get(spec["primary_key"])
    if raw_primary is None:
        return "missing_primary_metric"
    primary = _js_number(raw_primary)
    if not math.isfinite(primary) or (spec["primary_key"] != "temp_c" and primary < 0):
        return "invalid_primary_metric"
    return primary, temp


def read_optional_channel(values: dict[str, Any], key: str) -> float | None:
    """
    Value of an optional channel (secondary channel, vibration_mm_s, cycle_ms), or None when the
    event does not carry it or carries a value that is not valid for the channel (server:
    readOptionalChannel). A missing channel is never replaced by a default.
    """
    if values.get(key) is None:
        return None
    value = _js_number(values[key])
    if not math.isfinite(value):
        return None
    if key == "vibration_mm_s" and value < 0:
        return None
    if key == "cycle_ms" and value <= 0:
        return None
    return value


def _round_half_up(value: float) -> int:
    """``Math.round`` of the server (Python's round() rounds half to even)."""
    return math.floor(value + 0.5)


@dataclass
class IngestionResult:
    valid_df: pd.DataFrame
    quarantine_records: list[dict[str, Any]]
    total_raw_lines: int
    new_offset: int = 0
    file_inode: int | None = None


@dataclass
class BuilderCheckpoint:
    processed_segments: list[str]
    active_offset: int
    active_inode: int | None
    high_watermark_ts: str | None


def _payload_hash(reason: str, raw_line: str) -> str:
    return hashlib.sha256(f"{reason}:{raw_line}".encode()).hexdigest()[:16]


def load_checkpoint(checkpoint_path: Path | None) -> BuilderCheckpoint:
    if checkpoint_path is None or not checkpoint_path.exists():
        return BuilderCheckpoint(
            processed_segments=[],
            active_offset=0,
            active_inode=None,
            high_watermark_ts=None,
        )
    try:
        raw = json.loads(checkpoint_path.read_text(encoding="utf-8"))
        return BuilderCheckpoint(
            processed_segments=list(raw.get("processed_segments", [])),
            active_offset=int(raw.get("active_offset", 0)),
            active_inode=raw.get("active_inode"),
            high_watermark_ts=raw.get("high_watermark_ts"),
        )
    except (json.JSONDecodeError, TypeError, ValueError):
        return BuilderCheckpoint([], 0, None, None)


def save_checkpoint(checkpoint_path: Path | None, ckpt: BuilderCheckpoint) -> None:
    if checkpoint_path is None:
        return
    checkpoint_path.parent.mkdir(parents=True, exist_ok=True)
    checkpoint_path.write_text(
        json.dumps(
            {
                "processed_segments": ckpt.processed_segments,
                "active_offset": ckpt.active_offset,
                "active_inode": ckpt.active_inode,
                "high_watermark_ts": ckpt.high_watermark_ts,
                "updated_at": datetime.now(UTC).isoformat(),
            },
            indent=2,
        ),
        encoding="utf-8",
    )


def resolve_expected_sample_sec(contract_file: Path | None, fallback: float = 4.0) -> float:
    if contract_file is None or not contract_file.exists():
        return fallback
    try:
        data = json.loads(contract_file.read_text(encoding="utf-8"))
        val = float(data.get("expected_sample_sec", fallback))
        return max(0.25, val)
    except (json.JSONDecodeError, TypeError, ValueError):
        return fallback


def _normalize_event(item: dict[str, Any], raw_line: str) -> dict[str, Any] | str:
    """
    Normalized reading of a JSON object, or its quarantine reason. Same envelope and channel
    rules as the server ingest (src/simulationRunner.ts): machine_id and a parsable timestamp
    are required; state is optional (absent or null means unknown) but must be a known value
    when present; only the primary channel of the machine type is required.
    """
    machine_id = item.get("machine_id").strip() if isinstance(item.get("machine_id"), str) else ""
    ts: pd.Timestamp | None = None
    if isinstance(item.get("timestamp"), str):
        try:
            parsed = pd.to_datetime(item["timestamp"], utc=True)
            ts = None if pd.isna(parsed) else parsed
        except (TypeError, ValueError, OverflowError):
            ts = None
    raw_state = item.get("state")
    state: str | None = None
    state_valid = raw_state is None
    if isinstance(raw_state, str):
        state = raw_state.strip().upper()
        state_valid = state in VALID_STATES
    if not machine_id or ts is None or not state_valid:
        return "missing_or_invalid_envelope"

    raw_type = item.get("machine_type")
    machine_type = raw_type if isinstance(raw_type, str) and raw_type else DEFAULT_MACHINE_TYPE
    spec = resolve_machine_spec(machine_type)
    metrics = item.get("metrics")
    values: dict[str, Any] = metrics if isinstance(metrics, dict) else item
    channels = validate_event_channels(machine_type, values)
    if isinstance(channels, str):
        return channels
    primary, temp = channels
    # Optional channels stay None when the event does not carry them: no default is invented.
    secondary = read_optional_channel(values, spec["secondary_key"])
    vibration = read_optional_channel(values, "vibration_mm_s")
    cycle = read_optional_channel(values, "cycle_ms")

    line_id = item.get("line_id")
    error_code = item.get("error_code")
    # Polling interval declared by the gateway (envelope field, as read by the server).
    raw_interval = item.get("sample_interval_ms")
    sample_interval_ms: float | None = None
    if isinstance(raw_interval, (int, float)) and not isinstance(raw_interval, bool):
        if math.isfinite(raw_interval) and raw_interval > 0:
            sample_interval_ms = float(raw_interval)
    return {
        "event_id": str(item.get("event_id") or _payload_hash("event", raw_line)),
        "timestamp": ts,
        "machine_id": machine_id,
        "line_id": line_id if isinstance(line_id, str) and line_id else "line-01",
        "machine_type": machine_type,
        "domain": spec["domain"],
        "state": state,
        "error_code": error_code if isinstance(error_code, str) and error_code else None,
        "temp_c": None if temp is None else round(temp, 2),
        "vibration_mm_s": None if vibration is None else round(vibration, 3),
        "cycle_ms": None if cycle is None else _round_half_up(cycle),
        "primary_metric_name": spec["primary_key"],
        "primary_metric_value": round(primary, 3),
        "primary_metric_unit": spec["primary_unit"],
        "secondary_metric_name": spec["secondary_key"],
        "secondary_metric_value": None if secondary is None else round(secondary, 3),
        "secondary_metric_unit": spec["secondary_unit"],
        "sample_interval_ms": sample_interval_ms,
    }


def _coerce_event_dtypes(df: pd.DataFrame) -> pd.DataFrame:
    """
    Numeric dtypes for the channel columns even when every value is missing: an all-None
    column would be an object column, which DuckDB and Parquet would not type as a number.
    """
    for column in ("temp_c", "vibration_mm_s", "primary_metric_value", "secondary_metric_value"):
        df[column] = pd.to_numeric(df[column], errors="coerce").astype("float64")
    df["cycle_ms"] = pd.to_numeric(df["cycle_ms"], errors="coerce").astype("Int64")
    if "sample_interval_ms" in df.columns:
        df["sample_interval_ms"] = pd.to_numeric(df["sample_interval_ms"], errors="coerce").astype(
            "float64"
        )
    return df


def validate_and_load_events(
    log_path: Path,
    start_offset: int = 0,
) -> IngestionResult:
    valid_records: list[dict[str, Any]] = []
    quarantine_records: list[dict[str, Any]] = []
    total_raw_lines = 0

    if not log_path.exists():
        return IngestionResult(
            valid_df=pd.DataFrame(),
            quarantine_records=[],
            total_raw_lines=0,
            new_offset=0,
            file_inode=None,
        )

    stat = log_path.stat()
    inode = getattr(stat, "st_ino", None)
    safe_offset = start_offset if 0 <= start_offset <= stat.st_size else 0

    with log_path.open("rb") as f:
        f.seek(safe_offset)
        while True:
            raw_bytes = f.readline()
            if not raw_bytes:
                break
            stripped = raw_bytes.decode("utf-8", errors="replace").strip()
            if not stripped:
                continue
            total_raw_lines += 1

            def add_quarantine(reason: str, raw_line: str = stripped) -> None:
                quarantine_records.append(
                    {
                        "quarantine_id": _payload_hash(reason, raw_line),
                        "quarantined_at": datetime.now(UTC).isoformat(),
                        "source": "dataset_builder",
                        "error_reason": reason,
                        "raw_payload": raw_line,
                    }
                )

            try:
                item = json.loads(stripped)
            except json.JSONDecodeError:
                add_quarantine("json_decode_error")
                continue

            if not isinstance(item, dict):
                add_quarantine("invalid_json_object")
                continue

            event = _normalize_event(item, stripped)
            if isinstance(event, str):
                add_quarantine(event)
                continue
            valid_records.append(event)
        new_offset = f.tell()

    if not valid_records:
        return IngestionResult(
            valid_df=pd.DataFrame(),
            quarantine_records=quarantine_records,
            total_raw_lines=total_raw_lines,
            new_offset=new_offset,
            file_inode=inode,
        )

    df = _coerce_event_dtypes(pd.DataFrame.from_records(valid_records))
    df = df.drop_duplicates(subset=["event_id"], keep="last")
    df = df.sort_values(["machine_id", "timestamp", "event_id"]).reset_index(drop=True)
    return IngestionResult(
        valid_df=df,
        quarantine_records=quarantine_records,
        total_raw_lines=total_raw_lines,
        new_offset=new_offset,
        file_inode=inode,
    )


def ingest_incremental_sources(
    log_path: Path,
    segments_dir: Path | None,
    checkpoint: BuilderCheckpoint,
) -> tuple[IngestionResult, BuilderCheckpoint]:
    dfs: list[pd.DataFrame] = []
    quarantine_all: list[dict[str, Any]] = []
    total_lines = 0

    processed_segments = list(checkpoint.processed_segments)
    processed_set = set(processed_segments)

    if segments_dir is not None and segments_dir.exists():
        for seg_path in sorted(segments_dir.glob("telemetry.*.jsonl")):
            if seg_path.name in processed_set:
                continue
            seg_res = validate_and_load_events(seg_path, start_offset=0)
            total_lines += seg_res.total_raw_lines
            quarantine_all.extend(seg_res.quarantine_records)
            if not seg_res.valid_df.empty:
                dfs.append(seg_res.valid_df)
            processed_segments.append(seg_path.name)
            processed_set.add(seg_path.name)

    active_offset = checkpoint.active_offset
    if log_path.exists():
        stat = log_path.stat()
        current_inode = getattr(stat, "st_ino", None)
        if checkpoint.active_inode is not None and current_inode != checkpoint.active_inode:
            active_offset = 0
        elif stat.st_size < active_offset:
            active_offset = 0
    else:
        active_offset = 0

    active_res = validate_and_load_events(log_path, start_offset=active_offset)
    total_lines += active_res.total_raw_lines
    quarantine_all.extend(active_res.quarantine_records)
    if not active_res.valid_df.empty:
        dfs.append(active_res.valid_df)

    merged_df = (
        pd.concat(dfs, ignore_index=True)
        .drop_duplicates(subset=["event_id"], keep="last")
        .sort_values(["machine_id", "timestamp", "event_id"])
        .reset_index(drop=True)
        if dfs
        else pd.DataFrame()
    )

    next_watermark = checkpoint.high_watermark_ts
    if not merged_df.empty:
        max_ts = merged_df["timestamp"].max().isoformat()
        if next_watermark is None or max_ts > next_watermark:
            next_watermark = max_ts

    next_ckpt = BuilderCheckpoint(
        processed_segments=processed_segments[-500:],
        active_offset=active_res.new_offset,
        active_inode=active_res.file_inode,
        high_watermark_ts=next_watermark,
    )
    return (
        IngestionResult(
            valid_df=merged_df,
            quarantine_records=quarantine_all,
            total_raw_lines=total_lines,
            new_offset=active_res.new_offset,
            file_inode=active_res.file_inode,
        ),
        next_ckpt,
    )


def merge_and_prune_event_store(
    new_df: pd.DataFrame,
    staging_parquet: Path | None,
    min_affected_ts: pd.Timestamp | None,
    retention_hours: int = 24,
) -> pd.DataFrame:
    """
    Merge new events with local DuckDB-backed Parquet staging store, deduplicate by event_id,
    prune rows older than retention_hours via SQL, and return only the affected recompute window.
    """
    if staging_parquet is None:
        return new_df

    has_existing = staging_parquet.exists()
    has_new = not new_df.empty
    if not has_new:
        # Nothing changed: no window to recompute. Recomputing the whole store on every idle
        # cycle cost a full pass and rewrote its oldest window, cut by the retention prune, with
        # part of its readings.
        return pd.DataFrame()

    staging_parquet.parent.mkdir(parents=True, exist_ok=True)
    tmp_staging = staging_parquet.parent / f".staging-{uuid.uuid4().hex[:8]}.parquet"

    con = duckdb.connect()
    try:
        if has_existing:
            con.register("incoming_events", new_df)
            source_sql = f"""
                SELECT * FROM read_parquet('{staging_parquet}')
                UNION ALL BY NAME
                SELECT * FROM incoming_events
            """  # noqa: S608
        else:
            con.register("incoming_events", new_df)
            source_sql = "SELECT * FROM incoming_events"

        con.execute(
            f"""
            CREATE TEMP TABLE deduped_events AS
            SELECT * EXCLUDE (rn) FROM (
                SELECT *, ROW_NUMBER() OVER (
                    PARTITION BY event_id
                    ORDER BY timestamp DESC
                ) AS rn
                FROM ({source_sql})
            )
            WHERE rn = 1;
        """  # noqa: S608
        )

        con.execute(
            f"""
            COPY (
                WITH max_ref AS (SELECT MAX(timestamp) AS max_ts FROM deduped_events)
                SELECT d.*
                FROM deduped_events d, max_ref
                -- Cut on a whole UTC hour, so the oldest window kept is complete (windows up to 60 min).
                WHERE d.timestamp >= time_bucket(INTERVAL '1 hour', max_ref.max_ts - INTERVAL '{int(retention_hours)} hours')
                ORDER BY d.machine_id, d.timestamp, d.event_id
            ) TO '{tmp_staging}' (FORMAT PARQUET, COMPRESSION ZSTD);
        """  # noqa: S608
        )
        tmp_staging.replace(staging_parquet)

        if min_affected_ts is not None:
            cutoff_iso = min_affected_ts.isoformat()
            result = con.execute(
                f"SELECT * FROM read_parquet('{staging_parquet}') WHERE timestamp >= CAST(? AS TIMESTAMPTZ) ORDER BY machine_id, timestamp, event_id",  # noqa: S608
                [cutoff_iso],
            ).fetch_df()
        else:
            result = con.execute(
                f"SELECT * FROM read_parquet('{staging_parquet}') ORDER BY machine_id, timestamp, event_id"  # noqa: S608
            ).fetch_df()
        if not result.empty:
            result["timestamp"] = pd.to_datetime(result["timestamp"], utc=True)
        return result
    finally:
        con.close()


def prune_expired_segments(
    segments_dir: Path | None,
    processed_segments: list[str],
    retention_hours: int = 48,
) -> int:
    """Remove rotated JSONL segments older than retention_hours once already checkpointed."""
    if segments_dir is None or not segments_dir.exists():
        return 0
    processed_set = set(processed_segments)
    cutoff_ts = time.time() - (retention_hours * 3600)
    removed = 0
    for seg_path in segments_dir.glob("telemetry.*.jsonl"):
        if seg_path.name in processed_set and seg_path.stat().st_mtime < cutoff_ts:
            seg_path.unlink(missing_ok=True)
            removed += 1
    return removed


def write_quarantine_idempotent(quarantine_file: Path, new_records: list[dict[str, Any]]) -> int:
    """
    Append quarantined records idempotently using a compact .idx hash sidecar
    so large quarantine logs do not require full JSONL re-parsing every cycle.
    """
    if not new_records:
        return 0

    quarantine_file.parent.mkdir(parents=True, exist_ok=True)
    idx_file = quarantine_file.with_suffix(quarantine_file.suffix + ".idx")
    existing_ids: set[str] = set()

    if idx_file.exists():
        with idx_file.open("r", encoding="utf-8") as idxf:
            existing_ids = {line.strip() for line in idxf if line.strip()}
    elif quarantine_file.exists():
        with quarantine_file.open("r", encoding="utf-8") as qf:
            for line in qf:
                stripped = line.strip()
                if not stripped:
                    continue
                try:
                    obj = json.loads(stripped)
                    if isinstance(obj, dict) and "quarantine_id" in obj:
                        existing_ids.add(str(obj["quarantine_id"]))
                except json.JSONDecodeError:
                    continue
        if existing_ids:
            idx_file.write_text("\n".join(sorted(existing_ids)) + "\n", encoding="utf-8")

    added = 0
    new_idx_lines: list[str] = []
    with quarantine_file.open("a", encoding="utf-8") as qf:
        for rec in new_records:
            qid = str(rec["quarantine_id"])
            if qid not in existing_ids:
                qf.write(json.dumps(rec) + "\n")
                existing_ids.add(qid)
                new_idx_lines.append(qid)
                added += 1

    if new_idx_lines:
        with idx_file.open("a", encoding="utf-8") as idxf:
            idxf.write("\n".join(new_idx_lines) + "\n")
    return added


def _compute_time_in_fault_sec(group: pd.DataFrame, default_step_sec: float) -> float:
    ordered = group.sort_values("timestamp")
    states = ordered["state"].tolist()
    timestamps = ordered["timestamp"].tolist()
    if not states:
        return 0.0

    total_fault_sec = 0.0
    for idx, state in enumerate(states):
        if state != "FAULT":
            continue
        if idx + 1 < len(timestamps):
            delta = (timestamps[idx + 1] - timestamps[idx]).total_seconds()
            total_fault_sec += max(0.0, min(delta, default_step_sec * 3.0))
        else:
            total_fault_sec += default_step_sec
    return round(total_fault_sec, 2)


def _compute_state_transitions(group: pd.DataFrame) -> int:
    ordered = group.sort_values("timestamp")
    # Readings with an unknown state (null) are skipped: they are not a state change.
    states = [s for s in ordered["state"].tolist() if isinstance(s, str)]
    if len(states) <= 1:
        return 0
    return sum(1 for prev, curr in zip(states, states[1:], strict=False) if prev != curr)


def _availability_pct(
    window_sec: float, samples: int, known: int, fault_sec: float
) -> float | None:
    """
    Availability of a window in percent (server: availabilityPct): 100 x (1 - fault time /
    monitored time with a known state), the monitored time being the window length scaled by the
    share of readings with a known state. None when no reading had a known state.
    """
    if known <= 0 or samples <= 0:
        return None
    monitored_sec = window_sec * known / samples
    return round(max(0.0, min(100.0, 100.0 * (1.0 - fault_sec / monitored_sec))), 2)


def _p95(values: pd.Series) -> float:
    """95th percentile as the server computes it: sorted[floor(0.95 x (n - 1))]."""
    return float(values.quantile(0.95, interpolation="lower"))


def _rounded(value: float | None, digits: int) -> float | None:
    return None if value is None else round(value, digits)


def coerce_feature_dtypes(features: pd.DataFrame) -> pd.DataFrame:
    """
    Fixed column types for feature rows: float64 (missing = null) for the measures and nullable
    Int64 for the counts, so every Parquet file of the dataset has the same schema even when a
    batch has no value at all for an optional channel.
    """
    for column in FLOAT_FEATURE_COLUMNS:
        if column in features.columns:
            features[column] = pd.to_numeric(features[column], errors="coerce").astype("float64")
    for column in INT_FEATURE_COLUMNS:
        if column in features.columns:
            features[column] = pd.to_numeric(features[column], errors="coerce").astype("Int64")
    return features


def build_ml_features(
    df: pd.DataFrame,
    window_minutes: int = 5,
    expected_sample_sec: float = 4.0,
    horizon_windows: int = 1,
    dataset_version: str = "v1",
    temp_anomaly_c: float = MANUFACTURING_TEMP_ANOMALY_C,
    vibration_p95_threshold: float = VIB_P95_ANOMALY_MM_S,
) -> pd.DataFrame:
    """
    One feature row per machine and window, with the semantics of the server windows: the primary
    channel is in every reading; temperature, the secondary channel, vibration and cycle time are
    aggregated over the readings that carry them (``*_sample_count``) and are null when none does.
    """
    if df.empty:
        return coerce_feature_dtypes(pd.DataFrame(columns=FEATURE_COLUMNS))

    work = df.copy()
    work["window_start"] = work["timestamp"].dt.floor(f"{window_minutes}min")
    window_sec = window_minutes * 60.0

    rows: list[dict[str, Any]] = []
    for (machine_id, window_start), grp in work.groupby(["machine_id", "window_start"], sort=True):
        sample_count = int(len(grp))
        # The interval the gateway declares for its connection (latest in the window) wins over
        # the kit-wide expected interval, as on the server: a 1 s Modbus poll and a 10 s meter
        # are judged against their own cadence.
        step_sec = float(expected_sample_sec)
        if "sample_interval_ms" in grp.columns:
            declared = grp.sort_values("timestamp")["sample_interval_ms"].dropna()
            if len(declared):
                step_sec = float(declared.iloc[-1]) / 1000.0
        expected_samples = max(1, int(window_sec / step_sec))
        fault_count = int((grp["state"] == "FAULT").sum())
        degraded_count = int((grp["state"] == "DEGRADED").sum())
        error_count = int(grp["error_code"].notna().sum())
        state_known_count = int(grp["state"].notna().sum())

        machine_type = str(grp["machine_type"].mode().iloc[0])
        spec = resolve_machine_spec(machine_type)
        domain = str(grp["domain"].mode().iloc[0])

        primary = grp["primary_metric_value"].astype(float)
        secondary = grp["secondary_metric_value"].dropna().astype(float)
        temp = grp["temp_c"].dropna().astype(float)
        vib = grp["vibration_mm_s"].dropna().astype(float)
        cycle = grp["cycle_ms"].dropna().astype(float)

        primary_max = round(float(primary.max()), 3)
        temp_max = _rounded(float(temp.max()) if len(temp) else None, 3)
        vib_p95 = _rounded(_p95(vib) if len(vib) else None, 3)
        cycle_std = float(cycle.std(ddof=0)) if len(cycle) > 1 else 0.0

        transitions = _compute_state_transitions(grp)
        fault_sec = _compute_time_in_fault_sec(grp, default_step_sec=step_sec)
        missing_hb = max(0, expected_samples - sample_count)
        valid_ratio = round(min(1.0, sample_count / float(expected_samples)), 4)

        # Same rule as the server (materializeBucket): the manufacturing temperature limit comes
        # from the job configuration, the others from the machine catalog.
        temp_limit = temp_anomaly_c if domain == "manufacturing" else spec["temp_fault_c"]
        is_anomalous = int(
            fault_count > 0
            or degraded_count >= 2
            or (temp_max is not None and temp_max > temp_limit)
            or primary_max > spec["primary_fault"]
            or (
                domain == "manufacturing"
                and vib_p95 is not None
                and vib_p95 > vibration_p95_threshold
            )
        )

        rows.append(
            {
                "machine_id": str(machine_id),
                "window_start": window_start,
                "window_minutes": int(window_minutes),
                "dt": window_start.strftime("%Y-%m-%d"),
                "line_id": str(grp["line_id"].mode().iloc[0]),
                "machine_type": machine_type,
                "domain": domain,
                "sample_count": sample_count,
                "valid_sample_ratio": valid_ratio,
                "primary_metric_name": spec["primary_key"],
                "primary_metric_unit": spec["primary_unit"],
                "primary_metric_mean": round(float(primary.mean()), 3),
                "primary_metric_p95": round(_p95(primary), 3),
                "primary_metric_max": primary_max,
                "secondary_metric_name": spec["secondary_key"],
                "secondary_metric_unit": spec["secondary_unit"],
                "secondary_metric_mean": _rounded(
                    float(secondary.mean()) if len(secondary) else None, 3
                ),
                "temp_mean": _rounded(float(temp.mean()) if len(temp) else None, 3),
                "temp_max": temp_max,
                "vibration_mean": _rounded(float(vib.mean()) if len(vib) else None, 3),
                "vibration_p95": vib_p95,
                "vibration_max": _rounded(float(vib.max()) if len(vib) else None, 3),
                "cycle_ms_mean": _rounded(float(cycle.mean()) if len(cycle) else None, 2),
                "cycle_ms_std": round(cycle_std, 2) if len(cycle) else None,
                "error_count": error_count,
                "fault_count": fault_count,
                "degraded_count": degraded_count,
                "state_transitions_count": transitions,
                "time_in_fault_sec": fault_sec,
                "missing_heartbeat_count": missing_hb,
                "is_anomalous_window": is_anomalous,
                "will_fail_next_window": pd.NA,
                "dataset_version": dataset_version,
                "state_known_count": state_known_count,
                "availability_pct": _availability_pct(
                    window_sec, sample_count, state_known_count, fault_sec
                ),
                "expected_sample_interval_sec": round(step_sec, 3),
                "temp_sample_count": int(len(temp)),
                "secondary_sample_count": int(len(secondary)),
                "vibration_sample_count": int(len(vib)),
                "cycle_sample_count": int(len(cycle)),
            }
        )

    out_df = coerce_feature_dtypes(pd.DataFrame.from_records(rows, columns=FEATURE_COLUMNS))
    out_df = out_df.sort_values(["machine_id", "window_start"]).reset_index(drop=True)

    # Anti-leakage predictive target: label window t with the anomaly flag of the window that
    # starts horizon_windows window-lengths later in time (same rule as the server). Matching by
    # time, not by row position: after a gap the next row can be hours later, and a missing
    # future window leaves the label unknown (NULL).
    if horizon_windows >= 1 and not out_df.empty:
        future = out_df[["machine_id", "window_start", "is_anomalous_window"]].rename(
            columns={"window_start": "future_start", "is_anomalous_window": "future_flag"}
        )
        lookup = out_df[["machine_id", "window_start"]].assign(
            future_start=out_df["window_start"]
            + pd.Timedelta(minutes=window_minutes * horizon_windows)
        )
        matched = lookup.merge(future, on=["machine_id", "future_start"], how="left")
        out_df["will_fail_next_window"] = matched["future_flag"].astype("Int64").to_numpy()

    return out_df.sort_values(["dt", "machine_id", "window_start"]).reset_index(drop=True)


def write_partitioned_parquet(
    features: pd.DataFrame,
    out_dir: Path,
    partition_layout: str = "dt/machine_id",
    compression: str = "zstd",
) -> list[Path]:
    written_files: list[Path] = []
    if features.empty:
        return written_files

    if partition_layout == "domain/dt":
        for (domain_val, dt_val), part_df in features.groupby(["domain", "dt"], sort=True):
            part_dir = out_dir / f"domain={domain_val}" / f"dt={dt_val}"
            part_dir.mkdir(parents=True, exist_ok=True)
            batch_file = part_dir / f"batch-{uuid.uuid4().hex[:8]}.parquet"
            incoming = (
                part_df.drop(columns=["domain", "dt"])
                .sort_values(["machine_id", "window_start"])
                .copy()
            )
            incoming.to_parquet(batch_file, index=False, compression=compression)
            written_files.append(batch_file)
        return written_files

    for (dt_val, machine_id), part_df in features.groupby(["dt", "machine_id"], sort=True):
        part_dir = out_dir / f"dt={dt_val}" / f"machine_id={machine_id}"
        part_dir.mkdir(parents=True, exist_ok=True)
        part_file = part_dir / "part-00000.parquet"
        incoming = part_df.drop(columns=["dt", "machine_id"]).copy()

        # Idempotent partition merge so incremental batches never erase earlier windows on the same day
        if part_file.exists():
            existing = pd.read_parquet(part_file)
            combined = pd.concat([existing, incoming], ignore_index=True)
            combined = coerce_feature_dtypes(
                combined.drop_duplicates(
                    subset=["window_start", "window_minutes"], keep="last"
                ).sort_values("window_start")
            )
            combined.to_parquet(part_file, index=False, compression=compression)
        else:
            incoming.to_parquet(part_file, index=False, compression=compression)
        written_files.append(part_file)
    return written_files


def _partition_keys(part_dir: Path, out_dir: Path) -> list[str]:
    """Hive partition keys of a directory below ``out_dir`` (``domain=x/dt=y`` -> domain, dt)."""
    return [
        segment.split("=", 1)[0]
        for segment in part_dir.relative_to(out_dir).parts
        if "=" in segment
    ]


def _quote_ident(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def compact_parquet_partitions(out_dir: Path, compression: str = "zstd") -> list[Path]:
    """
    Small-file compaction with DuckDB: consolidates the append-only batch-*.parquet files of
    each partition directory into one sorted, deduplicated Parquet file.

    Partition values live only in the directory names (hive layout). The files are read with
    ``hive_partitioning=false`` and any column named like a partition key is dropped: otherwise
    the compacted file would carry ``domain``/``dt`` (or ``machine_id``) twice, and readers of
    the dataset root such as pandas/pyarrow fail on the duplicated fields. A lone file that
    still contains such columns (written by an earlier release) is rewritten the same way.
    """
    compacted_files: list[Path] = []
    if not out_dir.exists():
        return compacted_files

    con = duckdb.connect()
    try:
        for part_dir in sorted({p.parent for p in out_dir.rglob("*.parquet")}):
            parquet_inputs = sorted(part_dir.glob("*.parquet"))
            if not parquet_inputs:
                continue
            source = (
                f"read_parquet('{part_dir / '*.parquet'}', union_by_name=true, "
                "hive_partitioning=false)"
            )
            cols = [r[0] for r in con.execute(f"DESCRIBE SELECT * FROM {source}").fetchall()]  # noqa: S608
            stale_keys = [k for k in _partition_keys(part_dir, out_dir) if k in cols]
            if len(parquet_inputs) == 1 and not stale_keys:
                compacted_files.append(parquet_inputs[0])
                continue

            dedup_keys = [k for k in ("machine_id", "window_start", "window_minutes") if k in cols]
            exclude = ", ".join(_quote_ident(k) for k in ["rn", *stale_keys])
            partition_by = ", ".join(_quote_ident(k) for k in dedup_keys)
            order_by = ", ".join(_quote_ident(k) for k in dedup_keys if k != "window_minutes")
            tmp_target = part_dir / f".compact-{uuid.uuid4().hex[:8]}.parquet"
            final_target = part_dir / "part-compacted-00000.parquet"
            con.execute(
                f"""
                COPY (
                    SELECT * EXCLUDE ({exclude}) FROM (
                        SELECT *, ROW_NUMBER() OVER (
                            PARTITION BY {partition_by} ORDER BY sample_count DESC
                        ) AS rn
                        FROM {source}
                    )
                    WHERE rn = 1
                    ORDER BY {order_by}
                ) TO '{tmp_target}' (FORMAT PARQUET, COMPRESSION '{compression.upper()}');
                """  # noqa: S608
            )
            for old_file in parquet_inputs:
                old_file.unlink(missing_ok=True)
            tmp_target.replace(final_target)
            compacted_files.append(final_target)
    finally:
        con.close()
    return compacted_files


def _build_s3_client(cold: bool = False) -> Any | None:
    endpoint = os.getenv("S3_COLD_ENDPOINT") if cold else os.getenv("S3_ENDPOINT")
    access_key = os.getenv("S3_COLD_ACCESS_KEY") if cold else os.getenv("S3_ACCESS_KEY")
    secret_key = os.getenv("S3_COLD_SECRET_KEY") if cold else os.getenv("S3_SECRET_KEY")
    if cold and not endpoint:
        endpoint = os.getenv("S3_ENDPOINT")
        access_key = os.getenv("S3_ACCESS_KEY")
        secret_key = os.getenv("S3_SECRET_KEY")
    if not endpoint or not access_key or not secret_key:
        return None
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        region_name="us-east-1",
        config=Config(s3={"addressing_style": "path"}),
    )


def _ensure_bucket(s3_client: Any, bucket: str) -> None:
    try:
        s3_client.head_bucket(Bucket=bucket)
    except ClientError:
        s3_client.create_bucket(Bucket=bucket)


def upload_artifacts_to_s3(
    out_dir: Path,
    parquet_files: list[Path],
    quarantine_file: Path,
    dataset_version: str,
) -> str | None:
    s3_cold_client = _build_s3_client(cold=True)
    if s3_cold_client is None:
        return None

    ml_bucket = os.getenv("S3_COLD_BUCKET", "machine-ml-cold")
    quarantine_bucket = os.getenv("S3_QUARANTINE_BUCKET", "machine-quarantine")
    s3_prefix = f"lakehouse/{dataset_version}"

    try:
        _ensure_bucket(s3_cold_client, ml_bucket)
        for pfile in parquet_files:
            rel_path = pfile.relative_to(out_dir).as_posix()
            s3_cold_client.upload_file(str(pfile), ml_bucket, f"{s3_prefix}/{rel_path}")

        if quarantine_file.exists():
            _ensure_bucket(s3_cold_client, quarantine_bucket)
            day_prefix = datetime.now(UTC).strftime("%Y-%m-%d")
            s3_cold_client.upload_file(
                str(quarantine_file),
                quarantine_bucket,
                f"quarantine/dt={day_prefix}/quarantine.jsonl",
            )
        return f"s3://{ml_bucket}/{s3_prefix}"
    except (BotoCoreError, ClientError) as exc:
        print(f"WARN: S3 cold upload failed: {exc}")
        return None


# Columns written to ml_machine_features: the feature columns plus is_simulated. Rows are real
# plant data unless the builder runs on the kit simulator output (--mark-simulated).
PG_FEATURE_COLUMNS = [*FEATURE_COLUMNS, "is_simulated"]
_PG_KEY_COLUMNS = {"dt", "machine_id", "window_start", "window_minutes"}
_PG_UPDATES = ",\n    ".join(
    "will_fail_next_window = COALESCE(EXCLUDED.will_fail_next_window, "
    "ml_machine_features.will_fail_next_window)"
    if column == "will_fail_next_window"
    else f"{column} = EXCLUDED.{column}"
    for column in PG_FEATURE_COLUMNS
    if column not in _PG_KEY_COLUMNS
)
# Same conflict rule as the server (src/db.ts upsertFeatureRows): a simulated row never replaces
# a real one, a real row replaces a simulated one.
FEATURE_UPSERT_SQL = f"""
INSERT INTO ml_machine_features ({", ".join(PG_FEATURE_COLUMNS)})
VALUES ({", ".join(["%s"] * len(PG_FEATURE_COLUMNS))})
ON CONFLICT (dt, machine_id, window_start, window_minutes)
DO UPDATE SET
    {_PG_UPDATES},
    updated_at = NOW()
WHERE NOT (EXCLUDED.is_simulated AND NOT ml_machine_features.is_simulated)
"""  # noqa: S608 - column names are module constants


def _postgres_feature_row(row: dict[str, Any], simulated: bool = False) -> tuple[Any, ...]:
    """Parameters of one feature row, with None (SQL NULL) for every missing value."""
    values: list[Any] = []
    for column in PG_FEATURE_COLUMNS:
        if column == "is_simulated":
            values.append(simulated)
            continue
        value = row[column]
        if value is None or (not isinstance(value, str) and pd.isna(value)):
            values.append(None)
        elif column == "window_start":
            values.append(pd.Timestamp(value).to_pydatetime())
        elif column in INT_FEATURE_COLUMNS:
            values.append(int(value))
        elif column in FLOAT_FEATURE_COLUMNS:
            values.append(float(value))
        else:
            values.append(str(value))
    return tuple(values)


def write_to_postgres(
    features: pd.DataFrame,
    run_id: str,
    started_at: datetime,
    finished_at: datetime,
    window_minutes: int,
    total_raw_lines: int,
    new_lines_processed: int,
    valid_events: int,
    quarantined_events: int,
    high_watermark_ts: str | None,
    dataset_version: str,
    s3_prefix: str | None,
    simulated: bool = False,
) -> None:
    pg_dsn = os.getenv("PG_DSN")
    if not pg_dsn:
        return

    with psycopg.connect(pg_dsn) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO pipeline_runs (
                    run_id, started_at, finished_at, window_minutes,
                    total_raw_lines, new_lines_processed, valid_events, quarantined_events,
                    feature_rows_written, high_watermark_ts, dataset_version, s3_prefix
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (run_id) DO NOTHING
                """,
                (
                    run_id,
                    started_at,
                    finished_at,
                    window_minutes,
                    total_raw_lines,
                    new_lines_processed,
                    valid_events,
                    quarantined_events,
                    len(features),
                    pd.to_datetime(high_watermark_ts, utc=True).to_pydatetime()
                    if high_watermark_ts
                    else None,
                    dataset_version,
                    s3_prefix,
                ),
            )

            rows = [_postgres_feature_row(r, simulated) for r in features.to_dict("records")]
            if rows:
                cur.executemany(FEATURE_UPSERT_SQL, rows)
        conn.commit()


def run_once(args: argparse.Namespace) -> dict[str, Any]:
    started_at = datetime.now(UTC)
    checkpoint = load_checkpoint(args.checkpoint_file)
    ingestion, next_ckpt = ingest_incremental_sources(
        log_path=args.log_file,
        segments_dir=args.segments_dir,
        checkpoint=checkpoint,
    )
    write_quarantine_idempotent(args.quarantine_file, ingestion.quarantine_records)

    min_affected_ts: pd.Timestamp | None = None
    if not ingestion.valid_df.empty and checkpoint.high_watermark_ts is not None:
        wm = pd.to_datetime(checkpoint.high_watermark_ts, utc=True) - timedelta(
            minutes=args.watermark_lookback_minutes
        )
        earliest_new = ingestion.valid_df["timestamp"].min()
        # Back by horizon_windows more windows: the windows before the first changed one get
        # their label from it, so they are recomputed too (otherwise their label stays NULL).
        min_affected_ts = min(wm, earliest_new).floor(f"{args.window_minutes}min") - timedelta(
            minutes=args.window_minutes * args.horizon_windows
        )

    staging_parquet = (
        args.checkpoint_file.parent / "normalized_events.parquet"
        if args.checkpoint_file is not None
        else None
    )
    recompute_df = merge_and_prune_event_store(
        new_df=ingestion.valid_df,
        staging_parquet=staging_parquet,
        min_affected_ts=min_affected_ts,
    )

    expected_sample_sec = resolve_expected_sample_sec(
        args.contract_file,
        fallback=args.expected_sample_sec,
    )
    features = build_ml_features(
        recompute_df,
        window_minutes=args.window_minutes,
        expected_sample_sec=expected_sample_sec,
        horizon_windows=args.horizon_windows,
        dataset_version=args.dataset_version,
        temp_anomaly_c=getattr(args, "temp_anomaly_c", MANUFACTURING_TEMP_ANOMALY_C),
        vibration_p95_threshold=getattr(args, "vibration_p95_threshold", VIB_P95_ANOMALY_MM_S),
    )
    parquet_files = write_partitioned_parquet(
        features,
        args.out_dir,
        partition_layout=args.partition_layout,
        compression=args.compression,
    )
    if args.compact:
        parquet_files = compact_parquet_partitions(args.out_dir, compression=args.compression)

    s3_prefix = None
    if args.upload_s3:
        s3_prefix = upload_artifacts_to_s3(
            out_dir=args.out_dir,
            parquet_files=parquet_files,
            quarantine_file=args.quarantine_file,
            dataset_version=args.dataset_version,
        )

    finished_at = datetime.now(UTC)
    if args.write_postgres:
        write_to_postgres(
            features=features,
            run_id=f"run-{uuid.uuid4().hex[:12]}",
            started_at=started_at,
            finished_at=finished_at,
            window_minutes=args.window_minutes,
            total_raw_lines=ingestion.total_raw_lines,
            new_lines_processed=ingestion.total_raw_lines,
            valid_events=len(ingestion.valid_df),
            quarantined_events=len(ingestion.quarantine_records),
            high_watermark_ts=next_ckpt.high_watermark_ts,
            dataset_version=args.dataset_version,
            s3_prefix=s3_prefix,
            simulated=args.mark_simulated,
        )

    # The checkpoint moves forward only once every output of the run is durable (Parquet,
    # object store, PostgreSQL). Saved earlier, a failed upload or database write would leave
    # the new readings marked as processed and they would never reach the feature mart.
    save_checkpoint(args.checkpoint_file, next_ckpt)
    # Rotated segments are deleted only after the checkpoint that records them as processed.
    pruned_segments = prune_expired_segments(
        args.segments_dir,
        next_ckpt.processed_segments,
        retention_hours=args.local_segment_retention_hours,
    )

    summary = {
        "new_raw_lines": ingestion.total_raw_lines,
        "new_valid_events": len(ingestion.valid_df),
        "recomputed_events": len(recompute_df),
        "quarantined_events": len(ingestion.quarantine_records),
        "feature_rows": len(features),
        "parquet_partitions": len(parquet_files),
        "pruned_local_segments": pruned_segments,
        "high_watermark_ts": next_ckpt.high_watermark_ts,
        "expected_sample_sec": expected_sample_sec,
        "s3_prefix": s3_prefix,
    }
    print(json.dumps(summary), flush=True)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Incremental watermark ML & Lakehouse dataset builder"
    )
    parser.add_argument("--log-file", type=Path, default=Path("/var/log/machines/telemetry.jsonl"))
    parser.add_argument("--segments-dir", type=Path, default=Path("/var/log/machines/segments"))
    parser.add_argument(
        "--quarantine-file", type=Path, default=Path("/var/log/machines/quarantine.jsonl")
    )
    parser.add_argument("--checkpoint-file", type=Path, default=None)
    parser.add_argument("--contract-file", type=Path, default=None)
    parser.add_argument("--out-dir", type=Path, default=Path("/var/log/machines/ml_dataset"))
    parser.add_argument("--window-minutes", type=int, default=5)
    parser.add_argument("--watermark-lookback-minutes", type=int, default=15)
    parser.add_argument("--horizon-windows", type=int, default=1)
    parser.add_argument(
        "--temp-anomaly-c",
        type=float,
        default=MANUFACTURING_TEMP_ANOMALY_C,
        help="Temperature limit of manufacturing machines (server: tempAnomalyThresholdC)",
    )
    parser.add_argument(
        "--vibration-p95-threshold",
        type=float,
        default=VIB_P95_ANOMALY_MM_S,
        help="Vibration p95 limit of manufacturing machines (server: vibrationP95Threshold)",
    )
    parser.add_argument("--expected-sample-sec", type=float, default=4.0)
    parser.add_argument("--dataset-version", type=str, default="v1")
    parser.add_argument("--partition-layout", type=str, default="domain/dt")
    parser.add_argument("--compression", type=str, default="zstd")
    parser.add_argument("--local-segment-retention-hours", type=int, default=48)
    parser.add_argument("--compact", action="store_true")
    parser.add_argument("--watch-interval-sec", type=float, default=0.0)
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--upload-s3", action="store_true")
    parser.add_argument("--write-postgres", action="store_true")
    parser.add_argument(
        "--mark-simulated",
        action="store_true",
        help="Mark the PostgreSQL rows as simulated (the input is the kit simulator, not a plant)",
    )
    args = parser.parse_args()

    if args.once or args.watch_interval_sec <= 0:
        run_once(args)
        return

    while True:
        try:
            run_once(args)
        except Exception as exc:  # noqa: BLE001
            print(json.dumps({"level": "ERROR", "message": str(exc)}), flush=True)
        time.sleep(args.watch_interval_sec)


if __name__ == "__main__":
    main()
