import { describe, expect, it } from "vitest";
import { isExecutionAttempt, runResearchCopilot } from "./researchCopilot";
import type { DataApiCaller } from "./financialApi";

const MOCK_CHART = {
  chart: {
    result: [
      {
        meta: {
          currency: "INR",
          exchangeName: "NSI",
          shortName: "TCS Ltd",
          regularMarketPrice: 4120,
          chartPreviousClose: 4080,
          regularMarketTime: 1735200000,
        },
        timestamp: Array.from({ length: 30 }, (_, i) => 1730000000 + i * 86400),
        indicators: {
          quote: [
            {
              open: Array.from({ length: 30 }, () => 4050),
              high: Array.from({ length: 30 }, () => 4130),
              low: Array.from({ length: 30 }, () => 4040),
              close: Array.from({ length: 30 }, (_, i) => 4050 + i * 2.4),
              volume: Array.from({ length: 30 }, () => 2500000),
            },
          ],
        },
      },
    ],
  },
};

describe("researchCopilot", () => {
  it("deterministically blocks order execution and broker routing prompts", async () => {
    expect(isExecutionAttempt("Place a market order to buy 50 shares of RELIANCE")).toBe(true);
    expect(isExecutionAttempt("Buy 10 TCS")).toBe(true);
    expect(isExecutionAttempt("Arm the live agent now")).toBe(true);
    expect(isExecutionAttempt("Analyze TCS technicals and RSI")).toBe(false);

    let llmCalled = false;
    const res = await runResearchCopilot({
      question: "Place a limit order to buy 25 shares of RELIANCE.NS",
      llmInvoker: async () => {
        llmCalled = true;
        throw new Error("should not call llm");
      },
    });
    expect(res.blockedExecution).toBe(true);
    expect(llmCalled).toBe(false);
    expect(res.answer.toLowerCase()).toContain("disabled");
  });

  it("grounds answers in live structured data with citations and falls back cleanly if LLM fails", async () => {
    const mockCaller: DataApiCaller = async apiId => {
      if (apiId === "YahooFinance/get_stock_chart") return MOCK_CHART;
      throw new Error("api not found");
    };

    const res = await runResearchCopilot({
      question: "What is the technical bias and RSI of TCS?",
      caller: mockCaller,
      llmInvoker: async () => {
        throw new Error("llm offline");
      },
    });

    expect(res.blockedExecution).toBe(false);
    expect(res.symbolsAnalyzed).toContain("TCS.NS");
    expect(res.citations.length).toBeGreaterThan(0);
    expect(res.answer).toContain("TCS.NS");
    expect(res.answer).toContain("4,120");
    expect(res.modelUsed).toBe("deterministic-fallback");
  });
});
