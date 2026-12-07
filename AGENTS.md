# AGENTS.md

Instructions for coding agents working on this repository. Humans start from
[CONTRIBUTING.md](CONTRIBUTING.md); the rules below apply to both. Naming, API and versioning
conventions are in [docs/en/project/conventions.md](docs/en/project/conventions.md).

## What PLCLake is

An on-premise data connector for one plant. An outbound-only edge gateway reads PLCs and
meters (OPC UA, Modbus TCP, MQTT, HTTP) and sends readings to the server, which validates them,
aggregates them into time windows and stores them in PostgreSQL for Grafana, Power BI and
machine-learning datasets. The React console configures connections, users, alerts and jobs.
It collects and catalogs data: it does not control machines and does not predict failures.

Note: "agent" in the product's code and API means the edge gateway on the plant network, not an
AI coding agent.

## Folder map

| Path | Content |
| --- | --- |
| `server.ts` | Composition root: builds the services and registers the API routers |
| `src/http/routes/<domain>.ts` | API routes under `/api/v1`, one router per domain |
| `src/http/authGuards.ts` | `requireScope`, `resolveActor`: every route goes through them |
| `src/apiSchemas.ts` | Zod schemas; the OpenAPI document is generated from them |
| `src/config/` | Runtime and security policy settings, validated at start |
| `src/authAudit.ts`, `src/db.ts` | Users, sessions, API keys, audit log; PostgreSQL store |
| `src/simulationRunner.ts` | Ingestion: time windows, features, quarantine, late events |
| `src/App.tsx`, `src/components/`, `src/i18n/` | React console, English and Italian texts |
| `src/cli/` | `admin-reset-password` command |
| `tests/` | Vitest suite; `tests/__snapshots__/` holds the route table snapshot |
| `scripts/` | Docs generators and gates (`gen-reference`, `check-i18n-docs`, `build-docs`) |
| `docs/en/`, `docs/it/` | Documentation site (Zensical); English is the source |
| `docs/_shared/` | Generated OpenAPI files, screenshots, brand assets |
| `docs/assets/showcase.png` | Main screenshot at a fixed public path (see "Showcase image") |
| `docs/assessments/iec62443-4-2.yaml` | Source of the IEC 62443 self-assessment pages |
| `i18n/` | Italian texts of generated reference sections and their lock file |
| `config/app.json` | Product name and version (single source of the version) |
| `deploy/onprem/`, `deploy/helm/` | Docker Compose stack for a plant server; Helm chart |
| `project_repo/machine-logs-ml-pipeline/` | Python: edge gateway, virtual PLC, dataset builder (ML kit) |
| `.github/workflows/` | `ci.yml` (checks), `docs.yml` (site), `release.yml` (signed image) |

## Commands

All verified on a clean checkout with Node.js 22 and Python 3.11.

```bash
# Set up and run (console and API on http://localhost:3000)
npm ci
cp .env.example .env
npm run dev          # first start writes the admin password to .state/initial-credentials.txt

# Checks, the same as CI
npm run verify       # typecheck, ESLint, Biome, docs gate, tests, builds: run before every PR
npm run lint         # TypeScript only
npm run lint:fix     # ESLint and Biome autofix (ESLint is the style authority for TS/TSX)
npm test             # Vitest
npm run audit:deps   # npm audit, production dependencies

# Tests that need PostgreSQL: a disposable database, the tests drop its tables
PLCLAKE_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/plclake_test npx vitest run tests/data_path_postgres.test.ts

# After adding or changing an API route: review the diff of the snapshot, then
npx vitest run tests/route_table.test.ts -u

# Documentation
npm run docs:openapi                          # regenerate docs/_shared/api/openapi*.json
npm run docs:gen                              # regenerate the generated reference sections
npm run check:docs                            # docs gate (also run by the pre-commit hook)
npm run docs:rehash -- docs/it/<page>.md      # after reviewing an Italian page
npm run docs:rehash -- --descriptions <id>    # after reviewing an Italian text in i18n/it.yaml
pip install -r docs/requirements.txt && npm run docs:build   # site/ and site/it/

# Python (edge gateway, virtual PLC, dataset builder)
pip install --require-hashes -r project_repo/machine-logs-ml-pipeline/src/requirements-lock.txt
ruff check project_repo/ && ruff format --check project_repo/
PYTHONPATH=project_repo/machine-logs-ml-pipeline/src pytest project_repo/machine-logs-ml-pipeline/tests
pip-audit --require-hashes --disable-pip -r project_repo/machine-logs-ml-pipeline/src/requirements-lock.txt

# ML kit development stack with the Garage cold tier (needs Docker)
project_repo/machine-logs-ml-pipeline/scripts/dev-up.sh

# Recover the admin account (works while the server runs)
npm run admin:reset-password -- --email admin@plant.local
```

## Hard rules

- **Generated files are never edited by hand.** `docs/_shared/api/openapi*.json` comes from
  `npm run docs:openapi`; text between `<!-- BEGIN GENERATED: ... -->` and
  `<!-- END GENERATED -->` comes from `npm run docs:gen`.
- **English docs are the source.** A changed English page or description makes `check:docs`
  fail until the Italian text is reviewed and re-stamped with `docs:rehash`. Never re-stamp
  without updating the Italian text.
- **Every API route** is protected by `requireScope`, has its schemas in `src/apiSchemas.ts`
  with an English and an Italian summary, and appears in the route snapshot. Changes to the
  telemetry envelope or the API contract need the maintainer's approval (`GOVERNANCE.md`).
- **Measured data only.** The data path stores what devices sent. Never fill gaps, invent
  default readings or label simulated data as real.
- **IEC 62443 is a self-assessment.** Never write "certified" or "compliant". A capability
  claim changes only in `docs/assessments/iec62443-4-2.yaml`, with evidence in the code.
- **No secrets in the repository**: no `.env`, `.state/`, keys, tokens or default passwords.
- **One lockfile per ecosystem.** Node.js uses npm and `package-lock.json` only; Python uses
  `requirements-lock.txt` with hashes (regenerate it with the command at the top of the file).
- **Shell scripts stay executable**: the guides run them as `./script.sh`. After creating one,
  run `git update-index --chmod=+x <file>`; the CI step "Shell scripts are executable" fails
  otherwise.
- **The version** is changed in `config/app.json`, then `npm run sync:badges` copies it to
  `package.json`, the Helm chart and the README badges. The image tag in
  `deploy/onprem/docker-compose.yml` and `deploy/onprem/.env.onprem.example` is updated by hand.
- **No icons, emoji or decorative symbols** in code, docs, commits or pull requests.
- **Never bypass the hooks** (`--no-verify`): fix what they report.

## Showcase image

Every public project keeps ONE main screenshot at a fixed path, used by the
profile README, the portfolio site and the LinkedIn carousels.

- **Path**: `docs/assets/showcase.png`. This path never changes. Do not move
  or rename the file when the docs are reorganised: other sites link to it.
- **To update it**, overwrite the same file. Never create `showcase-v2.png`
  or similar.
- **What it shows**: the product in use, at the moment that explains what it
  does (live data, a result, a dashboard). Not a logo, a banner or a diagram.
- **Format**: PNG, 16:10, 1920 × 1200 pixels, under 1 MB. English interface.
  The important part sits in the top-left area, which stays visible when the
  image is cropped.
- **Content**: realistic demo data only. No personal data, real customer
  names, credentials, tokens or internal hostnames.
- **README**: the first screenshot of the README is this same file, with a
  relative path (`docs/assets/showcase.png`).
- **No product screen yet** (a library, a CLI at an early stage): leave the
  file out. The portfolio shows the project without an image. Never add a
  placeholder.
- **Optional animation**: `docs/assets/showcase.gif`, 8 to 15 seconds,
  under 5 MB, the same moment as the screenshot, no idle cursor or loading
  screens. Used only in the README.

## Way of working

- Branch from `main` as `<type>/<short-slug>`; commits and pull request titles follow
  Conventional Commits (`fix(edge): ...`). One topic per pull request.
- A bug found while working is fixed in the same change when it is small, otherwise opened as
  an issue. A bug fix comes with a test that fails without the fix whenever the bug can be
  reproduced in a test.
- Before opening a pull request: `npm run verify`, and the Python checks when
  `project_repo/` changed. Fill the pull request template; add user-visible changes to
  `CHANGELOG.md` under `[Unreleased]`.
- Pull requests are squash-merged once CI is green and the maintainer has approved. Release
  tags (`v<semver>`) and GitHub releases are created by the maintainer.
- Explain each change by its effect on the plant and its users, not only by the code.
