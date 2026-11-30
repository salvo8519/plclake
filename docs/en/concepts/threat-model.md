# Threat model

What PLCLake protects, where its trust boundaries are, which threats it addresses and which it
leaves to the plant. Read it with the [security model](security-model.md), which describes the
controls, and the [IEC 62443 capability mapping](iec-62443.md), which relates them to the
standard.

## Scope and assumptions

PLCLake collects readings from PLCs and meters, catalogs them and makes them available for
analysis. It is not a control or safety system: it reads from the plant and never writes
commands or set points to it. A compromise of PLCLake can expose or falsify collected data and
disrupt analysis, but it cannot drive a machine.

The model assumes an installation as documented: the platform behind a TLS reverse proxy, the
edge gateway on the plant network with outbound connections only, PostgreSQL reachable only by
the platform, and hosts patched and protected by the plant.

## Assets

| Asset | Why it matters |
| --- | --- |
| Collected readings and feature windows | Basis of production analysis, BI reports and datasets; falsified data leads to wrong decisions |
| Credentials: user passwords, API keys, the encryption key | Give access to the data and to the configuration |
| Configuration: connections, catalog, role matrix | Decides what is collected and who may do what |
| Audit log | Shows who changed what; contains e-mails and client addresses |
| Availability of collection | Gaps in data cannot be recovered once the edge spool is full |

## Trust boundaries

```mermaid
flowchart LR
  subgraph OT["Plant network (OT)"]
    PLC["PLCs and meters"] --> EDGE["Edge gateway<br/>local spool"]
  end
  subgraph IT["Server zone"]
    PROXY["TLS reverse proxy"] --> APP["PLCLake platform"]
    APP --> DB[("PostgreSQL")]
  end
  subgraph USERS["Users and tools"]
    CONSOLE["Console users"]
    BI["Grafana, Power BI"]
  end
  EDGE -- "HTTPS, edge key<br/>outbound only" --> PROXY
  CONSOLE -- "HTTPS, session" --> PROXY
  BI -- "read-only database role" --> DB
```

Each arrow that crosses a boundary carries its own credential, limited to what that caller
needs: the edge key can only send readings, BI tools read through views, and people act through
their role.

## Threats and mitigations

| Threat | Example | Mitigation in PLCLake | Left to the plant |
| --- | --- | --- | --- |
| Credential guessing | Repeated sign-ins against an account | Growing wait after failed attempts, per-address limit, minimum password length, no default passwords | Single sign-on with multi-factor authentication through the proxy |
| Stolen or shared session | A console left open on a shared workstation, a copied token | The console signs out after inactivity and the server ends unused sessions; a session lifetime; administrators can end console sessions; a password reset by an administrator suspends the personal keys created before it | Workstation lock policy; ending single sign-on sessions at the identity provider |
| Privilege escalation | An operator grants himself user management | Role checks on every request, user management reserved to administrators, keys capped by the owner's role | Review of the role matrix |
| Data forgery from the network | A device sends fabricated readings | Edge key required, schema validation, quarantine of invalid readings | Network segmentation so only the gateway reaches the platform |
| Tampered image | A modified container image is installed | Signed images with provenance and SBOM | Verifying the signature before install ([guide](../guides/verify-release.md)) |
| Server-side request forgery | A connection probe aimed at internal services | Blocked metadata and loopback addresses, pinned DNS answers, no redirects | Outbound firewall rules |
| Information disclosure | Secrets in logs or error messages | Encrypted secrets at rest, redacted logs, generic error messages | Disk encryption, access to the host |
| Audit tampering or loss | Entries removed or not written | Audit of every change, failed writes logged and counted, retention under the plant's control | Forwarding logs to an external system |
| Denial of service | Request floods, a full spool | Rate limits, request size limits, store-and-forward at the edge with a bounded spool | Network protection, capacity monitoring |

## Out of scope

- Attacks on the PLCs themselves, or on the industrial protocols between the gateway and the
  PLCs, beyond the authentication options of OPC UA and MQTT.
- Compromise of the host, the container runtime or the database server.
- Insiders with database administrator rights: they can change any table, including the audit
  log.
- Physical access to the hardware.
