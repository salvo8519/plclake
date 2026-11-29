# ADR 0003: The API contract is generated from the Zod schemas that validate requests

Status: Accepted · 2026-11-28

## Context

Edge gateways, BI tools and plant integrations call the REST API. A hand-written API
description drifts from the code; an undocumented route cannot be tried or reviewed; a
description in one language serves only part of the users.

## Decision

- Request and response bodies are Zod schemas in `src/apiSchemas.ts`. The same schemas
  validate requests at run time and generate the OpenAPI 3.1 document, with
  `@asteasolutions/zod-to-openapi`.
- Every operation has an English and an Italian summary that names its scope; the document is
  served by the platform, published with the documentation and rendered with Scalar.
- Tests compare the routes mounted by the server with the document, scopes included, and keep
  a snapshot of every route with its middleware chain.
- Ingestion offers two validation modes: a permissive one that checks each reading on its own,
  and a strict one that refuses the whole batch at the first mismatch.

## Consequences

- The contract cannot silently differ from the validation: both come from one source.
- Adding a route means adding its schema and its summaries; CI fails otherwise.
- Static copies of the document are regenerated with `npm run docs:openapi` and checked for
  drift by `npm run check:docs`.

## Alternatives considered

- **A hand-written OpenAPI file.** Rejected: it drifts from the code.
- **Generating schemas from the OpenAPI file.** Rejected: validation and types live in
  TypeScript, and Zod keeps them in one place.
