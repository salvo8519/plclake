# ADR 0006: Production refuses insecure settings

Status: Accepted · 2026-11-28

## Context

Development needs conveniences: no login, demo accounts, generated passwords, a local
encryption key. In production each of them is a risk, and an installation that starts with
an insecure default looks healthy until it is attacked. Plant installations are often done
once and then left alone.

## Decision

With `NODE_ENV=production` the platform fails closed. The rules live in one module,
`src/config/runtimeEnv.ts`:

- API authentication is always on; settings that would disable it have no effect.
- It refuses to start without an administrator password of at least 12 characters, without
  `SECRETS_ENCRYPTION_KEY`, or with single sign-on headers enabled but no proxy secret of at
  least 32 characters.
- Demo accounts are never created.
- `/metrics` requires a credential unless explicitly opened.
- With a database configured and unreachable, it stops instead of using local files.

Every deployment file of the repository sets `NODE_ENV=production`, and the Compose files
refuse to start without the required secrets.

## Consequences

- A misconfigured installation stops at start-up with a message, instead of running exposed.
- Upgrades can require new settings; they are listed in the changelog's upgrade notes.
- Local development keeps its conveniences, because the rules apply only in production.

## Alternatives considered

- **Warnings in the log.** Rejected: nobody reads them on an installation that works.
- **Secure defaults that can be overridden.** Rejected for authentication and secrets: a
  single variable should not be able to open a production installation.
