# Contributing to ZEE-BOT Trade

Thank you for helping improve ZEE-BOT Trade, an India-first market-evidence and paper-simulation project. The application UI is currently branded **NSE Lens — Market Copilot**; contributions should preserve that distinction unless a branding change is explicitly agreed.

## Before you start

Read the [README](README.md), [build and operations guide](docs/BUILD-AND-RUN.md), and [live-data sourcing guide](docs/LIVE-DATA-SOURCING.md). Please understand the project’s central boundary: it observes authorized data and models paper decisions; it does not place broker orders or promise profit.

For a substantial change, open an issue first to discuss the problem, scope, safety impact, and proposed approach. Small documentation, test, accessibility, and bug-fix pull requests can proceed directly.

## Development workflow

1. Fork the repository and create a focused branch from `main`.
2. Install Node 22 and the pinned pnpm version.
3. Install dependencies with `pnpm install --frozen-lockfile`.
4. Copy `.env.example` to a private `.env` only if your local task needs configuration.
5. Make the smallest coherent change. Keep source observation, strategy logic, policy checks, and virtual accounting separate.
6. Add or update tests for behavior changes. Prefer deterministic fixtures and mocks; never use live credentials or private market captures in tests.
7. Update the relevant guide, README link, API description, or limitation statement when behavior changes.
8. Run the validation commands below.
9. Push the branch and open a pull request with a clear summary, testing notes, and any unresolved limitations.

## Required checks

```bash
pnpm check
pnpm test
pnpm build
git diff --check
```

Run `pnpm format` when formatting is needed, then review the complete diff. Do not treat a passing build as evidence of feed entitlement, exchange completeness, execution quality, or profitability.

## Data and security rules

Never commit:

- `.env` files, access tokens, API keys, cookies, OAuth material, passwords, OTPs, or account identifiers;
- real broker orders, portfolios, contract notes, private filings, raw exchange/broker packets, or licensed datasets;
- screenshots or logs containing credentials or private market data;
- fixtures that present historical, delayed, fabricated, or stale values as live data.

Use the existing blank environment template. Keep tests explicit about whether values are fixtures, recorded inputs, or current observations. If a provider’s terms do not permit retention, replay, display, or redistribution, do not add that data to the repository.

## Design and implementation expectations

Changes should maintain:

- owner authorization and same-origin control protections for private mutations;
- explicit freshness, session, instrument, clock, and evidence checks;
- fail-closed behavior when required data is absent, stale, ambiguous, unauthorized, or incomplete;
- separation between observed values and modeled execution assumptions;
- versioned rules and reproducible inputs for research and replay;
- clear UI labels that distinguish live evidence, chart observations, paper fills, and historical results;
- documentation that states what remains unverified.

Do not add a real broker execution path, autonomous model promotion, or an implied profitable edge without a separately reviewed design, explicit authorization, and updated safety documentation. In this release, real execution is out of scope.

## Pull-request checklist

A good pull request should explain:

- what changed and why;
- which routes, procedures, schemas, or documents are affected;
- how the change preserves data rights and paper-only boundaries;
- tests and commands run;
- whether migrations are additive and how they were reviewed;
- any owner acceptance or provider verification that remains pending.

Keep commits focused. Avoid unrelated formatting churn, generated build output, dependency changes without justification, and claims based only on fixtures or backtests.

## Reporting a vulnerability

Please do not report security issues in a public issue. Follow [SECURITY.md](SECURITY.md). For ordinary bugs, documentation gaps, or feature proposals, use GitHub Issues with reproducible, non-sensitive details.

By participating, you agree to follow the project’s [Code of Conduct](CODE_OF_CONDUCT.md).
