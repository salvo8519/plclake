# The telemetry envelope

Every reading that reaches PLCLake has the same shape: the telemetry envelope. This page
explains what the platform does with each field, when a reading is quarantined and what the
sender gets back. The field list itself is in the [dataset schema](../reference/dataset-schema.md).

## One reading, one machine, one moment

A reading describes one machine at one moment: who it is (`machine_id`, `line_id`,
`machine_type`), when (`timestamp`), with which values (`metrics`) and, when the sender knows
it, in which state (`state`). The edge gateway builds envelopes from the values it polls; other senders can post
envelopes to `POST /api/v1/ingest/batch` themselves.

```json
{
  "events": [
    {
      "event_id": "gw-press-01-6f1c2a9e0b7d4d4f8a51c3e2b9d07a14",
      "timestamp": "2026-11-29T08:15:00Z",
      "machine_id": "press-01",
      "line_id": "line-01",
      "machine_type": "siemens-s7-1500",
      "state": "RUNNING",
      "error_code": null,
      "metrics": { "temp_c": 41.5, "cycle_ms": 980, "vibration_mm_s": 1.2 },
      "sample_interval_ms": 1000
    }
  ]
}
```

| Field | What the platform does with it |
| --- | --- |
| `event_id` | Key for deduplication. When it is missing, the platform derives one from a hash of the reading. |
| `timestamp` | Places the reading in its time window. Must carry a UTC offset; readings more than 5 minutes in the future are quarantined. The edge gateway uses the time reported by the device when there is one, otherwise its own clock. |
| `machine_id`, `line_id` | Identify the machine in windows, views and alerts. A missing `line_id` becomes `line-01` (permissive mode). |
| `machine_type` | Selects the catalog type, which decides the domain, the primary and secondary channel and their units. The `domain` of the envelope is not used: the catalog decides it. |
| `state` | Optional. One of `IDLE`, `RUNNING`, `DEGRADED`, `FAULT`, `MAINTENANCE`. Drives fault counts, time in fault, availability and anomalies; the severity `level` is derived from it. A reading without a state (or with `null`) has an unknown state: it is aggregated, but it never counts as running, available or faulted (see [Unknown state](#unknown-state)). Any other value is quarantined. |
| `error_code` | Optional. Counted as an error unless it is in the list of ignored codes of the job configuration. |
| `metrics` | Numeric values by channel name. The primary channel of the catalog type of `machine_type` is required (for example `cycle_ms` for a PLC, `power_kw` for a power meter, `flow_nm3_h` for a gas meter). `temp_c` is optional; when present it must be between -50 and 250 °C. The primary and secondary channels are aggregated in their own columns; other channels go to `custom_metrics_json`. |
| `sample_interval_ms` | Optional. Sampling interval of the source in milliseconds (the edge gateway sends the poll interval of the connection). It sets the samples expected in a window (see [Data quality columns](#data-quality-columns)). |
| `source_protocol`, `source_host` | Optional, sent by the edge gateway: protocol and device address of the reading. Accepted in both modes, not stored. |

## Permissive and strict validation

The ingest endpoint has two validation modes, chosen by the sender per request.

| Mode | How to select it | Behaviour |
| --- | --- | --- |
| Permissive (default) | nothing | Accepts `events` or a single `event`, camel-case aliases such as `machineId`, and unknown extra fields (which are not stored). Each reading is checked on its own: invalid ones are quarantined, the rest of the batch is accepted. |
| Strict | header `X-Validation-Mode: strict` or `?mode=strict` | The whole batch must match the schema exactly, unknown fields included; otherwise the request is refused with `400` and the list of problems, and nothing is ingested. |

The edge gateway uses the permissive mode. Integrations that want an error at the first
mistake use the strict mode.

## Quarantine

A reading that cannot be trusted is not silently dropped: it is quarantined with a reason, and
the console shows it with its original content.

| Reason | Cause |
| --- | --- |
| `invalid_json_object` | The item is not a JSON object |
| `missing_or_invalid_envelope` | `machine_id` or a parsable `timestamp` is missing, or `state` is present but not one of the five values |
| `timestamp_in_future` | The timestamp is more than 5 minutes ahead of the server clock |
| `timestamp_too_old` | The timestamp is older than `INGEST_MAX_EVENT_AGE_DAYS` (30 days by default) |
| `timestamp_without_offset` | The timestamp has no UTC offset (`Z` or `+01:00`): its time zone is unknown |
| `duplicate_gateway` | Another edge gateway is delivering the same machine at the same time: this reading is its second copy |
| `oversized_machine_id`, `oversized_line_id`, `oversized_site_id`, `oversized_event_id`, `oversized_error_code` | An identifier longer than 64 characters (128 for `event_id`) |
| `too_many_metrics`, `oversized_metric_key` | More than 64 metrics, or a metric name longer than 64 characters |
| `invalid_sample_interval` | `sample_interval_ms` is not a number from 1 to 86,400,000 |
| `invalid_or_out_of_range_temp` | `temp_c` is present but not a number, or outside -50 to 250 °C |
| `missing_primary_metric` | The primary channel of the catalog type of `machine_type` is missing |
| `invalid_primary_metric` | The primary channel of the catalog type is negative or not a number |

!!! warning "Every reading needs the primary channel of its type"
    Bind one tag of each connection to the primary channel of its catalog type. A reading
    without it is quarantined with `missing_primary_metric`: the platform never fills a missing
    channel with the value of another one. Temperature is optional; windows without any
    `temp_c` reading have `temp_mean` and `temp_max` set to null.

In strict mode the same rules refuse the whole batch with `400` (the problems list names the
missing channel). The platform keeps the latest 200 quarantine records in memory for the
console; with PostgreSQL they are also stored in the table `ingest_quarantine` for 30 days (at
most 100,000 records), with reason, time, the first 4,096 characters of the payload and a hash
that identifies it. The counters are kept for the whole run.

## Unknown state

Availability, fault counts and time in fault are computed only over readings with a known
state. Each feature window carries `state_known_count`; its `availability_pct` is null when no
reading of the window had a state, and so are `availability_oee_pct` in the daily view and in
`GET /api/v1/ba/kpi` for a day without any. When a window mixes readings with and without a
state, the monitored time is the window length scaled by the share of readings with a state.
Readings without a state never make a machine look available: missing information stays null.

## Data quality columns

`valid_sample_ratio` and `missing_heartbeat_count` compare the readings received in a window
with the readings expected. The expected count is the window length divided by the sampling
interval of the source: the `sample_interval_ms` sent with the readings (the latest value in the
window), otherwise the median interval between the readings of the window. With fewer than two
reading times and no `sample_interval_ms` the interval cannot be determined: the window counts
as complete (`valid_sample_ratio` 1). The interval used is stored in
`expected_sample_interval_sec`. Simulation runs use their simulated interval.

## What the sender gets back

The response to a batch is `202 Accepted` with four counters:

| Counter | Meaning |
| --- | --- |
| `accepted` | Readings added to their windows |
| `deduplicated` | Readings already seen with the same event id (the platform remembers the latest 50,000 keys) |
| `quarantined` | Readings quarantined, with a reason, as above |
| `lateDropped` | Accepted readings whose window had already been closed and written: counted, but not part of any window |

A batch holds at most 5,000 readings and 4 MB of JSON. A batch with more readings is refused
with `400`, a larger body with `413` (the edge gateway then sends smaller batches). The gateway
reads these counters, retries temporary failures and moves batches refused for good to its
dead-letter table. How readings become windows, and where windows are stored, is described in
[hot and cold storage](hot-cold-storage.md).
