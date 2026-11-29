# ADR 0004: English source, documentation in English and Italian

Status: Accepted · 2026-11-29

## Context

PLCLake is an open-source project, and many of its first users work in Italian plants, where
operators and technicians read Italian. Two languages maintained independently drift apart:
the second one silently describes an older version.

## Decision

- English pages in `docs/en/` are the source. Every user page has an Italian translation in
  `docs/it/`, with the source page and a hash of its content in the front matter.
- `npm run check:docs` fails when an English page changes and its translation has not been
  reviewed and re-stamped with `npm run docs:rehash`. The same applies to `README.it.md` and
  `DISCLAIMER.it.md`.
- Project pages (vision, roadmap, ADRs, conventions) are in English only; the Italian site
  links to them.
- Reference sections generated from the code are written in both languages by the generator.
- Italian terms follow a shared glossary (`i18n/glossary.yaml`). The console and the API
  summaries are bilingual as well.

## Consequences

- An Italian reader never gets a page that is silently out of date.
- Every documentation change costs a review of the Italian page, or an explicit
  `translation-pending` label on the pull request.
- Contributors who do not write Italian can change English pages and leave the translation to
  a reviewer.

## Alternatives considered

- **English only.** Rejected: it excludes a large part of the intended users.
- **Machine translation at build time.** Rejected: industrial terminology needs review, and
  untracked translations cannot be checked for freshness.
