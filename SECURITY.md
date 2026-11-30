# Security policy

## Supported versions

Security fixes are released for the latest minor version. Upgrade to it before reporting an
issue found on an older release.

| Version | Supported |
| ------- | --------- |
| Latest minor release | Yes |
| Older releases | No |

## Reporting a vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

1. Use GitHub Security Advisories (Security, Advisories, "Report a vulnerability") on this
   repository.
2. Include a clear description of the issue, reproduction steps, the affected endpoints or
   files, and the potential impact.
3. We aim to acknowledge reports within 48 hours and to publish a coordinated fix and advisory
   once the issue is verified.

## Security model

How PLCLake authenticates callers, enforces role permissions, protects outbound requests and
behaves in production is described in the documentation:
[Security model](https://salvo8519.github.io/plclake/concepts/security-model/) and
[Credentials and scopes](https://salvo8519.github.io/plclake/reference/credentials-and-scopes/).

PLCLake is a data-collection connector. It is not a control system or a safety system and is
not certified to IEC 62443; see the [disclaimer](DISCLAIMER.md). The
[IEC 62443 capability mapping](https://salvo8519.github.io/plclake/concepts/iec-62443/) is the
maintainers' self-assessment of what the platform covers. Release images are signed; see
[verify a release image](https://salvo8519.github.io/plclake/guides/verify-release/).
