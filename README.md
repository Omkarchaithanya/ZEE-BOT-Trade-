# ZEE-BOT Trade

> **India-first market research, evidence review, and paper-simulation workspace.**
>
> The application UI is currently branded **NSE Lens — Market Copilot**. The public repository/project name is **ZEE-BOT Trade**; this naming distinction is intentional until a future product-brand decision is made.

[![Status: research and paper simulation](https://img.shields.io/badge/status-research%20%2F%20paper%20simulation-6b7280)](#status-and-scope)
[![Market focus: NSE India](https://img.shields.io/badge/market-NSE%20India-0f766e)](#data-and-credential-boundaries)
[![License: MIT](https://img.shields.io/badge/license-MIT-2563eb)](LICENSE)

ZEE-BOT Trade is a private, India-first research application for inspecting authorized real-time NSE cash-market evidence, explaining deterministic rule states, and evaluating conservative virtual fills. It is designed to make the boundary between **observed data**, **strategy decisions**, and **modeled execution** visible.

It is not a broker, does not place orders, does not manage a real account, and does not claim profitable autonomy or a verified trading edge.

The repository also contains a separate, disabled-by-default broker execution subsystem with account reconciliation, risk gates, kill-switch controls, and audit persistence. It has not used real credentials or submitted a real order. See [Live execution implementation](docs/LIVE-EXECUTION.md).

## Status and scope

This repository contains a working research and paper-simulation project with:

- owner-gated, read-only NSE evidence sourcing through a server-side Upstox Analytics Token;
- a live Market Terminal with genuine one-minute evidence and chart lookback controls;
- deterministic EMA, breakout, and mean-reversion rule explanations;
- Signal Lab, Intelligence Desk, Agent Desk, Paper Desk, Backtest Lab, and Shadow Desk workspaces;
- two independent paper policies, later-book modeled execution, dated NSE cash-market cost scenarios, and stronger risk gates;
- exact recorded-input replay, historical robustness/stress testing, official RBI headline analysis, and offline control drills;
- explicit freshness, session, reconnect, evidence, filing, sizing, and abstention rules;
- a documented extension seam for future venues without silently substituting delayed, historical, or cross-venue data.

The current release is intentionally **NSE cash-equity first**. U.S. equities, crypto, gold, editorial news, sentiment, on-chain context, and real execution remain separate future work and are not enabled fallbacks.

## What this project is—and is not

### It is

- a transparent market-evidence and decision-research workspace;
- an India-first implementation that treats live-data rights, timestamps, freshness, and missing values as first-class concerns;
- a paper ledger and execution model that labels assumptions such as spread crossing, adverse price adjustment, fees, partial modeled slices, and latency-like clock differences;
- a base for careful future research with chronological evaluation, source hashes, replay, and human review.

### It is not

- financial advice or an investment recommendation;
- an autonomous profit-making system;
- a live broker integration or order router;
- evidence that a strategy will make money, avoid losses, or remain accurate in future regimes;
- permission to redistribute exchange/broker data or invite unauthorized viewers;
- a replacement for exchange, broker, data-provider, legal, tax, or risk review.

## Architecture

```mermaid
flowchart LR
    A[Owner session and access gate] --> B[Read-only source adapters]
    B --> C[Normalized evidence and freshness checks]
    C --> D[Indicators and versioned deterministic rules]
    C --> E[Intelligence and source-linked context]
    D --> F[Agent / manual paper policies]
    E --> F
    F --> G[Virtual ledger and modeled execution]
    C --> H[Shadow capture]
    H --> I[Exact-input replay and control drills]
    J[Authorized historical CSV] --> K[Isolated chronological research]
```

The application separates source observation, inference, policy checks, and virtual accounting. A current chart or a recent packet cannot silently become a qualified strategy input. Invalid or stale evidence blocks the affected decision rather than falling back to fixtures or historical values.

## Workspaces

| Workspace         | Route           | Purpose                                                                                 |
| ----------------- | --------------- | --------------------------------------------------------------------------------------- |
| Market Terminal   | `/`             | Watchlist, same-day chart, displayed liquidity, and Copilot answers.                    |
| Signal Lab        | `/strategies`   | Qualified evidence, indicators, rule states, and abstention explanations.               |
| Agent Desk        | `/agent`        | Owner-armed, bounded autonomous **paper** worker with its own virtual account.          |
| Intelligence Desk | `/intelligence` | Source readiness, company-disclosure metadata, and official RBI/Fed context on request. |
| Paper Desk        | `/paper`        | Separate owner-ticketed manual virtual orders and accounting.                           |
| Backtest Lab      | `/research`     | Owner-attested historical CSV evaluation, kept separate from live evidence and ledgers. |
| Shadow Desk       | `/shadow`       | Paired policy capture, normalized receipts, modeled fills, replay, and control drills.  |

### Chart lookbacks

The Market Terminal supports `1m`, `3m`, `5m`, `10m`, `15m`, `30m`, `1H`, `2H`, `4H`, and `Session`. These are display lookback windows over genuine verified one-minute observations. They do **not** create resampled decision candles; strategy decisions continue to require the project’s qualified completed-minute evidence rules.

## Data and credential boundaries

The default private setup uses an owner-matched Manus session and an owner-generated, read-only Upstox Analytics Token. Credentials are server-only and must never be committed, placed in `VITE_*` variables, pasted into chat, or included in CSVs and screenshots.

Copy `.env.example` to `.env` only in a private checkout. The template intentionally leaves these values blank:

- `LENS_OWNER_EMAIL`
- `UPSTOX_ANALYTICS_TOKEN`
- `STOCKINSIGHTS_API_KEY`
- `LENS_DISCLOSURES_ALLOWED`
- `LENS_SHADOW_CAPTURE_ALLOWED`

Only enable disclosure access or Shadow Desk retention after confirming the relevant provider terms and private-use rights. A heartbeat, recent HTTP response, or successful test fixture is not proof that every quote is live, complete, executable, or legally redistributable. Read [live-data sourcing](docs/LIVE-DATA-SOURCING.md) before connecting a provider.

## Prerequisites

- Node.js 22.x
- pnpm 10.18.0 (the repository pins this in `package.json`)
- A MySQL-compatible database for a standalone deployment
- A configured Manus OAuth/session environment for the private application
- Optional, later: authorized read-only provider credentials

The managed Manus Preview has additional platform configuration. A standalone checkout is not made production-ready by installing dependencies alone; configure authentication, database access, server secrets, and provider rights separately.

## Install and run

```bash
# Clone the repository
git clone https://github.com/Omkarchaithanya/ZEE-BOT-Trade-.git
cd ZEE-BOT-Trade-

# Install the pinned dependency graph
pnpm install --frozen-lockfile

# Create a private local environment file
cp .env.example .env
# Edit .env locally; never commit the populated file.

# Apply checked-in database migrations
pnpm db:migrate

# Start development
pnpm dev
```

Useful commands:

```bash
pnpm check       # TypeScript validation
pnpm test        # Vitest suite
pnpm build       # Vite frontend + bundled server
pnpm start       # Serve the production build after configuration
pnpm format      # Format the repository with Prettier
pnpm db:push     # Generate and apply a new schema change; review carefully
```

Open the configured development URL, authenticate as the configured owner, and begin with source readiness rather than arming a paper worker. The complete setup, API, operating, recovery, and acceptance procedure is in [docs/BUILD-AND-RUN.md](docs/BUILD-AND-RUN.md).

## Safe usage path

1. Read the [documentation index](docs/README.md) and [live-data sourcing guide](docs/LIVE-DATA-SOURCING.md).
2. Configure only the owner identity first; verify the locked/private behavior.
3. Add an authorized read-only market credential only when its rights and freshness are understood.
4. Compare source clocks, instrument identity, displayed book, volume units, and a completed minute against an authorized terminal during a regular NSE session.
5. Review Signal Lab abstentions and evidence before using Agent Desk or Paper Desk.
6. Treat every paper fill as a model output, not as an exchange event. Inspect assumptions and journal clocks.
7. For Shadow Desk, confirm retention rights, attest the run, stop it explicitly, and use replay parity as a consistency check—not proof of performance.
8. For historical research, use genuine authorized data, preserve its hash and metadata, and keep the final block untouched within the evaluation.

No workflow in this release submits, cancels, or manages a real order.

## API overview

The server exposes owner-scoped tRPC procedures under `/api/trpc`. Representative read and mutation surfaces include `lens.market`, `lens.deskAccess`, `lens.ask`, `lens.paper`, `lens.paperOrder`, `lens.agentStatus`, `lens.agentStart`, `lens.agentPause`, `lens.backtest`, `lens.robustness`, `lens.shadowStart`, `lens.shadowStop`, `lens.shadowReplay`, and `lens.shadowDrills`.

See the complete procedure list, control header requirements, cache behavior, freshness rules, and recovery notes in [BUILD-AND-RUN.md](docs/BUILD-AND-RUN.md). `/api/health` reports process health only; it is not proof of feed freshness, database writes, or tradability.

## Validation and known limitations

The project’s checked-in validation covers deterministic reducers, source normalization, safety gates, replay, historical logic, routes, and failure cases using fixtures and mocks. The documented release baseline is 370 tests in 19 files, plus typecheck and production build checks.

Those checks do **not** prove owner acceptance, provider entitlement, exchange completeness, ongoing latency, paper-fill quality, statistical independence, profitability, or real execution. The owner acceptance checklist remains the authoritative path for a first private pilot. Never add real credentials or real account records to automated tests.

## Documentation

- [Documentation index](docs/README.md)
- [Build, run, and operate](docs/BUILD-AND-RUN.md)
- [Live-data sourcing and activation](docs/LIVE-DATA-SOURCING.md)
- [Live execution implementation](docs/LIVE-EXECUTION.md)
- [Shadow Desk](docs/SHADOW-DESK.md)
- [Open-source design review](docs/OPEN-SOURCE-REVIEW.md)
- [Threads reference review](docs/THREADS-REVIEW.md)
- [Project delivery scope](TODO.md)
- [Architecture and product plan](plan.md)
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)

## Contributing

Contributions are welcome when they improve correctness, observability, documentation, accessibility, tests, or clearly bounded research behavior without weakening the live-data and paper-only boundaries. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Do not submit credentials, proprietary market data, private filings, broker account information, or claims of profit/performance as repository evidence.

Security-sensitive reports should follow [SECURITY.md](SECURITY.md), not a public issue.

## License and data-provider notice

The source code is released under the [MIT License](LICENSE). The license does not grant rights to exchange, broker, news, filing, or other third-party data. Provider terms, exchange policies, instrument identifiers, and retention/redistribution permissions remain separate obligations. Review them before enabling any adapter or archive.

## Disclaimer

ZEE-BOT Trade is an experimental research and paper-simulation project. It is not financial, investment, legal, tax, or trading advice. Market data can be incomplete, delayed, incorrect, unavailable, or subject to rights restrictions. Paper results are modeled and may differ materially from executable outcomes. You are responsible for your own decisions, credentials, compliance obligations, and risk.
