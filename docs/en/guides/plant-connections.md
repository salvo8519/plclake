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
| Industrial Protocol | `opcua`, `modbus-tcp`, `mqtt-sparkplug` (JSON payloads) or `http-rest-meter` |
| Poll Interval | 1, 2, 5, 10 or 30 seconds |
| PLC Host / IP, Port | The address the gateway connects to |
| Endpoint URL / Modbus Registers / MQTT Topic | OPC UA: the `opc.tcp://` endpoint URL or a path. Modbus: the unit id, for example `unit=1`. MQTT: the topic to subscribe to. HTTP: the URL path |
| Use HTTPS (TLS) | HTTP meters only. Required to send a meter bearer token |
| Transport Path | Descriptive, as the network mode |
| Device Auth Mode | `anonymous`, `username-password`, `x509-cert` or `bearer-token`. The credentials themselves are set on the gateway host, see [Edge gateway](edge-gateway.md#authentication-and-certificates) |

Only enabled connections are sent to the gateways. Disabling a connection stops its polling at
the next configuration sync; deleting it removes it from the list.

A new installation contains three example connections with addresses that do not exist on your
network. Disable or delete them before you install a gateway.

## Tag bindings

A tag binding maps one source on the device to one measure of the
[telemetry envelope](../concepts/telemetry-envelope.md): source address, target measure, scale
factor and unit. A connection has at most 16 bindings; the scale factor must be greater than
zero.

The console form lets you edit the source addresses of the bindings proposed by the catalog
profile. The target measure, scale and unit of each binding come from the profile. To set them
freely, send the whole connection through the API with a personal API token of an
administrator (`admin` scope):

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
      { "sourceTag": "HR:40005", "targetMetric": "temp_c", "scaleFactor": 0.1, "unit": "C" }
    ]
  }'
```

With an existing `id` the call updates that connection and replaces its bindings. The address
syntax for each protocol is in [Edge gateway](edge-gateway.md#tag-addressing).

Every reading must include `temp_c`, between -50 and 250 °C: the server quarantines events
without it. Bind a temperature of the device to `temp_c`.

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
| `edge-gateway.env` | Ingest URL, configuration URL, spool settings and `EDGE_GATEWAY_TOKEN` (empty or a placeholder: paste the key) |
| `docker-compose.onprem.yml` | The gateway service (host networking, persistent spool volume) and an optional local PostgreSQL started only with `--profile local-db` |
| `install-onprem.sh` | Checks the files and the token, creates the local `.env`, checks the image, starts the gateway and calls the platform health endpoint |

The bundle refers to the image `plclake-edge-gateway:local`, which you build from the
repository or load from an archive: see [Edge gateway](edge-gateway.md#install-the-gateway).

The bundle sets `EDGE_INGEST_URL`, which pins the ingest URL on that gateway: a later change of
**Batch Ingest API Target** in the console is then ignored and reported in the gateway log.
Remove the line from `edge-gateway.env` if the gateway should follow the console. Connections,
the spool cap and the sync interval always follow the console; you do not need a new bundle
when you add or change a connection.
