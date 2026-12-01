# NSE Lens — build, connect, and validate

**Status on 1 December 2026:** the paper-only MVP is built in the Manus project. Use its **Preview** pane; it has not been published. The application cannot place real orders. An owner sign-in and protected Upstox configuration are still required. No authenticated broker packet or real-market strategy result has been verified yet. The [Threads review](THREADS-REVIEW.md) separates what all 13 authors described from what the posts actually demonstrate.

## Start here

1. Open **Preview → Feed Setup** and sign in with your Manus account. The app matches this identity against `LENS_OWNER_EMAIL` on the server. With no owner configured, every private procedure is locked. With the owner configured but no broker token, you can use the rule explanations and historical research; the terminal stays blank and paper fills are blocked.
2. Sign in directly at [Upstox Developer Apps](https://account.upstox.com/developer/apps). In **Analytics → Generate Token**, confirm in Upstox and copy the token. Use the **read-only Analytics Token** from your own account, not a trading access token, API secret, password, or OTP. Upstox documents one active Analytics Token per account, one-year validity, no trading privileges, and no static-IP requirement for market data [1] [2]. Keep the token private.
3. Enter the values through the project’s **protected secrets** form. Use **Development** for Preview. The fields are `UPSTOX_ANALYTICS_TOKEN` and `LENS_OWNER_EMAIL` (your Manus sign-in email). Never put the token in chat, in the app’s copilot, in a CSV, in source control, or in a shell command. If the form is not already open, ask to open the protected NSE Lens setup. You may set only the owner email first if you want to try research before connecting Upstox.
4. After saving, synchronize the development environment and restart its managed `web` command if the existing process did not restart. Refresh Preview and verify that the owner can access **Backtest Lab**. On a normal NSE trading day, choose **RELIANCE** in **Market Terminal**. Wait for **Live** and check both the exchange and packet timestamps before trying the copilot or a paper ticket. When the continuous session is closed, **Closed** and no current quote are the correct result.

Examples: “Summarize the live quote and volume for RELIANCE,” “What is the displayed spread for INFY?”, “Explain the current trend for HDFCBANK,” or “Why is LLP disabled?” Chat has no order tools. You must explicitly submit a paper ticket; a signal or chat answer never does it for you.

## How data and decisions flow

```mermaid
flowchart LR
    U[Upstox V3 read-only NSE stream] --> F[Server: authorize, decode, validate]
    A[Manus OAuth plus owner match] --> D[Private desk API]
    F --> D
    F --> S[Deterministic completed-bar rules]
    S --> D
    D --> T[Watchlist, chart, depth and signal panels]
    Q[Owner asks a question] --> M[Model classifies question only]
    M --> C[Server renders answer from verified fields]
    D --> C
    P[Owner submits a simulated ticket] --> R[Fresh two-sided book and pre-fill limits]
    F --> R
    R --> L[(Virtual ledger and journal)]
    H[Owner uploads historical CSV] --> B[Isolated historical simulator]
    B --> E[Chronological holdout, baseline, drawdown]
```

**Live boundary.** The fixed universe is RELIANCE, TCS, INFY, HDFCBANK, ICICIBANK, SBIN, BHARTIARTL and LT, plus Nifty 50, Nifty Bank and India VIX for context. There are no derivatives, FX, crypto, shorting, margin, news, real balances, or account-trading endpoints. The backend opens one Upstox V3 full-depth subscription per active runtime, on demand after an owner request. It fetches a one-use WSS URL over HTTPS, checks the host/path, then subscribes in binary to Protobuf updates [3] [4]. Trading hours are not 24/7. The app conservatively uses weekday 09:15–15:15 IST for its cash universe and 09:15–15:30 for indices, and requires same-day broker `NORMAL_OPEN`. Active auction states are blocked. Holidays depend on broker status; special sessions are not supported. Recheck the static cash allowlist and CAS eligibility if the universe changes [5] [6].

**Failure behavior.** Initial/reconnect snapshots and ping frames never unlock a quote or a fill. All three timestamps—last trade or index update, broker packet generation, and server receipt—must be present, sane, and strictly less than 15 seconds old. Missing or invalid depth, exchange closure, stale quotes and disconnects disable fills. Every non-live quote returned by the server has its price, change inputs, volume and depth withheld. Only validated same-IST-day `I1` chart buckets can be retained for the owner after a data outage; they are labeled as observations, not current quotes. No historical, delayed, simulated or other-provider price substitutes for the stream. Backoff is 1–30 seconds; the data watchdog reconnects a silent socket after about 60 seconds. Browser panels normally refresh every two seconds and mask expired values locally; this is a retail analysis UI, not a latency guarantee or a tick-by-tick execution system. Bars are in memory and can disappear after restart.

**Chat boundary.** The model returns a structured intent, not the answer or a trade decision. Only the current question is passed to the managed model after best-effort masking of obvious emails, numbers and long secret-like strings. This is not comprehensive redaction. Do not paste raw exchange data, account details or secrets. The app does not attach the feed, journal, portfolio, CSV, prior messages or credentials to the prompt. Local code resolves supported symbols, checks current eligibility and assembles timestamped answers. When the model is unavailable, rules handle supported prompts. Responses that describe a quote are labeled as of the reply; an earlier chat message never updates to a new market price.

## Rulebook and virtual risk

- **EMA trend:** 9-bar exponential moving average crosses the 21-bar average; enter above and exit below. Seeds are simple averages; a crossover needs 22 completed bars.
- **Breakout:** a completed close strictly above the prior 20-bar high is an entry observation. A close strictly below the prior 10-bar low is an exit observation. The current bar cannot set its own threshold; the rule requires 21 bars before evaluating.
- **Mean reversion:** enter below the 20-bar mean minus two population standard deviations; exit at or above the mean if holding. The current completed close is included.
- **Live eligibility:** cash equities only, with a fresh quote and a contiguous tail of confirmed one-minute buckets. A bar is eligible only after the broker reports it in a packet at or after the bucket’s end. The latest completed bucket must have closed within two minutes. Waiting, warming and unavailable are valid outcomes. Five displayed book levels and midpoint spread describe visible liquidity only; they cannot establish hidden liquidity, queue position, institutional flow, or a guaranteed fill.
- **LLP is disabled.** Before implementing it, define the exact level source and units, lookback/timeframe, a timestamped entry trigger, exit rules, invalidation and abstention. Specify how the rule handles stale/one-sided books and liquidity that disappears. Supply at least one worked entry, one worked exit and one no-trade example. Do not infer LLP from its initials or promotional returns.

Paper trading starts with **₹100,000 virtual cash**. It is long-only and takes whole shares. A simulation uses the shown best ask for buys or best bid for sells, applies 5 basis points of adverse slippage and an estimated 15 bps fee per side, and rounds against the fill in paise. No partial fills, leverage, or short sales. The spread must be **below 35 bps** and the size cannot exceed **10% of the displayed best level on the order side**. These charges are scenarios, not Upstox’s tariff, exchange fees, taxes, or a statutory calculator. A basis point (bp) is 0.01 percentage points.

A buy is blocked if it would breach **20% per symbol**, **50% total gross exposure**, or **0.5% of equity of modeled loss per entry**. That modeled loss uses a hypothetical 2% reference distance plus estimated costs. It does **not** place or simulate a resting stop order. At an observed daily marked loss of **2%** or more relative to the first fully valued observation of the IST day, the lock blocks new buys until the next IST date; fresh risk-reducing sells may still pass. The observation occurs when checking the paper ledger or a ticket. Pause blocks both sides. Held positions use eligible best bids as marks; when a mark is missing or expires, aggregate equity and unrealized P&L are withheld. Cash, cost basis, past journal prices and realized P&L remain historical/accounting values. Overnight holdings, gaps, stale quotes and provider outages can make losses larger than any modeled threshold.

**If a paper submission is interrupted:** keep the original request ID. The browser remembers the unresolved paper ticket for this owner on that device; it does not store broker quotes or credentials there. **Check result** only queries the journal. **Close if not filled** returns an existing terminal result or permanently blocks that request ID, without a fill. **Retry same paper ticket** uses the same immutable payload and ID; if no result was recorded, it can simulate at a new quote. Do not clear browser storage or start a replacement ticket on another device until the outcome is known. The journal shows recent IDs; replaying an already committed ID cannot fill twice, and reusing it with different inputs is rejected.

## Code and data contracts

The checked-in modules are the runnable implementation rather than unused pseudocode. Start with `server/lens/feed.ts` (authorizer, transport and validation), `shared/lensStrategy.ts` and `server/lens/desk.ts` (rule evaluator and live gating), `server/lens/paper.ts` (risk evaluator, simulated fills and ledger), `server/lens/chat.ts` (intent routing and answer templates), and `server/lens/backtest.ts` (parser and historical simulator). UI routes are `/`, `/strategies`, `/paper` and `/research`.

- **Normalized data:** `Quote { symbol, state, price, previousClose, exchangeAt, providerAt, receivedAt, volume, depth, spreadBps }`. Numeric market fields can be `null`. A level has `{bid, ask, bidQty, askQty}`. `BrokerCandle { ts, open, high, low, close, volume, confirmedAt }` uses UTC epoch milliseconds for `ts` and `confirmedAt`; `ts` is the minute start. A null `confirmedAt` denotes a provisional bucket. Equity prices are INR per share, index levels use index units, quantities are shares, and the UI renders time in Asia/Kolkata. `Signal { strategy, status, rule, reason, asOf }` uses the latest eligible candle close for the live timestamp.
- **MySQL:** `users` identifies accounts by authenticated Manus `openId`; `paper_accounts` has `userId` as a primary/foreign key and a JSON ledger (`cashPaise`, `realizedPaise`, symbol quantities and fee-inclusive cost basis, `paused`, `dayKey`, `dayBaselinePaise`, `dayLocked`). `paper_events` is append-only through the app: UUID event ID, owner ID, unique owner/request pair, timestamps, symbol, side, quantity, outcome, reason, price and fee in paise, and quote timestamp. A single owner row lock serializes risk, fill and reconciliation; an account update and its event commit together. The UI shows up to the latest 100 events. Chat, broker ticks/candles and uploaded history are not written to these tables.

All Lens calls are tRPC procedures under `/api/trpc` with the app’s validated Manus session and `private, no-store` responses. `market` and `deskAccess` provide a masked shell without a valid owner session; all other procedures require the configured owner. Monetary values in returned paper views are INR; persisted amounts are integer paise.

```text
GET  lens.market({symbol?})              -> ownerId (owner only), state, source, times, quotes, bars, signals, eligibility
GET  lens.deskAccess()                   -> workspaceAccess, privateMarketAccess, ownerId (owner only)
POST lens.ask({text, symbol})            -> text, mode, resolved symbol, source/state/exchange and packet times
GET  lens.paper()                        -> ownerId, valuedAt, cash/equity, P&L, risk state, positions/mark expiry, events
POST lens.paperPause({paused})           -> paused
POST lens.paperOrder(ticket)             -> one terminal filled/blocked paper event
GET  lens.paperTicket({requestId})       -> existing paper event or null (not proof of cancellation)
POST lens.paperCloseUnresolved(ticket)   -> existing result or permanently blocked paper ticket; no market fill
POST lens.backtest({csv,strategy,feeBps,slippageBps,holdoutPct?})
                                         -> assumptions, split, development/holdout metrics, curves, trades
```

A `ticket` is `{symbol,side:'buy'|'sell',quantity,requestId}` with 1–100,000 integer shares and a UUID. An index cannot fill. Auth failure returns `UNAUTHORIZED` or `FORBIDDEN`; invalid input returns `BAD_REQUEST`. A valid simulation may still return a journaled `blocked` result. The copilot takes 2–500 characters and throttles rapid calls. `/api/health` confirms that the process responds, not that Upstox is connected or that a quote is tradable.

## Historical research is separate

Use a single licensed NSE cash-equity dataset in a consistent interval and adjustment convention. Use completed OHLCV bars in ascending order, 60–20,000 data rows and at most 2,000,000 UTF-8 bytes. Use the header `timestamp,open,high,low,close,volume`, an explicit ISO 8601 offset or UTC `Z` or 13-digit epoch milliseconds, positive unquoted decimal OHLC and integer volume. Do not mix series, sessions or adjustments. There is no historical download or replay in the live terminal. The Backtest Lab’s **synthetic example** is generated to exercise the interface, not a historical NSE result.

The UI uses the earlier 70% and later 30% of rows. The API permits a 10–50% holdout, default 30%, and 0–500 bps each for fees and adverse slippage per side. The UI’s illustrative scenario is 10/5 bps; you can stress it or match the paper fee at 15/5. Each segment starts flat with ₹100,000 and uses whole shares affordable with cash; it does **not** model the paper desk’s 20%/50% exposure and loss limits. Earlier prices warm up the later indicators, but orders and positions cannot carry across the split. Normal signals fill at the next supplied open and are skipped on zero volume. A same-cost buy-and-hold baseline uses the same periods. Drawdowns use completed-bar net liquidation values, not intrabar lows. Forced liquidation at the final close, even if that final bar has zero volume, is an optimistic valuation convention reported as such, not a tradable event. There is no queue, partial-fill, impact, halt, price-band, dividend or corporate-action model; the import cannot check provenance or calendar completeness.

For a meaningful profitability test, record the vendor, identifier, interval, date range, exchange calendar, adjustment policy, CSV hash, code version and cost settings. Freeze the rule and a risk budget before seeing the holdout. Compare net return, drawdown, turnover and sample size to the baseline across trends and choppy periods. Repeat at higher costs and with slower fills. For walk-forward evaluation, use multiple chronological windows and leave a final unseen period; this MVP does not run that process automatically. Reject apparent edges that disappear under ordinary cost stress, are concentrated in a few trades, or depend on repeated tuning of the same test sample. No tested parameter or control guarantees gains or prevents losses.

## Run, verify, and recover

For a linked project workspace with the platform’s managed environment, use Node 22 and pnpm 10.18.0. Install with `pnpm install --frozen-lockfile`, then use `pnpm db:migrate`, `pnpm check`, `pnpm test`, and `pnpm build`. The managed Preview entry is `web: pnpm dev` on port 3000. `pnpm start` is the built application entrypoint. Development and any future deployment share the managed database; do not insert test users or simulated prod fixtures into it. The add-only migration `0001_paper_ledger.sql` was applied to the managed project; read-only verification found `paper_accounts` and `paper_events`.

**Checks already performed:** type check, automated fixtures, production build, managed schema verification, and server-side HTTP smoke checks for the four UI routes, route manifest, `/api/health`, masked market output, and logged-out denial of protected actions. The test suites cover the current wire schema and snapshot quarantine, staleness and reconnect, provisional/completed bars, missing depth and time, paper caps/fees/day lock, no shorting or route to an order broker, chronological backtest behavior, and owner/no-owner API cases. A separate managed model call classified a ticker-only liquidity question without feed or account data. A read-only implementation review identified issues that were corrected before checkpoint. Neither those tests nor `/api/health` prove that an actual owner can stream eligible market packets in Preview.

**Owner acceptance: run during a normal NSE session after configuration.**

1. On the same owner sign-in, confirm `workspaceAccess` is true. A different or logged-out session must see no quote, book, timestamps, candles or paper data. Do not export or share the feed to demonstrate this.
2. Confirm the selected symbol changes from Connecting to Live only after a fresh post-snapshot update. Compare quote currency/units, bid/ask, and timestamps against your own Upstox terminal. Check two equities, one index and a symbol switch. For each, inspect source, exchange time, provider time, and update age. Confirm `I1` minute start and finalization behavior around a minute boundary, with no fabricated bars and no share volume/book assumed for indices.
3. In the copilot, compare an answer with the displayed quote and times. Check no-signal, warm-up, and an LLP question. If candles are not finalized as expected, leave signals gated until the broker mapping is confirmed.
4. In **Paper Desk**, Pause and try a small, clearly simulated ticket; it must be blocked and journaled. Resume, then, if the quote qualifies, reconcile a one-share hypothetical ticket against the recorded bid/ask, slippage and fee. Check the same request ID on reload. Use fixtures for forced dropouts and loss limits; do not interrupt any real broker operations to test them.
5. After market close, during a natural disconnect or after token revocation, verify that the current quote/depth/signals and quote-dependent paper marks disappear, while a clearly labeled retained chart and paper history may remain. Retry only after fresh authenticated data returns. If data is missing after open, check owner sign-in, deployment scope, token validity, upstream entitlement, exchange phase and system clock before changing thresholds. If you revoke or rotate the token, replace it in the protected form, restart, and recheck. Do not downgrade to a delayed feed as a workaround.

## What to build next

1. **Validate the feed and complete a paper observation period first.** Record session uptime, quote age and depth-gap rates; compare real broker bars with the connector and document why fills were refused. Start with a handful of normal sessions to validate operations. Then predeclare a longer evaluation across market regimes. Add private session summaries, outage indicators and replay fixtures before any unattended monitoring. Preview isn’t an always-on service; no background schedule or paid hosting was enabled.
2. **Add only rules you can state and falsify.** First define LLP, then collect appropriately licensed point-in-time order-book observations to test it. Track liquidity events and transaction costs; snapshot depth alone cannot simulate queue priority. DCA and grid can follow as research comparisons with inventory caps, trend failure cases and stressed costs. Do not import crypto arbitrage, prediction-market hedges, high-frequency or scalping return claims as evidence for cash equities. Revisit data licensing, costs and market hours before expanding outside NSE.
3. **Keep live execution out of this app.** An independent, broker-approved manual decision process is the only next step to consider if the evidence and risk tolerance justify it. A paper-to-live review would require documented performance on unseen data, reconciled paper records, failure and stop controls, and confirmation from the broker and applicable compliance professionals about permissions and exchange rules. The [SEBI circular page][7] and [NSE’s November 2026 guidance][8] are starting points, not an authorization. Do not try to enable order routing by replacing the Analytics Token. None of this constitutes investment or legal advice.

**Market data use.** Upstox’s published policy permits use of its data for your own private analysis, backtests and paper trading, but prohibits showing Upstox market data to other users or redistributing it, even for free [2]. The broker token and this workspace are for the same authorized person. Do not publish a shared desk, invite others to view live data, resell the data, or export it into another service. A shared product requires a separate exchange-authorized data arrangement.

## References

[1]: https://upstox.com/developer/api-documentation/analytics-token/ "Upstox Analytics Token and generation instructions"
[2]: https://upstox.com/developer/api-documentation/api-usage-policy/ "Upstox API Usage Policy and private use rules"
[3]: https://upstox.com/developer/api-documentation/v3/get-market-data-feed/ "Upstox V3 market stream, packet fields and full mode"
[4]: https://upstox.com/developer/api-documentation/get-market-data-feed-authorize-v3/ "Upstox one-time V3 WebSocket authorization"
[5]: https://upstox.com/developer/api-documentation/announcements/closing-auction-session/ "Upstox closing auction and continuous-session windows"
[6]: https://upstox.com/developer/api-documentation/instruments/ "Upstox instrument master and identifiers"
[7]: https://www.sebi.gov.in/legal/circulars/sep-2025/extension-of-timeline-for-implementation-of-sebi-circular-dated-february-04-2025-on-safer-participation-of-retail-investors-in-algorithmic-trading-_96979.html "SEBI circular page on the retail algo implementation timeline"
[8]: https://nsearchives.nseindia.com/content/circulars/INSP77559.pdf "NSE INSP 77559, 20 November 2026, tech-savvy retail guidance"
