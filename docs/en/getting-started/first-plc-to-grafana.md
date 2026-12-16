# Your first PLC in Grafana

This tutorial takes one device from the plant network to a Grafana panel: you register the
connection in the console, install the edge gateway with its token, and check the readings in
the console and in Grafana. It starts with the virtual PLC included in the repository, so it
works without hardware; the last section lists what changes for a real PLC.

## Before you start

- A running platform: the [evaluation stack](quickstart.md) or the
  [on-premise stack](../guides/deploy-on-premise.md) with observability enabled.
- An administrator account.
- A Linux host with Docker for the edge gateway. For this tutorial it can be the machine that
  runs the evaluation stack.
- A checkout of the repository on that host (the gateway image is built from source) and
  internet access for the build.

The steps use these example values: gateway host LAN address `192.168.1.50`, platform
reachable from the gateway at `http://127.0.0.1:3000` (evaluation stack on the same machine).
Replace them with yours.

## Build the gateway image

```bash
cd plclake
docker build -t plclake-edge-gateway:local project_repo/machine-logs-ml-pipeline/src
```

The image contains the edge gateway, its protocol drivers and the virtual PLC. It runs as the
unprivileged user 10001.

## Start the virtual PLC

```bash
docker run -d --name plc-bench --network host plclake-edge-gateway:local \
  python -m edge_gateway.plc_simulator --host 0.0.0.0 --modbus-port 1502 --http-port 18080
```

The bench answers Modbus TCP on port 1502 (any unit id) and serves a JSON meter on port
18080. Its values drift every second:

| Address | Type | Content | Value at start |
| --- | --- | --- | --- |
| `HR:40001` | uint16 | Gas flow x 10 | 4250, that is 425.0 Nm3/h |
| `HR:40003` | float32 (two registers) | Pressure in bar | 14.85 |
| `HR:40005` | uint16 | Temperature x 10 | 236, that is 23.6 °C |
| `IR:30001` | int16 | Temperature difference x 10 | -12 |

## Point the platform at the gateway route

Open **Plant Connections** and set the network policy:

- **Installation & Network Mode**: **Edge Gateway + SQLite Spool (HTTPS Push)**.
- **Batch Ingest API Target**: the address the gateway uses to reach the platform, ending in
  `/api/v1/ingest/batch`. Here: `http://127.0.0.1:3000/api/v1/ingest/batch`. With the
  on-premise stack it is for example `https://plclake.plant.local/api/v1/ingest/batch`.

Click **Save Network Policy**.

A new installation starts without connections. If you upgraded from an earlier version, the
store may still contain three example connections (Siemens S7-1500 Line 01, Endress+Hauser
Methane Skid and a power meter) with addresses that do not exist on your network: delete them
from their row menu, otherwise the gateway tries to poll them and logs an error at every cycle.

## Register the connection

Click **Add Endpoint** and fill in:

| Field | Value |
| --- | --- |
| Display Name | `Virtual gas meter` |
| PLC / Machine Catalog Profile | **Methane Flow Meter** (`gas-flow-meter`) |
| Machine ID, Line ID | `SIM-01`, `line-01` |
| Industrial Protocol | **Modbus TCP** |
| Poll Interval | 5 sec |
| PLC Host / IP | `192.168.1.50` |
| Port | `1502` |
| Endpoint URL / Modbus Registers / MQTT Topic | `unit=1` |
| Transport Path | **Edge Gateway Push** |
| Device Auth Mode | **Anonymous** |

The profile fills the tag mapping: `HR:40001` x 0.1 to `flow_nm3_h`, `HR:40003` x 0.01 to
`pressure_bar`, `HR:40005` x 0.1 to `temp_c` and `HR:40007` to `calorific_mj_m3`. The flow and
the temperature match the bench. The bench stores the pressure as a float32, so change that
address to `HR:40003:float32`; the profile scale 0.01 still applies, and the panel will show
0.15 instead of 14.85. Scale factors, target measures and units can be changed through the API
only: see [Plant connections](../guides/plant-connections.md#tag-bindings).

!!! warning "Every reading needs a temperature"
    The platform accepts an event only if it carries a `temp_c` value between -50 and 250 °C;
    events without it are quarantined. Always bind a temperature source of the device to
    `temp_c`.

Save, then choose **Probe Socket** in the row menu. The probe opens a TCP connection from the
platform server to `192.168.1.50:1502` and should report `CONNECTED`. It tests the platform
route, not the gateway route: in many plants only the gateway can reach the PLC network, and
the probe then fails while the gateway works.

## Create the gateway key

Still in **Plant Connections**, click **Rotate Edge Key (gw)** and copy the `gw_live_...`
key. It is shown once. Rotating again replaces it, and every gateway that uses the old key
stops sending. A personal API token with the `edge` scope works too; see
[API keys and users](../guides/api-keys-and-users.md).

## Install the gateway

Click **Deploy Bundle** and save the four files into one empty directory on the gateway host:
`connections.json`, `edge-gateway.env`, `docker-compose.onprem.yml` and `install-onprem.sh`.

1. Put the key into `edge-gateway.env`, keeping the single quotes:

    ```bash
    EDGE_GATEWAY_TOKEN='gw_live_...'
    ```

2. Run the installer from that directory:

    ```bash
    chmod 600 edge-gateway.env
    chmod +x install-onprem.sh
    ./install-onprem.sh
    ```

The installer creates a local `.env`, checks that the image `plclake-edge-gateway:local`
exists, starts the gateway and calls the platform health endpoint. The gateway then downloads
the connection list from the platform every 30 seconds, so later changes made in the console
reach it without a reinstall.

## Check the gateway

```bash
docker compose -f docker-compose.onprem.yml logs -f edge-gateway
```

Within a minute you should see a line `Hot-reloaded 1 PLC/meter connections from console`,
then one JSON line per cycle. In a healthy cycle `collected` and `flushed` are above zero,
`poll_errors` is empty and `remaining_spool` is 0. A message such as `Ingest returned HTTP
401` means the key is wrong; see
[Troubleshooting](../guides/troubleshooting.md#the-edge-gateway-gets-401-or-403).

## See the readings in the console

- **Plant Connections**: the **Ingested** counter of `SIM-01` grows.
- **Live Simulation**, **Full Log Buffer** tab: one row per reading of `SIM-01`, with the
  JSON envelope sent by the gateway.
- **Feature Windows** tab and **Fleet Evaluation**: the aggregated window of `SIM-01` with
  average flow and maximum temperature.

## See the readings in Grafana

Open Grafana (`http://127.0.0.1:3001` on the evaluation stack), dashboard
**02. Plant & PLC Operations Monitoring**, time range **Last 1 hour**. The panels
**Peak Temperature by Machine** and **Primary Metric Mean by Machine** now include `SIM-01`.
Each point is a time window, so a new point appears at most every 5 minutes.

## Replace the virtual PLC with a real one

Stop the bench with `docker rm -f plc-bench`, then edit the connection:

1. Check that the protocol is supported as your device speaks it. Siemens and Rockwell PLCs are
   read through their OPC UA server, which must be enabled on the controller; Sparkplug B
   payloads must be JSON. See [Supported protocols](../guides/edge-gateway.md#supported-protocols).
2. Check the network: from the gateway host, `nc -zv <plc-address> <port>` must succeed.
3. Take the addresses, data types and scaling from the device documentation and enter them as
   tag bindings, including a temperature for `temp_c`.
4. For OPC UA with certificates, Modbus unit ids and the other credentials, follow
   [Edge gateway](../guides/edge-gateway.md#authentication-and-certificates).
5. Save the connection. The gateway picks up the change at its next configuration sync, within
   30 seconds.

Then check the result step by step with [First test on a real PLC](../guides/field-test.md).
