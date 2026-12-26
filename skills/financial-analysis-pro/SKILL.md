---
name: financial-analysis-pro
description: >-
  Upgraded unified financial and stock intelligence skill for Indian (NSE/BSE)
  and global markets. Combines Yahoo Finance, Massive, Quartr (events-first),
  live public SEC EDGAR XBRL fallback, and a deterministic quantitative
  technical engine (EMA/SMA/RSI/MACD/Bollinger/ATR/VWAP/Pivots) with strict
  rate-limit caching, .raw numeric parsing, and source/fiscal-period citations.
---

# Financial Analysis Pro — Unified Indian & Global Markets Intelligence

## Purpose & Upgrades Over Legacy `financial-analysis` + `stock-analysis`

This upgraded skill unifies `stock-analysis` and `financial-analysis` and fixes the critical real-world reliability gaps encountered in production financial web apps and research workflows:

1. **India NSE/BSE First-Class Ticker Resolution**: Normalizes bare NSE tickers (`RELIANCE` → `RELIANCE.NS`, `TCS` → `TCS.NS`), BSE tickers (`*.BO`), Indian benchmark aliases (`NIFTY 50` → `^NSEI`, `BANK NIFTY` → `^NSEBANK`, `INDIA VIX` → `^INDIAVIX`, `SENSEX` → `^BSESN`), FX pairs (`USD/INR` → `INR=X`), Crypto (`BTC-USD`), and US/Global equities automatically.
2. **Accurate 1-Day Change Calculation**: Never compute 1-day change against Yahoo's `meta.chartPreviousClose` on multi-month charts (`chartPreviousClose` is the close at the start of the requested range!). Always prefer `meta.regularMarketPreviousClose ?? meta.previousClose ?? priorDailyBar.close` before falling back to `chartPreviousClose`.
3. **Serialized Rate-Limit Queue + TTL Cache**: Enforces `>= 550ms` minimum spacing between uncached Yahoo Finance calls plus in-flight deduplication and tiered TTL caching (60s quotes/intraday, 5m charts/insights, 15m profiles/holders/filings) to prevent HTTP 429 rate-limit failures.
4. **Zero-Dead-Screen Provider Fallback Chain**:
   - **Fundamentals & Ratios**: `Massive/*` (stringified query params) → Live public `SEC EDGAR XBRL` (`data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json`, compliant `User-Agent`) for US equities → Yahoo Finance corporate actions (`events=div,split`) + `get_stock_insights` valuation for NSE/BSE & global equities.
   - **Earnings & Filings**: `Quartr/*` events-first workflow (offline `references/quartr-companies.csv` company-name resolution via `id,name,country` → `list_events` → `list_transcripts`/`list_slides`/`list_reports` → Document ID fetch) → Yahoo `get_stock_sec_filing` + `sigDevs` + live SEC EDGAR `submissions/CIK{cik}.json`.
   - **Macro & Cross-Asset**: `Massive/*` Treasury Yields / Inflation / Labor / FX Converter / Options → Live Yahoo Finance yields (`^IRX`, `^FVX`, `^TNX`, `^TYX`), FX (`INR=X`, `EURUSD=X`), Crypto (`BTC-USD`, `ETH-USD`, `SOL-USD`), and Commodities (`GC=F`, `CL=F`, `DX-Y.NYB`).
5. **Deterministic Quantitative Engine**: Computes EMA (9, 21, 50, 200), SMA (20, 50, 200), Wilder RSI(14), MACD(12, 26, 9), Bollinger Bands(20, 2σ), ATR(14), session VWAP, Relative Volume, 52-week range position, annualized volatility, maximum drawdown, classic floor pivots (S1/S2/R1/R2), and composite technical bias (-100 to +100) deterministically—never estimating indicators mentally.
6. **Institutional Grounding & Non-Execution Guardrails**: Every number must cite exact provider, market timestamp, and fiscal period; AI trading copilots must deterministically block broker order placement, modification, cancellation, or live-agent arming.

## Strict API Hygiene Rules

| Provider | Confirmed Endpoint Rules | Common Pitfall Prevented |
| --- | --- | --- |
| **Yahoo Finance** | `get_stock_insights` takes **`{ symbol }` ONLY** (never pass `region`/`lang`). Read numeric fields from `.raw` (never `.fmt`) in `get_stock_holders`. Guard `profile`/`holders`/`sec_filing` to equities only. | Avoids empty responses on Indian `.NS` insights, broken string math on `.fmt`, and 404s on indices/FX/crypto. |
| **Massive** | **All `query` parameter values MUST be strings.** Use `pathParams.stocksTicker` for bars/snapshot/overview, `pathParams.stockTicker` (singular!) for `get_sma`/`get_ema`/`get_rsi`/`get_macd`, `forexTicker` (`C:EURUSD`), `cryptoTicker` (`X:BTCUSD`). Circuit-break on `failed_precondition` / `api not found`. | Prevents 400 type-rejection errors and repeated latency on environments without Massive enabled. |
| **Quartr** | Follow **Events-First**: match company name against `references/quartr-companies.csv` (`id,name,country`) or call `list_companies` with `tickers` (never `name`/`names`) → `list_events(companyIds, sortBy="date", direction="desc")` → `list_transcripts`/`list_slides`/`list_reports(eventIds, expand="event")` → fetch document content by **Document ID** (never Event ID). | Prevents invalid parameter errors and Event-ID/Document-ID mix-ups. |
| **SEC EDGAR Fallback** | Always send a descriptive `User-Agent: AppName/1.0 (contact@domain)` header. Map ticker via `www.sec.gov/files/company_tickers.json` → zero-pad CIK to 10 digits → query `data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json` and `submissions/CIK{cik}.json`. | Guarantees live audited US statements and clickable 10-K/10-Q/8-K links with zero API keys. |

## Core Analytical Workflows

### 1. Indian NSE/BSE & Global Stock Deep-Dive
1. Resolve ticker (`RELIANCE` → `RELIANCE.NS`, `AAPL` → `AAPL`).
2. Fetch `YahooFinance/get_stock_chart(range="1y", interval="1d", includeAdjustedClose="true", events="div,split")`.
3. Run deterministic technical calculation (`EMA 9/21/50/200`, `RSI 14`, `MACD 12/26/9`, `BB 20/2`, `ATR 14`, `VWAP`, `RVOL`, `Pivots`, `Bias Score`).
4. Fetch `YahooFinance/get_stock_profile`, `YahooFinance/get_stock_insights(symbol)` (symbol only), and `YahooFinance/get_stock_holders` (strict `.raw` parsing).
5. Fetch financial statements via Massive → SEC EDGAR XBRL fallback (US) → Yahoo corporate actions + valuation (India/Global).
6. Fetch earnings & filings via Quartr events-first → Yahoo `get_stock_sec_filing` + `sigDevs` + SEC EDGAR submissions.

### 2. Multi-Metric Stock Screening
Evaluate a curated NSE Bluechip + Global Leaders universe using rate-limited cached 1Y daily charts + deterministic technicals. Rank and filter by technical bias score, RSI zone (`<30` oversold, `30–70` neutral, `>70` overbought), EMA 50/200 alignment, 1M/3M momentum, 52-week range position, and annualized volatility.

### 3. Cross-Asset Macro, FX, Crypto & Options
Query Massive macro endpoints (`get_treasury_yields`, `get_inflation`, `get_labor_market`, `convert_currency`, `get_option_contracts_list`) with live Yahoo Finance fallbacks (`^IRX`, `^FVX`, `^TNX`, `^TYX`, `INR=X`, `EURUSD=X`, `BTC-USD`, `ETH-USD`, `SOL-USD`, `GC=F`, `CL=F`, `DX-Y.NYB`).

### 4. Grounded Financial Copilot & Safety Discipline
- Run deterministic execution-intent guardrails before invoking any LLM: reject requests to place, modify, cancel, or arm orders.
- Build a structured live evidence packet containing exact values, sources, timestamps, and fiscal periods before generating prose.
- Provide a clean deterministic Markdown fallback if the LLM service is unreachable.

## Bundled References & Scripts
- `references/yahoo-finance-api-reference.md` — Confirmed Yahoo Finance endpoints & schemas
- `references/massive-api-reference.md` — Confirmed Massive endpoints, string query coercion & path parameter map
- `references/quartr-api-reference.md` — Confirmed Quartr events-first workflow
- `references/quartr-companies.csv` — Offline Quartr company directory (`id,name,country`)
- `scripts/quant_and_edgar.py` — Standalone Python helper for deterministic technical indicators and live SEC EDGAR XBRL extraction
