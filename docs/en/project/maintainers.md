# i18n, CI & Solo-Maintainer Automation Governance

This platform is engineered for **zero-drift, low-overhead maintenance** (including solo-maintainer workflows on GitLab or GitHub): code formatting, linting, TypeScript type checking, Python Edge Gateway checks, OpenAPI/Scalar static exports, bilingual EN/IT documentation parity, and dependency hygiene are all automated via **pre-commit hooks**, **CI gates**, and **Renovate**.

---

## Daily Maintenance Commands

```bash
npm run hooks:install  # One-time setup: activate Husky (.husky/pre-commit) + lint-staged locally
npm run lint:eslint    # ESLint (Airbnb style guide + React/Hooks/a11y/TS) on frontend & backend
npm run lint:code      # Biome linter (frontend + backend); any warning fails the gate
npm run lint:fix       # Auto-fix lint issues (Biome lint + ESLint); ESLint is the TS/TSX style authority
npm run lint           # TypeScript strict typecheck (tsc --noEmit)
npm run docs:openapi   # Regenerate docs/_shared/api/openapi.{en,it,}.json from Zod + i18n
npm run docs:gen       # Regenerate the reference sections of docs/en and docs/it from the code
npm run docs:build     # Build the English and Italian sites (strict) into site/ and site/it/
npm run docs:serve     # Live preview of one language (-- --lang it for Italian)
npm run docs:rehash -- docs/it/<page>.md  # After reviewing an Italian page against its English source
npm run sync:badges    # Sync README badges from code
npm run check:docs     # Documentation gate (alias: check:i18n); see the table below
npm run verify         # Full solo-maintainer gate: TypeCheck + ESLint + Biome + i18n/OpenAPI + Vitest + Vite build
```

For the Python Edge Gateway (`project_repo/machine-logs-ml-pipeline/`):

```bash
pip install --require-hashes -r project_repo/machine-logs-ml-pipeline/src/requirements-lock.txt
ruff check project_repo/
ruff format --check project_repo/
pip-audit --require-hashes --disable-pip -r project_repo/machine-logs-ml-pipeline/src/requirements-lock.txt
PYTHONPATH=project_repo/machine-logs-ml-pipeline/src pytest project_repo/machine-logs-ml-pipeline/tests
```

---

## Automated CI Checks (`npm run check:docs`)

| Check | Invariant Verified |
| :--- | :--- |
| **App metadata** | `package.json` and `deploy/helm/plclake/Chart.yaml` agree with `config/app.json`. |
| **UI locales** | Same namespaces and keys in `src/i18n/locales/en/` and `it/`, non-empty values, matching `{{variable}}` placeholders. |
| **OpenAPI summaries** | Every operation in `src/apiSchemas.ts` has an EN and an IT summary. |
| **Static OpenAPI specs** | `docs/_shared/api/openapi.json`, `openapi.en.json` and `openapi.it.json` equal the generated specs byte for byte. |
| **Generated reference sections** | Every `<!-- BEGIN GENERATED: name -->` section in `docs/en` and `docs/it` equals the output of `npm run docs:gen`; every variable read by the server and by the edge gateway is listed in its `.env.example`. |
| **Site structure and parity** | The `zensical.toml` nav and the pages of `docs/en` agree; every page outside `project/` has an Italian twin; no Italian copy of English-only pages. |
| **Translation freshness** | Every Italian page, `README.it.md` and `DISCLAIMER.it.md` carry the `source_hash` of their current English source. |
| **Relative links** | Links in the pages and in both READMEs resolve (links to `assets/`, `api/`, `stylesheets/` against `docs/_shared/`). |
| **README badges** | Badge blocks equal the ones generated from `package.json` and the code. |

The OpenAPI coverage test (`tests/openapi_routes.test.ts`) compares the routes mounted by Express with the specification and the scope stated in each summary with the scope the route enforces.

## GitLab CI, Pre-Commit & Automated Dependency Hygiene

- **Git Pre-Commit Hook (`.husky/pre-commit` + `lint-staged`)**: Automatically runs **Biome lint** and **ESLint (Airbnb style guide)** on staged TypeScript/React files (the Biome formatter is disabled for TS/TSX, so the hook never reformats code ESLint owns), Biome on JSON/CSS, **Ruff** on staged Python files in `project_repo/`, TypeScript `tsc --noEmit`, and `npm run check:i18n` before every commit.
- **GitHub Actions & GitLab CI**: Both pipelines install from the committed lockfiles (`npm ci`, hash-verified Python lock) and cover ESLint (Airbnb), Biome, Ruff, `tsc`, EN/IT & OpenAPI drift check, `npm audit`, `pip-audit`, Vitest, Pytest, Vite production build, and the Zensical static site (built with `--strict` on every pull request). GitHub Actions run with read-only `contents` permissions.
- **Route Table Snapshot**: `tests/route_table.test.ts` pins every route and its middleware chain (`requireScope(...)`, rate limits), so a route that loses its protection fails CI until reviewed.
- **Automated Dependency Updates (`renovate.json`)**: Weekly grouped non-major updates (low noise for a solo maintainer), weekly lockfile maintenance, plus immediate security vulnerability MRs for npm, Python, and Docker dependencies.
