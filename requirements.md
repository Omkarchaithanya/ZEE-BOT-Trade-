# ZEE-BOT Trade Pro — Product Requirements

## 1. Product Purpose
ZEE-BOT Trade Pro (`nselens` / `ZEE-BOT-Trade-`) is an institutional-grade Indian NSE/BSE and global equity financial research, technical analysis, and simulated paper-trading terminal. It preserves all safety-critical trading boundaries of the original ZEE-BOT Trade application while eliminating the locked/blank out-of-the-box experience by integrating full live multi-provider financial intelligence (`Yahoo Finance`, `Massive`, `Quartr`, and public `SEC EDGAR XBRL`) and deterministic quantitative technical computation.

## 2. Core User Capabilities

### 2.1 Live Indian NSE/BSE & Global Market Terminal (`/market`, `/`)
- Display live Indian market benchmarks (`NIFTY 50`, `BANK NIFTY`, `INDIA VIX`, `SENSEX`) and a curated NSE bluechip + global benchmark watchlist immediately on load without requiring an Upstox broker token.
- Provide interactive multi-timeframe OHLCV charts (`1m`, `5m`, `15m`, `1h`, `1d`, `1wk`, `1mo` across `1d` to `5y` ranges) with technical indicator overlays (`EMA 9/21/50/200`, `Bollinger Bands`, `VWAP`) and multi-stock normalized relative return comparison (e.g., `RELIANCE.NS` vs `TCS.NS` vs `^NSEI`).
- Support automatic Indian NSE/BSE ticker resolution (e.g., `RELIANCE` → `RELIANCE.NS`, `TCS` → `TCS.NS`, `NIFTY` → `^NSEI`, `BANKNIFTY` → `^NSEBANK`, `INDIAVIX` → `^INDIAVIX`, plus explicit `.BO` and US/global tickers like `AAPL`, `NVDA`, `BTC-USD`, `INR=X`).
- Seamlessly prefer live Upstox V3 WebSocket quotes when an owner configures an Upstox token, while automatically falling back to live Yahoo Finance data with explicit source and timestamp badges when unconfigured.

### 2.2 Stock Deep-Dive Analyzer (`/analyze`, `/analyze/:symbol`)
- Complete equity dossier for any Indian NSE/BSE or global listed stock:
  - Company profile, sector, industry, headquarters, website, full-time employee count, business summary, and executive leadership roster.
  - Deterministic quantitative technical readout: `EMA 9/21/50/200`, `SMA 20/50/200`, `RSI 14`, `MACD (12/26/9)`, `Bollinger Bands (20, 2σ)`, `ATR 14`, `VWAP`, relative volume (`RVOL`), 52-week range position, annualized volatility, maximum drawdown, and composite technical bias.
  - Analyst insights: Yahoo Finance `technicalEvents` (short/mid/long-term outlook), `keyTechnicals` (support, resistance, stop-loss), valuation assessment, analyst recommendation rating and target price, significant developments (`sigDevs`), and research reports.
  - Ownership structure: insider holdings, institutional ownership breakdown, and insider transaction history (parsed strictly from numeric `.raw` fields).
  - Financial statements & ratios: income statement, balance sheet, cash flow statement, and valuation/profitability ratios (annual & quarterly) routed through Massive first with automatic live SEC EDGAR XBRL fallback for US companies and structured Yahoo/derived metrics for NSE/global stocks.
  - Earnings & filings explorer: Quartr events-first workflow (company resolution → events → transcripts/chapters, investor slides, reports) paired with Yahoo Finance SEC/regulatory filings and direct SEC EDGAR filing links.

### 2.3 Multi-Metric Stock Screener (`/screener`)
- Interactive filterable screener covering NSE NIFTY bluechips (e.g., `RELIANCE.NS`, `TCS.NS`, `HDFCBANK.NS`, `ICICIBANK.NS`, `INFY.NS`, `BHARTIARTL.NS`, `SBIN.NS`, `ITC.NS`, `LT.NS`, `HINDUNILVR.NS`, `BAJFINANCE.NS`, `TATAMOTORS.NS`) and global/US leaders (`AAPL`, `MSFT`, `NVDA`, `GOOGL`, `AMZN`, `META`).
- Filter and sort by market universe (India NSE / US / All), technical bias (`Bullish`, `Neutral`, `Bearish`), RSI zone (`Oversold < 30`, `Neutral`, `Overbought > 70`), trend vs `EMA 50/200`, 1-month/3-month momentum, annualized volatility, analyst rating, and valuation/financial ratios when available.
- Click any screened symbol to jump straight into Stock Deep-Dive (`/analyze/:symbol`) or load it in Market Terminal.

### 2.4 Macro, Forex, Crypto & Options Desk (`/macro`)
- Macro indicators: US Treasury yield curve (`3M`, `2Y`/`5Y`, `10Y`, `30Y` via Massive Treasury Yields with live Yahoo `^IRX`/`^FVX`/`^TNX`/`^TYX` fallback), inflation & inflation expectations, and labor market metrics (Massive-first with transparent availability notice).
- Forex & live currency converter: live `USD/INR`, `EUR/INR`, `GBP/INR`, `EUR/USD`, `USD/JPY`, `DXY` quotes, historical FX charts, and instant amount conversion (Massive `convert_currency` with live Yahoo FX rate fallback).
- Crypto intelligence: live snapshots and technical trends for `BTC-USD`, `ETH-USD`, `SOL-USD` (Massive Crypto with live Yahoo fallback).
- US Options chain explorer: browse contracts by underlying ticker, expiration, and call/put type (Massive `get_option_contracts_list` with clear provider status when unavailable).

### 2.5 Upgraded AI Financial & Trading Copilot
- Grounded in live structured data retrieved on demand (quotes, OHLCV + deterministic technicals, Yahoo insights/profile/holders, Massive fundamentals, Quartr earnings, SEC EDGAR XBRL, macro/FX) AND the user's saved Paper/Agent journal when authenticated.
- Every factual answer cites data source, market timestamp, and fiscal period (where applicable), and clearly states missing/unavailable fields without fabricating numbers.
- Strictly enforces ZEE-BOT's non-execution invariant: chat can never place, modify, cancel, arm, disarm, or route broker orders.

### 2.6 Preserved ZEE-BOT Trade Workspaces & Safety Invariants
- Preserve Paper Desk (`/paper`), Shadow Desk (`/shadow`), Signal Lab (`/strategies`, upgraded to also compute live deterministic quant signals from Yahoo Finance when Upstox is absent), Intelligence Desk (`/intelligence`), Backtest Lab (`/research`), and Live Agent (`/agent`, broker routing disabled by default).
- All simulated books remain clearly labeled **Hypothetical**; live order routing stays OFF unless explicitly configured and armed by the verified owner through the audited execution gate.
- All 1,028 existing ZEE-BOT Trade unit/integration tests remain green alongside new tests for the financial intelligence engine, quant engine, and upgraded copilot.

### 2.7 Improved Unified Financial Analysis Skill Deliverable
- Produce an upgraded, unified `financial-analysis-pro` skill package combining `stock-analysis` and `financial-analysis` with India NSE/BSE symbol rules, rate-limit caching, deterministic quant calculation formulas, fiscal-period discipline, and Yahoo/SEC-EDGAR resilience fallbacks.

### 2.8 Institutional Order Block & Order-Flow Terminal (`/orderblock`)
- Integrated from `rohitprasad-code/tredye-noti` (MIT License) and adapted to run live out-of-the-box for Indian NSE F&O equities without requiring broker credentials:
  - Full 218-stock NSE F&O sector directory (`fno-sectors.json`) with searchable quick-inspect across all 218 symbols and live sector flow breakdown (`₹ Cr` flow, advancers/decliners).
  - 5-signal institutional Order-Flow confluence (`LTP > VWAP`, `LTP > POC`, `Buy% > 50`, `CVD > 0`, `Book/Net Flow Imbalance > 0`) with neutral bands and universe P90-normalized Strength Score (0–100) + Setup Score (0–100).
  - 3 ranking modes (`Max Gains`, `Setup Score`, `Strongest Flow`), side filters (`All`, `Bullish`, `Bearish`), sector filter, breadth bar, and 4-quadrant Build-Up Mix (`Long Build-Up`, `Short Covering`, `Short Build-Up`, `Long Unwinding`).
  - Zero-lookahead causal Order Block detection on closed intraday candles paired with backtested `OB_RULES` quality scoring (0–100, filtering `distPct <= 1.5%` and `zoneAtr < 2.5`, penalizing stale/wide/extreme-impulse/against-VWAP/post-14:30 setups) and manual-review-only Reference Plans (`0.5× ATR` stop, `T1`/`T2`).
  - Interactive Volume-at-Price ladder inspector showing aggressive buy/sell volume split, Point of Control (`POC`), 70% Value Area (`VAL–VAH`), session `VWAP`, and Order Block zone overlay.
  - Live Order-Flow & Order-Block alert feed (`IN_ZONE`, `APPROACHING_OB`, `NEW_STRONG_FLOW`, `FLOW_FLIP`) with caution downgrades and NSE IST market hours/holiday status.
  - Interactive Causal Order-Block Retest Backtester (`wick`/`body` zones, `0.5× ATR`/`0.25× Zone` stops, `1R`/`1.5R`/`2R` targets, 0.05% round-trip India cost, and random-bar control comparison).
  - Strictly manual-review-only; never executes or routes broker orders.
