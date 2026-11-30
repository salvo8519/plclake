# Conventions

Names and rules that keep the code, the contracts and the documentation consistent. Most of
them are checked by a script, a test or CI; the check is named next to each rule.

## Commits, branches and pull requests

| Item | Format | Example |
| --- | --- | --- |
| Commit and pull request title | Conventional Commits: `<type>(<scope>): <subject>`, `!` after the scope for a breaking change | `fix(edge): pin OPC UA server certificates` |
| Types | `feat`, `fix`, `perf`, `refactor`, `build`, `ci`, `docs`, `test`, `chore` | |
| Scopes | the area changed, such as `api`, `auth`, `edge`, `ingestion`, `deploy`, `onprem`, `helm`, `ml-pipeline`, `docs` | |
| Branch | `<type>/<short-slug>` | `docs/house-template` |
| Release | tag `v<semver>`, version in `config/app.json` | `v1.2.0` |

Every pull request follows the template of the repository: summary, linked issue, changes by
area, contract changes, tests and a checklist. User-visible changes are added to
`CHANGELOG.md` under `[Unreleased]`. Dependency updates from Renovate use the same commit
format.

## Versions

The version lives in `config/app.json`. `npm run sync:badges` copies it into `package.json`,
the Helm chart and the README badges; `npm run check:docs` fails when they differ, and the
release workflow checks that the tag matches every versioned file.

## API

- Every route lives under `/api/v1` in the router of its domain, `src/http/routes/<domain>.ts`,
  registered by `server.ts`.
- Every route is protected with `requireScope(scope)` or `requireScope('admin', capability)`,
  and with a rate limiter where it is expensive. `tests/route_table.test.ts` keeps a snapshot
  of every route with its middleware chain: a route that loses its protection fails the test
  until the snapshot is reviewed.
- Request and response schemas are Zod schemas in `src/apiSchemas.ts`; the OpenAPI document is
  generated from them ([ADR 0003](adr/0003-contract-first-openapi-from-zod.md)). Each operation
  has an English and an Italian summary that names its scope; `tests/openapi_routes.test.ts`
  checks that the routes of the server and of the document match, scopes included.
- A change to the telemetry envelope or to the API contract needs a maintainer's approval
  (see `GOVERNANCE.md`).

## Configuration

- Environment variables are upper case with an area prefix: `AUTH_`, `API_`, `DATABASE_`,
  `SMTP_`, `ALERT_`, `TRUST_PROXY`, `EDGE_` for the gateway, `PLCLAKE_` for deployment files.
- Every variable read by the platform is listed in `.env.example`, and every variable read by
  the edge gateway in `project_repo/machine-logs-ml-pipeline/.env.example`. `npm run check:docs`
  fails when one is missing.
- Rules that change the security posture with the environment live in
  `src/config/runtimeEnv.ts`, nowhere else.

## Documentation

- English pages in `docs/en/` are the source. Italian pages in `docs/it/` carry `source` and
  `source_hash` in their front matter; `npm run check:docs` fails when an English page changes
  and its Italian page has not been reviewed and re-stamped with `npm run docs:rehash`.
  Pages under `project/` are English only ([ADR 0004](adr/0004-english-source-bilingual-docs.md)).
- Italian terms follow `i18n/glossary.yaml`.
- Sections between the `BEGIN GENERATED` and `END GENERATED` comment markers are written by
  `npm run docs:gen` from the code; never edit them by hand, and never copy generated tables or
  counts into other pages: link to the reference page instead.
- House style: one H1 in sentence case, headings in sentence case without numbers, a short
  introduction under the H1, no front matter except on the home page, admonitions only with a
  title (`note`, `warning`, sparingly `tip`), relative links between pages, no emoji, icons,
  decorative symbols or arrows in prose.
- User pages never mention documentation tooling, CI or maintainers; that belongs to the
  project pages.
- Every page states what the code does today. Planned work belongs to the
  [roadmap](roadmap.md), decisions to the [ADRs](adr/index.md).

## Architecture decisions

A structural decision is recorded as an ADR in `docs/en/project/adr/`, numbered in sequence,
with the sections Context, Decision, Consequences and Alternatives considered, a status and a
date. An accepted decision is changed only by a new ADR that supersedes it.
