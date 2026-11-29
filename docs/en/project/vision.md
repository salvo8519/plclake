# Vision

PLCLake exists to make the data of industrial machines usable by the people of a plant,
without a data platform to build first.

## The problem

Machines already measure what a plant needs to know: states, faults, temperatures, cycle
times, energy and gas. That data stays inside PLCs and meters, behind different protocols and
different names. Getting it out usually means a custom integration per line, spreadsheets
filled by hand, or a large data platform that a single plant cannot justify.

## The thesis

1. **A connector, not a platform to build on.** PLCLake collects, checks and catalogs machine
   data and hands it over in standard forms: SQL, a REST API, CSV, Grafana, Power BI and
   Parquet datasets. Analysis happens in the tools the plant already uses
   ([ADR 0001](adr/0001-connector-not-ml-system.md)).
2. **The plant network stays closed.** The edge gateway only connects out; the platform never
   reaches into the machine network
   ([ADR 0005](adr/0005-edge-store-and-forward-outbound-only.md)).
3. **Nothing is lost silently.** Every reading is accepted, deduplicated, quarantined with a
   reason or counted as late; buffer evictions are logged.
4. **Secure by default.** A production installation refuses insecure settings rather than
   running with them ([ADR 0006](adr/0006-fail-closed-production-baseline.md)).
5. **Small to operate.** One process, one PostgreSQL database, Docker Compose or one Helm
   release. No message broker or cluster to maintain on site.

## Who it is for

- **Production and IT managers**, who need visibility on machines and a clear account of
  what the tool does and does not do.
- **Installers and system integrators**, who need a connector they can install, secure and
  hand over with a manual.
- **Administrators and operators**, who follow the plant every day in the console and in
  alerts.
- **Analysts and BI technicians**, who need clean, documented data to build reports on.

## Tests of success

1. **A first machine in a day.** From an empty server to readings of a real PLC in the
   console, following the documentation alone.
2. **Hand-over.** An integrator who did not install a site can operate, back up and upgrade
   it from the documentation.
3. **Trust in the numbers.** For any period, the counters explain every reading that did not
   reach the windows.

## Out of scope

- Controlling machines or any safety function: PLCLake only reads.
- Choosing indicators, modelling data for reports, and integrating ERP or MES systems: these
  depend on each plant and belong to project work.
- Multi-plant federation and multi-tenant isolation: the `site_id` field is kept in the data
  for the future, but one installation serves one plant.
- Machine learning models: PLCLake prepares datasets; training and serving models is left to
  the tools of the data team.
