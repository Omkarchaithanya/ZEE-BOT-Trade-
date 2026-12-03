# Live execution: operating and acceptance boundary

**2 December 2026 — implementation documentation, not broker acceptance.** ZEE-BOT Trade / NSE Lens targets autonomous **real-money** NSE trading after explicit owner consent to one bounded run. It is disabled by default. The separate Analytics and broker templates are blank; no account, token, order or deployment is changed by this documentation. Sandbox/Preview is not an accepted persistent production host. No genuine live broker acknowledgment/fill, owner acceptance or profitable edge is demonstrated.

## Implemented scope

`/agent` shows the separate live owner control room, secondary/off. `/` and `/paper` open the default private hypothetical Paper Desk; `/shadow` is a separate private hypothetical workspace. Paper and Shadow use separate ledgers and neither affects the live controller, account or order ledger. Signed-out/non-owner shells show no quotes, positions or P&L. `/market`, `/strategies`, `/intelligence` and `/research` remain available.

The server worker uses one of three fixed completed-minute rules (`trend`, `breakout`, `reversion`) on one selected allowlisted NSE cash equity. The universe is RELIANCE, TCS, INFY, HDFCBANK, ICICIBANK, SBIN, BHARTIARTL and LT; indices are context only. There is no free-form model trading, per-order manual ticket, leverage, shorting, pyramiding, AMO or multi-market execution.

The pilot uses cash-funded long-only delivery (`D`), whole shares, `LIMIT`, `DAY`, no slicing, with at most one account-wide buy attempt per IST trading day. A rejected/cancelled/unfilled attempt does not authorize another buy. Hard caps are ₹10,000 per order, five shares and ₹500 for the selected daily loss threshold. The UI defaults to ₹1,000/order, ₹350 daily loss and 15 minutes; server limits remain authoritative.

A run accepts 10–60 minutes, starts only before **15:00 IST**, and ends at the earlier of its requested deadline or **15:10 IST**. The automatic order window is weekday **09:15–15:10 IST**, narrower than the chart/feed window. Weekday arithmetic is necessary, not sufficient: current broker phase, instrument and genuine live evidence must independently qualify. Holidays, auctions, special sessions and market-status ambiguity are not inferred away.

The worker queues another scan roughly five seconds after completing work, owns a 22-second durable lease and does not automatically resume after restart. Browser navigation, tab closure or sign-out is **not Halt**. Configuration/owner changes, failed reconciliation, lost lease, deadline or storage uncertainty stop the worker; existing brokerage exposure may remain.

## Decision Preview is separate from live Start

Open **Preview → Live Agent → Decision Preview**, above the admissions/routing form. Anyone can choose an allowlisted stock and one of the three existing fixed rules and edit the default **₹2,000 illustrative notional cap**. These Preview settings have no influence on real Start. This is read-only explanation, not simulated trading, account access, automatic strategy creation/promotion or live activation.

The existing owner-scoped market query supplies current source/time-stamped evidence and the qualified completed-minute rule's enter/exit condition or waiting state, **not an order**. The displayed ask gives only a whole-share ceiling under the selected cap and five-share limit, never executable size. Missing owner access, feed, state, book, price or completed evidence leaves a grounded state/reason and static rules, not fabricated numbers. Preview makes no account calls or writes. Its links point to the separate actual worker decision and broker receipts panels; a Preview condition is not a worker decision or broker receipt.

Only legitimate independent activation and explicit owner Start authorize the actual worker to analyze its independently selected fixed rule and stock, buy whole shares if every gate passes and possibly attempt a confirmed-inventory exit. The worker, broker configuration, default run limits, API and tables remain unchanged. No live credentials/configuration, publication or evidence of profits is supplied by this change.

## Products and the ₹2,000 question

**NSE cash delivery only is implemented.** Options, futures, other products/markets and continuous operation are not supported. Research and Copilot do not generate a new live strategy or automatically promote one.

A separately selected **₹2,000 live notional cap** limits order value; it is not a funded wallet or maximum loss and is unrelated to the Preview cap. Actual available cash must cover order value plus the conservative reserve, and remaining risk budget, current depth, price, instrument and all other gates may reduce size or prevent a trade. The live defaults remain ₹1,000/order, ₹350 daily loss and 15 minutes. Preview's ask-based ceiling excludes these live sizing checks and is never an executable quantity.

For options in general, one lot's buy cost is **current ask premium per unit × permitted lot size + applicable entry charges**, before exit/expiry obligations. No live premium or lot number is supplied here. Use the latest contract file linked from [NSE Nifty 50 F&O lot specifications](https://www.nseindia.com/products-services/equity-derivatives-nifty50) or [NSE individual-security F&O specifications](https://www.nseindia.com/products-services/equity-derivatives-individual-securities), not a remembered lot size. Stock options can introduce physical-delivery obligations at expiry distinct from upfront premium. [Upstox's F&O guide](https://upstox.com/futures-and-options-trading/) distinguishes buyers' upfront premium from futures/option-writer margin and requires F&O activation; consult its [charges schedule](https://upstox.com/brokerage-charges/) for brokerage, taxes and exchange charges. ₹2,000 is not a universal minimum or eligibility test. Affordability alone is not a trading reason; this is not an options recommendation.

## Server-only configuration

The server loads `.env` and then `.env.broker` without overriding injected deployment settings. Use the ignored private files only in your own checkout, or protected server-side secrets in an approved deployment. Never paste credentials into chat, Git, logs, tests, CSVs, screenshots or `VITE_*` variables.

Market/context settings in [`.env.example`](../.env.example):

```env
LENS_OWNER_EMAIL=
UPSTOX_ANALYTICS_TOKEN=
STOCKINSIGHTS_API_KEY=
LENS_DISCLOSURES_ALLOWED=
LIVE_FILING_GUARD_ALLOWED=false
```

Separate broker settings in [`.env.broker.example`](../.env.broker.example):

```env
BROKER_ACCESS_TOKEN=
BROKER_ACCOUNT_ID=
BROKER_REGISTERED_EGRESS_IP=
BROKER_ALGO_NAME=
BROKER_LIVE_ACCEPTANCE_REFERENCE=
LIVE_DATA_USE_APPROVED=false
LIVE_AGENT_PERSISTENT_HOST=false
LIVE_TRADING_ENABLED=false
```

The Analytics Token is read-only market access, not a trading token. The broker token must be different and is never a feed fallback. Use only the broker's official owner login/2FA process independently; the app does not request passwords/OTPs, onboard accounts, mark the account as algo-approved or bypass authorization.

`BROKER_LIVE_ACCEPTANCE_REFERENCE` is an opaque internal reference to independently obtained confirmation, not a credential or application to the broker. The code's `brokerAccepted` value checks configuration shape, a static-IP value and that reference. **It does not establish actual broker/exchange acceptance or eligibility.** `LIVE_AGENT_PERSISTENT_HOST=true` is likewise a declaration, not verification of host uptime or egress. The registered-IP API comparison cannot establish this deployment's actual outbound IP. Do not enable flags just to clear the UI.

No `BROKER_API_BASE_URL`, `BROKER_ORDER_BASE_URL` or environment activation phrase is used. The adapter uses fixed official hosts. Start's confirmation is a typed request literal, not a server secret.

## Owner UI workflow

1. Sign in through Manus as the configured private owner. Match `LENS_OWNER_EMAIL` after trim/case-folding; non-owner, signed-out and cron identities do not authorize private tools. No configured owner means locked controls.
2. Inspect readiness and market/filing evidence. Blank credentials mean configuration-required, not a demo account. UI badges are prerequisites, not a trade signal, actual egress verification or broker approval.
3. **Check broker account** performs read-only broker API calls and persists a local reconciliation/audit snapshot. It can be used with configured credentials while `LIVE_TRADING_ENABLED=false`; it neither starts a run nor submits/modifies/cancels an order. No such check has been performed as acceptance for this release. Account balances/counts and day P&L are **as reconciled**, not streaming balances or proof of performance.
4. Select one equity, fixed rule, positive limits and duration. **Guarded** is the default and needs configured/authorized issuer-filing use. **Market-only** deliberately omits the filing veto for a new run; it is never an automatic downgrade. Settings are locked during a run or uncertain operation.
5. Only after independent acceptance and every gate passes, type **`TRADE REAL MONEY`** and choose **Start real-money agent**. This consents to autonomous decisions within that run, not approval of each order. The server validates the expected control revision, current market book, fresh broker snapshot, account isolation and instrument metadata before acknowledging Start. A Start receipt is not a broker order acknowledgment or a fill.
6. Monitor current server receipts, decisions and broker order records. The UI polls status about every three seconds and withholds action readiness/account receipts after an eight-second receipt age or owner/access mismatch. Cached state cannot authorize Start. A missing receipt never proves stopped.
7. Use **Halt automation** without typing a phrase. Verify the fresh server receipt reports stopped/app-local halt. Halt remains an emergency attempt even if status is stale; a failed/uncertain request must not be described as confirmed.
8. For a displayed eligible broker order, **Review cancel** asks for **`CANCEL BROKER ORDER`**. A broker cancellation request can race with all or partial fills; acknowledgment is not terminal cancellation. The UI conservatively withholds cancellation for statuses it does not present as cancellable. If unavailable, use the official broker app rather than assuming the order is safe.

**The frontend intentionally does not offer quantity reduction.** The API supports a narrowly gated reduction at the unchanged price; do not claim a reduction button or a general order editor. A sell-to-reduce confirmed inventory is an exit attempt, distinct from reducing a working order's requested quantity.

## Actual procedures

All private calls use the current owner session under `/api/trpc`; mutations also require same-origin JSON and `X-NSE-Lens-Control: 1`. Responses are `private, no-store` and vary on Cookie/Authorization.

| Procedure            | Contract                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lens.liveStatus`    | Passive local configuration/control/account/order snapshot; no broker refresh.                                                                                                                                                                                                                                                                                                          |
| `lens.liveReconcile` | Read broker account evidence and update local reconciliation/audit; no broker mutation.                                                                                                                                                                                                                                                                                                 |
| `lens.liveStart`     | Strict `{symbol,strategy,inputMode,maxOrderRupees,dailyLossRupees,durationMinutes,expectedRevision,confirmation:"TRADE REAL MONEY"}`; authorize one bounded run.                                                                                                                                                                                                                        |
| `lens.liveHalt`      | Stop this app's automation and fence subsequent dispatches; no broker-wide kill-switch change or liquidation.                                                                                                                                                                                                                                                                           |
| `lens.liveCancel`    | Strict `{clientOrderId,confirmation:"CANCEL BROKER ORDER"}` for an exactly verified tracked working order with no unresolved action; available after local Halt only inside weekday 09:15–15:10 IST with fresh reconciliation and write gates. A foreign open order or broker kill switch blocks place/reduce, not this verified bot-order cancellation. Use official Upstox otherwise. |
| `lens.liveModify`    | API-only strict `{clientOrderId,quantity,confirmation:"REDUCE BROKER ORDER"}`; active owned run, fresh working order, quantity strictly above confirmed fills and below existing total, same limit price only.                                                                                                                                                                          |

There is no `liveArm`, `liveDisarm`, `liveKillSwitch`, `liveOrder` manual-ticket or separate `liveOrders` endpoint in the current router. Orders are projected through `liveStatus`. The owner-only paper session and shadow procedures are separate from these real-money controls; neither has a manual ticket or a broker path. See [Build and run](BUILD-AND-RUN.md#current-api).

## Broker contract and reconciliation

The official-source review dated 2 December 2026 supports the following adapter mapping; documentation is not a successful authenticated observation.

| Operation              | Fixed official route / handling                                                                                                                                                                                                                                                                           |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Place                  | `POST https://api-hft.upstox.com/v3/order/place`; `D`, `LIMIT`, `DAY`, `slice:false`, `is_amo:false`, trigger/disclosed quantity zero; exactly one `order_ids` receipt required. [V3 placement](https://upstox.com/developer/api-documentation/v3/place-order/).                                          |
| Reduce quantity        | `PUT https://api-hft.upstox.com/v3/order/modify`; `order_id`, reduced total quantity, unchanged price, `LIMIT`, `DAY`, trigger zero; optional disclosed quantity omitted. [V3 modification](https://upstox.com/developer/api-documentation/v3/modify-order/).                                             |
| Cancel                 | `DELETE https://api-hft.upstox.com/v3/order/cancel?order_id=...`; query parameter, not JSON body. [V3 cancellation](https://upstox.com/developer/api-documentation/v3/cancel-order/).                                                                                                                     |
| Account identity       | `GET /v2/user/profile`: expected `user_id`, active individual UPSTOX account with NSE, delivery and LIMIT permissions; confirmed POA/DDPI for unattended delivery debit. [Profile](https://upstox.com/developer/api-documentation/get-profile/).                                                          |
| Cash                   | `GET /v3/user/get-funds-and-margin`, `Api-Version: 3.0`; `available_to_trade.cash_available_to_trade.total`, not pledged collateral or unavailable unsettled buckets. [V3 funds](https://upstox.com/developer/api-documentation/get-funds-and-margin-v3/).                                                |
| Orders and trades      | `GET /v2/order/retrieve-all` and `/v2/order/trades/get-trades-for-day`; today's order lifecycle and trade receipts, joined by broker order ID. [Order book](https://upstox.com/developer/api-documentation/get-order-book/), [trades](https://upstox.com/developer/api-documentation/get-trade-history/). |
| Positions and holdings | `/v2/portfolio/short-term-positions` and `/v2/portfolio/long-term-holdings`; signed day position totals, ISIN, settled/T+1/pledged quantities. [Positions](https://upstox.com/developer/api-documentation/get-positions/), [holdings](https://upstox.com/developer/api-documentation/get-holdings/).      |
| Safety reads           | `/v2/user/kill-switch` and `/v2/user/ip`; NSE_EQ block and registered primary/secondary IP, read-only. [Kill switch](https://upstox.com/developer/api-documentation/get-kill-switch/), [static IPs](https://upstox.com/developer/api-documentation/get-app-static-ips/).                                  |
| Instrument             | `/v2/instruments/search`; exact NSE_EQ BOD key/ISIN, normal EQ lot size one, current tick and freeze quantity. [Instrument search](https://upstox.com/developer/api-documentation/instrument-search/). Tick-unit interpretation needs independent owner acceptance.                                       |

Reads use `https://api.upstox.com`; order mutations use the HFT host above. There is no arbitrary host/proxy override. V3 mutations follow the [V2 execution deprecation notice](https://upstox.com/developer/api-documentation/announcements/deprecation-notice-v2/); V2 read APIs listed above are not equivalent to deprecated V2 order writes. `is_amo` may be broker-inferred, so the app's own session/cutoff gates remain necessary. Funds have a documented 00:00–05:30 IST maintenance period.

Reconciliation rejects missing/duplicate/ambiguous IDs/tags, changed order terms, lifecycle regression, unsupported statuses, unknown/foreign working orders, incompatible fill receipts and inventory discrepancies. It checks same-day broker day buys/sells against confirmed bot receipts and does not adopt unmanaged positions. Holdings in any allowlisted equity, including BSE aliases, T+1 and collateral/pledged inventory, block the same-day pilot. A foreign selected-ISIN trade blocks it. An account fingerprint binds the local ledger; token/account changes do not transfer permission or clear old uncertainty.

All app broker mutations, including explicit cancellation, require weekday 09:15–15:10 IST and a broker snapshot younger than five seconds from request start through the final dispatch fence, with ordered receipt clocks. Live decisions additionally need a genuine post-arm two-sided book/trade with clocks younger than five seconds, exact paise/tick price, positive displayed sizes and spread at most 35 bps. Entry uses the current ask; exit uses the current bid, each capped at 10% of the displayed top-side quantity, user notional and freeze quantity. A conservative rounded ₹100 plus 1% notional reserve per side informs cash/loss checks; it is **not a broker tariff, booked fee or invented fill price**. Buy sizing also needs remaining daily loss budget sufficient for the modeled 2% exit reference plus two per-side reserves. Gaps, charges or an unfilled exit can lose more; this is a sizing interlock, not a guaranteed maximum loss.

A strategy signal must bind the current qualified feature close, a completed minute entirely after Start, and eligible confirmation/trade clocks. Guarded entries need a structurally complete filing snapshot younger than 90 seconds; a matching issuer filing observed in the last 30-minute publication-age window vetoes entry. Missing/unlicensed/stale/incomplete context blocks, not downgrades. Filings never create a directional signal or authorize an exit. See [source guide](LIVE-DATA-SOURCING.md#company-filings--optional-guard-not-a-live-news-wire).

## Acknowledgments, fills and exit attempts

A durable local intent is recorded before at most one network dispatch, with a revision/owner/configuration/time fence under the owner row lock. The app's client tag helps match uncertain orders; **Upstox does not promise idempotency for that tag**. Local uniqueness is not end-to-end exactly-once delivery. A timeout or database commit failure after dispatch can still leave a real order at Upstox. Do not resend.

A V3 order ID or HTTP success is a **broker request acknowledgment, not a fill or independent exchange acknowledgment**. Confirm fills from compatible broker trade IDs, quantities/prices and current order/position records. Requested quantity, confirmed filled quantity, average fill price, working remainder and terminal state remain distinct. `modified`, `not cancelled`, `not modified`, pending and unknown are not automatically terminal; refusal/ambiguity blocks. [Official status appendix](https://upstox.com/developer/api-documentation/appendix/order-status/).

An acknowledged action/change that remains unconfirmed by the order book for 20 seconds can halt automation; its pending intent is retained. The timeout is not cancellation, a fill, discharge or permission to resend.

When safely actionable, the worker may attempt to cancel a tracked working remainder after 30 seconds or in the last five minutes; it does not replace it or retry a buy. Observed −2% loss / +4% target versus receipt-based entry, a marked daily loss lock, a qualified rule exit or the last five minutes can prompt a **limit sell attempt** of confirmed bot inventory. Neither threshold is a resting stop or guaranteed take-profit. Missing book, outages, partial fills, gaps, auctions, caps, DDPI/POA restrictions, broker refusal or deadline can prevent timely exit. Exposure can outlive the run.

**Halt does not cancel open orders, reverse fills, liquidate inventory, recall an in-flight request or operate the broker-wide kill switch.** It fences not-yet-dispatched app work and persists the app-local halt. A request dispatched before Halt can still reach the broker. Expiry/restart is also not liquidation.

## Recovery: do not resend or clear uncertainty

If Start is uncertain, the agent may have started: Start is locked; attempt Halt and verify a current stopped receipt. If Halt is uncertain, automation may still be running: retry Halt where available and use direct broker control. If cancellation is uncertain, fills may exist; do not treat acknowledgment, timeout or a disappearance from the UI as cancellation.

Use the [official Upstox app](https://pro.upstox.com/) to inspect orders, trades, positions, holdings and funds, cancel eligible orders or manage real positions independently. Verify every broker outcome. When safe, use the read-only app reconciliation; it does not clear an unexplained lifecycle merely because the broker returned no row. Preserve IDs, timestamps and audit privately. Do not create replacement orders, switch accounts, reset the database or expose an operator “clear uncertainty” override.

[Order history](https://upstox.com/developer/api-documentation/get-order-history/) and the daily books are same-day evidence; a missing row cannot prove no order or discharge an unresolved prior-day obligation. The ledger also blocks an unattended run when prior-day confirmed bot fills do not net to zero in stored records, even if today's book is empty. Use official contract notes, historical brokerage records and broker support for unresolved earlier dates. The app cannot resume/manage overnight inventory or adopt it as fresh inventory. If official records show direct/manual cleanup absent from the bot journal, keep automation off pending reviewed recovery, not database reset/deletion. Resume only after authoritative resolution and a newly accepted, current configuration/run.

## Broker and regulatory acceptance

The [Upstox algo announcement](https://upstox.com/developer/api-documentation/announcements/algo-trading-circular/) describes registered static egress for order mutations, including cancel, effective 1 April 2026; IP changes invalidate tokens. Its broad Algo Name guidance and the current V3 placement guidance differ in emphasis: obtain broker confirmation whether this strategy needs `X-Algo-Name`, and use the exact confirmed name when applicable. Low request frequency is not exemption from account marking or regulatory classification. [Rate limits](https://upstox.com/developer/api-documentation/rate-limiting/) document shared regular order mutation limits of 10/s, 500/min and 2,000/30min; this bounded implementation is not a throughput entitlement.

The [NSE clarification of 20 November 2026](https://nsearchives.nseindia.com/content/circulars/INSP77559.pdf) immediately narrows the self-hosted/static-IP retail route to investors developing their own algos using programming knowledge and requires the broker undertaking. Read it alongside the [NSE framework](https://nsearchives.nseindia.com/content/circulars/INVG67858.pdf) and [SEBI framework](https://www.sebi.gov.in/sebi_data/attachdocs/feb-2025/1738665456458.pdf). An AI-authored open-source bot or its user is **not presumed eligible**. No provider workaround, bypass or misclassification is recommended. Without broker confirmation for this account, strategy and route, keep disabled or pursue a broker-approved alternative.

Also obtain permission for analytic data in real-order/non-display decisions, private preview display, metadata/audit retention and any issuer-filing guard. [Upstox usage policy](https://upstox.com/developer/api-documentation/api-usage-policy/) private analysis/paper allowances do not automatically clear this use. MIT source licensing grants none of these rights. Tax, contract-note charges, delivery authorization and account-specific restrictions remain independent obligations; this document is not legal advice.

## Acceptance still pending

Independent owner/broker review must establish route eligibility/undertaking and account marking, actual registered fixed egress, exact Algo Name if required, persistent private host operations, data rights, instrument/tick/volume units, delivery debit authority and current broker contracts. Review durable journaling/fencing and failure recovery using isolated fixtures and non-submitting contract tests before any separately authorized real-money run.

The [Upstox sandbox](https://upstox.com/developer/api-documentation/sandbox/) has phased V3 mutation support; a sandbox result is not live account entitlement, actual static egress, full portfolio behavior or exchange acceptance. No external sandbox/account was used for this documentation. Paper and Shadow are separate research tools, not a fallback for failed live evidence or broker acceptance. Genuine acknowledged orders/fills, partial-fill/cancel races, adverse conditions, charges, uptime and operational latency remain unverified until separately and explicitly accepted. Profit and loss prevention are never guaranteed.
