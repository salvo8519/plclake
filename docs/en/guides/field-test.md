# First test on a real PLC

A checklist for the first time PLCLake reads a real device, about 30 minutes once the platform
and the gateway are installed. It checks what no simulator can: the addresses and byte order of
the real device, its security settings, the plant network and real values. Whoever runs it needs
the engineering tool or the HMI of the device to read the same values PLCLake reads, and no
other permission: PLCLake only reads, it never writes to a register or a node.

Write down the result of each step (OK, or what happened). The last section says what to keep.

## Before you start

| Item | Check |
| --- | --- |
| Platform | Installed as in [Deploy on premise](deploy-on-premise.md); the console opens and `/readyz` answers `ready` |
| Gateway | Installed on a host that reaches the PLC network, as in [Edge gateway](edge-gateway.md#install-the-gateway) |
| Device | Its address and port; for OPC UA the endpoint URL and the security mode; for Modbus the unit id and the register map of the manufacturer |
| Account on the device | For OPC UA, a user with read-only rights, or a client certificate the PLC trusts |
| Reference | The HMI or engineering tool showing 3 values of the machine, for example a temperature, a counter and the machine state |

## 1. Configure the connection (10 minutes)

1. In **Plant connections**, add the connection: protocol, address, endpoint, machine type and
   poll interval (5 seconds is a good start).
2. Bind 3 to 5 tags: the primary channel of the machine type (the console refuses the
   connection without it), the temperature if present, and the machine state with its value
   map. Addresses: [Tag addressing](edge-gateway.md#tag-addressing).
3. Within 30 seconds the gateway loads the new configuration. In its log
   (`docker compose -f docker-compose.onprem.yml logs -f --tail 50 edge-gateway`) the cycle line
   shows `active_connections` including the new one.

Expected: `poll_errors` and `invalid_values` empty. A Modbus exception or an OPC UA status such
as `BadNodeIdUnknown` names the wrong address; fix it in the console and wait for the next sync.

## 2. Compare the values (5 minutes)

PLCLake stores 5-minute windows, not single readings, so compare values that change slowly
(a temperature, a pressure, a setpoint) and note them on the HMI a few times during the window.

1. After the first full 5-minute window, open **Fleet evaluation**: the machine appears with its
   window. The same rows come from `GET /api/v1/features?machineId=...&limit=5`.
2. Compare the mean of the window (`primary_metric_mean`, `temp_mean`) with the values noted
   on the HMI; for a counter, compare `primary_metric_max` with the HMI at the end of the window.

Expected: the same values within the variation of the window. Typical differences and their
cause:

| Difference | Cause |
| --- | --- |
| A Modbus float is absurd (for example 1.2e-38 or 4.5e+15) | Wrong word order: try `float32_le` instead of `float32` |
| A value is 10 or 100 times too large or small | Scale factor of the binding; the register holds tenths or hundredths |
| A value belongs to another machine | Wrong unit id behind a Modbus gateway, or wrong node |
| The state is unknown | The value map of the `state` binding does not cover the value the PLC sends |

## 3. Interrupt the network (5 minutes)

1. Disconnect the gateway from the platform for 2 minutes (pull the uplink cable or block the
   port), while the gateway still reaches the PLC.
2. In the gateway log, `remaining_spool` grows and `failed_batches` appears: the readings are
   kept on the gateway disk.
3. Reconnect. Within a minute `remaining_spool` returns to 0.

Expected: in **Fleet evaluation**, the window of those minutes has no hole for this machine.

## 4. Interrupt the device (5 minutes)

1. Disconnect the PLC from the gateway for 1 minute (or stop its OPC UA server).
2. The gateway log shows a `poll_errors` entry for the connection; the platform stays reachable.
3. Reconnect: the readings resume by themselves.

Expected: the window shows fewer samples for that minute, and no value was made up to fill it.

## 5. Take the data out (5 minutes)

1. After 10 minutes of collection, export the feature windows of the machine as CSV from
   **Fleet evaluation, Data export & BI** (or `GET /api/v1/features?format=csv&machineId=...`).
2. Open the file: one row per window, `sample_count` close to the expected number (300 seconds
   divided by the poll interval), no `is_simulated` rows.

## What to keep

Keep these in one folder, without passwords or keys:

- the result of each step;
- the gateway log of the test (`docker compose ... logs edge-gateway > gateway.log`);
- the exported CSV;
- a screenshot of the HMI and one of the console with the same values;
- the device model, firmware version and protocol settings (security mode, unit id).

A failed step is a result too: it goes into an issue with this material, so that the fix comes
with a test.

When the test passes, continue with the [Go-live checklist](go-live.md).
