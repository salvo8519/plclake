<!--
Title: a Conventional Commit header, for example `feat(edge): spool size limit`.
-->

## Summary
<!-- Two to four sentences: what changes and why, for a reader who has not seen the issue. -->

## Linked issue
Closes #

## Changes
<!-- One line per change, grouped by area: api, console, edge gateway, deploy, documentation, CI. -->

## Contracts
<!-- Changes to the telemetry envelope, the OpenAPI contract, configuration variables or the database schema. Or "None". -->

## Testing
<!-- Tests added; commands run and their result. -->

## Checklist
- [ ] `npm run verify` passes locally (and pytest for edge gateway changes)
- [ ] API changes registered in `src/apiSchemas.ts` and `npm run docs:openapi` run
- [ ] `npm run docs:gen` run; English documentation updated
- [ ] Italian pages reviewed and re-stamped (`npm run docs:rehash`), or label `translation-pending`
- [ ] `CHANGELOG.md` updated under `[Unreleased]` for user-visible changes
- [ ] No credentials, tokens or plant data in the diff
