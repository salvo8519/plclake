# Go-live checklist

What to check before a plant relies on PLCLake, in the order to do it. Each step has a result to
write down: OK, or what happened. The list comes from the faults injected on the project test
bench before version 1.3.1; the last section says what the bench covered and what only the plant
can prove.

Plan one to two weeks: most of the time goes to the long run and to the pilot line.

## 1. Configuration of day zero

| Check | Why |
| --- | --- |
| `PLANT_TIMEZONE` set to the zone of the plant, for example `Europe/Rome` | Console times, the days of the BI reports and alert e-mails follow it. Set it before the first reports |
| NTP active on the server and on every gateway host; `clock_offset_sec` in the gateway log within a few seconds | Readings carry the gateway clock. A clock restarted at 1970 or more than 5 minutes ahead puts every reading in quarantine |
| One server instance | Several replicas are not supported |
| `SECRETS_ENCRYPTION_KEY` and the database password stored outside the server | Without the key, stored secrets cannot be read after a restore |
| Gateway spool on a persistent volume | The spool holds the readings during outages and the id of the gateway |
| Each connection has its own machine id; none left from tests | Two devices with one id are merged into the same windows |
| Expiry of each gateway token noted in a calendar, with an owner | An expired token stops the data: the gateway keeps reading and the server refuses |
| Only one gateway per group of machines is running; test gateways are switched off | A second gateway with the same configuration is refused and reported, but it doubles the load on the PLC |

## 2. Alerts reach a person

1. Configure SMTP or the webhook in **Notifications & Alerts** and send the test message.
2. Check that the rule **No data for more than 10 minutes** is enabled and has the right channels.
3. Stop a gateway for 12 minutes. Expected: the connections show **NO RECENT DATA** after about
   two minutes, and the alert arrives after ten.
4. Write down who receives the alerts, also at night and at weekends, and what they do.

## 3. First test on a real device

Run [First test on a real PLC](field-test.md) for each type of device and protocol in the plant.
It checks addresses, byte order, security settings and real values against the HMI, which no
simulator can do.

## 4. Long run on the plant server

Run the real configuration for 24 to 72 hours on the hardware of the plant, with the real number
of devices. Record these values at the start, every few hours and at the end:

| Value | Where | Healthy |
| --- | --- | --- |
| Memory of the `plclake` container | `docker stats` | Stable after the first day. A steady growth over two days is a finding |
| Memory and open files of the gateway | `docker stats`; `ls /proc/1/fd \| wc -l` in the container | Stable; a few tens of open files |
| Disk used by PostgreSQL and by the spool | `docker system df -v`; size of the spool file | PostgreSQL grows with the data; the spool returns to a small size after each outage |
| `remaining_spool` in the gateway log | Gateway log | 0 except during outages |
| `/readyz` | `curl` | 200 |
| Samples per window | **Feature windows** or the SQL below | Equal to window length divided by poll interval, for each machine |
| Quarantine | **Quarantine** in the console | Empty, or only reasons you can explain |

```sql
SELECT machine_id, window_start, sample_count, missing_heartbeat_count, valid_sample_ratio
FROM ml_machine_features
WHERE window_start > NOW() - INTERVAL '1 day'
  AND (missing_heartbeat_count > 0 OR valid_sample_ratio < 1)
ORDER BY window_start DESC;
```

Every row of this query is a window with missing or refused readings: each one needs an
explanation (a planned stop, an outage of the test below) before go-live.

## 5. Faults on purpose

During the long run, cause each fault once and check the result. These are the faults a plant
meets sooner or later.

| Fault | How | Expected |
| --- | --- | --- |
| Network between gateway and server | Unplug it for 10 minutes | Readings stay in the spool and arrive after the reconnection; no window has missing samples |
| Database restart | `docker compose restart postgres` | The server stays up, ingest answers 503 meanwhile, nothing is lost |
| Server restart | `docker compose restart plclake` | Gateways resend; no window has more samples than expected |
| Power cut of the server | Switch it off without shutdown, then on | As above, and the console shows the last state |
| Gateway restart | `docker compose restart edge-gateway` | A gap of a few seconds at most; the spool is kept |
| A device switched off | Switch off one PLC for 5 minutes | Only its windows have missing samples; the other machines keep their rate |

## 6. Backup, restore and upgrade

1. Run `./backup.sh`, then restore the backup on a spare host with
   `./restore.sh <backup> --with-state --with-caddy` (see [Operations](operations.md#restore)).
   Compare the number of readings and open the console. A backup that was never restored is
   not proven.
2. Check that the nightly dump exists and that a copy leaves the server.
3. Rehearse the next upgrade on the spare host with the restored data before doing it on the
   plant server.

## 7. Pilot line

Start with one line for a week. Compare PLCLake with a source the plant already trusts:

| PLCLake | Compare with |
| --- | --- |
| Energy of a meter over a day | The meter display or the energy bill portal |
| Parts or cycles of a machine over a shift | The part counter of the machine or the MES |
| Stops and faults of a day | The shift log |
| Times of two known events | The clock of the HMI |

Extend to the other lines when the differences are explained.

## Go or no-go

Go-live when every answer is yes:

- Sections 1 to 3 are complete for every device type.
- The long run shows no growth of memory or open files, and every incomplete window is explained.
- Each fault of section 5 gave the expected result.
- A backup was restored on another host.
- The pilot line matches the trusted source within a difference that the plant accepts.
- A named person receives the alerts and knows the [Troubleshooting](troubleshooting.md) guide.
- The way back is written down: the previous image tag and the backup taken before go-live.

## What the project bench covered

Covered before 1.3.1, with protocol servers in place of real devices: the faults of section 5
under continuous load for 15 minutes (every reading stored once), an 8-hour backlog, two
gateways with one token, a gateway clock reset to 1970, an upgrade from 1.3.0 with data, and a
dump restored after data loss.

Not covered, and therefore the reason for sections 3, 4 and 7: a real PLC, MQTT against a real
broker, the Garage cold tier at plant volumes, and a run longer than 15 minutes.
