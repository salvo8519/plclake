# Go-live checklist

A control sheet for whoever installs PLCLake in a plant and for the person of the plant who
accepts it. It is used like a commissioning form: carry out the checks in order, write the result
of each one in the **Result** column (OK, not OK, or a note) and sign the last section.

A check that is not OK stops the go-live until it is solved, or until the plant manager accepts
it in writing in the notes. Plan one to two weeks: most of the time goes to the continuous run
(phase 4) and to the pilot line (phase 7).

The commands for the checks done on the server are collected in the
[annex](#annex-commands-for-the-checks-on-the-server).

## Installation record

| Item | Value |
| --- | --- |
| Plant and line | |
| Server (name, address) | |
| PLCLake version (bottom of the console menu) | |
| Number of gateways, number of devices | |
| Checks carried out by | |
| Start date, end date | |

## Phase 1. Installation and settings

| No. | Check | How to verify | Expected | Result |
| --- | --- | --- | --- | --- |
| 1.1 | Time zone of the plant | Open any page of the console with dates | Times are those of the plant clock, followed by its zone (for example CET) | |
| 1.2 | Clock of the server and of each gateway | Compare with an official time; read the clock difference in the gateway log (annex A.1) | Difference of a few seconds; automatic time synchronisation is active | |
| 1.3 | One server only | Ask who installed it | A single PLCLake server is running for the plant | |
| 1.4 | Encryption key and database password | Ask where they are kept | A copy exists outside the server, in the place the plant uses for passwords | |
| 1.5 | Gateway storage | Ask who installed it, or annex A.2 | The gateway keeps its buffer on a disk that survives a restart | |
| 1.6 | Machine names | **Plant connections**: read the list | Each connection has its own machine id; no test connection is left | |
| 1.7 | Access keys of the gateways | **API tokens** and **Plant connections > Network & security** | The expiry of each key is in a calendar, with the name of who renews it | |
| 1.8 | Gateways switched on | **Plant connections**: no connection shows "Two gateways are sending" | Only the production gateways are running; test gateways are switched off | |
| 1.9 | Users | **Users** | Every user is a real person with the right role; the first administrator password was changed | |

## Phase 2. Alerts

| No. | Check | How to verify | Expected | Result |
| --- | --- | --- | --- | --- |
| 2.1 | Alert channel | **Notifications & alerts**: send the test message | The message reaches the mailbox or the system of the plant | |
| 2.2 | Rule for missing data | **Notifications & alerts**: rule "No data for more than 10 minutes" | Enabled, with the channel of check 2.1 | |
| 2.3 | Missing data are seen | Switch a gateway off for 12 minutes | After about 2 minutes its connections show "NO RECENT DATA"; after 10 minutes the alert arrives | |
| 2.4 | Who receives the alerts | Ask the plant | A named person receives them, also at night and at weekends, and knows what to do | |

## Phase 3. Devices

For each type of device and protocol of the plant, carry out
[First test on a real PLC](field-test.md) and note the result here.

| No. | Device (model, protocol) | Values equal to the HMI | Network cut and return | Result |
| --- | --- | --- | --- | --- |
| 3.1 | | | | |
| 3.2 | | | | |
| 3.3 | | | | |

## Phase 4. Continuous run

Let the real configuration run for at least 24 hours, better 72, on the server of the plant and
with all its devices. Fill in one row at the start, a few during the run and one at the end
(annex A.3 says where to read each value).

| Date and time | Server memory | Gateway memory | Disk used | Readings waiting in the gateway | Server ready | Incomplete windows | Quarantined readings |
| --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | |
| | | | | | | | |
| | | | | | | | |
| | | | | | | | |

| No. | Check | Expected | Result |
| --- | --- | --- | --- |
| 4.1 | Server memory and gateway memory | Stable after the first day; no steady growth | |
| 4.2 | Disk | Grows slowly with the data; the gateway buffer returns to a small size after each interruption | |
| 4.3 | Readings waiting in the gateway | Zero, except during the interruptions of phase 5 | |
| 4.4 | Incomplete windows | Each one has a known cause (a planned stop, a test of phase 5) | |
| 4.5 | Quarantined readings | None, or only with a reason that is understood | |

## Phase 5. Fault tests

During the continuous run, cause each fault once. Agree the time with production: the tests do
not touch the machines, PLCLake only reads.

| No. | Fault | How | Expected | Result |
| --- | --- | --- | --- | --- |
| 5.1 | Network between gateway and server | Unplug the cable for 10 minutes | The data of those 10 minutes appear after the reconnection; no window is incomplete | |
| 5.2 | Database restart | Annex A.4 | The console shows an error for a few seconds, then recovers by itself; no data missing | |
| 5.3 | Server restart | Annex A.4 | Recovers by itself; no window has more readings than expected | |
| 5.4 | Power cut of the server | Switch it off without shutdown, then on | As 5.3; the console shows the last state | |
| 5.5 | Gateway restart | Annex A.4 | At most a gap of a few seconds | |
| 5.6 | One device switched off | Switch off a PLC or a meter for 5 minutes | Only its data are missing; the other machines continue as before | |

## Phase 6. Backup and restore

| No. | Check | How to verify | Expected | Result |
| --- | --- | --- | --- | --- |
| 6.1 | Daily backup | Annex A.5 | A backup of the last night exists | |
| 6.2 | Copy outside the server | Ask the plant | The backup is copied to another machine or storage | |
| 6.3 | Restore | Restore the backup on a spare computer ([Operations](operations.md#restore)) | The console opens with the same connections, users and data | |
| 6.4 | Way back | Write it in the notes | The previous version and the backup taken before go-live are noted | |

## Phase 7. Pilot line

Start with one line for a week and compare PLCLake with a source the plant already trusts.

| No. | Quantity | PLCLake value | Reference value and source | Difference | Accepted by the plant |
| --- | --- | --- | --- | --- | --- |
| 7.1 | Energy of a meter over a day | | Meter display or supplier portal | | |
| 7.2 | Parts or cycles of a machine over a shift | | Part counter or MES | | |
| 7.3 | Stops and faults of a day | | Shift log | | |
| 7.4 | Time of two known events | | Clock of the HMI | | |

## Go-live decision

| Condition | Yes or no |
| --- | --- |
| Phases 1, 2 and 3 are OK for every device type | |
| Phase 4 lasted at least 24 hours without growth of memory, and every incomplete window is explained | |
| Every fault of phase 5 gave the expected result | |
| A backup was restored on another computer | |
| The differences of phase 7 are accepted by the plant | |
| The person who receives the alerts is named and has the [Troubleshooting](troubleshooting.md) guide | |

| | Name | Date | Signature |
| --- | --- | --- | --- |
| Installer | | | |
| Plant manager | | | |

Notes and accepted exceptions:

## Annex: commands for the checks on the server

For whoever has access to the server. On-premise installation, from the `deploy/onprem` folder;
on the gateway host, from the folder of its bundle.

**A.1 Clock difference of the gateway.** The value `clock_offset_sec` in the last lines of the
log is the difference in seconds from the server:

```bash
docker compose -f docker-compose.onprem.yml logs --tail 5 edge-gateway
```

**A.2 Gateway storage.** The volume of `/var/spool/edge-gateway` must be listed:

```bash
docker volume ls
```

**A.3 Values of the continuous run.**

| Value | Where |
| --- | --- |
| Server memory, gateway memory | `docker stats --no-stream` on each host |
| Disk used | `docker system df -v` |
| Readings waiting in the gateway | `remaining_spool` in the gateway log (A.1) |
| Server ready | `curl -s -o /dev/null -w "%{http_code}" http://localhost/readyz` answers 200 |
| Incomplete windows | **Feature windows** in the console: windows with fewer samples than the others of the same machine |
| Quarantined readings | **Quarantine** in the console |

**A.4 Restarts for the fault tests.**

```bash
docker compose restart postgres       # 5.2 database
docker compose restart plclake        # 5.3 server
docker compose -f docker-compose.onprem.yml restart edge-gateway   # 5.5, on the gateway host
```

**A.5 Backups.**

```bash
docker compose exec pg-backup ls -l /backups   # nightly backups
./backup.sh                                    # a complete backup now
```

## What these checks add to the tests of the project

Before each release the project tests PLCLake with simulated devices and with the faults of
phase 5. Those tests cannot cover a real PLC, MQTT against the broker of the plant, the archive
at the volumes of the plant, or a run of several days: phases 3, 4 and 7 exist for this.
