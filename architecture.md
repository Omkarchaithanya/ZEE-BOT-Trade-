# ZEE-BOT Trade Pro — Architecture & Design

## 1. Visual Design System (Preserved & Extended from ZEE-BOT Trade)
ZEE-BOT Trade Pro preserves the established dark institutional terminal design of ZEE-BOT Trade (`client/src/lens/lens.css`) across all existing and new workspaces so the platform feels like one unified desk.

- **Design Movement**: Institutional Quant Terminal / Swiss Dark Utilitarian. Precision-first density, crisp hairline dividers, zero ornamental fluff, and high-contrast numeric legibility.
- **Core Principles**:
  1. **Numbers First**: Tabular numerals (`font-variant-numeric: tabular-nums`) in monospace for every price, percentage, ratio, and indicator so columns align vertically at a glance.
  2. **Source & State Transparency**: Every market panel, financial table, and Copilot response surfaces its exact data source (`Yahoo Finance Live`, `Massive`, `Quartr`, `SEC EDGAR XBRL`, `Upstox V3`, or `Hypothetical Paper`), timestamp, and fallback status.
  3. **Zero Dead Ends**: Research workspaces operate immediately with live public financial APIs without blocking behind optional broker credentials, while owner-gated trading controls remain strictly protected.
  4. **Clear Semantic Polarity**: Directional signals use restrained pastel-neon accents on deep slate surfaces to avoid visual fatigue during long sessions.
- **Color Philosophy**: Deep obsidian-navy canvas (`#0b0e19`) and slightly elevated rail (`#0e1220`) recede behind crisp charcoal cards (`#111625`) bordered by cool steel hairlines (`#232a3d`). Soft lavender (`#beaeff`) carries active navigation and primary analytical actions; muted mint (`#6cd7bd`) signals bullish/positive values; muted rose (`#f3a4b4`) marks bearish/risk alerts; warm amber (`#ebbe86`) flags cautions, fallbacks, and hypothetical labels.
- **Layout Paradigm**: Asymmetric fixed left workspace rail (`208px` on desktop, collapsible on smaller viewports) paired with a sticky top ticker/status bar (`52px`) and fluid multi-column analytical canvas with dense KPI strips, split chart/telemetry panes, and a docked or side-drawer AI Financial Copilot.
- **Signature Elements**:
  1. Monospace pill badges displaying data source + live/cached freshness (`LIVE · YAHOO NSE`, `QUANT ENGINE`, `HYPOTHETICAL`).
  2. Hairline-bordered KPI metric ribbons with tabular monospace values and subtle directional tinting.
  3. Interactive OHLCV & indicator charts with timeframe switchers, technical overlay toggles (`EMA 9/21/50/200`, `BB`, `VWAP`), and normalized multi-symbol comparison mode.
- **Interaction Philosophy**: Fast keyboard-friendly ticker entry (with quick-pick Indian NSE & US chips), instant tab switching inside Deep-Dive without full-page reloads, and deterministic filtering/sorting in the Stock Screener.
- **Animation**: Subtle, functional transitions only (`150ms–200ms` ease-out on hover borders, tab switches, and drawer slides); zero decorative looping animations that distract from live market telemetry.
- **Typography System**: `Manrope Variable` for UI labels, headings, and prose summaries paired with `IBM Plex Mono` for ticker symbols, prices, returns, technical indicators, financial statement tables, and timestamps.
- **Brand Essence**: Real-time Indian NSE/BSE and global equity intelligence with deterministic technicals, filings, and paper-trading discipline for serious retail and quant traders — *Precise, Transparent, Resilient*.
- **Brand Voice**: Concise, factual, institutional desk copy with explicit provenance. Examples: `"RELIANCE.NS · Live NSE chart, deterministic EMA/RSI/MACD telemetry, and institutional ownership."` and `"Hypothetical paper ledger only — live broker routing remains disabled."`
- **Wordmark & Logo**: Geometric monogram mark (`ZL` / `ZEE-BOT`) in `#beaeff` lavender inside a `#161c2e` framed square paired with uppercase tracked `ZEE-BOT TRADE PRO` in `Manrope` bold and a subtle `NSE · GLOBAL` monospace sub-tag.
- **Signature Brand Color**: Terminal Lavender (`#beaeff`) paired with Obsidian Slate (`#0b0e19`).

## 2. System Architecture

### 2.1 Technology Stack
- **Frontend**: React 19, Vite 8, Tailwind CSS v4, Wouter routing, Recharts visualizations, Lucide icons, Streamdown Markdown rendering, tRPC React Query client.
- **Backend**: Express 4 + tRPC v11 (`server/_core/index.ts`, `server/routers.ts`), Drizzle ORM (`mysql2` pool with 240s idle timeout and read-retry in `server/db.ts`), Zod v4 validation, Manus Service API (`server/_core/dataApi.ts`, `server/_core/llm.ts`).
- **Database**: Managed MySQL preserving `users` (including `teamRole`) plus all ZEE-BOT Trade tables (`paper_accounts`, `paper_events`, `agent_accounts`, `lens_shadow_controls`, `lens_shadow_runs`, `lens_shadow_frames`, `lens_live_controls`, `lens_live_orders`, `lens_live_audit`).
- **Testing**: Vitest 4 (`pnpm test`) covering all 1,028 existing ZEE-BOT Trade tests plus new test suites for `quantMetrics`, `financialApi`, and `researchCopilot`.

### 2.2 Backend Module Structure (`server/lens/`)
- **Existing ZEE-BOT Trade modules** (migrated intact): `router.ts`, `desk.ts`, `feed.ts`, `chat.ts`, `agentEngine.ts`, `paperEngine.ts`, `shadowEngine.ts`, `liveBroker.ts`, `liveExecution.ts`, `intelligence.ts`, `research.ts`, `strategyEngine.ts`, `upstox.ts`, `upstoxFeed.ts`, `stockInsights.ts`, etc.
- **New Financial & Stock Intelligence modules**:
  1. `server/lens/quantMetrics.ts` — Pure deterministic quantitative library computing `EMA (9, 21, 50, 200)`, `SMA (20, 50, 200)`, `RSI (14)`, `MACD (12, 26, 9)`, `Bollinger Bands (20, 2)`, `ATR (14)`, `VWAP`, `RVOL`, `52-week high/low/position`, `annualized volatility`, `max drawdown`, `pivot support/resistance`, `1D/1W/1M/3M/YTD returns`, and composite `technicalBias`.
  2. `server/lens/tickerResolver.ts` — Normalizes Indian NSE (`RELIANCE` → `RELIANCE.NS`, `NIFTY` → `^NSEI`, `BANKNIFTY` → `^NSEBANK`, `INDIAVIX` → `^INDIAVIX`), BSE (`*.BO`), US equities, FX pairs (`USD/INR` → `INR=X`), Crypto (`BTC` → `BTC-USD`), Treasuries (`10Y` → `^TNX`), plus bundled `quartr-companies.csv` lookup and curated NSE/US universes.
  3. `server/lens/financialApi.ts` — Unified multi-provider gateway:
     - **Yahoo Finance via `callDataApi`**: `get_stock_chart`, `get_stock_profile`, `get_stock_holders` (strict `.raw` numeric parsing), `get_stock_insights` (symbol-only parameter hygiene), `get_stock_sec_filing`. Protected by a serialized 550ms rate-limit queue and in-memory TTL cache (60s quotes/intraday, 5m charts/insights, 15m profiles/holders/filings) to avoid 429s.
     - **Massive via `callDataApi`**: Confirmed financial statements, ratios, ticker overview, 10-K/8-K/risk factors, dividends/splits/IPOs, short interest/float, options chains, FX conversion/bars, crypto bars, treasury yields, inflation, and labor market — all with stringified query params and exact `pathParams` naming (`stocksTicker` vs `stockTicker` vs `forexTicker` vs `cryptoTicker`). Automatically falls back when Massive returns `api not found` / `failed_precondition`.
     - **Quartr via `callDataApi`**: Events-first resolution (`quartr-companies.csv` or `list_companies` → `list_events` → `list_transcripts`/`list_slides`/`list_reports` → document retrieval by Document ID). Automatically falls back to Yahoo `sigDevs`/research reports + SEC EDGAR filings when unavailable.
     - **Public SEC EDGAR XBRL Fallback**: Fetches live company facts (`data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json`) and recent submissions (`data.sec.gov/submissions/CIK{cik}.json`) with compliant `User-Agent` header and caching so US income statement, balance sheet, cash flow, ratios, and 10-K/10-Q/8-K filings work live even when Massive is unavailable.
  4. `server/lens/researchCopilot.ts` — Upgraded AI Financial & Trading Copilot that extracts tickers and analytical intents, fetches live structured data + deterministic quant metrics (plus saved paper/agent journal if available), calls `invokeLLM` with strict grounding and citation rules, blocks any order placement/modification/cancellation requests deterministically before LLM invocation, and provides a deterministic structured fallback answer if LLM is unavailable.
  5. `server/lens/researchRouter.ts` — Public tRPC router (`trpc.research.*`) exposing `overview`, `chart`, `compare`, `deepDive`, `financials`, `earningsAndFilings`, `screener`, `macro`, `convertCurrency`, `optionsChain`, `liveSignals`, and `copilotAsk`.
  6. `server/lens/orderBlockEngine.ts`, `server/lens/orderBlockService.ts`, `server/lens/orderBlockRouter.ts` — Extracted and typed from `rohitprasad-code/tredye-noti` (MIT License) with bundled `server/lens/data/fno-sectors.json` (218 NSE F&O stocks). Exposes `trpc.orderblock.*` (`funnel`, `stockInspect`, `backtest`, `universe`) for live Volume-at-Price profiles, 5-signal P90 Order-Flow ranking, causal Order Block detection with `OB_RULES` quality scoring, OI/flow buildup classification, alert signals, NSE IST market status, and causal OB retest backtesting.
  7. `server/lens/algoLabEngine.ts`, `server/lens/algoLabService.ts`, `server/lens/algoLabRouter.ts` + `shared/algoLab.ts` — Safe declarative algorithmic strategy engine (`trpc.algolab.*`: `presets`, `saveAlgo`, `deleteAlgo`, `runBacktest`, `compare`, `parseTraderAlgo`, `diagnoseAndImprove`) running zero-lookahead causal backtests on live OHLCV bars with Indian NSE cost modeling, Walk-Forward IS/OOS overfitting checks, Monte Carlo reshuffling, SL/TP sensitivity grids, multi-algo head-to-head comparison, external trader-algo parsing, and backtested improvement variants.

### 2.3 Frontend Route Map & Manifest (`client/public/manus-routes.json`)
All routes render inside the shared ZEE-BOT `Shell`:
- `/` — Paper Desk / Live Command Overview
- `/market` — Live Market Terminal (NSE & Global Charts, Watchlist, Live Benchmarks, AI Copilot)
- `/orderblock` — Institutional Order Block & Order-Flow Terminal (218 NSE F&O Universe, Volume-at-Price Ladder, Alerts, Causal OB Retest Backtester)
- `/algolab` — Algo & Strategy Testing Lab (Import Other Traders' Algos, Live Backtesting, Walk-Forward & Monte Carlo Stress Tests, Head-to-Head Arena, Auto-Diagnose & Improve)
- `/analyze` & `/analyze/:symbol` — Stock Deep-Dive (Profile, Quant Technicals, Analyst Insights, Holders, Financials, Earnings & Filings)
- `/screener` — Multi-Metric Stock Screener (NSE Bluechips & Global Equities)
- `/macro` — Macro, Forex, Crypto & Options Desk
- `/strategies` — Signal Lab (Upstox live or Yahoo Quant live signals)
- `/paper` — Paper Desk (Hypothetical ₹ ledger)
- `/shadow` — Shadow Desk
- `/intelligence` — Intelligence Desk (Filings & Catalyst Stream)
- `/research` — Backtest Lab
- `/agent` — Live Agent (Broker routing disabled by default)

### 2.4 Serving & Deployment
- Development server: `pnpm dev` on port `3000` managed via `webdev.config` (`runtime/dev-commands` preset `web`).
- Production build: `pnpm build` (Vite SPA bundle + esbuild ESM server in `dist/index.js`), health check at `GET /api/health`, routes manifest at `GET /manus-routes.json`.
- Dual delivery: checkpoint pushed to Manus `origin/main` (with `auto_publish: false`) and verified changes pushed to GitHub `Omkarchaithanya/ZEE-BOT-Trade-`, plus packaged `financial-analysis-pro.zip` skill artifact.
- **Color Philosophy**: High-contrast institutional AI Quant Terminal palette with a persistent top-bar 3-theme switcher (`AI Cyan` default, `Amber` Bloomberg-style dark, and `Light` Daylight Desk for bright daytime NSE market hours). Default `AI Cyan` pairs deep carbon-navy canvas (`#070c16`) and elevated slate-navy cards (`#111a2d`, `#263552` borders) with pure white (`#f8fafc`) primary text, crisp silver (`#cbd5e1`) secondary labels, readable slate (`#94a3b8`) metadata, electric cyan (`#22d3ee`) AI/active highlights, vivid emerald (`#34d399`) bullish signals, coral rose (`#fb7185`) bearish alerts, and bright gold (`#fbbf24`) cautions. Scoped CSS variables on `.lens-shell` eliminate Tailwind `.dark` `--muted`/`--accent` token collisions across all 14 routes.
- **Signature Brand Color**: Electric Quant Cyan (`#22d3ee`) paired with Deep Carbon Navy (`#070c16`), with user-selectable Bloomberg Amber (`#f59e0b`) and Daylight Ocean (`#0284c7`) themes.
