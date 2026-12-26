#!/usr/bin/env python3
"""
Financial Analysis Pro — Deterministic Quant Indicators & SEC EDGAR XBRL Helper.
Provides Wilder RSI(14), EMA(9/21/50/200), MACD(12/26/9), Bollinger Bands(20,2),
and zero-key public SEC EDGAR XBRL financial statement extraction for US tickers.
"""
from __future__ import annotations

import json
import math
import sys
import urllib.request
from typing import Any, Dict, List, Optional

SEC_UA = "FinancialAnalysisPro/2.0 (research@zeebot.local)"


def ema_series(values: List[float], period: int) -> List[Optional[float]]:
    out: List[Optional[float]] = [None] * len(values)
    if period <= 0 or len(values) < period:
        return out
    ema = sum(values[:period]) / period
    out[period - 1] = ema
    k = 2.0 / (period + 1)
    for i in range(period, len(values)):
        ema = values[i] * k + ema * (1.0 - k)
        out[i] = ema
    return out


def wilder_rsi(closes: List[float], period: int = 14) -> List[Optional[float]]:
    out: List[Optional[float]] = [None] * len(closes)
    if len(closes) <= period:
        return out
    gains = sum(max(closes[i] - closes[i - 1], 0.0) for i in range(1, period + 1))
    losses = sum(max(closes[i - 1] - closes[i], 0.0) for i in range(1, period + 1))
    avg_gain, avg_loss = gains / period, losses / period
    out[period] = 100.0 if avg_loss == 0 else 100.0 - 100.0 / (1.0 + avg_gain / avg_loss)
    for i in range(period + 1, len(closes)):
        diff = closes[i] - closes[i - 1]
        avg_gain = (avg_gain * (period - 1) + max(diff, 0.0)) / period
        avg_loss = (avg_loss * (period - 1) + max(-diff, 0.0)) / period
        out[i] = 100.0 if avg_loss == 0 else 100.0 - 100.0 / (1.0 + avg_gain / avg_loss)
    return out


def fetch_sec_edgar_summary(ticker: str) -> Dict[str, Any]:
    req = urllib.request.Request(
        "https://www.sec.gov/files/company_tickers.json",
        headers={"User-Agent": SEC_UA, "Accept": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        mapping = json.loads(resp.read().decode("utf-8"))

    target = ticker.upper().strip()
    cik = None
    title = target
    for entry in mapping.values():
        if str(entry.get("ticker", "")).upper() == target:
            cik = str(int(entry["cik_str"])).zfill(10)
            title = entry.get("title", target)
            break
    if not cik:
        raise ValueError(f"Ticker {ticker} not found in SEC EDGAR directory")

    facts_req = urllib.request.Request(
        f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json",
        headers={"User-Agent": SEC_UA, "Accept": "application/json"},
    )
    with urllib.request.urlopen(facts_req, timeout=30) as resp:
        facts = json.loads(resp.read().decode("utf-8")).get("facts", {}).get("us-gaap", {})

    def latest_annual(tags: List[str], unit: str = "USD") -> Optional[Dict[str, Any]]:
        for tag in tags:
            rows = facts.get(tag, {}).get("units", {}).get(unit, [])
            annual = [r for r in rows if r.get("form") in ("10-K", "20-F") and r.get("end")]
            if annual:
                annual.sort(key=lambda r: (r.get("end", ""), r.get("filed", "")), reverse=True)
                top = annual[0]
                return {"end": top["end"], "fy": top.get("fy"), "val": top["val"]}
        return None

    return {
        "ticker": target,
        "title": title,
        "cik": cik,
        "source": "SEC EDGAR XBRL",
        "revenue": latest_annual(["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet"]),
        "netIncome": latest_annual(["NetIncomeLoss", "ProfitLoss"]),
        "epsDiluted": latest_annual(["EarningsPerShareDiluted"], "USD/shares"),
        "totalAssets": latest_annual(["Assets"]),
        "stockholdersEquity": latest_annual(["StockholdersEquity"]),
        "operatingCashFlow": latest_annual(["NetCashProvidedByUsedInOperatingActivities"]),
    }


if __name__ == "__main__":
    if len(sys.argv) >= 2:
        print(json.dumps(fetch_sec_edgar_summary(sys.argv[1]), indent=2))
    else:
        print("Usage: python3 quant_and_edgar.py <US_TICKER>")
