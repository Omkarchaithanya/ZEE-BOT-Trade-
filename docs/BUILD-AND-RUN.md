# ZEE-BOT Trade / NSE Lens — build and run

**Release scope:** chart-led hypothetical Paper cockpit (Phase 4), restricted propose-only analyst and saved-tape explanation (Phase 5), and separate retained Shadow/live subsystems. The sidebar is **ZEE-BOT**, with subtitle **NSE cash · evidence before action**; internal NSE Lens names remain. Live Agent is secondary/off. Sandbox/Preview is development, not an accepted production trading host. Software checks do not establish owner sign-in, authenticated feed and broker evidence, real fills or profit. Phase 6 is deferred under the owner's stop instruction.

`/` and `/paper` open the default private Paper Desk; `/agent` is the separate disabled Live Agent, and `/shadow` is the permission-gated Shadow Desk. Signed-out/non-owner shells show no quotes, positions or P&L. `/market`, `/strategies`, `/intelligence` and `/research` are separate evidence and research workspaces. Paper and shadow ledgers are never broker inventory.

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
| `0001_paper_ledger.sql`, `0002_agent_accounts.sql` | Retained manual paper history and separate current owner paper-session ledger.                                                                        |
| `0003_lens_shadow_capture.sql`                     | Separate Shadow Desk run, frame and replay storage.                                                                                                   |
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

To reproduce these checks, verify each test's environment and use mocks or isolated storage, never an account, licensed capture or shared-database fixture. Passing checks cannot establish feed rights, broker/account acceptance, current production routing, exchange acknowledgment, fills, latency or profitability. See [the current and historical verification receipts](#acceptance-and-evidence-status) below.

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
| `.env.example` → private `.env`               | `LENS_OWNER_EMAIL`, read-only `UPSTOX_ANALYTICS_TOKEN`, optional `STOCKINSIGHTS_API_KEY` / `LENS_DISCLOSURES_ALLOWED`, `LENS_PAPER_ANALYST_ALLOWED=false` and `LIVE_FILING_GUARD_ALLOWED=false`.                                                                    |
| `.env.broker.example` → private `.env.broker` | `BROKER_ACCESS_TOKEN`, expected `BROKER_ACCOUNT_ID`, `BROKER_REGISTERED_EGRESS_IP`, optional exact `BROKER_ALGO_NAME`, opaque `BROKER_LIVE_ACCEPTANCE_REFERENCE`; `LIVE_DATA_USE_APPROVED=false`, `LIVE_AGENT_PERSISTENT_HOST=false`, `LIVE_TRADING_ENABLED=false`. |

Analytics and trading tokens are different capabilities, must not match, and remain separate. The broker token is not a data fallback. Never send passwords, OTPs or tokens in chat or commit populated files. No new token/account is required to inspect locked Preview. Configure broker values only after independently resolving the account, route, rights and compliance questions in [Live execution](LIVE-EXECUTION.md#broker-and-regulatory-acceptance); do not set acceptance/host flags to bypass unresolved requirements.

## Feed setup and genuine evidence

The read-only Upstox adapter is implemented; authenticated owner feed acceptance remains pending. When independently authorized, the owner can generate an **Analytics Token** in [Upstox Developer Apps](https://account.upstox.com/developer/apps) under Analytics. Official documentation describes one active token/account, one-year validity, read-only market access and no market-data static-IP requirement. This is separate from trading-token/static-egress requirements. See [Analytics documentation](https://upstox.com/developer/api-documentation/analytics-token/) and the [data sourcing guide](LIVE-DATA-SOURCING.md).

The connector resolves NSE_EQ equities by stable `NSE_EQ|<ISIN>` identity, uses one V3 `full` subscription per active runtime, authorizes a one-use HTTPS-to-WSS URL and decodes binary feed data. The allowlist is RELIANCE, TCS, INFY, HDFCBANK, ICICIBANK, SBIN, BHARTIARTL and LT. Nifty 50, Nifty Bank and India VIX are context only. Equity prices are INR/share; indices are points, not shares.

Feed/chart equity eligibility uses weekday **09:15–15:15 IST** and indices **09:15–15:30 IST**, with same-day broker `NORMAL_OPEN` required and known auction/closed states blocked. Automatic live routing has the narrower **09:15–15:10** window and pre-15:00 Start cutoff. Holidays rely on current broker phase; special sessions are unsupported. Recheck instrument/closing-auction eligibility if the universe changes. [V3 feed](https://upstox.com/developer/api-documentation/v3/get-market-data-feed/), [authorization](https://upstox.com/developer/api-documentation/get-market-data-feed-authorize-v3/), [closing auction](https://upstox.com/developer/api-documentation/announcements/closing-auction-session/).

### Clocks, book and reconnect

`ltpc.ltt` is provider-reported last trade/index-update time; root `currentTs` is the envelope time, not a depth-specific exchange timestamp/sequence. App receipt is measured on entry to the binary handler before decoding. Feed eligibility requires positive integral epoch milliseconds ordered `trade ≤ packet ≤ receipt ≤ now`, all strictly younger than 15 seconds. The live agent tightens market and snapshot requirements to five seconds. These are age/ordering checks, not a measured transport SLA.

Initial/reconnect snapshots, pings, expired clocks and closed phases cannot qualify. An invalid book withholds displayed book/affected trading evidence, not necessarily an independently qualified trade or valid volume. Reconnect/non-continuous phase clears inference history; reopening needs fresh qualifying observations. Feed backoff is 1–30 seconds and silent transport has a roughly 60-second data watchdog. Never substitute historical, delayed, fabricated or cross-venue prices. The browser also withholds values on failed owner/receipt/session/deadline checks; an old chat/decision record is explicitly as-of.

### Chart intervals and completed-minute rules

In **Market Terminal** (`/market`), `1m`, `5m` and `15m` switch actual closed OHLC candles built from broker `I1`. Multi-minute buckets align with 09:15 IST and need every constituent minute, verified closed. Open/close are the first/last values; high/low span the bucket; volume is summed only when known throughout. Gaps stay gaps. `1m` shows the latest 60 available closed observations; `Session` shows all retained same-day closed 1m observations, not guaranteed complete coverage. Neither chart control changes the decision interval.

`I1.ts` is minute start. The chart can retain same-IST-day observations and newer revisions. Inference uses the first qualifying completed observation for each minute: a post-snapshot live packet at/after close and the whole minute beginning at/after the current symbol stream/phase epoch. This is an app completion rule, not a provider final flag. A reconnect-spanning minute stays chart-only, missing minutes break the tail, and the latest inference close must be younger than 120 seconds. Do not interpolate minutes or warm inference from retained chart history. Live strategy signals additionally need a whole post-Start minute and current confirmation/trade clocks.

EMA 9/21 uses SMA seeds; Wilder RSI/ATR 14 needs 15 closes to initialize. Flat RSI is not invented as neutral. Relative minute volume compares valid latest count against the prior 20 contiguous valid counts; missing data/zero denominator withhold it. `I1.vol`, cumulative daily `vtt` and last-trade quantity `ltq` are different fields. Missing volume stays unknown, not zero, and units/cadence/corrections need authenticated cross-checks. Volume does not drive current live rules or sizing. Book imbalance and midpoint spread reflect supplied levels only, not hidden liquidity or queue priority. Evidence-group coverage is not confidence or win probability.

## Paper Desk and Shadow Desk

Use **Preview → owner sign-in → Paper Desk** (`/` or `/paper`) with independently authorized read-only evidence. Under **Session settings**, select the entry equity, fixed rule and input policy, then choose **Start hypothetical session**. Filing guard is the default, and missing filing data blocks guarded new buys. **Market-only (explicit opt-out)** is a separate explicit choice, never a fallback. Start freezes the entry equity, rule and policy. Chart/scanner inspection changes none of them. The other seven equities remain in the audit; an existing position in one can still reduce.

On desktop, the selected-equity chart sits beside a clickable eight-symbol scanner: symbol, regime, all three v2 entry statuses (`enter`, `wait`, `warming`, `blocked`), model, blocker and spread. Click a scanner row to select the chart and Agent book. The newest-first IST tape shows trend/breakout/reversion verdicts separately from the action actually recorded. The status strip shows feed state, evidence age, analyst on/off, `nse-rules/2` and **Live routing off**. The desk shows virtual inventory and a session countdown, but no realized, unrealized or net P&L. Missing, stale, closed or unsigned market evidence stays blank; there is no demo series.

Paper chart views are closed **1m / 5m / 15m / Session**, independent of the rule interval: decisions use completed 1m plus closed 5m context. Session shows the qualified contiguous tail from the current same-day stream epoch, not guaranteed complete coverage. The server computes EMA 9/21 using the same seeded v2 EMA and prior-20 high / prior-10 low channels; the browser only projects those values. No uncomputed indicator is drawn. Buy/sell marks require an actual saved hypothetical fill and a matching visible completed bucket; a wait, missing candle or still-forming bucket gets no mark. The caption shows the most recent validated review in view until you inspect a particular candle (hover, tap or focus the plot and use the arrow keys). On coarse views the latest reviewed minute in that bucket is labeled with its actual close. The tape retains the individual notes.

The equity trace is fee-adjusted hypothetical equity sampled at saved paper fills, not continuous mark-to-market or a performance series. If there are no fills, the desk shows **“No hypothetical fills yet”**, not a flat line or initial balance. Missing/legacy samples are not reconstructed or connected across gaps. Current market prices on the chart are separate from modeled account values; the paper ledger's amounts are explicitly labeled **Hypothetical**.

On mobile, tape and **Pause paper** come first, chart second and scanner third. Keyboard focus states remain visible; mint means qualified, amber means abstain/caution and red means blocked/feed down. Prices and clocks use monospace. Pause and sticky **Halt paper** both call the existing `lens.agentPause`: stop paper scanning, retain virtual inventory, no liquidation and no broker submit/modify/cancel. There are no manual tickets. Closing a tab or navigating away does not pause. A lost worker or deadline requires a new explicit Start; after an uncertain control response, refresh the actual owner-matched receipt or establish confirmed Pause instead of assuming success.

Paper **`nse-rules/2`** reviews all eight equity names at each completed minute while the worker is running. The candidate minute must have started after (or exactly at) Start; prior qualified same-epoch minutes can warm indicators, never replay a missed entry. Nifty uses current completed 1m EMA 9/21 and India VIX uses a fresh, ordered quote. Missing either gives **unknown**, and VIX **above 20 points** gives **high-vol**. Otherwise an absolute Nifty EMA separation of **at least 10 bps** is **trend**; below it is **range**. These are conservative starting gates, not optimized thresholds or evidence of edge.

Trend and breakout buy rules require trend; reversion requires range. The new Agent book requires a nonbearish closed 5m equity context for all new buys: at least 21 contiguous closed 5m bars ending at the latest expected close, with EMA9 not below EMA21. This is an added paper gate, not a change to the v2 rule engine. All new buys require current-epoch evidence, relative volume at least 1 against the prior 20 minutes, positive two-sided depth, a spread strictly below 35 bps and enough ask depth for a whole share. No entry on unknown or high-vol. Exit candidates still need an eligible bid but are independent of those entry gates. `nse-rules/1`, `nse-rules/2` and Shadow logic are unchanged.

The owner-started worker checks for fresh evidence about every four seconds, stops at **15:15 IST** or earlier if paused, restarted or a heartbeat is eight seconds old, and never fills a missed minute retroactively. The rolling tape retains up to a normal cash session of eight rows per observed minute. Modeled positions are cash-funded and whole-share only; they are gated by cash, a 5% (or 2.5% at higher observed range) fee-inclusive marked-equity budget, a Hypothetical ₹10,000 entry ceiling, 10% displayed-side participation, symbol/gross exposure and daily loss checks. Paper fills use the dated delivery scenario in `cashCosts.ts`, including modeled selling slippage and a delivery DP charge once per symbol/IST day. Tariffs are a frozen reviewed model, not a broker contract note. Pause, expiry and observed risk thresholds do not guarantee an exit.

**Shadow Desk** has separate capture consent, storage, paired research ledgers and replay. See [Shadow Desk](SHADOW-DESK.md) for the capture-rights requirement before using it. A replay never provides current prices or inputs to a running session.

### Agent book, journal and session recap

1. The **Agent book** sits beside the chart. For the inspected equity, `paper-book/2` shows **Session → Context → Scan → Setup → Invalidation → Cost → Book → Policy → Action → Watch**. Each step has its saved `pass`, `block` or `unknown` state and a server reason. An entry requires a regular qualified session, Nifty/VIX context, the frozen equity, a v2 `enter` on a completed 1m bar with closed 5m support, rule invalidation, computable costs, an executable book, no add to existing inventory and the frozen filing/risk policy. A blocked or unknown required gate withholds new exposure. The action is what the locked paper worker actually recorded; the chart does no new strategy calculation.
2. **Invalidation and watch.** Trend uses the seeded EMA21, breakout the lowest low of the previous ten completed bars, and reversion the mean of the latest twenty completed closes. A level must be positive and strictly below the completed entry close. On a fill, save that original level. Held risk is reviewed before entry; the v2 exit, a qualified completed close at or below the original level, or the existing daily-loss latch may trigger a hypothetical reduction. A missing valid book withholds the mark; a reduction still needs a fresh eligible bid and normal cadence. Older inventory without a saved level keeps its prior safeguards, not an invented stop. These are observed conditions, not resting or guaranteed stops.
3. **Stop sizing.** The server takes the lower of the existing Hypothetical ₹10,000 entry cap and the remaining room above the existing daily paper-loss floor, using the fee-adjusted mark. It rounds the distance from the completed close to invalidation up to paise, adds the conservative per-share round-trip cost, divides the budget by that sum and floors the quotient. The estimate uses `cashCosts.ts`, delivery DP, 5 bps adverse slippage on both sides and any positive eligible ask premium over the close. It is conservative one-share costing, not a promised exit price or a guarantee on loss. Prior allocation, cash, whole-share, depth, exposure and reference-risk checks still apply. A zero-share candidate waits with **“size below one share”**. Fresh matching Agent book receipts show budget, distance, estimated cost and candidate shares separately from any fill.
4. Expand **Saved steps** in the **Agent journal** below the tape to see the recorded statuses and reasons in IST. The row includes symbol, action, selected rule, model status, saved original or candidate invalidation, actual hypothetical fill shares or the capped candidate on a wait, and the actual fill's dated cash-cost note when available. Actual fill price, fees and all modeled amounts are labeled **Hypothetical**. `paper-book/1` and older inventory do not acquire missing levels or fee detail; no stale reading is presented as current, no demo prices or missed-minute replay.
5. At **15:15 IST** or on confirmed **Pause**, the recap uses only the latest tracked session. A scan is one retained symbol/minute, not a four-second tick. Waits include holds, skips, blocks and abstentions. Hypothetical buys and sells count fill actions, not quantities. The most frequent first **entry** blocker excludes planned skips, holdings without a new-entry review and failed reductions; a zero-scan session says so. Repeat Pause preserves the first Pause. A later Start begins a new recap window and does not borrow prior-session rows. No P&L, return percentage, win rate or forecast appears in the recap.

The same locked hypothetical-ledger update stores the audit and action. Owner reads do not write this ledger. The journal and stop fields use the existing JSON column; no SQL migration, real-order access, or new provider call was added for them.

**Optional next-session rule queue — not shipped.** Mock tests verified that the proposed request sent `tool_choice: none`, but the managed model advertises built-in web search. Its tool-free behavior for that request was not verified end to end. No queue endpoint, saved field or Accept control is included. The recap remains read-only, and a new Start always uses the owner's explicit choices.

### Optional propose-only Paper Analyst

`LENS_PAPER_ANALYST_ALLOWED` is an optional, server-only control. Leave it off unless the applicable terms permit sharing the documented derived evidence with the managed AI provider and the owner accepts the request budget. It is separate from analytics, filings, broker and live data-use permissions. The existing managed Forge credentials are used if present; no Grok key, broker token or additional secret is needed. Off or unconfigured **at Start** is shown as **Model unavailable**, and deterministic v2 still runs. Missing market evidence never permits either path to fill.

An active owner-started paper worker sends at most one strict temperature-zero `gpt-6-luna` request per eligible symbol and completed minute, with no tools, functions, retries or forwarding of user text. The projection contains only allowlisted market indicators, rule/regime state, displayed book-derived measures, source clocks and known check statuses. It excludes raw packets, account data, holdings, fills, filing documents and identifiers, identity and tokens. Results are checked against the exact JSON shape and permitted evidence references. Maximum volume is one request per equity per eligible minute; do not mistake one paper session for one completion.

The restricted contract keeps exactly five JSON keys: `stance`, `preferredRule`, `abstain`, `reason`, `citations`; extra keys, tools/functions and malformed output are rejected. One cached call must complete before the **five-second deadline**. An accepted `reason` is one or two sentences, at most **400 characters**, made from exact named packet clauses. It must include `selectedStatus`; the other existing clause fields are `regime`, `selectedRule`, `rsi14`, `atrBps`, `relativeVolume20`, `spreadBps`, `fiveMinuteState` when present. Agent book adds optional `sessionWindow`, `niftyRegime`, `indiaVix`, `ruleStates`, `relativeVolume`, `displayedBook`, `fiveMinute` and `filingGuard` clauses for checks that passed or blocked in that submitted scan only. Unknown checks are omitted from the packet. Citations must match the clauses used, with no extra keys or repeated fields. Invented prices, forecasts, probabilities and free-form narrative are rejected. A rejected proposal does not authorize an entry.

Entry agreement requires **selected rule status `enter`, stance `long`, preferredRule equal to that selected rule, and abstain `false`**, with all deterministic/risk/evidence gates still passing. A bullish note on a v2 wait remains a wait. The model cannot create buys, change size or delay exits.

The worker dispatches only after a successful paper-ledger commit. Status refresh and Copilot cannot trigger proposals. A new paper buy still needs the same fresh market/epoch, selected deterministic entry and risk approval on the cycle that fills. If review was required at Start, model loss, pending, disagreement, model abstention, invalid responses and timeouts withhold new buys. The deterministic rule and blocker remain visible. Paper exits do not wait for the analyst. A later proposal may be journaled as evidence for the earlier decision, not replayed as a buy. No analyst mode affects live routing, Shadow runtime or research.

In Market Terminal's Copilot, ask **“What is the book saying?”** for the latest saved row of the frozen equity, **“What is the book saying for TCS?”** for that equity only, or **“Show the Agent book for the selected symbol.”** It explains saved steps and the action from the tracked session, including after Pause or cutoff. It does not substitute a different equity when the requested row is missing, look in an earlier session, fetch prices, run the worker or call a model. **“What is the bot doing?”** still reads the saved tape. Order commands mixed with book questions are refused before reading the journal. Chat cannot start/pause a session or place, modify or cancel orders.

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
MUTATION lens.ask({text,symbol})     → local reply (including saved Agent book/tape) or bounded intent classification
QUERY    lens.liveStatus()           → local live control/account/decision/order snapshot
MUTATION lens.liveReconcile()        → read-only broker check, local reconciliation/audit
MUTATION lens.liveStart({...})       → one typed-consent, revision-fenced live run
MUTATION lens.liveHalt()             → app-local automation halt, not liquidation
MUTATION lens.liveCancel({...})      → typed eligible tracked-order cancel request
MUTATION lens.liveModify({...})      → API-only same-price total-quantity reduction
QUERY    lens.agentStatus()           → owner-scoped session, scanner, tape, saved book and optional end recap; no selected chart
QUERY    lens.agentStatus({chartSymbol}) → same receipt plus server chart projection for one of eight cash equities
MUTATION lens.agentStart({...})      → explicit paper policy/strategy, revision-fenced start
MUTATION lens.agentPause()           → stop paper scanning, save first Pause for the recap, retain virtual inventory
QUERY    lens.shadowStatus()         → owner/permission-scoped shadow availability and runs
QUERY    lens.shadowSession / shadowRuns / shadowFrames / shadowInspect → saved shadow evidence
MUTATION lens.shadowStart / shadowStop / shadowReplay / shadowDrills → bounded private shadow controls
MUTATION lens.backtest({...})        → isolated authorized historical evaluation
MUTATION lens.robustness({...})      → fixed historical folds/stress/limitations
MUTATION lens.eventAnalyst({...})    → consented bounded official RBI headline analysis
```

Live, paper and shadow controls, disclosure refresh, robustness and event analysis require JSON plus the same-origin `X-NSE-Lens-Control: 1` header. `ask`/`backtest` still require the private owner session. See the [strict live payloads](LIVE-EXECUTION.md#actual-procedures). The old live arm API and manual order tickets remain absent.

`/api/health` returns process status only. It does not verify a feed, phase, writable database, current owner, broker acceptance, fills or tradability.

## Persistence and recovery

`feed.ts` / `upstoxProto.ts` normalize read-only transport; `desk.ts` / `evidence.ts` project qualified evidence without exposing internal `eligibleBars`; `shared/lensStrategy.ts` owns fixed rules. `paperScanner.ts`, `agentEngine.ts` and `agentDesk.ts` drive the private paper ledger; `shared/traderPlaybook.ts` and `server/lens/traderBook.ts` define and populate its additive saved audit. `aiAnalyst.ts` supplies bounded review receipts and `paperCopilot.ts` reads scoped saved rows. No additional table or background worker exists for the journal. `liveConfig.ts`, `liveBroker.ts`, `liveReconciliation.ts`, `liveAgentPolicy.ts`, `liveStore.ts` and `liveExecution.ts` own configuration, fixed-host broker calls, receipt/inventory checks, decisions, durable transactions and worker fences. `disclosures.ts` / `disclosureGate.ts` provide a licensed synchronous veto; `macro.ts` is independent context; historical research has no stream/order dependency.

Live storage serializes owner actions with row locks, persists intent before at most one dispatch, and binds the account fingerprint. Request tags/unique local records are not a broker idempotency guarantee. The database pool retires idle connections before the managed server's idle cutoff and retries a failed read once on connection loss; **writes are not blindly retried**. A commit failure can leave a dispatched real order uncertain.

After uncertain Start, establish confirmed Halt where possible; do not Start again. After uncertain Halt, automation may still run: retry Halt and use direct broker control. After uncertain order/cancel/reduction, **do not resend or replace**. Inspect the [official Upstox app](https://pro.upstox.com/) for orders/trades/positions/holdings, manage exposure independently and verify each broker outcome. App-local Halt does not operate the broker-wide switch.

Reconcile only against authoritative evidence. Missing rows or an empty response do not prove no order, no fill or zero exposure. An acknowledged action unconfirmed by the book for 20 seconds can halt while retaining its pending intent. Daily books cannot discharge an unresolved earlier-day intent; consult official contract notes/history and broker support. Prior-day confirmed bot fills that do not net to zero in stored records block an unattended run even with an empty current book. The app cannot resume/manage overnight inventory. Direct/manual official-broker cleanup absent from the bot journal requires automation to remain off pending reviewed recovery, not a reset/deletion. Do not clear journal rows, switch account, seed data or expose an uncertainty-clearance override. Restart/expiry does not adopt overnight holdings or liquidate anything. See [live recovery](LIVE-EXECUTION.md#recovery-do-not-resend-or-clear-uncertainty).

## Retained historical research

`/research` accepts genuine, authorized UTF-8 CSV for one allowlisted NSE cash equity: 60–20,000 completed rows, at most 2,000,000 bytes, exact header `timestamp,open,high,low,close,volume`, strictly ascending timestamps (`Z`, numeric timezone offset or 13-digit epoch milliseconds), positive unquoted decimal OHLC with valid bounds and nonnegative integer volume. Declare provider, dataset version, interval (`1m`, `5m`, `15m`, `30m`, `60m`, `1d`) and adjustment basis. Attest genuine/authorized provenance; structural validation does not certify identity, interval, calendar, completeness or adjustments. Retain the exact source/hash privately for reproduction.

The simple backtest reserves the later 30% by default (API 10–50%), starts each window flat with ₹100,000 virtual capital, and applies declared per-side fee/slippage assumptions (0–500 bps; UI 10/5). Signals act at the next supplied open; the full-bar zero-volume filter is ex post. Final-close comparison liquidation is modeled, not a guaranteed tradable event. There is no current live-book, queue, tax, impact or halt model in that lab. Historical robustness is a separate retained evaluation mode, not autonomous parameter promotion or live broker performance.

**Phase 6 — deferred under the owner's stop instruction.** The exact accepted one-equity `timestamp,open,high,low,close,volume` CSV cannot furnish synchronized Nifty/VIX, two-sided order-book evidence or event/packet/receipt/completion clocks and stream/phase epochs for exact `nse-rules/2` features. Do not invent these inputs or train a proxy and label it v2. Layout validation and a SHA-256 file hash support reproducibility, not genuine/authorized provenance. No selector has been trained, delivered or staged; there is no `research/artifacts/rule-selector.json`, no model documentation deliverable and no performance claim.

A future paper-only selector requires qualified, authorized synchronized point-in-time data, documented feature availability, purged chronological walk-forward folds and a sealed final fold scored once with fee-adjusted results. Insufficient trades or inconclusive evidence must stay inconclusive, not a win probability or an edge claim. Any future artifact could only prefer a deterministic rule that already fired, never create a buy, change size, delay an exit or stage for live. No partial order-path connection is authorized.

Future strategy/model promotion needs predefined time-ordered development/validation/unseen ranges, past-only features and transformations, source vintages, corporate-action/gap audits, purged/embargoed overlapping labels, cost/delay stress, independent sample/regime checks and reviewed rollback. Probability remains unavailable without adequate independent calibration. No training, multi-market expansion or automatic model replacement is enabled. The [open-source](OPEN-SOURCE-REVIEW.md) and [Threads](THREADS-REVIEW.md) reviews are historical design references.

## Acceptance and evidence status

**Current release — stop-based paper trader.** Each phase passed `pnpm check`, `pnpm test` and `git diff --check`: Phase 1 (989 tests), Phase 2 (1,002), Phase 3 (1,028), each across 37 files. Tests cover scanner inputs and withheld entries, independent exits, one-share and zero-share wide stops, the unchanged tight-stop notional cap, exact bounded paise, original versus candidate levels, dated fees, a count-only recap, and zero market/model access from the saved-book question. See the [current changed-file list](../TODO.md#files-changed-in-the-stop-based-paper-trader-release).

**Previous paper-only Agent book (`e9e6f3e`) — historical receipt.** `pnpm check`, `pnpm test` (959 across 36 files), `pnpm build` and `git diff --check` passed. Fixtures verified missing depth, required unknown checks, mocked bullish-on-wait and independent fresh-bid reductions. The [historical changed-file list](../TODO.md#files-changed-in-the-agent-book-release) applies only to that earlier release.

Signed-out local HTTP verified health, eight page shells, the route manifest, and both paper-status signatures and Copilot returning `401` with `private, no-store` and a cookie/authorization `Vary`. Desk access returned false; market prices, eligible evidence, bars, depth and spread were masked. Component fixtures separately rendered the locked desk without quotes, balances or P&L. The read-only integration review identified a mixed historical-fill and “also buy” prompt that did not refuse first. The fix has regression coverage for refusal before reading the journal, market or model. Protected live/disclosure modules, route definitions and the original v1 strategy source prefix match `b2a58c2` byte-for-byte.

One managed-model protocol smoke used synthetic non-market status clauses only. The returned proposal did not meet the exact clause/citation check and was rejected; no retry or validation relaxation. Mocked tests verify acceptance of valid output and safe rejection of invalid output; live model adherence is not confirmed. No signed-in owner session, authenticated market feed, broker/account call, shared database test writes or migration were used for these checks. No keys, permission or live flag changes, publication or Phase 6 implementation.

**Previous cockpit and grounded-notes release, Phases 4–5 (`b2a58c2`) — historical receipt.** `pnpm check`, `pnpm test` (879 across 36 files), `pnpm build` and `git diff --check` passed; the separate Phase 4 gate had 852 tests. Signed-out HTTP and components verified masking, and independent source review found no material issue. One separate synthetic non-market Forge smoke passed then. These checks do not establish acceptance of the Agent book release or of a signed-in feed or broker connection.

**Previous Paper release, Phases 1–3 — historical receipts, not this release's validation.** `pnpm check`, `pnpm test` (803 tests across 34 files), `pnpm build` and `git diff --check` passed then. Fixtures covered the eight-stock scan, missing VIX/book, closed-five-minute warm-up, a qualifying hypothetical fill, a long-on-wait model response, invalid/extra JSON, timeout, loss of a required analyst, exits without analyst permission, and saved-tape-only Copilot. The previous independent read-only review traced owner access and paper/live isolation; protected live modules/routes and original v1 strategy source matched that baseline byte-for-byte.

That previous release's signed-out HTTP checks confirmed five workspace shells, the eight-route manifest, `401`/`no-store` on private status/Copilot calls, and no price, depth or bars in the market response. Signed-out component rendering also verified masking then. No signed-in feed/broker account or managed database migration/write was used. Those receipts and the previous synthetic Forge check do not verify the new paper-first routes, Phase 4 cockpit or revised Phase 5 note contract.

**Earlier Decision Preview release — historical receipts.** That change passed TypeScript, production build and 663 fixture/mock tests. A signed-out component render confirmed its controls without an order form/prices; signed-out HTTP checked route availability, masking, owner-only live status and absent retired procedures. No database migration, signed-in feed test or broker account call was made then. These checks do not validate this release.

The earlier 2 December live agent release ran migrations `0000`–`0005` only on disposable local MariaDB and checked owner locking, rollback, account/tag uniqueness, journal retention and prior-session exposure in isolation. Those are historical software receipts, not live acceptance.

Pending independent acceptance includes owner/non-owner access, live feed/units/phase/reconnect, provider rights for real-order use, broker route classification/undertaking/account marking, actual registered static egress, tick/freeze metadata, DDPI/POA delivery authority, persistent worker/database operations and safe recovery. Non-submitting tests can check software contracts; sandbox/Preview cannot certify live entitlement or profit. Any separately authorized real-money run must have explicit bounded consent and genuine broker evidence; never place an order or force a signal just to complete validation. Unresolved rights/compliance/contract questions mean **remain disabled**.
