# ZEE-BOT Trade / NSE Lens — build and run

**Release scope, 2 December 2026:** private autonomous real-money NSE trading, disabled by default and not broker accepted. The application UI/internal name remains **NSE Lens — Market Copilot**. Sandbox/Preview is development, not an accepted production trading host. The checks below do not establish successful owner sign-in, a live NSE packet, authenticated broker evidence, fills or profit.

`/` and `/agent` are Live Agent. `/market` preserves the Market Terminal chart; `/strategies`, `/intelligence` and `/research` remain. There are no shipped `/paper` or `/shadow` controls or corresponding simulator procedures. Historical datasets, ledgers and designs are retained, clearly separate from live evidence and real brokerage inventory.

## Local setup and Preview

Prerequisites are Node.js 22.x, pnpm 10.18.0 (pinned in `package.json`), a private MySQL-compatible database for persisted owner/live records, and legitimate Manus OAuth/session configuration for private access. The static UI alone is not the authenticated application or a trading worker.

```bash
pnpm install --frozen-lockfile
cp .env.example .env
cp .env.broker.example .env.broker
# Leave all provider/account values blank and live write flags false.
# Configure DATABASE_URL only to an isolated private development database.
pnpm db:migrate
pnpm dev
```

Open **http://localhost:3000** for a local checkout or **Preview** for the managed project. Neither is a production trading endpoint. The Express listener binds `0.0.0.0`; restrict access appropriately. `PORT` defaults to 3000 and must be an integer from 1 to 65535.

### Interactive Decision Preview, not simulated trading

In **Preview → Live Agent → Decision Preview**, above the admissions/routing form, anyone can select an allowlisted stock, choose an existing fixed rule (`trend`, `breakout`, `reversion`) and edit the default **₹2,000 illustrative notional cap**. These are separate Preview settings: they never populate or influence real Start, create/promote a strategy, or activate a worker.

The existing owner-scoped `lens.market({symbol})` query supplies current source/time-stamped evidence and a qualified completed-minute rule result: enter condition, exit condition or waiting, **not an order**. A qualified displayed ask yields only a whole-share ceiling under the selected cap and five-share limit, not an executable size or cash check. When owner access, feed, state, book, price or completed evidence is unavailable, show its grounded state/reason and static rules without fabricated numbers. Signed-out selection does not unlock private market evidence. Preview makes no account calls or writes; links lead to the separate actual worker decision and broker receipts panels.

Real-money operation remains an independent, gated owner workflow below. The actual worker, broker configuration, default run limits, API and tables are unchanged. It applies a fixed rule to one NSE cash-delivery stock for a bounded run; it does not run continuously or support options, futures or other products/markets. A separately chosen ₹2,000 live notional cap is not a wallet or maximum loss: cash must cover order value plus conservative reserve, with risk/depth/other gates still required. See [live scope and product/budget boundaries](LIVE-EXECUTION.md#products-and-the-2000-question). This change supplies no live credentials/configuration, publication or profit evidence.

### Database isolation and migrations

`DATABASE_URL` is the runtime **and migration** MySQL connection URL; `drizzle.config.ts` reads that same variable. An illustrative local-only shape is `mysql://<local-user>:<local-password>@127.0.0.1:3306/<isolated-dev-db>`. It is a placeholder, not a supplied connection or permission to use the managed database. The code does not select a separate migration database automatically. Where a managed tooling environment also supplies `DRIZZLE_DATABASE_URL`, explicitly override it to the same disposable database when running isolated checks.

**The existing Manus development database may be shared with other processes and retained owner data. Do not run migrations, seed/reset/delete data or write test fixtures there as part of local setup.** Establish a separate private development/test database and verify its target without exposing credentials. Merely changing `NODE_ENV`, port, a branch or `.env.broker` does not isolate the database. The managed database was not migrated for this update.

`pnpm db:migrate` applies checked-in migrations. Review the complete chain, including the retained historical tables, before applying it to an authorized isolated database:

| Migration                                          | Purpose                                                                                                                                               |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0000_initial_users.sql`                           | Manus user records.                                                                                                                                   |
| `0001_paper_ledger.sql`, `0002_agent_accounts.sql` | Retained historical virtual ledgers; not current controls.                                                                                            |
| `0003_lens_shadow_capture.sql`                     | Retained historical capture tables; not current capture controls.                                                                                     |
| `0004_flowery_jack_power.sql`                      | Live controls, order ledger and audit tables.                                                                                                         |
| `0005_live_agent_fence.sql`                        | Additive account fingerprints, bounded run/lease/decision/account summary, pending actions/fill receipts, account uniqueness and owner/request index. |

New columns/indexes do not discharge old unresolved orders, bind unverified legacy rows or adopt existing inventory. `pnpm db:push` runs **generate and migrate**, so it is not a safe read-only command or the normal way to install an existing release. Do not use it against shared data without separately authorized schema review. Keep credentials/data out of SQL examples, diagnostics and commits.

### Test/build commands

```bash
pnpm check       # TypeScript, noEmit
pnpm test        # Vitest run; fixtures/mocks, never live broker credentials
pnpm build       # Vite + bundled Node server in dist
pnpm start       # NODE_ENV=production, serve the built server
# Format only the files changed in your contribution:
pnpm exec prettier --check README.md docs/README.md docs/LIVE-EXECUTION.md docs/BUILD-AND-RUN.md docs/LIVE-DATA-SOURCING.md
git diff --check
```

These are instructions, not claimed results. Check each test's environment before running it; use mocks/isolated storage, never an account, licensed capture or shared-database fixture. Passing checks cannot establish feed rights, broker/account acceptance, current production routing, exchange acknowledgment, fills, latency or profitability. Current release validation receipts belong in delivery tracking only after commands actually run.

`pnpm dev:static` runs Vite only; `pnpm build:static` builds only the frontend. Neither supplies `/api/trpc`, OAuth, database storage or the live worker. `pnpm format` formats the entire repository; prefer targeted formatting to avoid unrelated churn. `pnpm start` is a build-serving mode, not proof of a production trading deployment.

## Private owner and Manus OAuth

`LENS_OWNER_EMAIL` gates tools by the signed Manus session email after trimming/case-folding. The server rejects cron identities. Empty owner configuration locks private access; an administrator role/`OWNER_OPEN_ID` alone does not bypass this email gate. Configure owner access independently before any optional market or broker credential.

A standalone checkout needs working platform-issued configuration, not fabricated sessions:

| Variable                         | Actual role                                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `MANUS_PROJECT_ID`               | OAuth project/application identity.                                                                         |
| `MANUS_JWT_SECRET`               | Server-only signed session secret.                                                                          |
| `MANUS_OAUTH_API_URL`            | Server OAuth exchange/user-info service URL.                                                                |
| `MANUS_OAUTH_PORTAL_URL`         | Browser login portal URL.                                                                                   |
| `DATABASE_URL`                   | User persistence and live journal database.                                                                 |
| `MANUS_API_URL`, `MANUS_API_KEY` | Managed model calls when used; API key stays server-only.                                                   |
| `MANUS_API_BROWSER_KEY`          | Only the platform-issued browser-scoped key may be exposed by public config; never substitute a server key. |

The OAuth API URL and portal URL are separate settings; neither is an Upstox broker endpoint or the application's local URL. Obtain legitimate project configuration through the supported platform, not by inventing values. Only whitelisted public runtime configuration is emitted at `/api/platform/config.js`; never serialize the environment.

Login returns to **`<actual HTTPS application origin>/api/oauth/callback`**, validates a one-time state-cookie nonce, then persists the user and sets a signed session. Cookies are `Secure`, `SameSite=None`; session cookies are HttpOnly. Use correctly configured HTTPS and an accepted callback origin for authenticated acceptance. An HTTP localhost page rendering, a redirected OAuth page or a health response alone does not prove a working signed-in owner session. Do not disable these protections or forge an owner session to make setup appear complete.

Managed Preview receives protected **Development** secrets; a file on your own computer is not uploaded to that process. The Node entry point loads `.env`, then `.env.broker` without replacing injected settings. After authorized setting changes, load/restart the process through the normal deployment workflow. This documentation does not change the deployment, secrets or owner account.

## Server-only provider and broker configuration

The committed templates are intentionally blank or false:

| File                                          | Settings                                                                                                                                                                                                                                                            |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.env.example` → private `.env`               | `LENS_OWNER_EMAIL`, read-only `UPSTOX_ANALYTICS_TOKEN`, optional `STOCKINSIGHTS_API_KEY` / `LENS_DISCLOSURES_ALLOWED`, and `LIVE_FILING_GUARD_ALLOWED=false`.                                                                                                       |
| `.env.broker.example` → private `.env.broker` | `BROKER_ACCESS_TOKEN`, expected `BROKER_ACCOUNT_ID`, `BROKER_REGISTERED_EGRESS_IP`, optional exact `BROKER_ALGO_NAME`, opaque `BROKER_LIVE_ACCEPTANCE_REFERENCE`; `LIVE_DATA_USE_APPROVED=false`, `LIVE_AGENT_PERSISTENT_HOST=false`, `LIVE_TRADING_ENABLED=false`. |

Analytics and trading tokens are different capabilities, must not match, and remain separate. The broker token is not a data fallback. Never send passwords, OTPs or tokens in chat or commit populated files. No new token/account is required to inspect locked Preview. Configure broker values only after independently resolving the account, route, rights and compliance questions in [Live execution](LIVE-EXECUTION.md#broker-and-regulatory-acceptance); do not set acceptance/host flags to bypass unresolved requirements.

## Feed setup and genuine evidence

The read-only Upstox adapter is implemented; authenticated owner feed acceptance remains pending. When independently authorized, the owner can generate an **Analytics Token** in [Upstox Developer Apps](https://account.upstox.com/developer/apps) under Analytics. Official documentation describes one active token/account, one-year validity, read-only market access and no market-data static-IP requirement. This is separate from trading-token/static-egress requirements. See [Analytics documentation](https://upstox.com/developer/api-documentation/analytics-token/) and the [data sourcing guide](LIVE-DATA-SOURCING.md).

The connector resolves NSE_EQ equities by stable `NSE_EQ|<ISIN>` identity, uses one V3 `full` subscription per active runtime, authorizes a one-use HTTPS-to-WSS URL and decodes binary feed data. The allowlist is RELIANCE, TCS, INFY, HDFCBANK, ICICIBANK, SBIN, BHARTIARTL and LT. Nifty 50, Nifty Bank and India VIX are context only. Equity prices are INR/share; indices are points, not shares.

Feed/chart equity eligibility uses weekday **09:15–15:15 IST** and indices **09:15–15:30 IST**, with same-day broker `NORMAL_OPEN` required and known auction/closed states blocked. Automatic live routing has the narrower **09:15–15:10** window and pre-15:00 Start cutoff. Holidays rely on current broker phase; special sessions are unsupported. Recheck instrument/closing-auction eligibility if the universe changes. [V3 feed](https://upstox.com/developer/api-documentation/v3/get-market-data-feed/), [authorization](https://upstox.com/developer/api-documentation/get-market-data-feed-authorize-v3/), [closing auction](https://upstox.com/developer/api-documentation/announcements/closing-auction-session/).

### Clocks, book and reconnect

`ltpc.ltt` is provider-reported last trade/index-update time; root `currentTs` is the envelope time, not a depth-specific exchange timestamp/sequence. App receipt is measured on entry to the binary handler before decoding. Feed eligibility requires positive integral epoch milliseconds ordered `trade ≤ packet ≤ receipt ≤ now`, all strictly younger than 15 seconds. The live agent tightens market and snapshot requirements to five seconds. These are age/ordering checks, not a measured transport SLA.

Initial/reconnect snapshots, pings, expired clocks and closed phases cannot qualify. An invalid book withholds displayed book/affected trading evidence, not necessarily an independently qualified trade or valid volume. Reconnect/non-continuous phase clears inference history; reopening needs fresh qualifying observations. Feed backoff is 1–30 seconds and silent transport has a roughly 60-second data watchdog. Never substitute historical, delayed, fabricated or cross-venue prices. The browser also withholds values on failed owner/receipt/session/deadline checks; an old chat/decision record is explicitly as-of.

### Chart lookbacks and completed-minute rules

The unchanged Market Terminal is at **`/market`**. Its `1m`, `3m`, `5m`, `10m`, `15m`, `30m`, `1H`, `2H`, `4H` and `Session` choices filter the visible retained range relative to the latest bucket. They do **not** produce 3/5/15-minute or hourly decision candles. All streamed chart candles remain broker `I1` one-minute observations; the current bucket may be incomplete. Session is retained same-day data, not guaranteed complete coverage.

`I1.ts` is minute start. The chart can retain same-IST-day observations and newer revisions. Inference uses the first qualifying completed observation for each minute: a post-snapshot live packet at/after close and the whole minute beginning at/after the current symbol stream/phase epoch. This is an app completion rule, not a provider final flag. A reconnect-spanning minute stays chart-only, missing minutes break the tail, and the latest inference close must be younger than 120 seconds. Do not interpolate minutes or warm inference from retained chart history. Live strategy signals additionally need a whole post-Start minute and current confirmation/trade clocks.

EMA 9/21 uses SMA seeds; Wilder RSI/ATR 14 needs 15 closes to initialize. Flat RSI is not invented as neutral. Relative minute volume compares valid latest count against the prior 20 contiguous valid counts; missing data/zero denominator withhold it. `I1.vol`, cumulative daily `vtt` and last-trade quantity `ltq` are different fields. Missing volume stays unknown, not zero, and units/cadence/corrections need authenticated cross-checks. Volume does not drive current live rules or sizing. Book imbalance and midpoint spread reflect supplied levels only, not hidden liquidity or queue priority. Evidence-group coverage is not confidence or win probability.

## Owner workflow and live controls

Begin with owner/source readiness, not an order. Compare two stocks and an index, instrument/units, trade/packet/receipt clocks, displayed sizes, a minute boundary, missing volume and a genuine reconnect against an authorized official terminal. Review warm-up, stale, closed and no-signal states in Signal Lab/Intelligence Desk. A ready chart or fresh packet alone cannot start a trade or prove account acceptance.

**Check broker account** is a read-only broker check, available with configured credentials even while routing is disabled. It persists local account/order/trade reconciliation and audit, never submits an order or starts a run. Account figures remain snapshots. If a check is blocked, resolve configuration/permissions rather than forcing a trade.

After separately approved real-money acceptance, choose one symbol/rule, limits, duration and explicit Guarded/Market-only policy. Defaults are ₹1,000/order, ₹350 daily loss and 15 minutes (allowed duration 10–60). Buy size must fit available cash and remaining daily loss budget for the modeled 2% exit reference plus two conservative per-side reserves of ₹100 + 1% notional each; these are not fees or a guaranteed loss bound. Type **`TRADE REAL MONEY`** to Start one autonomous run. Observe the server receipt, decisions and actual broker lifecycle. No entry signal means no expected order. **Halt automation** requires no phrase: verify the authoritative stopped receipt. **Review cancel** requires **`CANCEL BROKER ORDER`** and an exactly verified eligible tracked working order with no unresolved action. It can operate after local Halt only inside weekday 09:15–15:10 IST, with all write gates and a snapshot younger than five seconds from start through dispatch. A foreign working order/broker kill switch blocks place/reduce, not cancellation of the verified bot order. Use official Upstox otherwise. **No quantity-reduction UI is shipped**; the API-only same-price reduction is described in the live guide.

The server scans roughly every five seconds after work, leases for 22 seconds and does not resume a worker automatically after restart. Closing the tab, changing route or signing out is not Halt. No stop/target guarantees a sell or fill. Halt/expiry do not recall dispatched requests, cancel open orders, reverse fills or liquidate positions. Read [the exact live policy, caps and recovery](LIVE-EXECUTION.md) rather than treating UI readiness as permission.

### Optional filings and macro/AI context

StockInsights issuer metadata is a bounded REST-polling guard, not push news or sentiment. Obtain entitled India API access, private display/retention rights and separate real-order/non-display permission before configuring it. `LIVE_FILING_GUARD_ALLOWED` is an additional gate beyond `LENS_DISCLOSURES_ALLOWED`. Guarded Start cannot silently switch to market-only when licensing/configuration is missing.

The adapter queries the eight exact NSE mappings in one bounded page; reads are at most once/minute/runtime with longer rate-limit/`Retry-After` backoff. A structurally complete response younger than 90 seconds may support the entry check; an observed matching filing within 30 minutes of reported publication vetoes a new buy. Expired/incomplete/denied/in-flight snapshots withhold rows. Empty means no returned rows for those parameters, not complete absence of news. Publication, receipt, first-seen and revision observations remain distinct; process-local first-seen clocks are not archives. Filings do not trigger buys or sells, and no full text/provider sentiment goes to the model. See [filing rights and wire notes](LIVE-DATA-SOURCING.md#company-filings--optional-guard-not-a-live-news-wire).

Official RBI press-release and Fed monetary-policy headline metadata is fetched only on owner request, independently of trading. Previous source smoke observations are dated in the source guide, not ongoing availability proof. Recognized Copilot intents are answered locally; ambiguous intent may use the managed model after best-effort redaction, without attaching raw quotes, filings, ledgers, CSVs, previous messages or credentials. Do not paste sensitive content. Optional RBI headline classification is bounded research/context, not permission to execute or a return forecast.

## Current API

All procedures are under `/api/trpc`, with `Cache-Control: private, no-store` and `Vary: Cookie, Authorization`. `lens.market` and `lens.deskAccess` expose only masked shells without owner access; other listed tools require the current private owner session. There is no cron identity workaround.

```text
QUERY    lens.market({symbol})       → market, chart, qualified evidence, owner scope
QUERY    lens.deskAccess()           → owner workspace access or masked denial
QUERY    lens.macroContext()         → official headline metadata/source status on request
QUERY    lens.disclosureStatus()     → cached filing state, clocks and available links
MUTATION lens.disclosureRefresh()    → bounded provider read subject to quota/cooldown
MUTATION lens.ask({text,symbol})     → local reply or bounded intent classification
QUERY    lens.liveStatus()           → local live control/account/decision/order snapshot
MUTATION lens.liveReconcile()        → read-only broker check, local reconciliation/audit
MUTATION lens.liveStart({...})       → one typed-consent, revision-fenced live run
MUTATION lens.liveHalt()             → app-local automation halt, not liquidation
MUTATION lens.liveCancel({...})      → typed eligible tracked-order cancel request
MUTATION lens.liveModify({...})      → API-only same-price total-quantity reduction
MUTATION lens.backtest({...})        → isolated authorized historical evaluation
MUTATION lens.robustness({...})      → fixed historical folds/stress/limitations
MUTATION lens.eventAnalyst({...})    → consented bounded official RBI headline analysis
```

Live controls, disclosure refresh, robustness and event analysis require JSON plus the same-origin `X-NSE-Lens-Control: 1` header. `ask`/`backtest` still require the private owner session. Exact strict live payloads are in [Live execution](LIVE-EXECUTION.md#actual-procedures). Removed simulator and old live-arm/manual-order procedures are not an alternate supported workflow.

`/api/health` returns process status only. It does not verify a feed, phase, writable database, current owner, broker acceptance, fills or tradability.

## Persistence and recovery

`feed.ts` / `upstoxProto.ts` normalize read-only transport; `desk.ts` / `evidence.ts` project qualified evidence without exposing internal `eligibleBars`; `shared/lensStrategy.ts` owns fixed rules. `liveConfig.ts`, `liveBroker.ts`, `liveReconciliation.ts`, `liveAgentPolicy.ts`, `liveStore.ts` and `liveExecution.ts` own configuration, fixed-host broker calls, receipt/inventory checks, decisions, durable transactions and worker fences. `disclosures.ts` / `disclosureGate.ts` provide a licensed synchronous veto; `macro.ts` is independent context; historical research has no stream/order dependency.

Live storage serializes owner actions with row locks, persists intent before at most one dispatch, and binds the account fingerprint. Request tags/unique local records are not a broker idempotency guarantee. The database pool retires idle connections before the managed server's idle cutoff and retries a failed read once on connection loss; **writes are not blindly retried**. A commit failure can leave a dispatched real order uncertain.

After uncertain Start, establish confirmed Halt where possible; do not Start again. After uncertain Halt, automation may still run: retry Halt and use direct broker control. After uncertain order/cancel/reduction, **do not resend or replace**. Inspect the [official Upstox app](https://pro.upstox.com/) for orders/trades/positions/holdings, manage exposure independently and verify each broker outcome. App-local Halt does not operate the broker-wide switch.

Reconcile only against authoritative evidence. Missing rows or an empty response do not prove no order, no fill or zero exposure. An acknowledged action unconfirmed by the book for 20 seconds can halt while retaining its pending intent. Daily books cannot discharge an unresolved earlier-day intent; consult official contract notes/history and broker support. Prior-day confirmed bot fills that do not net to zero in stored records block an unattended run even with an empty current book. The app cannot resume/manage overnight inventory. Direct/manual official-broker cleanup absent from the bot journal requires automation to remain off pending reviewed recovery, not a reset/deletion. Do not clear journal rows, switch account, seed data or expose an uncertainty-clearance override. Restart/expiry does not adopt overnight holdings or liquidate anything. See [live recovery](LIVE-EXECUTION.md#recovery-do-not-resend-or-clear-uncertainty).

## Retained historical research

`/research` accepts genuine, authorized UTF-8 CSV for one allowlisted NSE cash equity: 60–20,000 completed rows, at most 2,000,000 bytes, exact header `timestamp,open,high,low,close,volume`, strictly ascending timestamps (`Z`, numeric timezone offset or 13-digit epoch milliseconds), positive unquoted decimal OHLC with valid bounds and nonnegative integer volume. Declare provider, dataset version, interval (`1m`, `5m`, `15m`, `30m`, `60m`, `1d`) and adjustment basis. Attest genuine/authorized provenance; structural validation does not certify identity, interval, calendar, completeness or adjustments. Retain the exact source/hash privately for reproduction.

The simple backtest reserves the later 30% by default (API 10–50%), starts each window flat with ₹100,000 virtual capital, and applies declared per-side fee/slippage assumptions (0–500 bps; UI 10/5). Signals act at the next supplied open; the full-bar zero-volume filter is ex post. Final-close comparison liquidation is modeled, not a guaranteed tradable event. There is no current live-book, queue, tax, impact or halt model in that lab. Historical robustness is a separate retained evaluation mode, not autonomous parameter promotion or live broker performance.

Future strategy/model promotion needs predefined time-ordered development/validation/unseen ranges, past-only features and transformations, source vintages, corporate-action/gap audits, purged/embargoed overlapping labels, cost/delay stress, independent sample/regime checks and reviewed rollback. Probability remains unavailable without adequate independent calibration. No training, multi-market expansion or automatic model replacement is enabled. [Historical open-source review](OPEN-SOURCE-REVIEW.md), [Threads review](THREADS-REVIEW.md) and [Shadow design](SHADOW-DESK.md) remain reference material, not shipped simulator operations.

## Acceptance and evidence status

The Decision Preview change passed TypeScript, the production build and all 663 fixture/mock tests. A signed-out component render confirmed the Preview controls display without an order form or prices. Signed-out HTTP checks verified route availability, private-market masking, owner-only live status and absent retired procedures. No database migration, signed-in feed test or broker account call was made for this change.

The earlier 2 December live agent release ran migrations `0000`–`0005` only on disposable local MariaDB and checked owner locking, rollback, account/tag uniqueness, journal retention and prior-session exposure in isolation. Those are historical software receipts, not live acceptance.

Pending independent acceptance includes owner/non-owner access, live feed/units/phase/reconnect, provider rights for real-order use, broker route classification/undertaking/account marking, actual registered static egress, tick/freeze metadata, DDPI/POA delivery authority, persistent worker/database operations and safe recovery. Non-submitting tests can check software contracts; sandbox/Preview cannot certify live entitlement or profit. Any separately authorized real-money run must have explicit bounded consent and genuine broker evidence; never place an order or force a signal just to complete validation. Unresolved rights/compliance/contract questions mean **remain disabled**.
