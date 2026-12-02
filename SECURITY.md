# Security policy

ZEE-BOT Trade handles potentially sensitive owner access, market-data credentials, paper ledgers, and provider-specific data rights. Please help keep reports private.

## Supported versions

Security fixes are targeted at the latest commit on `main`. This is an experimental research project, not a hosted brokerage or a production trading service, and no service-level response or uptime guarantee is provided.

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
- cross-owner access to paper accounts, Shadow Desk frames, replay records, or uploaded research;
- stale, historical, fixture, or cross-venue data being mislabeled as live evidence;
- unsafe database migrations, replay mutations, or uncertain paper-ticket handling;
- logs, error responses, source maps, or UI fields that expose licensed or private provider data.

## Disclosure expectations

The maintainer will acknowledge a report when practical, investigate it, and coordinate a fix or mitigation when the issue is confirmed. Please allow time for validation because the project is maintained as an experimental private research application. Public disclosure should wait until a fix or mitigation is available, or until the maintainer and reporter agree otherwise.

## Secret-handling reminder

Use `.env.example` as the only committed configuration template. Populated `.env` files are ignored, but always inspect `git diff` and `git status` before committing. The project does not authorize real broker credentials or real order execution in the current release.
