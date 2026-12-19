# Release notes

What changes for users in each version of PLCLake, in plain language. The technical history of
every change, with upgrade notes, is in the [changelog](https://salvo8519.github.io/plclake/project/changelog/).

<!-- release notes start -->

## 1.3.1 - 2026-12-19

A reliability release. Before it, the platform was run on a test bench with faults caused on
purpose: database and server stopped, gateways killed, devices switched off,
clocks reset, two gateways started by mistake. Every change below closes a case where data could
be lost, counted twice or shown wrongly.

**No reading lost or counted twice.** The server confirms a batch only after the database has
stored it, stays up when the database restarts, and recognises a batch that a gateway sends
again after a crash. In a 15-minute run with five faults, 9,000 readings were sent and 9,000
were stored.

**Wrong data are stopped at the door, and you see why.** Readings stamped by a clock reset to
1970, times without a time zone, a second gateway reading the same machines, and two connections
with the same machine id are refused or kept apart in the quarantine, each with its reason.

**Silence is visible.** A connection that stops delivering shows "No recent data" with the time
of its last reading, and a new alert rule notifies it. Before, it stayed green.

**Times of the plant.** With `PLANT_TIMEZONE`, the console, the daily reports and the alert
e-mails use the time of the plant; the stored data stay in UTC. The night shift is no longer
split across two days in the reports.

**Lighter and steadier over time.** A device that does not answer no longer slows the others;
the server no longer slows down as data accumulate, nor rewrites a file at every batch; the
gateway no longer leaves files open.

**A go-live checklist** in the documentation says what to verify on the plant before relying on
the platform. Read the upgrade notes in the changelog before upgrading: back up first, set the
time zone, and upgrade the gateways too.

## 1.3.0 - 2026-12-16

The first published version since 1.1.0. It brings everything described under 1.2.0, which was
not published on its own, and the following.

**Data out of PLCLake without database access.** Feature windows of any period can be exported
from the console or the API as CSV, JSON or NDJSON, filtered by line, machine, window length or
anomalies. Archived datasets, from the Garage cold tier or from snapshots made in the console,
can be listed and downloaded in one place. The console also gives ready-made queries for Power BI
and Grafana.

**A snapshot is complete, and says what it contains.** A snapshot holds every window that
matches its filters, or is refused with a clear reason; and a snapshot that includes simulated
data says so, both in the list and in every row of the file.

**A new console.** Light and dark theme, a preferences panel, a new sign-in page and a layout
that also works on a phone.

**More robust under load.** When the database is slow, the server asks the edge gateway to send
again later instead of piling up writes; the gateway keeps the readings meanwhile, so nothing is
lost. Sessions are kept in the database and survive a restart.

**Up-to-date foundations.** PostgreSQL 18, Node.js 26, Python 3.14 and current versions of the
other components. A new installation needs no special step; an installation that already holds
data moves it to PostgreSQL 18 with the backup and restore scripts, following the upgrade notes
in the changelog. The previous database stays untouched until the new version has been checked.

## 1.2.0 - 2026-11-30

Not published on its own: these changes reached plants with 1.3.0.

This release makes the collected data trustworthy and closes the gaps found by an independent
review. Read the upgrade notes in the changelog before updating: some behaviour changes on
purpose.

**The data shows only what the plant measured.** Each reading must carry the main measurement of
its machine type (cycle time, flow, power and so on); temperature and machine state are optional.
A measurement that is missing stays empty instead of being filled with an invented value, and
availability is empty when the machine state is unknown instead of showing 100 %. Test and
simulated data no longer mix with plant data in views, reports and datasets.

**The machine state comes from the machine.** The edge gateway no longer reports every machine as
running: state and error code are read from PLC tags you map in the console. Without that mapping,
availability and fault figures stay empty for that machine.

**No data lost on restart.** Every aggregation window is saved and merged after a restart, and
the service waits for pending writes before stopping.

**Permissions enforced by the server.** The role matrix now limits what each role can do through
the API, not only in the console. Managing users, roles and API tokens is reserved to
administrators, and an administrator password can be reset from the command line.

**Sign-in that follows the plant's policy.** The sign-in page can show the plant's notice, the
console signs out after a period without use, and password length and login delays can be set
to the plant's rules. A password set by an administrator must be replaced at the first sign-in,
users change their own password, and administrators can end the sessions of a user.

**Safer defaults.** Stronger password and TLS rules, protected metrics in production, hardened
installation bundles and container images. Functions a plant does not use, such as the
simulation, can be switched off, and the audit log can be kept for a set period.

**Checked end to end before release.** A last review with live tests on a running plant setup
fixed, among other things, the live view under authentication, the backlog a gateway sends after
an outage, a Modbus tag that blocked the rest of its machine, and a way for an API key to obtain
administrator rights.

**Verifiable releases.** Every image is signed and lists the components it contains, so it can
be checked before installation.

**Security documentation.** A threat model, a decommissioning procedure and a mapping of the
platform's capabilities to the IEC 62443-4-2 requirements, written as a self-assessment of what
PLCLake covers and what stays with the plant. PLCLake is not certified.

**Documentation.** A new documentation site in English and Italian, with reference tables
generated from the code, and a new PLC rack mark.
