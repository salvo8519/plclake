# Dependencies

PLCLake runs inside industrial plants, often for years and sometimes without internet access,
so every dependency is something an operator has to trust and patch. This page states what
the project depends on, how versions are fixed, how updates arrive and how they are checked.

## What the project depends on

| Part | Runtime dependencies | Fixed by |
| --- | --- | --- |
| Platform (Node.js 26) | Express 5, `pg`, Zod with `@asteasolutions/zod-to-openapi`, Scalar API reference, Nodemailer, `undici` | `package.json` and `package-lock.json` |
| Console (React) | React, i18next, Tailwind CSS and the other front-end libraries, bundled at build time | `package-lock.json`; not installed in the production image |
| Edge gateway (Python 3.14) | `pymodbus`, `asyncua`, `paho-mqtt` (extra `edge`) | `pyproject.toml` and the hash-verified `requirements-lock.txt` |
| Dataset kit (Python 3.14) | DuckDB, pandas, PyArrow, `psycopg`, `boto3` | the same lock file |
| Services | PostgreSQL 18, PgBouncer, Caddy 2, Prometheus, Grafana, Mailpit | image tags in the Compose files and the Helm chart, pinned by digest by Renovate |
| Documentation | Zensical | `docs/requirements.txt`, exact version |

The list of Node.js packages is in `package.json` and of Python packages in
`project_repo/machine-logs-ml-pipeline/src/pyproject.toml`; those files, not this page, are
the reference.

## What may be added

- A runtime dependency of the platform or of the edge gateway needs a reason that a few lines
  of our own code would not cover, an active project with recent releases, and a licence
  compatible with Apache 2.0. Prefer the standard library: the edge gateway, for example,
  speaks HTTP with `urllib` and has a built-in Modbus TCP client.
- Build and test tools are development dependencies; they never reach the production image.
- Every new dependency is added with its lock file in the same pull request.

## How versions are fixed

- **Node.js**: `package-lock.json` is the source of truth. CI and the Docker build install
  with `npm ci`; add or upgrade a package with `npm install <package>@<version>` and commit
  both files.
- **Python**: `pyproject.toml` declares ranges; `requirements-lock.txt` pins exact versions
  with hashes and is installed with `pip install --require-hashes`. After changing
  `pyproject.toml`, regenerate the lock with the `uv pip compile` command written at the top
  of the lock file and commit both files.
- **Images and actions**: base images and GitHub Actions are pinned by digest.

## How updates arrive

| Signal | Tool | Cadence |
| --- | --- | --- |
| New versions of npm, Python and Docker dependencies | Renovate, minor and patch updates grouped per ecosystem, digest pins in one pull request | Mondays before 08:00 (Europe/Rome) |
| Lock file maintenance | Renovate refreshes `package-lock.json` | Mondays before 08:00 |
| Known vulnerabilities | Renovate vulnerability alerts, labelled `security` | At any time |
| Vulnerable production npm packages | `npm run audit:deps` (`npm audit --omit=dev --audit-level=high`) | Every CI run |
| Vulnerable Python packages | `pip-audit` on the hash-verified lock | Every CI run |

Renovate opens at most three pull requests at a time and two per hour. Updates are merged only
after CI passes; major updates are not grouped and are reviewed one by one.

## When a vulnerability is found

A vulnerable dependency is updated through the pull request Renovate opens for the alert, and
a fix that matters to users is noted in the changelog under Security. Reports about PLCLake itself follow
the [security policy](https://github.com/salvo8519/plclake/blob/main/SECURITY.md).
