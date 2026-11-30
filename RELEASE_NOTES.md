# Release notes

What changes for users in each version of PLCLake, in plain language. The technical history of
every change, with upgrade notes, is in the [changelog](https://salvo8519.github.io/plclake/project/changelog/).

<!-- release notes start -->

## 1.2.0 - 2026-11-30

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
