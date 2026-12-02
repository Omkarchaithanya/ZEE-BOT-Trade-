# Security policy

ZEE-BOT Trade can handle sensitive owner access, separate market and trading credentials, and private broker order and fill records. Please help keep reports private.

## Supported versions

Security fixes are targeted at the latest commit on `main`. The live-order pilot is disabled by default. The project is not a hosted brokerage or an approved deployment for any account; no service-level or uptime guarantee is provided.

## Reporting a vulnerability

Do **not** open a public GitHub issue for a suspected vulnerability. Use GitHub’s private vulnerability reporting for this repository if it is enabled, or contact the repository owner through the private contact channel associated with the repository. Include:

- a concise description and impact;
- affected commit, route, procedure, or configuration;
- safe reproduction steps that do not include secrets or private market data;
- suggested mitigation, if known.

If the report involves a credential, revoke or rotate it immediately through the relevant provider before sharing any details. Never send tokens, passwords, OTPs, cookies, populated `.env` files, raw provider packets, private filings, or account records in a report.

## High-risk areas

Please pay particular attention to:

- owner/session authorization bypasses and mutation control headers;
- accidental exposure of server-side secrets or private tRPC responses;
- cross-owner access to broker orders, account snapshots, legacy journals, or uploaded research;
- stale, historical, fixture, or cross-venue data being mislabeled as live evidence;
- order dispatch without valid consent or a lease, writes after Halt, incorrect broker receipt matching, or retries after an uncertain outcome;
- logs, error responses, source maps, or UI fields that expose licensed or private provider data.

## Disclosure expectations

The maintainer will acknowledge a report when practical, investigate it, and coordinate a fix or mitigation when the issue is confirmed. Please allow time for validation because the project is maintained as an experimental private research application. Public disclosure should wait until a fix or mitigation is available, or until the maintainer and reporter agree otherwise.

## Secret-handling reminder

Commit only the blank `.env.example` and `.env.broker.example` templates. Do not put a credential in a browser variable, issue, or pull request. Inspect `git diff` and `git status` before committing. Keep order routing disabled in tests and development. For a suspected live order or uncertain Halt, verify directly in the official Upstox app; do not send a second order to reproduce it.
