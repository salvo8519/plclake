# Plant connections

The **Plant Connections** view holds what the edge gateways need: the network policy, one
connection per device with its tag bindings, the machine keys and the install bundle. This
page describes each part and the rules the server applies.

![Plant Connections view](../assets/screenshots/05-plant-connections-en.png)

The screenshot predates release 1.1: in production the **Trusted Internal LAN** option is
locked and every request needs a token.

## Who can change what

Reading the view needs the `read` scope. Saving the policy, adding, editing, probing or
deleting a connection, rotating keys and downloading the bundle need the `canWriteConfig`
permission, which only the administrator role has by default. Rotating the admin key also
needs `canManageUsers`. See [API keys and users](api-keys-and-users.md).

## Network policy

| Field | Effect |
| --- | --- |
| Installation & Network Mode | `on-premise-lan`, `edge-gateway-push` or `site-to-site-vpn`. Recorded in the gateway configuration and in the bundle; the gateway works the same way in all three |
| Plant / Site Name | Shown in the bundle files |
| OT PLC Subnet CIDR | Written as a comment in the install script |
| Batch Ingest API Target | The URL the gateways push to, ending in `/api/v1/ingest/batch`. Sent to the gateways at every configuration sync |
| Ingest API Token Enforcement | In production authentication is always enforced and the option is locked |
| Offline SQLite Spool Buffer | 256, 1024 or 4096 MB: the gateway spool cap, applied live |

The platform never reads a PLC itself. Whatever the mode, data reaches it only through an edge
gateway that pushes to the ingest URL. The mode describes where that gateway sits.

| Mode | Typical layout |
| --- | --- |
| On-Premise Direct LAN | Platform and gateway on the same company network |
| Edge Gateway + SQLite Spool | Gateway in the plant network, platform elsewhere, reached over HTTPS |
| Site-to-Site VPN | Gateway at a remote site, platform reached through a VPN tunnel |

## Add a connection

Click **Add Endpoint**. One connection is one device read by the gateway.

| Field | Rules |
| --- | --- |
| Display Name | Up to 80 characters |
| PLC / Machine Catalog Profile | The machine type of the [PLC catalog](../data/catalog.md). It sets the domain and the default tag bindings |
| Machine ID, Line ID | Up to 32 characters each. The machine ID identifies the device in every table |
| Industrial Protocol | `opcua`, `modbus-tcp`, `mqtt-sparkplug` (shown as **MQTT, JSON payloads**: binary Sparkplug B is not decoded) or `http-rest-meter` |
| Poll Interval | 1, 2, 5, 10 or 30 seconds. Sent with every reading as `sample_interval_ms` |
| PLC Host / IP, Port | The address the gateway connects to |
| Endpoint URL / Modbus Registers / MQTT Topic | OPC UA: the `opc.tcp://` endpoint URL or a path. Modbus: the unit id, for example `unit=1`. MQTT: the topic to subscribe to. HTTP: the URL path |
| Use HTTPS (TLS) | HTTP meters only. Required to send a meter bearer token |
| Transport Path | Descriptive, as the network mode |
| Device Auth Mode | `anonymous`, `username-password`, `x509-cert` or `bearer-token`. The credentials themselves are set on the gateway host, see [Edge gateway](edge-gateway.md#authentication-and-certificates) |

Only enabled connections are sent to the gateways. Disabling a connection stops its polling at
the next configuration sync; deleting it removes it from the list.

A new installation starts with no connections. For a demonstration, `SEED_DEMO_CONNECTIONS=true`
on the platform adds three example connections, with addresses that do not exist on a real
network, when the platform starts without a saved connection store. The variable is ignored
in production and once the connection store has been saved. Installations upgraded from an
earlier release can still contain the examples: disable or delete them before you install a
gateway.

## Tag bindings

A tag binding maps one source on the device to one measure of the
[telemetry envelope](../concepts/telemetry-envelope.md): source address, target field, scale
factor and unit. A connection has at most 16 bindings; the scale factor must be greater than
zero.

The catalog profile proposes the bindings. In the form each binding has these fields:

| Field | Meaning |
| --- | --- |
| Source address | Register, node id or JSON path, see [Edge gateway](edge-gateway.md#tag-addressing) |
| Target field | The measure in `metrics` (for example `temp_c`), or `state` or `error_code` |
| Scale factor | The raw value is multiplied by it. Not used for `state` and `error_code` |
| Unit | Shown in the console. Not used for `state` and `error_code` |
| Value map | Only for `state` and `error_code`: pairs `value=text` separated by commas, ranges as `low..high`, for example `0=IDLE, 1=RUNNING, 2..9=FAULT` |

Bind the machine state and, if the PLC has one, the alarm number: without a `state` binding the
readings carry no state and do not count in availability. The rules are in
[Edge gateway](edge-gateway.md#machine-state-and-error-code). The form edits the bindings the
profile proposed; to add or remove bindings, send the whole connection through the API with a
personal API token of an administrator (`admin` scope):

```bash
curl -fsS -X POST https://plclake.plant.local/api/v1/connections \
  -H "X-API-Key: pat_live_..." -H "Content-Type: application/json" \
  -d '{
    "id": "conn-sim01",
    "name": "Virtual gas meter",
    "machineId": "SIM-01",
    "lineId": "line-01",
    "machineType": "gas-flow-meter",
    "protocol": "modbus-tcp",
    "deploymentTopology": "edge-gateway-push",
    "host": "192.168.1.50",
    "port": 1502,
    "endpointOrTopic": "unit=1",
    "pollIntervalSec": 5,
    "authMode": "anonymous",
    "tagBindings": [
      { "sourceTag": "HR:40001", "targetMetric": "flow_nm3_h", "scaleFactor": 0.1, "unit": "Nm3/h" },
      { "sourceTag": "HR:40003:float32", "targetMetric": "pressure_bar", "scaleFactor": 1, "unit": "bar" },
      { "sourceTag": "HR:40005", "targetMetric": "temp_c", "scaleFactor": 0.1, "unit": "C" },
      { "sourceTag": "HR:40010", "targetMetric": "state", "scaleFactor": 1, "unit": "",
        "valueMap": { "0": "IDLE", "1": "RUNNING", "2": "FAULT" } }
    ]
  }'
```

With an existing `id` the call updates that connection and replaces its bindings. The address
syntax for each protocol is in [Edge gateway](edge-gateway.md#tag-addressing).

Every reading must include the primary measure of its machine type (see
[PLC types](../reference/plc-types.md)): the server quarantines readings without it. For this
reason a connection is saved only when its machine type is in the PLC catalog and one of its
tags is bound to the primary measure of that type; otherwise the console and
`POST /api/v1/connections` answer with the reason (`422`). A machine whose primary measure no
built-in type matches gets a custom type in the PLC catalog first. The other channels are
optional; `temp_c`, when bound, must stay between -50 and 250 °C.

Each connection needs its own machine id. The id names the machine in every window, dataset and
report: two connections with the same id would merge the readings of two devices into the same
windows, with doubled sample counts and a data quality that looks perfect. The console and
`POST /api/v1/connections` refuse an id already used by another connection (`409`, the other
connection in `conflictingConnectionId`); case is ignored. A machine with two devices, for
example a PLC and an energy meter, gets one id per device, such as `PRESS-01` and
`PRESS-01-ENERGY`.

## Probe a connection

**Probe Socket** opens a TCP connection (an HTTP GET for meters) from the platform server to
the device address, with a 2.5 second timeout, and records the result and the latency. It
answers one question: can the platform server reach that address? It does not involve the
gateway. When only the gateway can reach the PLC network, the probe fails and the gateway still
works; check the gateway log instead.

The probe follows the outbound address policy of the platform:

- private ranges (for example `192.168.0.0/16`, `10.0.0.0/8`) are allowed;
- `localhost` and loopback addresses are refused unless `ALLOW_LOOPBACK_PROBE=true` is set on
  the platform;
- cloud metadata addresses and host names ending in `.internal` are always refused;
- a host name is resolved once and every resulting address is checked.

A refused target shows the error code `SSRF_BLOCKED`. Each client can run 30 probes per minute.

**Test Push Batch** sends one synthetic reading for the connection straight into the platform
ingestion. It proves that the platform accepts data for that machine; it does not use the
gateway either.

## Connection status

| Status | Meaning |
| --- | --- |
| `configured` | Saved; no reading received yet |
| `connected` | Readings are arriving |
| `stale` (**NO RECENT DATA**) | The connection delivered readings before, but nothing arrived for five poll intervals, and at least two minutes. Typical causes: the gateway is stopped, its token expired or was rotated, the network is cut, or the device is off. Check the gateway log |
| `unreachable` | The last probe from the platform server failed |
| `disabled` | Switched off in the console |

Under the status the console shows the time of the last reading. Status, last reading and the
count of readings are kept when the server restarts. The default alert rule
**No data for more than 10 minutes** notifies the same situation by e-mail and webhook, see
[Operations](operations.md#alerts-channels-and-smtp-diagnostics).

## Machine keys

The three buttons **Rotate Edge Key (gw)**, **Rotate BI Read Key (bi)** and **Rotate Admin Key
(adm)** issue a machine key with the `edge`, `read` or `admin` scope (prefixes `gw_live_`,
`bi_live_`, `adm_live_`). Each scope has one machine key at a time: rotating issues a new key
and the previous one stops working at once, so update every gateway or client that used it.
The key is shown once and stored only as a hash.

Machine keys are not tied to a user. Personal API tokens are the alternative when you want an
owner, an expiry and one key per client; see [API keys and users](api-keys-and-users.md).

## Deploy bundle

**Deploy Bundle** generates the install kit for one gateway from the current policy and the
enabled connections. Save the four files into one directory on the gateway host.

| File | Content |
| --- | --- |
| `connections.json` | The connection list at generation time, used at start when the platform cannot be reached |
| `edge-gateway.env` | Ingest URL, configuration URL, spool settings, `EDGE_MAX_FLUSH_SEC`, `EDGE_GATEWAY_TOKEN` and the device credential variables, commented out, with the ones each connection needs |
| `docker-compose.onprem.yml` | The gateway service (host networking, persistent spool volume, `./certs` mounted read-only) and an optional local PostgreSQL started only with `--profile local-db` |
| `install-onprem.sh` | Checks the files and the token, creates the local `.env` and the `certs` directory, checks the image, starts the gateway and calls the platform health endpoint |

`EDGE_GATEWAY_TOKEN` holds the placeholder `<PASTE_ROTATED_TOKEN>` whenever the platform
enforces authentication (always in production): paste the key in its place, or the install
script stops. When the platform does not require a key, the variable is left out and a comment
says so.

The bundle refers to the image `plclake-edge-gateway:local`, which you build from the
repository or load from an archive: see [Edge gateway](edge-gateway.md#install-the-gateway).

The bundle sets `EDGE_INGEST_URL`, which pins the ingest URL on that gateway: a later change of
**Batch Ingest API Target** in the console is then ignored and reported in the gateway log. To
move an installed gateway to another URL, edit `EDGE_INGEST_URL` in `edge-gateway.env` on the
gateway host and run `docker compose -f docker-compose.onprem.yml up -d`; remove the line if
the gateway should follow the console. Connections and the spool cap always follow the
console; you do not need a new bundle when you add or change a connection.
