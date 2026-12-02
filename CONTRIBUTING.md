# Contributing to ZEE-BOT Trade

Thank you for helping improve ZEE-BOT Trade, an India-first market terminal and private broker-connected agent. The application is branded **NSE Lens**.

## Before you start

Read the [README](README.md), [build and operations guide](docs/BUILD-AND-RUN.md), and [operator guide](docs/LIVE-EXECUTION.md). The code includes a real broker adapter, but development and CI must leave routing disabled. Research and chat must remain unable to send orders.

For a substantial change, open an issue first to discuss the problem, scope, safety impact, and proposed approach. Small documentation, test, accessibility, and bug-fix pull requests can proceed directly.

## Development workflow

1. Fork the repository and create a focused branch from `main`.
2. Install Node 22 and the pinned pnpm version.
3. Install dependencies with `pnpm install --frozen-lockfile`.
4. Configure only the private test settings you need. If a database is required, explicitly set both database URLs to a disposable instance; never migrate or write to a managed or production database in a test.
5. Keep source observation, strategy, risk checks, broker transport, and order reconciliation separate.
6. Add deterministic fixture tests for behavior changes. Never use live credentials, send an order, or store a private market capture in tests.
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

Use the two blank templates and keep populated `.env` and `.env.broker` files separate and out of Git. Label fixtures and historical data accurately. If provider terms do not permit retention, replay, display, or redistribution, do not add that data to the repository.

## Design and implementation expectations

Changes should maintain:

- owner authorization and same-origin control protections for private mutations;
- explicit freshness, session, instrument, clock, and evidence checks;
- fail-closed behavior when required data is absent, stale, ambiguous, unauthorized, or incomplete;
- separation between observed values and modeled execution assumptions;
- versioned rules and reproducible inputs for research and replay;
- clear UI labels that distinguish live evidence, broker acknowledgments, confirmed fills, and historical results;
- documentation that states what remains unverified.

Do not expand the broker, product scope, size caps, time window, or authority of a model without a separately reviewed design and updated operating documentation. Preserve durable intent, no blind retry, explicit owner approval and default-off behavior. A backtest or test fixture does not establish an edge.

## Pull-request checklist

A good pull request should explain:

- what changed and why;
- which routes, procedures, schemas, or documents are affected;
- how the change preserves data rights, owner consent, and broker execution limits;
- tests and commands run;
- whether migrations are additive and how they were reviewed;
- any owner acceptance or provider verification that remains pending.

Keep commits focused. Avoid unrelated formatting churn, generated build output, dependency changes without justification, and claims based only on fixtures or backtests.

## Reporting a vulnerability

Please do not report security issues in a public issue. Follow [SECURITY.md](SECURITY.md). For ordinary bugs, documentation gaps, or feature proposals, use GitHub Issues with reproducible, non-sensitive details.

By participating, you agree to follow the project’s [Code of Conduct](CODE_OF_CONDUCT.md).
