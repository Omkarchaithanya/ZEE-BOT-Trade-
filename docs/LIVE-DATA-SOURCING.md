# ZEE-BOT Trade / NSE Lens — live-data sourcing and activation

This public repository is named **ZEE-BOT Trade**. The sidebar is branded **ZEE-BOT**, with subtitle **NSE cash · evidence before action**; retained internal feature names use NSE Lens. The default owner workspace is Paper Desk at `/` or `/paper`; the separate Live Agent at `/agent` is secondary/off. Public shells show no quotes, positions or P&L.

**Source research: 1 December 2026, with official broker/regulatory notes verified on 2 December.** The current workspaces include owner-only hypothetical Paper and Shadow desks. The existing live subsystem remains disabled, broker acceptance is not established, and Sandbox/Preview is not an accepted production host. The read-only Upstox and optional StockInsights adapters still require owner-feed acceptance. Analytics and trading credentials stay separate and blank. Prior credential-free source reads below are dated observations, not active integrations, execution or performance results.

## Operating boundary

- Keep source adapters read-only and authorized, separate from broker writes. Keep credentials server-side and private; never expose data through public previews, shared APIs or additional viewers without the necessary rights. Private analysis/paper allowances do not automatically authorize non-display real-order decisions, AI use, retention or redistribution.
- **No historical, demo, fabricated or silently substituted fallback.** Historical endpoint documentation is not a fallback authorization. If authentication, entitlement, connectivity, instrument identity or freshness fails, display unavailable/stale and withhold affected live decisions. Do not replace consolidated data with single-venue data, or live with delayed data.
- Distinguish source research, a successful one-off source observation, and an integrated, monitored app feed. Only the last can support an app “live” indicator, after validation. A heartbeat or recent response envelope does not make every quote fresh.

**Separate hypothetical workspaces.** Paper Desk at `/` or `/paper` requires qualified current market observations; there is no historical fallback. [Shadow Desk](SHADOW-DESK.md) requires separate permission to retain and replay sampled data. Historical replay cannot certify feed completeness, broker latency, fills or performance, and cannot feed Paper Desk or the separate broker controls at `/agent`. Paper Pause/Halt retains virtual inventory and has no liquidation or broker-order path.

**Phase 6 is deferred under the owner's stop instruction.** The Backtest Lab's accepted one-equity CSV with exact header `timestamp,open,high,low,close,volume` lacks synchronized Nifty/VIX, two-sided book and evidence clocks/epochs needed for exact v2 features. Layout and file hash are not provenance or authorization. No selector is trained/delivered/staged and no performance claim is made. Future work needs qualified authorized synchronized point-in-time data and a sealed chronological walk-forward evaluation; a missing source is not permission to manufacture one. See [research limitations](BUILD-AND-RUN.md#retained-historical-research).

## Source options and activation gates

### NSE cash equities — Upstox private-use route

**Documentation-verified; no authenticated quote or stream observed.** Upstox explicitly permits the account holder’s own analysis, storage and virtual-capital paper trading through its APIs without a separate exchange data licence for that private use. It prohibits displaying the data to other app users; a shared paper platform is not covered. [1–3]

Those documented allowances are not confirmation that the Analytics entitlement permits real-order entry/exit decisions in this deployment. Obtain explicit permission for the intended non-display use before setting `LIVE_DATA_USE_APPROVED=true`; a flag records an independently resolved obligation, not a rights grant.

Read-only activation requires an eligible Upstox account and an owner-generated **Analytics Token**: documented as free, read-only, one active token per account and valid for one year, without a static-IP requirement for market-data access. Keep it secret and in the source adapter only. Separate trading credentials and registered egress requirements apply to broker mutations. Resolve ordinary cash equities using `segment=NSE_EQ`, `instrument_type=EQ` and stable `instrument_key` values such as `NSE_EQ|<ISIN>`, not reusable exchange tokens. Use the current official instrument master. [2,4]

The documented V3 route is `GET /feed/market-data-feed/authorize` followed by the returned single-use WebSocket authorization URI. Subscribe in `full` mode for LTPC, five-level depth and OHLC; LTPC alone is insufficient. For cash equities, fields live under `feeds[instrument_key].fullFeed.marketFF`. Select `marketOHLC.ohlc[]` by `interval == "I1"`; its `vol` is distinct from last-trade quantity `ltpc.ltq` and cumulative daily volume `vtt`. Never sum repeated updates to the same candle. [5–7]

**Before using feed-dependent decisions:** observe an authorized NSE_EQ stream and cross-check quotes with V3 REST; validate symbol coverage, market state, per-instrument freshness and reconnect behavior. I1 cadence, forming/final status, corrections, missing/no-trade minutes and cash-equity volume units remain unverified with the owner's account. Missing volume always stays unknown rather than zero; the v2 paper volume gate abstains when the input cannot be verified. `ltpc.ltt` is last-trade time, OHLC `ts` is candle time, and root `currentTs` is envelope time—not a verified exchange-origin timestamp or latency guarantee. [5–8]

**Actual chart and decision boundaries.** `/market` retains broker I1 observations and can display closed 1m/5m/15m OHLC. Session shows all retained closed 1m observations, not complete coverage. Feed/chart cash windows are weekday 09:15–15:15 IST (indices to 15:30), with same-day broker phase required; live agent mutations use the narrower 09:15–15:10 window and Start before 15:00. Feed clocks must be ordered and younger than 15 seconds; live market/account checks tighten to five seconds. Completed-minute inference uses the first qualifying post-snapshot observation entirely within the current stream epoch. Paper v2's closed 5m context uses only such minutes. Missing/reconnect-spanning minutes cannot be filled from retained history. See [Build and run](BUILD-AND-RUN.md#chart-intervals-and-completed-minute-rules).

**Paper cockpit uses server evidence, not a new feed.** Closed 1m/5m/15m/Session views do not change completed-1m/closed-5m decision intervals. EMA 9/21 and prior-20 high/prior-10 low overlays are server-computed; chart marks and note captions require the matching visible completed candle. Marks come only from saved hypothetical fills; fee-adjusted equity is sampled only at saved fills. Missing, stale, closed or unsigned data stays blank. Follow [Preview → owner sign-in → Paper Desk → Session settings](BUILD-AND-RUN.md#paper-desk-and-shadow-desk) for guarded/explicit market-only policy and paper Start.

**Optional outbound Paper Analyst stays off.** Its market-evidence projection excludes owner/account data, raw packets, credentials, user messages and filing content, but still contains market-derived fields. Confirm rights for those fields, AI processing and retention (including the provider's actual terms) before any owner opt-in. The default-off `LENS_PAPER_ANALYST_ALLOWED` gate does not establish entitlement, does not set any live-data-use gate and is not necessary for deterministic v2 paper; unavailable at Start retains that deterministic fallback. Restricted Phase 5 uses one cached temperature-zero, tool-free strict five-key proposal before the five-second deadline, with a validated one/two-sentence note of at most 400 characters bound to named present packet fields/citations only, no prices or forecasts. The previous synthetic protocol smoke is not acceptance of this revised contract; no real-evidence run or signed-in acceptance is asserted. See [Paper Analyst scope](BUILD-AND-RUN.md#optional-propose-only-paper-analyst).

**Future-market notes below are retained December 1 research, not enabled feeds or current pricing/plan guarantees.** U.S. equities, crypto, gold, editorial sentiment and on-chain integration/execution are staged out of scope. They do not indicate that the existing NSE market/research desks are broken or authorize a fallback. Confirm current plans, terms, units and contracts before any future integration.

### U.S. equities/ETFs — Alpaca SIP candidate

**Documentation-only; no account entitlement or authenticated delivery tested.** Algo Trader Plus was listed at **$99/month** for consolidated SIP coverage. Free IEX is real-time but single-venue, not consolidated NBBO; `delayed_sip` is delayed and is not a fallback here. Default terms support personal/noncommercial use conditionally; confirm classification, applicable exchange agreements and explicit permission before any sharing. A paid plan alone does not authorize redistribution. [9–12]

After rights and entitlement confirmation, select `feed=sip` explicitly for `GET https://data.alpaca.markets/v2/stocks/quotes/latest` and use `wss://stream.data.alpaca.markets/v2/sip` for quotes/minute bars. Quotes provide one bid/ask, not Level-2 depth; a zero side means no active quote, not a tradable zero price. Subscribe to `updatedBars` as well as bars to handle revisions. Resolve the official size-unit conflict—current REST says shares, streaming documentation says round lots—before size-dependent paper simulation; do not blindly multiply by 100. [9–11]

### Crypto — Kraken BTC/USD candidate

**One public REST observation passed; app integration and streaming are unverified.** `GET https://api.kraken.com/0/public/Trades?pair=XBTUSD&count=1` returned HTTP 200 with a trade timestamp, size, ID and cursor. At receipt `2026-12-01T13:30:12.338528Z`, its provider trade timestamp was about 1.235 seconds old. This is a single freshness observation, not a latency SLA or continuing availability claim. No prices are reproduced here. [13]

The documented streaming candidate is `wss://ws.kraken.com/v2`, channel `trade`, symbol `BTC/USD`. Preserve per-trade timestamp and book-scoped `trade_id`, deduplicate and investigate reconnect discontinuities; do not infer contiguous REST IDs. Trades alone supply neither bid/ask nor executable depth, and Kraken BTC/USD is not consolidated crypto or INR pricing. **Obtain clarification of app-use permission before integration:** API guidance and broad Global Terms automation/third-party-app restrictions do not conclusively clear this deployment. Coinbase is not preferred because its current data terms add material AI/derived-use restrictions. [14–16]

### Gold — instrument and rights must be chosen first

**Configuration-required; no live entitlement or quote observed.** Choose one actual product rather than an interchangeable “Gold” ticker:

- **COMEX GC or MGC futures:** separate dated contracts/books, respectively 100 or 10 troy ounces, quoted in USD/oz. CME’s entitled WebSocket offers one-deep top-of-book conflated to at most one update per instrument per 500 ms, not full tick depth. Confirm display and non-display rights, including calculations and paper use. [17–20]
- **MCX:** choose the exact gold-family product and expiry. GOLD’s verified August-2026-onwards specification uses a 1 kg trading unit and INR per 10 g quotation; do not apply it automatically to the separately published February-2027-onwards regime, whose amended text was not verified. MCX provides licensed Level-1/Level-2 feeds, but no public wire endpoint/schema was established. [21–22]
- **OTC XAU/USD:** OANDA v20 is an account/provider-specific quote, not an exchange last trade. Confirm legal-entity eligibility, actual account exposure of `XAU_USD` and permitted standalone-app use. Its pricing stream is chunked HTTP, not WebSocket, with at most four prices/second/instrument. Practice access is not verified production/live access. [23–24]

For futures, preserve contract/security ID, expiry, quote unit, multiplier, tick size, session timezone and an explicit pre-tender/pre-expiry paper roll policy. Continuous charts are derived series, not contracts. Never silently roll an open position or use GC/MGC, MCX, ETFs or OTC quotes as substitutes for one another. Use venue calendars and DST where applicable; do not assume 24/7 gold trading.

### Company filings — optional guard, not a live news wire

**Implementation and fixture tests only; entitlement and measured latency unverified.** [StockInsights’ Announcements Tagged Feed](https://docs.stockinsights.ai/api-reference/india_endpoints/announcements-tagged-feed) specifies Bearer authentication with `GET https://stockinsights-ai-main-95a26a0.zuplo.app/api/in/v0/documents/announcement`, exact `Exchange:Ticker` filters, `from_date`/`to_date` at date granularity, and `page`/`limit` up to 50. It documents a provider ID, NSE/BSE ticker mappings, a publication date-time labeled UTC, and an optional original exchange document link. Its marketing calls this a real-time feed; this implementation uses REST polling, not a push subscription. The docs do not establish end-to-end arrival delay, publication/acceptance semantics across publishers, date-filter timezone, complete source coverage, or a publisher heartbeat. [40]

The app uses the eight exact NSE mappings and one bounded page. It does not load the attached documents, send them to AI, or ingest the provider’s AI categories, summaries and sentiment. The UI shows source-linked metadata for validated rows and keeps publication, API response, first observation and observed revision time distinct. A BSE document link can be allowed when the response explicitly identifies the same issuer’s NSE symbol; it is not proof the filing originated on NSE. Empty means no items returned under those query parameters, not “no news.” A malformed, partial, timed-out or denied response does not stand in for complete coverage; there is no fallback. A structurally complete response younger than 90 seconds may clear a required source check; an observed matching issuer filing in the last 30 minutes of reported publication vetoes **new live buys in the selected guarded run**. Neither missing nor recent filings control sells. No filing creates a directional signal. A common publication appearing late can only be considered after observation; it cannot rewrite an earlier decision. Guarded Start needs configured/authorized filing use; missing rights cannot silently downgrade it to Market-only.

**Before setting credentials:** obtain an entitled India API plan and confirm private preview display, non-display **real-order entry-gate use**, retention of receipt metadata, actual quota and permitted response cadence. `STOCKINSIGHTS_API_KEY` and `LENS_DISCLOSURES_ALLOWED` stay blank; the latter may be `true` only after its scope is confirmed. `LIVE_FILING_GUARD_ALLOWED=false` is a separate real-order permission gate. StockInsights’ [Terms](https://www.stockinsights.ai/terms) allow separate API/data/third-party terms and do not warrant timely/complete data. Its [Pricing FAQ](https://www.stockinsights.ai/pricing) distinguishes Developer internal tools/prototypes from Business commercial/customer-facing/redistribution use. The December 1 research recorded an advertised seven-day/100-call trial, not an acquired/current entitlement. Reads are capped at one/minute/runtime with longer rate-limit/Retry-After waits; a bounded 10–60-minute run and separate owner checks still require an adequate authorized quota. No account, plan, trial or credential was created or tested. [41–42]

### Editorial news, other disclosures and sentiment — not connected

Official NSE/BSE announcement RSS and SEC submissions metadata can supply attributed issuer-event context. NSE extraction returned a stale November 28 snapshot during December 1 research and direct access timed out; BSE extraction worked but direct GET returned 403. SEC submissions JSON was actually retrieved and is the strongest verified U.S. read-only candidate. None establishes an integrated app feed or historical first-seen record. [25–28]

Use issuer/security mapping, deduplication, source links and revision-aware metadata. For SEC, align `filings.recent` arrays by index, declare an identifying contact User-Agent, and stay below the aggregate 10 requests/second limit. Do not bypass exchange access denials or assume public access permits full-text archiving/redistribution. [27–29]

TrueData advertises structured corporate-announcement REST/WebSocket and a **separate** ticker-tagged editorial product. Its announcement example lacks a timezone offset; wire entitlement, actual delay and exchange/data-use terms need confirmation. Global Datafeeds advertises company and sector news, market news and webhooks; API rights and delivery semantics were not verified. Marketaux documents time filters and typed entity identifiers through an API with query-string credentials. Exact NSE identity, fresher-than-delayed coverage and permitted private display were not established. None is a runtime fallback. [43–45]

**Sentiment remains unavailable/null.** Disclosures are not independent editorial sentiment, market reaction or return forecasts; missing sentiment is not neutral. No credential-free, licensed editorial sentiment source covering both Indian and U.S. equities was established. LSEG is a separately licensed candidate, not acquired coverage. Any future model-derived disclosure sentiment must be explicitly labelled and retain entity, input version, model/version and computation time. [29–30]

### Macro releases — RBI and Fed context on request

**Implemented for RBI press releases and Fed monetary-policy notices.** The private `lens.macroContext` query invokes `server/lens/macro.ts` only when the owner requests it. The server uses two fixed HTTPS RSS endpoints [32] [39], refuses redirects, bounds the body to 512 KiB and each read to eight seconds, and validates plain headline metadata and official HTTPS links. No full text is returned. In a prior one-off source smoke, both adapters returned eight entries. RBI’s publisher dates had no offset and stayed raw; the Fed feed’s dates had explicit zones and normalized. That check was not repeated for this upgrade and did not verify authenticated Preview access or continuing coverage.

The view shows source status, attempted/fetched time, raw and optionally normalized publication date, and bounded in-memory item and revision first-seen clocks. These reset on eviction/restart and do not reconstruct publication history. It reuses a successful provider read for up to five minutes. An unsuccessful refresh withholds the old set and uses on-demand backoff. An older existing item is not labeled new. There is no automatic poll, numerical macro/consensus series, dissemination SLA or trading dependency. RBI's general press-release list and the Fed's monetary-policy list are not comprehensive economic-release calendars. [31] [32] [39]

**Candidates only:** the BEA news release RSS also passed a direct credential-free GET and parsing in research; no BEA adapter is enabled. Personal Income and Outlays is a release family, not a PCE inflation value. Retain vintage and correction timestamps before using data in research. BLS CPI/Employment Situation RSS and calendar returned 403 here; MoSPI IIP exposed a documentation shell, not a verified working endpoint. [33] [34] [35]

### On-chain — Bitcoin context candidate; Ethereum documentation-only

Blockstream Esplora public GETs returned a Bitcoin tip, block metadata, best-chain status and header. A local double-SHA256 header check reproduced the block hash and met its declared target. This verifies response/header consistency only—not required network difficulty, cumulative chainwork, all transactions or an independently validated best tip. Recheck provider terms/quotas before sustained use. [36]

Use network plus block hash as identity. Recheck canonical membership before deriving `confirmation_depth = tip_height - block_height + 1`; expose successor count separately. Bitcoin has probabilistic confirmations, **not protocol-finalized blocks**; six confirmations is not deterministic finality. Ethereum `latest`, `safe` and `finalized` RPC tags are documented, but no authorized zero-cost Ethereum endpoint was tested. Keep Ethereum unavailable until access is authorized and validated. On-chain data is crypto network context, never NSE pricing, causal sentiment or an execution signal. [37–38]

## Time, freshness and activation checklist

Keep these meanings separate in every adapter and UI:

| Time                   | Meaning and handling                                                                                                                                                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Publication/acceptance | When the publisher or exchange labels a release/filing; retain original, correction, receipt and dissemination times separately where supplied. It is not necessarily event occurrence or first public availability.                      |
| Feed event             | Trade/quote time, candle start or block-header time. Do not replace it with envelope time, heartbeat time, HTTP Date or request acknowledgement. A finalized Ethereum block’s timestamp is production time, not finality-attainment time. |
| App receipt/fetch      | Application-owned `received_at`/`fetched_at`, measured on a synchronized clock; not an upstream field.                                                                                                                                    |
| First seen             | Application-owned first observation of that specific version. Never reconstruct it from publication time, a scheduled release, block time or today’s feed snapshot.                                                                       |

Unknown timestamps/units stay null, with raw strings and timezone assumptions retained. Initial older release items are backfilled context, not newly released events and not a market-data fallback. Preserve permitted changed versions and content hashes; never inject a later revision into an earlier decision, live or historical.

**Activation sequence:** (1) confirm private-use rights, account classification, exact instrument and entitlement; (2) configure secrets only on the server and allowlist read methods; (3) observe the actual app adapter during applicable sessions, including reconnects, missing data, permission errors and revisions; (4) verify event-time freshness and units, and expose source, venue, environment, delay/conflation, entitlement, last event/receipt and status; (5) enable only the validated subset and link its implementation evidence here. Use distinct statuses such as configuration-required, permission-required, unavailable, stale and market-closed. A closed market is not a connectivity failure. No step here authorizes purchases, orders or real execution.

The read-only Analytics Token and broker trading credential are separate server-side capabilities in `.env` and `.env.broker` / protected secrets. Analytics does not grant order rights; broker credentials are never a data fallback. The disabled-by-default worker has account reconciliation, durable intents, app-local Halt and typed `TRADE REAL MONEY` run consent; see [Live execution](LIVE-EXECUTION.md). **Check broker account** is read-only at the broker even when routing is disabled; it updates only local reconciliation/audit. No broker check or order is acceptance evidence for this release. Halt does not cancel/recall broker orders, reverse fills or liquidate inventory. API-only modification reduces quantity at the same price; the frontend intentionally omits reduction controls.

### Real-order rights and broker/regulatory uncertainties

Official notes verified on 2 December 2026 cite [Upstox's algo circular announcement](https://upstox.com/developer/api-documentation/announcements/algo-trading-circular/): registered static egress applies to order mutations including cancel from 1 April 2026; changing IP invalidates tokens. Comparing a configured address to [registered broker IPs](https://upstox.com/developer/api-documentation/get-app-static-ips/) does not verify actual host egress. The announcement's broad Algo Name language and [V3 placement](https://upstox.com/developer/api-documentation/v3/place-order/) guidance need account/strategy-specific broker confirmation; configure the exact name only when applicable. Low rate limits do not waive marking/classification.

The [NSE clarification, 20 November 2026](https://nsearchives.nseindia.com/content/circulars/INSP77559.pdf) immediately limits the self-host/static-IP retail route to investors developing their own algos using programming knowledge and requires a broker undertaking. Read the [NSE framework](https://nsearchives.nseindia.com/content/circulars/INVG67858.pdf) and [SEBI framework](https://www.sebi.gov.in/sebi_data/attachdocs/feb-2025/1738665456458.pdf). Do not presume that an AI-authored bot/user qualifies; no provider workaround or change of classification to run this project is proposed. Keep disabled without broker confirmation for the actual account, strategy and deployment, or pursue a broker-approved route.

Private analysis/paper data allowances, API keys, MIT licensing and configuration acceptance references are not broker acceptance or permission for real-order non-display/AI/retention use. Confirm separate analytic-feed rights, issuer-disclosure licensing, broker marking/undertaking, exact egress/Algo Name, instrument tick units, DDPI/POA delivery debit and taxes/charges. No rights, compliance or production determination is made here. The [broker sandbox](https://upstox.com/developer/api-documentation/sandbox/) is phased test support, not live entitlement or fixed-egress verification. No account, token request, broker network call or order was made for this documentation.

## Adapter contract for future venues

`shared/lensSources.ts` separates venue identity and observation clocks from readiness. The following is the proposed read-only boundary, not active quote code. Do not change an upstream feed by mapping its price into an NSE `Quote`.

```ts
type VenueIdentity = MarketInstrumentIdentity; // venue + stable ID, units, currency, calendar, expiry
type StreamState =
  | "not-configured"
  | "permission-required"
  | "warming"
  | "live"
  | "closed"
  | "stale"
  | "disconnected";
type VenueSnapshot = {
  instrument: VenueIdentity;
  state: StreamState;
  transportEpoch: string;
  source: {
    venueCoverage: string;
    entitlementVerified: boolean;
    delayed: boolean;
  };
  trade: { price: string; size: string | null; clock: ObservationClock } | null;
  book:
    | {
        levels: readonly [price: string, size: string][];
        side: "bid" | "ask";
        clock: ObservationClock;
        sequence: string | null;
      }[]
    | null;
  validUntil: number | null;
};
interface ReadOnlyVenueFeed {
  snapshot(instrumentId: string, asOf: number): VenueSnapshot;
}
```

An adapter owns entitlement, event identity, exact decimal/tick conversion, trading calendar, book recovery, revisions and measured age. A book sequence or checksum gap clears that book independently; a fresh trade does not reconstruct it. Unknown clocks and size stay null. Require contiguous ready-state intervals and block delayed, stale or cross-venue substitutions. Publication and chain adapters use their own clock variants, never as tick/depth substitutes. A future market needs independently reviewed currency/contract-aware risk, accounting, broker contracts and acceptance before execution; these notes do not ship another simulator or broker route.

- **U.S. equities:** opt into a documented entitled SIP or distinctly labeled single-venue adapter. Treat top-of-book, size semantics, trade/quote clocks, halts, DST and early closes separately. Test revisions, permissions and loss of either side before enabling evidence. No IEX fallback for consolidated SIP.
- **Spot crypto:** start from one approved spot pair and legal venue. Preserve decimal sizes, maintenance state, trade IDs and a separately sequenced/checksummed book; halt inference until the book recovers from a gap. Do not combine BTC/USD, BTC/USDT and INR balances.
- **Gold:** select one exact dated MCX/COMEX contract, or a named OTC product and entitled quote source. Require current tick, multiplier, lot, expiry and session metadata. Quote-only first; never treat a continuous series or OTC midpoint as a dated contract price.
- **Context:** source-linked disclosures and chain observations remain independent of NSE price eligibility. Store permitted version identities and available-at times if a future evaluation needs point-in-time inputs. No sentiment variable before an authorized corpus, entity/label quality review and independent calibration.

## First-party references

The references below support the supplied findings as of the evidence date; they were not re-fetched while writing this guide.

1. [Upstox API Usage Policy — private use and redistribution limits](https://upstox.com/developer/api-documentation/api-usage-policy/)
2. [Upstox Analytics Token — read-only access](https://upstox.com/developer/api-documentation/analytics-token/)
3. [NSE Data Usage and Sharing Policy](https://www.nseindia.in/static/market-data/nse-data-policy)
4. [Upstox instruments and stable identifiers](https://upstox.com/developer/api-documentation/instruments/)
5. [Upstox V3 market-data WebSocket](https://upstox.com/developer/api-documentation/v3/get-market-data-feed/)
6. [Upstox authoritative V3 Protobuf schema](https://assets.upstox.com/feed/market-data-feed/v3/MarketDataFeed.proto)
7. [Upstox V3 feed authorization](https://upstox.com/developer/api-documentation/get-market-data-feed-authorize-v3/)
8. [Upstox V3 full REST market quote](https://upstox.com/developer/api-documentation/get-full-market-quote-v3/)
9. [Alpaca market-data plans and entitlements](https://docs.alpaca.markets/us/docs/about-market-data-api)
10. [Alpaca latest stock quote — fields and size units](https://docs.alpaca.markets/us/reference/stocklatestquotes-1)
11. [Alpaca real-time stock streams and revised bars](https://docs.alpaca.markets/us/docs/real-time-stock-pricing-data)
12. [Alpaca Terms and Conditions](https://files.alpaca.markets/disclosures/library/TermsAndConditions.pdf)
13. [Kraken recent-trades REST API](https://docs.kraken.com/api-reference/market-data/get-recent-trades)
14. [Kraken WebSocket v2 trade channel](https://docs.kraken.com/exchange/api-reference/spot-websocket-v2/trade)
15. [Kraken Global Terms](https://www.kraken.com/legal/global-terms)
16. [Coinbase Market Data Terms](https://www.coinbase.com/legal/market_data)
17. [CME COMEX Gold GC specifications](https://www.cmegroup.com/markets/metals/precious/gold/specs)
18. [CME Micro Gold MGC specifications](https://www.cmegroup.com/markets/metals/precious/e-micro-gold/specs)
19. [CME real-time futures/options API](https://www.cmegroup.com/market-data/real-time-futures-and-options-data-api.html)
20. [CME data-licensing and non-display FAQ](https://www.cmegroup.com/market-data/distributor/files/cme-group-data-licensing-policy-guidelines-and-non-display-licensing-faq.pdf)
21. [MCX gold products and dated contract specifications](https://www.mcxindia.com/products/bullion/gold)
22. [MCX licensed datafeed service](https://www.mcxindia.com/technology/datafeed)
23. [OANDA v20 eligibility and API introduction](https://developer.oanda.com/rest-live-v20/introduction/)
24. [OANDA account pricing and streaming endpoint](https://developer.oanda.com/rest-live-v20/pricing-ep/)
25. [NSE official RSS catalogue](https://www.nseindia.in/static/rss-feed)
26. [BSE official RSS catalogue](https://www.bseindia.com/rss-feed)
27. [SEC EDGAR submissions APIs](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)
28. [SEC developer access guidance and request limit](https://www.sec.gov/about/developer-resources)
29. [NSE copyright and reuse conditions](https://www.nseindia.in/nse-copyright)
30. [LSEG machine-readable news — licensed candidate](https://www.lseg.com/en/data-analytics/financial-news-service/machine-readable-news)
31. [RBI official RSS catalogue](https://rbi.org.in/Scripts/rss.aspx)
32. [Federal Reserve monetary-policy RSS](https://www.federalreserve.gov/feeds/press_monetary.xml)
33. [BEA official news release RSS](https://apps.bea.gov/rss/rss.xml)
34. [BLS official release-feed catalogue](https://www.bls.gov/feed/)
35. [MoSPI IIP documentation interface](https://api.mospi.gov.in/iip)
36. [Blockstream Esplora API — public Bitcoin read endpoints](https://github.com/blockstream/esplora/blob/master/API.md)
37. [Bitcoin developer guide — competing chains and accumulated work](https://developer.bitcoin.org/devguide/block_chain.html)
38. [Ethereum JSON-RPC — latest, safe and finalized block tags](https://ethereum.org/developers/docs/apis/json-rpc/)
39. [RBI official press-release RSS endpoint](https://rbi.org.in/pressreleases_rss.xml)
40. [StockInsights India Announcements Tagged Feed](https://docs.stockinsights.ai/api-reference/india_endpoints/announcements-tagged-feed)
41. [StockInsights Terms of Service](https://www.stockinsights.ai/terms)
42. [StockInsights access and pricing FAQ](https://www.stockinsights.ai/pricing)
43. [TrueData market-data and news products](https://www.truedata.in/products/marketdataapi)
44. [Global Datafeeds news APIs](https://globaldatafeeds.in/stock-market-news-apis/)
45. [Marketaux documentation](https://www.marketaux.com/documentation)
