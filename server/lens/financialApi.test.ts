import { beforeEach, describe, expect, it } from "vitest";
import {
  clearFinancialApiCache,
  convertCurrencyLive,
  fetchEarningsAndFilings,
  fetchFinancialStatements,
  fetchStockChart,
  fetchStockDeepDive,
  fetchStockHolders,
  fetchStockInsights,
  type DataApiCaller,
} from "./financialApi";
import {
  extractTickersFromPrompt,
  lookupQuartrCompany,
  resolveTicker,
} from "./tickerResolver";

const MOCK_CHART_RESPONSE = {
  chart: {
    result: [
      {
        meta: {
          currency: "INR",
          exchangeName: "NSI",
          shortName: "Reliance Industries Ltd",
          regularMarketPrice: 1315.5,
          chartPreviousClose: 1295.0,
          regularMarketDayHigh: 1320.0,
          regularMarketDayLow: 1290.0,
          regularMarketVolume: 8500000,
          fiftyTwoWeekHigh: 1608.0,
          fiftyTwoWeekLow: 1114.0,
          regularMarketTime: 1735200000,
        },
        timestamp: Array.from({ length: 40 }, (_, i) => 1730000000 + i * 86400),
        indicators: {
          quote: [
            {
              open: Array.from({ length: 40 }, (_, i) => 1240 + i * 1.8),
              high: Array.from({ length: 40 }, (_, i) => 1248 + i * 1.8),
              low: Array.from({ length: 40 }, (_, i) => 1235 + i * 1.8),
              close: Array.from({ length: 40 }, (_, i) => 1245 + i * 1.8),
              volume: Array.from({ length: 40 }, () => 7000000),
            },
          ],
        },
        events: {
          dividends: {
            "1724000000": { amount: 10.0, date: 1724000000 },
          },
          splits: {
            "1730073600": { numerator: 2, denominator: 1, date: 1730073600 },
          },
        },
      },
    ],
  },
};

const MOCK_PROFILE_RESPONSE = {
  quoteSummary: {
    result: [
      {
        summaryProfile: {
          longBusinessSummary: "Indian conglomerate in energy, telecom, and retail.",
          sector: "Energy",
          industry: "Oil & Gas Refining",
          website: "https://www.ril.com",
          city: "Mumbai",
          country: "India",
          fullTimeEmployees: 347000,
          companyOfficers: [
            { name: "Mukesh Ambani", title: "Chairman & MD", age: 67, totalPay: { raw: 0 } },
          ],
        },
      },
    ],
  },
};

const MOCK_INSIGHTS_RESPONSE = {
  finance: {
    result: {
      instrumentInfo: {
        technicalEvents: {
          shortTermOutlook: { direction: "Bullish", score: 2, scoreDescription: "Bullish" },
          intermediateTermOutlook: { direction: "Neutral", score: 1 },
          longTermOutlook: { direction: "Bullish", score: 3 },
        },
        keyTechnicals: { support: 1260, resistance: 1380, stopLoss: 1235 },
        valuation: { description: "Fair Value", discount: "4%", relativeValue: "Near Fair Value" },
      },
      recommendation: { targetPrice: 1520, rating: "BUY", provider: "Argus" },
      companySnapshot: {
        sectorInfo: "Energy",
        company: { innovativeness: 0.72, sustainability: 0.65 },
      },
      sigDevs: [{ headline: "Jio subscriber growth accelerates", date: "2026-11-12" }],
      reports: [],
    },
  },
};

const MOCK_HOLDERS_RESPONSE = {
  quoteSummary: {
    result: [
      {
        majorHoldersBreakdown: {
          insidersPercentHeld: { raw: 0.5034, fmt: "50.34%" },
          institutionsPercentHeld: { raw: 0.2712, fmt: "27.12%" },
          institutionsFloatPercentHeld: { raw: 0.5461, fmt: "54.61%" },
          institutionsCount: { raw: 1450, fmt: "1,450" },
        },
        insiderHolders: {
          holders: [
            {
              name: "Promoter Group",
              relation: "Direct",
              positionDirect: { raw: 3400000000, fmt: "3.4B" },
              latestTransDate: { fmt: "2026-09-30" },
              transactionDescription: "Holding",
            },
          ],
        },
        insiderTransactions: { transactions: [] },
      },
    ],
  },
};

describe("tickerResolver", () => {
  it("normalizes Indian NSE symbols, indices, FX, and US symbols", () => {
    expect(resolveTicker("reliance").yahooSymbol).toBe("RELIANCE.NS");
    expect(resolveTicker("TCS").market).toBe("IN_NSE");
    expect(resolveTicker("NIFTY 50").yahooSymbol).toBe("^NSEI");
    expect(resolveTicker("BANKNIFTY").yahooSymbol).toBe("^NSEBANK");
    expect(resolveTicker("USD/INR").yahooSymbol).toBe("INR=X");
    expect(resolveTicker("AAPL").market).toBe("US");
    expect(resolveTicker("TATAPOWER.BO").market).toBe("IN_BSE");
  });

  it("extracts tickers cleanly from natural language Copilot questions", () => {
    const tickers = extractTickersFromPrompt(
      "Compare Reliance and HDFC Bank against Nifty 50"
    );
    expect(tickers.map(t => t.yahooSymbol)).toEqual([
      "RELIANCE.NS",
      "HDFCBANK.NS",
      "^NSEI",
    ]);
  });

  it("resolves offline Quartr companies from bundled CSV", () => {
    const aapl = lookupQuartrCompany("AAPL");
    expect(aapl).not.toBeNull();
    expect(aapl!.id).toBeGreaterThan(0);
  });
});

describe("financialApi provider contract & fallbacks", () => {
  beforeEach(() => {
    clearFinancialApiCache();
  });

  it("parses Yahoo chart, enforces insights symbol-only query, and reads holders .raw values", async () => {
    const seenCalls: Array<{ apiId: string; query?: Record<string, unknown> }> = [];
    const mockCaller: DataApiCaller = async (apiId, options) => {
      seenCalls.push({ apiId, query: options?.query });
      if (apiId === "YahooFinance/get_stock_chart") return MOCK_CHART_RESPONSE;
      if (apiId === "YahooFinance/get_stock_profile") return MOCK_PROFILE_RESPONSE;
      if (apiId === "YahooFinance/get_stock_insights") return MOCK_INSIGHTS_RESPONSE;
      if (apiId === "YahooFinance/get_stock_holders") return MOCK_HOLDERS_RESPONSE;
      throw new Error("api not found");
    };

    const dd = await fetchStockDeepDive("RELIANCE", mockCaller);
    expect(dd.ticker.yahooSymbol).toBe("RELIANCE.NS");
    expect(dd.quote.price).toBe(1315.5);
    // Prior daily bar (index 38: 1245 + 38*1.8 = 1313.4) rather than range-start chartPreviousClose (1295.0)
    expect(dd.quote.previousClose).toBeCloseTo(1313.4, 2);
    expect(dd.quote.currency).toBe("INR");
    expect(dd.technicals.barCount).toBe(40);
    expect(dd.profile?.sector).toBe("Energy");
    expect(dd.insights?.recommendation.targetPrice).toBe(1520);
    expect(dd.holders?.insiderPercentHeld).toBeCloseTo(50.34, 2);
    expect(dd.holders?.institutionsCount).toBe(1450);

    // Ensure YahooFinance/get_stock_insights received ONLY { symbol }
    const insCall = seenCalls.find(c => c.apiId === "YahooFinance/get_stock_insights");
    expect(insCall?.query).toEqual({ symbol: "RELIANCE.NS" });
  });

  it("routes Massive financial statements when active and coerces query params to strings", async () => {
    const seenMassive: Array<{ apiId: string; query?: Record<string, unknown> }> = [];
    const mockCaller: DataApiCaller = async (apiId, options) => {
      if (apiId === "YahooFinance/get_stock_chart") return MOCK_CHART_RESPONSE;
      if (apiId.startsWith("Massive/")) {
        seenMassive.push({ apiId, query: options?.query });
        if (apiId === "Massive/get_income_statements") {
          return {
            results: [
              {
                period_end: "2025-12-31",
                fiscal_year: "2025",
                currency: "USD",
                revenue: 400_000_000_000,
                gross_profit: 180_000_000_000,
                operating_income: 120_000_000_000,
                consolidated_net_income_loss: 100_000_000_000,
                diluted_earnings_per_share: 6.5,
              },
            ],
          };
        }
        if (apiId === "Massive/get_financial_ratios") {
          return {
            results: [{ price_to_earnings: 29.5, gross_margin: 45.0, return_on_equity: 145.0 }],
          };
        }
        return { results: [] };
      }
      throw new Error("api not found");
    };

    const fin = await fetchFinancialStatements("AAPL", "annual", mockCaller);
    expect(fin.source).toBe("Massive Fundamentals API");
    expect(fin.statements).toHaveLength(1);
    expect(fin.statements[0].revenue).toBe(400_000_000_000);
    expect(fin.ratios.priceToEarnings).toBe(29.5);

    // Verify all query parameters sent to Massive are strings
    for (const c of seenMassive) {
      for (const val of Object.values(c.query ?? {})) {
        expect(typeof val).toBe("string");
      }
    }
  });

  it("follows Quartr events-first workflow and uses Document ID for transcript chapters", async () => {
    const quartrCalls: Array<{ apiId: string; query?: Record<string, unknown>; pathParams?: Record<string, unknown> }> = [];
    const mockCaller: DataApiCaller = async (apiId, options) => {
      if (apiId.startsWith("Quartr/")) {
        quartrCalls.push({ apiId, query: options?.query, pathParams: options?.pathParams });
        if (apiId === "Quartr/list_events") {
          return { data: [{ id: 9001, title: "Q4 2025 Earnings", date: "2026-01-30", fiscalPeriod: "Q4", fiscalYear: 2025 }] };
        }
        if (apiId === "Quartr/list_transcripts") {
          return { data: [{ id: 77777, eventId: 9001, summary: "Strong services growth." }] };
        }
        if (apiId === "Quartr/list_transcript_chapters") {
          return { data: [{ title: "CEO Remarks", summary: "Record revenue." }] };
        }
        return { data: [] };
      }
      if (apiId === "YahooFinance/get_stock_sec_filing") {
        return { quoteSummary: { result: [{ secFilings: { filings: [] } }] } };
      }
      if (apiId === "YahooFinance/get_stock_insights") return MOCK_INSIGHTS_RESPONSE;
      throw new Error("api not found");
    };

    const res = await fetchEarningsAndFilings("AAPL", mockCaller);
    expect(res.source).toBe("Quartr + SEC Filings");
    expect(res.events).toHaveLength(1);
    expect(res.events[0].hasTranscript).toBe(true);
    expect(res.events[0].chapters[0].title).toBe("CEO Remarks");

    const chCall = quartrCalls.find(c => c.apiId === "Quartr/list_transcript_chapters");
    // Must pass transcript Document ID (77777), NOT Event ID (9001)
    expect(chCall?.pathParams).toEqual({ id: 77777 });
  });

  it("converts USD to INR using Yahoo FX fallback when Massive is unavailable", async () => {
    const mockCaller: DataApiCaller = async apiId => {
      if (apiId === "YahooFinance/get_stock_chart") {
        return {
          chart: {
            result: [
              {
                meta: { currency: "INR", regularMarketPrice: 84.5, chartPreviousClose: 84.2, regularMarketTime: 1735200000 },
                timestamp: [1735200000],
                indicators: { quote: [{ open: [84.3], high: [84.6], low: [84.2], close: [84.5], volume: [0] }] },
              },
            ],
          },
        };
      }
      throw new Error("api not found");
    };

    const conv = await convertCurrencyLive("USD", "INR", 100, mockCaller);
    expect(conv.rate).toBe(84.5);
    expect(conv.converted).toBe(8450);
    expect(conv.source).toBe("Yahoo Finance FX");
  });

  it("guards equity-only endpoints for non-equity index symbols", async () => {
    let called = false;
    const mockCaller: DataApiCaller = async () => {
      called = true;
      return {};
    };
    expect(await fetchStockHolders("^NSEI", mockCaller)).toBeNull();
    expect(await fetchStockInsights("^NSEI", mockCaller)).toBeNull();
    expect(called).toBe(false);
  });

  it("extracts chart dividends and splits accurately", async () => {
    const mockCaller: DataApiCaller = async () => MOCK_CHART_RESPONSE;
    const chart = await fetchStockChart("RELIANCE.NS", "1y", "1d", mockCaller);
    expect(chart.dividends).toHaveLength(1);
    expect(chart.dividends[0].amount).toBe(10);
    expect(chart.splits).toHaveLength(1);
    expect(chart.splits[0].splitTo).toBe(2);
  });
});
