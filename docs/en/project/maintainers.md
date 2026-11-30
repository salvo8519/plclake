# Maintainer guide

The routine that keeps PLCLake consistent with a small team: the commands to run, the checks
CI enforces and how releases and dependencies are handled. The rules behind them are in
[conventions](conventions.md) and the [dependency policy](dependencies.md).

## Principles

- **Machines check, people decide.** Anything that can be checked deterministically is a
  script, a test or a CI job; a maintainer reviews and merges.
- **Nothing lands on `main` without a pull request**, maintainers' own work included.
- **Generated content is never edited by hand**: API documents, reference tables, badges and
  brand assets have a command that writes them and a check that fails when they drift.

## Daily commands

```bash
npm run hooks:install   # once: activates the pre-commit hook
npm run verify          # full gate: typecheck, ESLint, Biome, documentation gate, Vitest, front-end and server builds
npm run lint:fix        # fix lint issues (Biome lint and ESLint; ESLint owns the TypeScript style)
npm run docs:openapi    # regenerate docs/_shared/api/openapi.{en,it,}.json after an API change
npm run docs:gen        # regenerate the reference sections of docs/en and docs/it from the code
npm run docs:rehash -- docs/it/<page>.md   # after reviewing an Italian page against its English source
npm run docs:serve      # preview one language of the site (-- --lang it for Italian)
npm run docs:build      # build both sites, strict, into site/ and site/it/
npm run sync:badges     # copy the version of config/app.json and refresh the README badges
npm run brand           # regenerate the brand assets from scripts/brand.ts
```

For the Python code in `project_repo/machine-logs-ml-pipeline/` (edge gateway, simulator,
dataset builder):

```bash
pip install --require-hashes -r project_repo/machine-logs-ml-pipeline/src/requirements-lock.txt
ruff check project_repo/ && ruff format --check project_repo/
pip-audit --require-hashes --disable-pip -r project_repo/machine-logs-ml-pipeline/src/requirements-lock.txt
PYTHONPATH=project_repo/machine-logs-ml-pipeline/src pytest project_repo/machine-logs-ml-pipeline/tests
```

## The documentation gate

`npm run check:docs` (alias `check:i18n`) runs in the pre-commit hook and in CI.

| Check | Invariant |
| --- | --- |
| App metadata | `package.json` and the Helm chart agree with `config/app.json` |
| Console locales | Same namespaces and keys in `src/i18n/locales/en/` and `it/`, no empty values, matching placeholders |
| OpenAPI summaries | Every operation in `src/apiSchemas.ts` has an English and an Italian summary |
| Static OpenAPI documents | The files in `docs/_shared/api/` equal the generated documents byte for byte |
| Generated reference sections | Every generated section equals the output of `npm run docs:gen`; every variable read by the platform and by the edge gateway is listed in its `.env.example`, and every variable there, like every column of `ml_machine_features` in `src/db.ts`, has its own description |
| Site structure | The navigation of `zensical.toml` and the pages of `docs/en` agree; every page outside `project/` has an Italian twin; English-only pages have no Italian copy |
| Translation freshness | Italian pages, `README.it.md` and `DISCLAIMER.it.md` carry the hash of their current English source; each Italian description of the reference tables matches the hash in `i18n/it.descriptions.lock.json` |
| IEC 62443 self-assessment | Every row of `docs/assessments/iec62443-4-2.yaml` has a known status, a security level and a note; supported and partial rows have an evidence; every evidence (page, test or file) still exists |
| Relative links | Links in the pages and in both READMEs resolve |
| README badges | The badge blocks equal the ones generated from the code |

The route tests complete the picture: `tests/openapi_routes.test.ts` compares the routes of
the server with the OpenAPI document, scopes included, and `tests/route_table.test.ts` pins
every route with its middleware chain. After a reviewed route change, update the snapshot with
`npx vitest run tests/route_table.test.ts -u`.

## Hooks and CI

- **Pre-commit** (`.husky/pre-commit`): lint-staged runs Biome and ESLint on staged
  TypeScript, Biome on JSON and CSS, Ruff on staged Python files when Ruff is installed
  (otherwise CI enforces it); then the typecheck and the documentation gate.
- **GitHub Actions** (`.github/workflows/`): `ci.yml` runs the Node.js job (typecheck,
  ESLint, Biome, documentation gate, `npm audit` of production dependencies, Vitest, builds)
  and the Python job (hash-verified install, `pip-audit`, Ruff, pytest with the virtual PLC
  bench); `docs.yml` builds and publishes the site; `release.yml` builds the image from a
  version tag. Workflows run with read-only repository permissions unless a job needs more.
- **GitLab CI** (`.gitlab-ci.yml`) mirrors the same quality, security, test and build stages
  for installations that host the repository on GitLab.

## Translations

When an English page changes, review its Italian twin, update it, then run
`npm run docs:rehash -- docs/it/<page>.md`. If the translation cannot be done in the same pull
request, label it `translation-pending`: CI then skips the freshness check, and a follow-up
pull request restores it.

The Italian descriptions of the generated reference tables (`descriptions:` in `i18n/it.yaml`)
follow the same rule: `i18n/it.descriptions.lock.json` records the hash of the English text
each one translates, and the documentation gate fails when that text changes or a new Italian
description has no entry. Review the Italian text, then run
`npm run docs:rehash -- --descriptions <id>` (`--descriptions --all` after a full review).

## Releases

1. Update `CHANGELOG.md`: move `[Unreleased]` to the new version, with upgrade notes for
   every change that needs an action from operators.
2. Set the version in `config/app.json` and run `npm run sync:badges`.
3. Merge to `main`, then push the tag `v<version>`.
4. The release workflow runs the full CI, checks that the tag matches `config/app.json`, the
   Helm chart and the default image of the on-premise stack, and publishes the image with the
   version tag. No `latest` tag is published.

## Dependencies

Renovate opens grouped update pull requests on Monday mornings and vulnerability pull
requests at any time. Review the release notes of each update, let CI run, and merge. Details
in the [dependency policy](dependencies.md).
