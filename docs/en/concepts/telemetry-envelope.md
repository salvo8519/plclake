# The telemetry envelope

Every reading that reaches PLCLake has the same shape: the telemetry envelope. This page
explains what the platform does with each field, when a reading is quarantined and what the
sender gets back. The field list itself is in the [dataset schema](../reference/dataset-schema.md).

## One reading, one machine, one moment

A reading describes one machine at one moment: who it is (`machine_id`, `line_id`,
`machine_type`), when (`timestamp`), in which state (`state`) and with which values
(`metrics`). The edge gateway builds envelopes from the values it polls; other senders can post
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
      "metrics": { "temp_c": 41.5, "cycle_ms": 980, "vibration_mm_s": 1.2 }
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
| `state` | One of `IDLE`, `RUNNING`, `DEGRADED`, `FAULT`, `MAINTENANCE`. Drives fault counts, time in fault and anomalies. The severity `level` is derived from it. |
| `error_code` | Counted as an error unless it is in the list of ignored codes of the job configuration. |
| `metrics` | Numeric values by channel name. `temp_c` is required in every reading. The primary and secondary channels of the catalog type are aggregated in their own columns; other channels go to `custom_metrics_json`. |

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
| `missing_or_invalid_envelope` | `machine_id`, `timestamp` or a valid `state` is missing |
| `timestamp_in_future` | The timestamp is more than 5 minutes ahead of the server clock |
| `oversized_machine_id`, `oversized_line_id`, `oversized_site_id`, `oversized_event_id`, `oversized_error_code` | An identifier longer than 64 characters (128 for `event_id`) |
| `too_many_metrics`, `oversized_metric_key` | More than 64 metrics, or a metric name longer than 64 characters |
| `invalid_or_out_of_range_temp` | `temp_c` missing, not a number, or outside -50 to 250 °C |
| `invalid_primary_metric` | The primary channel of the catalog type is negative or not a number |

!!! warning "Every reading needs `temp_c`"
    A reading without a numeric `temp_c` is quarantined, whatever the machine type. When a
    device has no temperature, map a temperature channel to it in the connection, or the
    readings of that device will not reach the windows. When the primary channel of the
    catalog type is missing from a reading, the platform uses the temperature value in its
    place.

The platform keeps the latest 200 quarantine records in memory for the console; the counters
are kept for the whole run.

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
