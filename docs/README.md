# Documentation index

This directory contains the operating and research documentation for **ZEE-BOT Trade**. The application UI is currently branded **NSE Lens — Market Copilot**.

## Start here

- [Project README](../README.md) — overview, scope, installation, workspaces, contribution, license, and disclaimer.
- [Build and operations guide](BUILD-AND-RUN.md) — configuration, startup, data flow, API procedures, paper operation, validation, recovery, and owner acceptance.
- [Live-data sourcing and activation](LIVE-DATA-SOURCING.md) — provider rights, freshness, venue boundaries, adapter contract, and future-market status.
- [Live execution implementation](LIVE-EXECUTION.md) — separate broker credentials, activation gates, risk controls, reconciliation, audit behavior, and unverified items.

## Workspaces and research

- [Shadow Desk operating guide](SHADOW-DESK.md) — capture permission, paired policies, modeled execution, dated costs, replay, robustness, and drills.
- [Open-source design review](OPEN-SOURCE-REVIEW.md) — lessons reviewed from TradingAgents, LEAN, NautilusTrader, Freqtrade, and Qlib.
- [Threads reference review](THREADS-REVIEW.md) — design patterns separated from unverified performance claims.

## Project planning

- [Delivery scope](../TODO.md) — delivered outcomes and explicitly pending acceptance work.
- [Architecture and product plan](../plan.md) — system boundaries, structure, and implementation decisions.

## Documentation rules

When behavior, configuration, routes, evidence rules, provider rights, or limitations change, update the relevant guide in the same pull request. Keep examples clearly labeled as fixtures, recorded inputs, or current observations. Never add credentials, private market data, or provider-restricted content to documentation.
