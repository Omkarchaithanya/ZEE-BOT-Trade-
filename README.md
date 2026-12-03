# ZEE-BOT Trade

> **NSE cash · evidence before action.**
>
> The repository is **ZEE-BOT Trade**; the application UI and internal names remain **NSE Lens — Market Copilot**.

ZEE-BOT Trade is a private NSE cash-equity workspace. The owner can run a **hypothetical Paper Desk** on qualified, authorized market evidence and inspect its decisions, risk checks and modeled costs. Shadow Desk separately compares two hypothetical policies on approved sampled inputs. The existing Upstox control room is a separate subsystem; **live broker routing stays disabled**.

Analytics and broker credentials remain separate and blank in the committed templates. Manus Sandbox/Preview is a development environment, **not an accepted production trading host**. This release does not demonstrate authenticated feed acceptance, real fills, or profitable performance.

## What you can do today

Open **Preview → Live Agent → Decision Preview**, above the admissions/routing form. Anyone can select an allowlisted stock, one of the three existing fixed rules (`trend`, `breakout`, `reversion`), and edit the default **₹2,000 illustrative notional cap**. This is an interactive, read-only explanation, **not simulated trading, a new strategy or an order**. These settings are separate from real Start and never influence it.

For an authorized owner with qualified evidence, the existing market query shows source/time-stamped evidence and the completed-minute rule's enter/exit condition or waiting state. The displayed ask provides only a whole-share ceiling under the selected cap and five-share limit, **not executable size**. Missing owner access, feed, state, book, price or completed evidence produces a grounded reason and static rules, not invented numbers. Preview makes no account calls or writes; its links lead to the separate actual worker decision and broker receipts panels.

Use **Paper Desk** for an owner-started virtual session. The selected input policy is frozen until the next Start. The default is **Filing guard**; explicitly choose **Market only** if that is the policy you want. Follow the eight-stock scanner, skip reasons, decision tape, virtual inventory and estimated P&L. No qualified evidence means no hypothetical fill. Start or Pause here never routes or cancels a broker order. Use [Shadow Desk](docs/SHADOW-DESK.md) only after confirming separate capture and retention rights.

The optional **Paper Analyst** is off by default. On an approved setup it can propose long or flat from the qualified completed-minute evidence. It may withhold a new hypothetical buy, but it cannot create one, change its size or delay an exit. The scanner and tape show rule, proposal and action separately. In Copilot, ask **“What is the bot doing?”** to read the owner's saved paper tape and clocks, not to run the worker or fetch a quote.

After legitimate independent activation and explicit owner Start, the actual worker independently applies a selected fixed rule to one NSE cash-delivery stock, buys whole shares if all gates pass, and may attempt an exit of confirmed bot inventory. It does not create/promote strategies or run continuously. **Options, futures and additional products/markets are not implemented.** A separately selected ₹2,000 live notional cap is neither a wallet nor a maximum loss: available cash must cover order value plus conservative reserve, and risk, depth and other gates still apply. The unchanged live defaults are ₹1,000/order, ₹350 daily loss and 15 minutes.

₹2,000 does not establish options affordability or eligibility. Options require contract-specific lot/premium, charges and account permissions; futures and option writing require margin. See [product and budget boundaries](docs/LIVE-EXECUTION.md#products-and-the-2000-question) for official NSE and Upstox references, not an options recommendation. This change adds no live credentials/configuration, publication or profit evidence.

## Scope

The implemented live pilot is deliberately narrow: one allowlisted NSE delivery equity per bounded run, INR, cash-funded long-only, whole shares, `D / LIMIT / DAY` orders, no AMO, no leverage, shorting or pyramiding, and at most one account-wide buy attempt per IST trading day. A rule may wait indefinitely within its run rather than trade. Hard interlocks cap orders at ₹10,000, inventory at five shares, the selected daily loss threshold at ₹500, and duration at 10–60 minutes. These are admission/risk checks, **not guaranteed loss protection**.

The owner authorizes a run by typing `TRADE REAL MONEY`. **Halt automation** stops this application's automation; it does not recall a dispatched request, cancel broker orders, reverse fills or liquidate positions. An observed stop or target only prompts an exit attempt while the worker and evidence are eligible. A limit order can remain open or partially fill.

See [Live execution and recovery](docs/LIVE-EXECUTION.md) before any live configuration. Broad multi-market autonomy, ML retraining/promotion, sentiment, editorial news, on-chain signals, U.S. equities, crypto and gold execution are staged out of scope, not hidden fallback feeds or broken replacements for the existing market/research workspaces. LLP remains specification-required, not a validated strategy.

## Workspaces

| Workspace         | Route            | Current purpose                                                                                            |
| ----------------- | ---------------- | ---------------------------------------------------------------------------------------------------------- |
| Live Agent        | `/` and `/agent` | Read-only Decision Preview; separate private readiness, broker check, real-money Start, Halt and receipts. |
| Paper Desk        | `/paper`         | Private owner-started NSE cash simulation, scanner, hypothetical tape and inventory.                       |
| Shadow Desk       | `/shadow`        | Private permission-gated samples, comparison and replay.                                                   |
| Market Terminal   | `/market`        | Existing watchlist, streamed same-day chart, displayed liquidity and Copilot.                              |
| Signal Lab        | `/strategies`    | Qualified indicators, deterministic rule states and abstention explanations.                               |
| Intelligence Desk | `/intelligence`  | Source readiness, optional issuer-filing metadata and official RBI/Fed context on request.                 |
| Backtest Lab      | `/research`      | Genuine owner-authorized historical CSV evaluation and robustness research, isolated from live decisions.  |

Paper, Shadow and broker execution use separate ledgers. There is no manual paper or broker order ticket, and neither historical CSVs nor saved shadow frames supply decisions for a running paper or broker session.

### Actual chart intervals and separate rule versions

Market Terminal draws actual closed **1m, 5m and 15m OHLC candles** aligned at 09:15 IST. `Session` shows all retained closed 1m observations from that day, not guaranteed complete coverage. Missing or forming minutes do not become larger candles. Changing the chart does not change a strategy's decision interval. Paper uses **`nse-rules/2`** on completed 1m evidence, with closed 5m context for trend and breakout. Signal Lab, basic historical rules and the live worker remain on `nse-rules/1`. See the [paper rules and risk gates](docs/BUILD-AND-RUN.md#paper-desk-and-shadow-desk).

## Architecture

```mermaid
flowchart LR
    O[Private Manus owner session] --> C[Owner controls and consent]
    A[Read-only Analytics Token] --> F[Upstox V3 feed]
    F --> E[Identity, phase, clocks and book checks]
    E --> M[Market and strategy evidence]
    M --> P[Read-only Decision Preview]
    M --> S[Owner-started paper worker]
    I[Optional licensed filing veto] --> S
    M --> D[Optional propose-only paper analyst]
    D --> S
    S --> U[(Hypothetical paper ledger)]
    U --> K[Local Copilot tape answer]
    M --> T[Separately approved shadow capture]
    T --> Q[(Isolated sample and replay journal)]
    M --> W[Bounded deterministic live worker]
    I --> W
    C --> W
    B[Separate trading token] --> R[Read-only broker reconciliation]
    R --> W
    W --> J[(Durable intent and audit ledger)]
    J --> V[V3 broker order requests]
    V --> R
    H[Authorized historical CSV] --> L[Isolated research]
```

Source observations, decisions, durable intents, broker acknowledgments and confirmed fills are different records. Missing, stale, delayed, ambiguous, unauthorized or cross-venue inputs withhold the affected decision; no fabricated, demo or historical fallback makes the desk appear live. Chat is not an order-control channel or an autonomous model deciding trades.

## Install and run safely

Use Node.js 22.x, pinned pnpm 10.18.0, a private MySQL-compatible database and working Manus OAuth configuration for owner access. Installing dependencies alone does not provide authentication, broker acceptance or a production deployment.

```bash
git clone https://github.com/Omkarchaithanya/ZEE-BOT-Trade-.git
cd ZEE-BOT-Trade-
pnpm install --frozen-lockfile
cp .env.example .env
cp .env.broker.example .env.broker
# Keep all provider/account values blank and live write flags false.
# For this local install: set DATABASE_URL to your isolated private database.
pnpm db:migrate
pnpm dev
```

Open **http://localhost:3000** for the local development shell. In the managed project, open **Preview** instead. Secure Manus OAuth cookies require an appropriately configured HTTPS origin and callback; a plain localhost shell does not prove signed-in owner access. Neither environment is an accepted live trading deployment.

**Do not run migrations, seeds, resets or test writes against the existing shared managed database.** Verify the target without printing credentials and use a separate local test database. `pnpm db:migrate` applies checked-in migrations; `pnpm db:push` generates and applies schema changes and is not the default setup command. This documentation change does not apply migrations or alter the deployment.

```bash
pnpm check   # TypeScript
pnpm test    # Fixture/mock tests; no broker credentials or account calls
pnpm build   # Vite frontend and bundled Node server
pnpm start   # Serve the build; not production trading acceptance
```

Read [Build and run](docs/BUILD-AND-RUN.md) for the actual environment names, OAuth requirements, migrations and verification boundaries. Do not use the repository-wide formatting command for unrelated changes; format the files you own.

## Private credentials and data rights

[`.env.example`](.env.example) keeps `LENS_OWNER_EMAIL`, `UPSTOX_ANALYTICS_TOKEN`, `STOCKINSIGHTS_API_KEY` and `LENS_DISCLOSURES_ALLOWED` blank. `LENS_PAPER_ANALYST_ALLOWED` and `LIVE_FILING_GUARD_ALLOWED` default to `false`. [`.env.broker.example`](.env.broker.example) separately keeps the trading token, expected account ID, registered static egress IP, optional exact Algo Name and broker-acceptance reference blank; live routing, live-data-use approval and persistent-host flags default to `false`.

Owner access requires a current Manus session whose email matches `LENS_OWNER_EMAIL`; cron identities are excluded. Keep all credentials server-side. Never put them in `VITE_*`, chat, source control, fixtures, screenshots or CSVs. The Analytics Token is read-only market access, **not** trading authority. A broker token is never a market-data fallback.

Published private-analysis/paper-use data terms do not automatically establish permission for non-display real-order decisions, retention, AI use or sharing. The current Indian retail-algo framework, account eligibility, broker marking/undertaking and registered static egress must be confirmed for this particular owner and route. A configured acceptance reference or green UI badge cannot prove that. If unresolved, stay disabled or pursue a broker-approved route; do not change classification merely to run the project. See [Source rights and official references](docs/LIVE-DATA-SOURCING.md) and [Live execution acceptance](docs/LIVE-EXECUTION.md#broker-and-regulatory-acceptance).

## Verification and operations

Check source identity, per-instrument event/packet/receipt clocks, displayed book, minute completion, units, reconnect and missing-data behavior against an authorized terminal before trusting live decisions. **Check broker account** is read-only at the broker and can operate with configured credentials while routing is disabled; it updates the local reconciliation/audit ledger, not the brokerage account. No check, account call or order is required just to inspect the unconfigured UI.

Use current owner-matched server receipts, not cached UI state. After any uncertain Start, Halt, cancel, broker response or database outcome, do not resend or replace an order. Establish a confirmed Halt where possible and inspect the [official Upstox app](https://pro.upstox.com/) for orders, trades, positions and holdings. Resolve ambiguity from authoritative broker records; no response or missing same-day row is not proof that nothing happened.

Automated checks establish software behavior with fixtures/mocks, not exchange acknowledgment, executable fills, operational uptime, statistical edge or profit. No current test count or broker acceptance is asserted here. The [live guide](docs/LIVE-EXECUTION.md) records the pending acceptance boundary; historical evidence remains labeled by release/date.

## Documentation and contributing

Start with [the documentation index](docs/README.md), [build and operations](docs/BUILD-AND-RUN.md), [Shadow Desk](docs/SHADOW-DESK.md), [live execution](docs/LIVE-EXECUTION.md) and [data sourcing](docs/LIVE-DATA-SOURCING.md). The [open-source design](docs/OPEN-SOURCE-REVIEW.md) and [Threads reference](docs/THREADS-REVIEW.md) are historical reference material, not performance evidence.

Contributions should improve correctness, owner isolation, observability, tests, accessibility or bounded research without weakening evidence and broker-safety gates. Discuss high-risk order-routing, recovery or schema changes before implementation. Report commands actually run and distinguish fixtures, historical inputs and genuine broker observations. Never contribute private orders, portfolios, contract notes, licensed captures, secrets or unsupported performance claims.

Follow the [contribution guide](CONTRIBUTING.md), [security policy](SECURITY.md) and [code of conduct](CODE_OF_CONDUCT.md). Report vulnerabilities privately through the security policy's channel, not public issues. Delivery tracking remains in [TODO.md](TODO.md) and [plan.md](plan.md).

## License and disclaimer

The source is [MIT licensed](LICENSE). That license does not license exchange, broker, filing, news or historical data, provide broker permission, or establish regulatory eligibility.

This is experimental software, not a broker, financial adviser or production trading service. It is not investment, legal or tax advice and is **not demonstrated profitable**. Real capital can be lost. Data, account reads, orders, fills, exit attempts and recovery can fail or be delayed; limits and Halt do not guarantee protection. Keep the release disabled until independently accepted for the actual account and deployment.
