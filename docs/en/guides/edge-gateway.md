# Edge gateway

The edge gateway is the PLCLake component that talks to the machines. It runs on a host of
the plant network, reads PLCs and meters, keeps every reading in a local buffer and sends the
readings to the platform. This page covers installation, protocols, credentials, buffering and
configuration.

## What the gateway does

At every cycle the gateway:

1. polls each connection that is due, on its own interval (1 to 30 seconds);
2. turns the values into one [telemetry envelope](../concepts/telemetry-envelope.md) per
   device, applying the tag bindings and scale factors;
3. writes the envelopes to a local SQLite spool;
4. sends the spooled envelopes in batches of up to 200 to `POST /api/v1/ingest/batch` and
   deletes them from the spool once the platform has accepted them;
5. every 30 seconds (`EDGE_CONFIG_SYNC_SEC`) asks `GET /api/v1/edge/config` for the connection
   list and the settings maintained in [Plant connections](plant-connections.md).

It reads only: it never writes to a PLC register or node.

## Network flows

All connections are opened by the gateway. Nothing connects to it, so the gateway host needs no
inbound port.

| From | To | Port | Purpose |
| --- | --- | --- | --- |
| Gateway | PLC or meter | 502 (Modbus TCP), 4840 (OPC UA), 1883 or 8883 (MQTT broker), the meter HTTP or HTTPS port | Polling, or a subscription to the broker |
| Gateway | Platform | The port of the ingest URL, normally 443 | Push of readings, configuration sync |
| Platform | Device address | The connection port | Only the **Probe Socket** test of the console |

The gateway container uses host networking, so it reaches the PLC networks through the host
routes.

## Supported protocols

| Protocol | Library | Transport | Authentication | Limits |
| --- | --- | --- | --- | --- |
| `modbus-tcp` | `pymodbus`, or a built-in client | TCP, default 502 | None | Function codes 01 to 04. No Modbus RTU or serial lines |
| `opcua` | `asyncua` | `opc.tcp`, default 4840 | Anonymous, user name and password, X.509 client certificate (`Basic256Sha256`, `SignAndEncrypt`) | Periodic reads of the bound nodes, no subscriptions |
| `mqtt-sparkplug` (console: **MQTT, JSON payloads**) | `paho-mqtt` | TCP 1883, or TLS on 8883 or with `EDGE_MQTT_TLS=true` | User name and password, CA certificate | JSON payloads only: binary Sparkplug B (protobuf) payloads are dropped and counted. The protocol value keeps its historical name |
| `http-rest-meter` | Python standard library | HTTP or HTTPS, any port | Bearer token | GET polling of a JSON document |

Not supported: S7comm (S7-300, S7-400, S7-1200 without OPC UA), EtherNet/IP CIP, PROFINET,
BACnet, Modbus RTU, FOCAS, MTConnect. Siemens S7-1500 and Rockwell ControlLogix controllers
are read through their OPC UA server, which must be enabled (and licensed where the vendor
requires it). Devices that speak only a native protocol need an OPC UA server or a protocol
gateway in front of them.

## Tag addressing

| Protocol | Source address | Notes |
| --- | --- | --- |
| Modbus TCP | `AREA:ADDRESS` or `AREA:ADDRESS:TYPE` | Areas `HR` (holding registers), `IR` (input registers), `COIL`, `DI` (discrete inputs). Types `uint16` (default for registers), `int16`, `uint32`, `int32`, `float32` (big-endian, ABCD), `float32_le` (word-swapped, CDAB), `bool` (default for coils and inputs). Modicon addresses `40001`, `30001`, `10001`, `1` and the 6-digit forms `400001`, `300001`, `100001` are converted to offset 0; other numbers are used as 0-based offsets (at most 65535). When the device refuses one tag (Modbus exception), the other tags are still collected and the refused one is reported in `invalid_values` |
| Modbus TCP, unit id | In the endpoint field: `unit=3`, `slave=2`, `unit_id: 4` | 0 to 255, default 1. An invalid value is rejected, never replaced by 1 |
| OPC UA | Node id, for example `ns=3;s="DB_Telemetry"."TempC"` | The endpoint field holds the full `opc.tcp://host:port/path` URL or a path. The gateway keeps one session per connection open between polls, and opens a new one only after an error, a change of the connection settings or a restart; all nodes of a connection are read in one request. Only values with a Good status are kept: a node with another status (a disconnected sensor reports `BadSensorFailure`), a node the server does not know or a node id that does not parse is reported in `invalid_values`, and the other nodes are still collected |
| MQTT | JSON path in the message, for example `metrics.pressure_bar` | The endpoint field holds the topic. A `metrics` list of `{"name": ..., "value": ...}` objects is also searched by name |
| HTTP meter | JSON path in the response, for example `metrics.active_power_kw` | The endpoint field holds the URL path |

A value that is not a finite number (text, NaN, infinity, a list) is left out of the envelope
and reported in the cycle log as `invalid_values`; the other values of the reading are kept.
Every envelope must contain the primary measure of its machine type, or the platform
quarantines it; `temp_c` is optional and, when present, must stay between -50 and 250 °C.

## Machine state and error code

The gateway does not know whether a machine is running unless a tag says so. Two binding
targets fill fields of the envelope instead of a measure:

| Target | Envelope field | Without a binding |
| --- | --- | --- |
| `state` | `state`: `IDLE`, `RUNNING`, `DEGRADED`, `FAULT` or `MAINTENANCE` | The field is omitted: the state is unknown and the reading does not count in availability |
| `error_code` | `error_code`, text up to 64 characters | `null` |

The raw value of the tag is translated through the value map of the binding. Keys are exact
values (`"1"`, `"M"`) or inclusive numeric ranges (`"10..19"`); exact keys are tried first.
`1`, `1.0`, `"1"` and `true` all match the key `"1"`.

| Target | Value map | Value not in the map |
| --- | --- | --- |
| `state` | Values must be machine states. Without a map: `0` IDLE, `1` RUNNING, `2` FAULT, `3` DEGRADED, `4` MAINTENANCE | A text value that is already a state name (`running`, `FAULT`) is used as is; anything else leaves the state unknown and is reported in `invalid_values` |
| `error_code` | Optional, for example `{"17": "E_DOOR_OPEN", "20..29": "E_DRIVE"}`. A value mapped to an empty text means no error | The raw value is sent as text; `0`, `false` and empty text mean no error |

Scale factor and unit are ignored for these two targets. With a `FAULT` state the envelope
level is `ERROR`; with `DEGRADED`, or an error code and no fault, it is `WARN`.

For example, a PLC status word in holding register 40010 and an alarm number in 40011:

```json
{ "sourceTag": "HR:40010", "targetMetric": "state", "scaleFactor": 1, "unit": "",
  "valueMap": { "0": "IDLE", "1": "RUNNING", "2..9": "FAULT", "10": "MAINTENANCE" } },
{ "sourceTag": "HR:40011", "targetMetric": "error_code", "scaleFactor": 1, "unit": "" }
```

Each envelope also carries `sample_interval_ms`, the polling interval of the connection, which
the platform uses to judge how complete the data of a time window is.

## Install the gateway

No gateway image is published: build it from the repository on a machine with internet access.

```bash
docker build -t plclake-edge-gateway:local project_repo/machine-logs-ml-pipeline/src
```

For a host without internet access, move the image as a file:

```bash
docker save plclake-edge-gateway:local | gzip > edge-gateway.tar.gz     # build machine
gunzip -c edge-gateway.tar.gz | docker load                              # gateway host
```

Then install the bundle generated by the console, as described in
[Your first PLC in Grafana](../getting-started/first-plc-to-grafana.md#install-the-gateway):
four files in one directory, the key pasted into `EDGE_GATEWAY_TOKEN` when the file asks for
it, then `./install-onprem.sh`. The script creates the `certs` directory for device
certificates and refuses to start while `EDGE_GATEWAY_TOKEN` still holds the placeholder
`<PASTE_ROTATED_TOKEN>`. To upgrade, rebuild or load the new image and run
`docker compose -f docker-compose.onprem.yml up -d`; the spool volume is kept.

The machine-learning kit in `project_repo/machine-logs-ml-pipeline/deploy/on-premise` also
starts a gateway, but that one writes JSON lines to a local volume for the dataset builder and
does not push to the platform. See [Datasets](../data/datasets.md).

## Platform address and gateway key

| Variable | Meaning |
| --- | --- |
| `EDGE_INGEST_URL` | Ingest URL. When set, it is pinned: the console value is ignored |
| `EDGE_CONFIG_URL` | Configuration URL, `.../api/v1/edge/config`. Empty disables the sync |
| `EDGE_GATEWAY_TOKEN` | Key with the `edge` scope, sent as `Authorization: Bearer` on both calls |

The bundle writes `EDGE_GATEWAY_TOKEN='<PASTE_ROTATED_TOKEN>'` whenever the platform enforces
authentication: always in production, with `API_ENFORCE_AUTH=true`, or with the console option.
Otherwise it leaves the variable out and says so in a comment; if you enable authentication
later, add the line with a key and restart the gateway.

The bundle always sets `EDGE_INGEST_URL`, so the ingest URL of an installed gateway does not
follow the console. To point the gateway at another address, edit the line in
`edge-gateway.env` on the gateway host, for example
`EDGE_INGEST_URL='https://new-host/api/v1/ingest/batch'`, then apply it from the bundle
directory:

```bash
docker compose -f docker-compose.onprem.yml up -d
```

Change `EDGE_CONFIG_URL` in the same way if the configuration endpoint moves too. Removing the
`EDGE_INGEST_URL` line makes the gateway follow **Batch Ingest API Target** of the console.

The full list of gateway variables is in [Configuration](../reference/configuration.md). The
gateway does not send its key along a redirect to another host and refuses a redirect from
HTTPS to HTTP.

If the platform certificate comes from an internal CA (for example Caddy `tls internal`), give
the gateway the CA file: mount it into the container and set `SSL_CERT_FILE` to its path in
`edge-gateway.env`. The file replaces the default trust store, so include every CA the gateway
must trust.

## Authentication and certificates

Device credentials are set on the gateway host, as environment variables in
`edge-gateway.env` (the bundle lists them commented out, and names the ones each of its
connections needs). A variable applies to every connection of that gateway with the same
protocol. A connection that declares a mode without its credentials fails at each poll with an
explicit error; the gateway never falls back to anonymous access.

| Mode | Variables |
| --- | --- |
| OPC UA, user name and password | `EDGE_OPCUA_USERNAME`, `EDGE_OPCUA_PASSWORD` |
| OPC UA, X.509 | `EDGE_OPCUA_CERT_PATH`, `EDGE_OPCUA_KEY_PATH` (client certificate and key), `EDGE_OPCUA_SERVER_CERT_PATH` (server certificate) |
| MQTT | `EDGE_MQTT_USERNAME`, `EDGE_MQTT_PASSWORD`, `EDGE_MQTT_TLS`, `EDGE_MQTT_CA_CERT` |
| HTTP meter | `EDGE_HTTP_METER_TOKEN`, `EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN` |

Modes that a protocol does not support are not applied: OPC UA in `bearer-token` mode fails at
each poll; MQTT in `x509-cert` or `bearer-token` mode connects without credentials; an HTTP
meter sends credentials only in `bearer-token` mode; Modbus TCP has no authentication.

OPC UA in the anonymous and user-name modes uses security policy None: the channel is not
encrypted and the server identity is not verified. Use X.509 when the network between gateway
and PLC is not trusted.

### Credentials for one connection

When devices on the same gateway need different credentials, set the variable for one
connection by appending `__` and the connection id in upper case, with every character other
than letters and digits replaced by `_`. For the connection `conn-plc-line01`:

```bash
EDGE_OPCUA_USERNAME__CONN_PLC_LINE01='press01'
EDGE_OPCUA_PASSWORD__CONN_PLC_LINE01='...'
EDGE_OPCUA_SERVER_CERT_PATH__CONN_PLC_LINE01='/etc/edge-gateway/certs/press01-server.der'
```

Every variable of the table above can be overridden this way. For that connection the
override wins; an empty override counts as not set, and the gateway-wide variable applies.
Two ids that differ only by such characters (`conn-a` and `conn_a`) share the same suffix:
give connections distinct ids. Restart the gateway after a change.

In the dataset kit (`project_repo/machine-logs-ml-pipeline/deploy/on-premise`) the gateway reads
per-connection variables from `edge-credentials.env` next to the compose file.

### OPC UA with X.509 and server certificate pinning

In `x509-cert` mode the gateway opens a `Basic256Sha256` channel with `SignAndEncrypt` and pins
the certificate of the PLC OPC UA server: the channel is encrypted to that key, so a device
holding another key cannot pose as the PLC.

1. Create a client certificate and key for the gateway, and add the certificate to the trusted
   clients of the PLC OPC UA server (in Siemens TIA Portal or the vendor tool).
2. Export the server certificate of the PLC.
3. Put the three files in the `certs` directory next to the bundle, readable by user 10001.
   The bundle mounts it read-only at `/etc/edge-gateway/certs`.
4. Set the paths in `edge-gateway.env`, for example:

    ```bash
    EDGE_OPCUA_CERT_PATH='/etc/edge-gateway/certs/opcua-client.pem'
    EDGE_OPCUA_KEY_PATH='/etc/edge-gateway/certs/opcua-client.key'
    EDGE_OPCUA_SERVER_CERT_PATH='/etc/edge-gateway/certs/opcua-server.der'
    ```

5. Restart: `docker compose -f docker-compose.onprem.yml up -d`.

Without `EDGE_OPCUA_SERVER_CERT_PATH` the connection fails, unless
`EDGE_OPCUA_ALLOW_UNPINNED_SERVER_CERT=true` is set: the gateway then trusts whatever
certificate the server presents and logs a warning. When the PLC certificate changes, the
gateway reports `secure connect failed with the pinned server certificate`: export the new
certificate and replace the file.

### MQTT and HTTP meters

MQTT uses TLS when the port is 8883 or `EDGE_MQTT_TLS=true`; `EDGE_MQTT_CA_CERT` names the CA
file of a private broker. Retained messages without a `timestamp` field are dropped, because
their age is unknown.

An HTTP meter in `bearer-token` mode gets `EDGE_HTTP_METER_TOKEN` only over HTTPS: enable
**Use HTTPS (TLS)** on the connection. On an isolated segment where the meter has no TLS,
`EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN=true` allows plain HTTP.

## Configuration sync

With `EDGE_CONFIG_URL` set, the gateway downloads the configuration from the platform every
`EDGE_CONFIG_SYNC_SEC` seconds (default 30, minimum 5) and applies it only when its hash has
changed.

| Setting | Source | When it applies |
| --- | --- | --- |
| Connections and tag bindings | Console | At the next sync, without restart |
| Spool cap | Console (**Offline SQLite Spool Buffer**) | At the next sync, if not pinned by `EDGE_SPOOL_MAX_MB`; a smaller cap evicts the oldest rows at the next write |
| Sync interval | `EDGE_CONFIG_SYNC_SEC` on the host (default 30 seconds) | After a restart of the gateway. The console has no such setting |
| Ingest URL | Console (**Batch Ingest API Target**) | At the next sync, unless pinned by `EDGE_INGEST_URL` |
| Credentials, gateway key, CA files, `EDGE_MAX_FLUSH_SEC` | `edge-gateway.env` on the host | After a restart of the gateway |

A value set on the host wins over the console: `EDGE_INGEST_URL` (set by the bundle) and
`EDGE_CONFIG_SYNC_SEC` (when set) are pinned. A configuration document that carries another
value for them, for example from an older platform release, is ignored for that setting.

A console change that the gateway cannot apply is logged once and listed in `settings_warnings`
in every cycle log line until it is resolved. This happens when the ingest URL or the sync
interval is pinned, when the new URL has an unsupported scheme, or when it would send the key
from HTTPS to plain HTTP.

The last valid configuration is cached in the spool volume. At start the gateway uses that
cache, so it keeps polling when the platform is unreachable. A configuration that is not valid
never replaces the cache; one invalid connection is skipped with a warning and the others are
applied.

## Spool and delivery

The spool is a SQLite database in WAL mode on the volume `/var/spool/edge-gateway`. Every write
is synced to disk, so readings survive a power cut.

| Behaviour | Detail |
| --- | --- |
| Cap | 1024 MB by default; the console choice of 256, 1024 or 4096 MB applies, unless `EDGE_SPOOL_MAX_MB` pins another value (minimum 16 MB) |
| Spool full | Rows are evicted oldest first, the rejected rows (dead letters) before the queued readings, and only as many as the new readings need. Each eviction is logged and counted in `spool_evicted_total` |
| Platform unreachable, or HTTP 401, 403, 408, 429, 5xx | Readings stay in the spool. Polling continues; delivery is retried with a back-off from 2 to 60 seconds with jitter, longer if the platform sends `Retry-After` |
| HTTP 413 | The batch is split in halves until it fits |
| Acknowledgement lost (the platform stopped after storing the batch, or the answer timed out) | The gateway sends the same batch again with the same id (`X-PLCLake-Batch-Id`), also after its own restart: the batch in flight is recorded in the spool. With PostgreSQL the platform stores the id together with the readings and counts a batch it already holds once, also after a restart; ids are kept 7 days |
| HTTP 400 or 422 | The batch is split until the rejected reading is isolated; that reading moves to the `dead_letter_events` table and the others are delivered |
| Catch-up after an outage | Each cycle drains the spool for at most `EDGE_MAX_FLUSH_SEC` seconds (default 2), then returns to polling. At least one batch is sent per cycle |

The spool does not guarantee unlimited retention: when an outage lasts longer than the cap can
hold, the oldest readings are lost. Size the cap on the outages you expect.

Dead letters are not sent again automatically. To read the counts and the last rejections:

```bash
docker compose -f docker-compose.onprem.yml exec edge-gateway python -c "
import sqlite3
c = sqlite3.connect('/var/spool/edge-gateway/spool.db')
print('queued', c.execute('select count(*) from spooled_events').fetchone()[0])
print('dead letters', c.execute('select count(*) from dead_letter_events').fetchone()[0])
for row in c.execute('select event_id, reason, rejected_at from dead_letter_events order by seq desc limit 20'):
    print(row)
"
```

### One gateway per machine

Each gateway has an id, created at the first start and kept in the file `gateway-id` next to the
spool (set `EDGE_GATEWAY_ID` to choose it). The gateway sends it with every batch in the header
`X-PLCLake-Gateway-Id`.

Two gateways with the same configuration would both read every device, and each reading would
be stored twice. The platform therefore accepts the readings of a machine from one gateway at a
time:

| Situation | What happens |
| --- | --- |
| A second gateway sends readings of a machine that another gateway is delivering | Its readings are quarantined as `duplicate_gateway`, the connection shows **Two gateways are sending** in the console, and the second gateway logs an error |
| The first gateway stops | After 20 seconds without its readings (five sample intervals, if longer) the second gateway takes over. A spare gateway needs no other action |
| A replaced gateway comes back and drains its spool | Readings older than the ones the other gateway delivered are accepted; the others are copies and are quarantined |
| Two gateways for different machines | Normal: ownership is per machine |

Keep the spool on a persistent volume: with a new empty spool folder the gateway gets a new id,
and its readings are refused for up to 20 seconds after the last reading sent with the old id.
Clients that send no id (scripts, gateways before this version) are not checked.

## Timestamps

Each envelope carries the time the values were measured when the device provides it.

| Protocol | Time used |
| --- | --- |
| OPC UA | The poll time. A server keeps the source timestamp of the last value change, so a steady value would repeat an old time |
| MQTT | The `timestamp` field of the message, otherwise the arrival time of the message |
| HTTP meter | The `timestamp` field of the response, otherwise the poll time |
| Modbus TCP | The poll time |

A `timestamp` field may be epoch seconds, epoch milliseconds or ISO 8601 with a time zone
offset. ISO 8601 without an offset is ignored, because its time zone is unknown. A device clock
more than 60 seconds ahead of the gateway is not trusted: the gateway uses its own time and
reports it in `invalid_values`. Keep the gateway clock synchronised (NTP): the platform
quarantines events more than 5 minutes in the future.

## Logs

The gateway writes JSON lines to standard output: messages with a `level` field, and one
statistics object per cycle.

```bash
docker compose -f docker-compose.onprem.yml logs -f --tail 50 edge-gateway
```

| Field of the cycle line | Meaning |
| --- | --- |
| `collected`, `active_connections` | Readings taken in this cycle, connections configured |
| `poll_errors`, `invalid_values` | Per-connection errors and values left out. A connection whose poll fails is retried after twice its poll interval, then 4, 8 and so on up to one minute (`consecutive_failures`, `retry_in_sec`), so a device that does not answer does not slow the other machines; the first good poll or a new configuration resets the delay |
| `clock_offset_sec` | Gateway clock minus server clock, from the last answer of the server. Readings are stamped with the gateway clock: beyond 2 minutes the gateway logs a warning (at most every 10 minutes), because the server quarantines readings more than 5 minutes in the future or older than `INGEST_MAX_EVENT_AGE_DAYS`. Enable NTP on the gateway host |
| `flushed`, `remaining_spool`, `failed_batches`, `flush_retry_in_sec` | Delivery in this cycle and the backlog |
| `dead_lettered`, `server_quarantined_total`, `server_deduplicated_total` | Readings rejected by the platform, quarantined or recognised as duplicates |
| `spool_evicted_total`, `mqtt_dropped_total` | Data lost to a full spool, MQTT messages that could not be decoded |
| `settings_warnings`, `config_reloaded` | Console settings not applied, configuration change in this cycle |

## Command-line options

The bundle starts `python -m edge_gateway.collector --config /etc/edge-gateway/connections.json`.

| Option | Default | Meaning |
| --- | --- | --- |
| `--config` | `/etc/edge-gateway/connections.json` | Local connection file, used when there is no cached configuration |
| `--config-url` | `EDGE_CONFIG_URL` | Configuration URL |
| `--config-sync-sec` | `EDGE_CONFIG_SYNC_SEC`, 30 | Sync interval; when set here or in the variable it is pinned |
| `--config-cache` | `/var/spool/edge-gateway/connections.cache.json` | Cache of the last valid configuration |
| `--spool-db` | `EDGE_SPOOL_DB`, `/var/spool/edge-gateway/spool.db` | Spool file |
| `--ingest-url` | `EDGE_INGEST_URL` | Ingest URL; setting it pins the URL |
| `--local-out-dir` | Not set | Write JSON line files to this directory instead of pushing |
| `--interval-sec` | 5 | Longest wait between cycles |
| `--max-flush-sec` | `EDGE_MAX_FLUSH_SEC`, 2 | Spool drain budget per cycle |
| `--once` | Off | Run one cycle and exit, useful for tests |

## Security of the gateway host

- The container runs as user 10001, with `no-new-privileges`, and writes only to its spool
  volume.
- `edge-gateway.env` holds the gateway key and the device credentials: keep it readable by
  root only (`chmod 600`).
- Each gateway should have its own key (a personal API token with the `edge` scope), so that
  one gateway can be revoked without stopping the others.
- On `SIGTERM` the gateway finishes the current cycle and stops; the spool stays on disk and is
  sent after the restart.
