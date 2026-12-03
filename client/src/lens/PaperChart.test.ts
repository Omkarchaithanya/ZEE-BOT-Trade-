import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AGENT_UNIVERSE, type AgentDecision } from "@shared/lensAgent";
import { PAPER_ANALYST_NOTE_VERSION } from "@shared/lensAnalyst";
import type { BrokerCandle } from "@shared/lensMarket";
import type { PaperChartEvidence } from "@shared/lensPaperCockpit";
import { IntradayPlot, type ChartRange } from "./MarketPanels";
import { PaperChart, paperChartProjection } from "./PaperChart";

const minute = 60_000;
const start = Date.parse("2026-12-03T09:15:00+05:30");
const now = start + 45 * minute + 10_000;
const bars: BrokerCandle[] = Array.from({ length: 30 }, (_, index) => ({
  ts: start + index * minute,
  open: 400 + index,
  high: 402 + index,
  low: 399 + index,
  close: 401 + index,
  volume: 100,
  confirmedAt: start + (index + 1) * minute + 100,
}));
const evidence: PaperChartEvidence = {
  symbol: "RELIANCE",
  state: "live",
  detail: "Fixture-only qualified evidence",
  evidenceAt: now - 1000,
  validUntil: now + 10_000,
  bars,
  overlays: bars.map((bar, index) => ({
    ts: bar.ts,
    ema9: 900 + index,
    ema21: 800 + index,
    priorHigh20: 1000 + index,
    priorLow10: 700 + index,
  })),
};
const fill: AgentDecision = {
  symbol: "RELIANCE",
  strategy: "trend",
  action: "buy",
  side: "buy",
  rule: "Fixture saved action",
  reason: "Fixture only",
  risk: null,
  at: start + 6 * minute + 2000,
  barAt: start + 6 * minute,
  quoteAt: null,
  providerAt: null,
  evidenceUntil: null,
  spreadBps: null,
  meanRangeBps: null,
  quantity: 3,
  fillPrice: 407.25,
  fee: 1,
};
function render(
  chart: PaperChartEvidence | null = evidence,
  journal: readonly AgentDecision[] = [fill],
  clock = now,
  symbol = "RELIANCE"
) {
  return renderToStaticMarkup(
    createElement(PaperChart, {
      symbol,
      chart,
      journal,
      now: clock,
      select: () => {},
    })
  );
}
function renderRange(
  chart: PaperChartEvidence,
  range: ChartRange,
  journal: readonly AgentDecision[] = [fill]
) {
  const projection = paperChartProjection(
    "RELIANCE",
    chart,
    journal,
    range,
    now
  );
  return renderToStaticMarkup(
    createElement(IntradayPlot, {
      bars: projection.bars,
      overlays: projection.overlays,
      markers: projection.markers,
      equity: true,
      intervalMinutes: range === "session" ? 1 : range,
    })
  );
}
function expectBlank(html: string) {
  expect(html).toContain("Chart safely blank");
  expect(html).not.toContain("<svg");
  expect(html).not.toContain("chart-axis");
  expect(html).not.toContain("data-candle-ts");
  expect(html).not.toContain("data-overlay");
  expect(html).not.toContain("data-fill-action");
  expect(html).not.toContain("407.25");
}

describe("owner-gated paper chart", () => {
  it("renders qualified closed candles, only server overlays, accessible controls, and rule interval text", () => {
    const html = render();
    expect(html.match(/data-candle-ts=/g)).toHaveLength(30);
    expect(html).toContain('data-overlay="ema9"');
    expect(html).toContain("EMA 9 900.00");
    expect(html).toContain("EMA 21 800.00");
    expect(html).toContain("Prior-20 high 1,000.00");
    expect(html).toContain("Prior-10 low 700.00");
    expect(html).toContain(
      "decisions use completed 1m plus closed 5m context; changing chart does not change rule interval"
    );
    expect(html.match(/role="tab"/g)).toHaveLength(4);
    expect(html).toContain('role="tablist"');
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('tabindex="0"');
    expect(html.match(/<option /g)).toHaveLength(AGENT_UNIVERSE.length);
    expect(html).not.toContain('value="NIFTY"');
    expect(html).toBe(render());
  });

  it.each([1, 5, 15, "session"] as const)(
    "uses shared closed aggregation for %s",
    range => {
      const projection = paperChartProjection(
        "RELIANCE",
        evidence,
        [],
        range,
        now
      );
      const interval = range === "session" ? 1 : range;
      expect(projection.bars).toHaveLength(30 / interval);
      expect(projection.overlays[0]).toMatchObject({
        ts: start,
        sourceTs: start + (interval - 1) * minute,
        ema9: 900 + interval - 1,
        ema21: 800 + interval - 1,
        priorHigh20: 1000 + interval - 1,
        priorLow10: 700 + interval - 1,
      });
      expect(projection.bars[0].close).toBe(bars[interval - 1].close);
    }
  );

  it("places server values at the final closed 1m timestamp of a displayed 5m bucket", () => {
    const html = renderRange(evidence, 5);
    expect(html).toContain(
      `data-overlay-ts="${start}" data-overlay-source-ts="${start + 4 * minute}"`
    );
    expect(html).toContain("EMA 9 904.00");
    expect(html).not.toContain("EMA 9 900.00");
    expect(html).toContain(`data-fill-bucket-ts="${start + 5 * minute}"`);
  });

  it("never forward fills a missing final 1m overlay or bridges the missing overlay", () => {
    const input = {
      ...evidence,
      overlays: evidence.overlays.filter(
        point => point.ts !== start + 9 * minute
      ),
    };
    const projection = paperChartProjection("RELIANCE", input, [], 5, now);
    expect(projection.overlays[1].ema9).toBeNull();
    const html = renderRange(input, 5, []);
    const ema = html
      .split('data-overlay="ema9"')[1]
      .split('data-overlay="ema21"')[0];
    expect(ema.match(/<circle /g)).toHaveLength(5);
    expect(ema.match(/<line /g)).toHaveLength(3);
    expect(ema).not.toContain("EMA 9 908.00");
  });

  it("preserves missing candle bucket gaps in overlay lines", () => {
    const input = {
      ...evidence,
      bars: bars.filter((_, index) => index < 5 || index >= 10),
    };
    const projection = paperChartProjection("RELIANCE", input, [], 5, now);
    expect(projection.bars).toHaveLength(5);
    const html = renderRange(input, 5, []);
    const ema = html
      .split('data-overlay="ema9"')[1]
      .split('data-overlay="ema21"')[0];
    expect(ema.match(/<line /g)).toHaveLength(3);
    expect(html).not.toContain(`data-candle-ts="${start + 5 * minute}"`);
  });

  it("renders candles without inventing indicators when server overlays are absent", () => {
    const html = render({ ...evidence, overlays: [] });
    expect(html).toContain("data-candle-ts");
    expect(html).not.toContain("data-overlay-ts");
    expect(html).not.toContain("EMA 9 9");
  });

  it("rejects ambiguous duplicate and invalid overlay values without replacing them", () => {
    const input = {
      ...evidence,
      overlays: [
        evidence.overlays[0],
        evidence.overlays[0],
        {
          ...evidence.overlays[1],
          ema9: NaN,
          ema21: -1,
          priorHigh20: Infinity,
          priorLow10: 0,
        },
      ],
    };
    const projection = paperChartProjection("RELIANCE", input, [], 1, now);
    expect(
      projection.overlays
        .slice(0, 2)
        .every(
          point =>
            point.ema9 === null &&
            point.ema21 === null &&
            point.priorHigh20 === null &&
            point.priorLow10 === null
        )
    ).toBe(true);
  });

  it("marks only actual saved hypothetical buy/sell fills, not intents, waits, proposals or missing prices", () => {
    const journal: AgentDecision[] = [
      fill,
      {
        ...fill,
        action: "sell",
        side: "sell",
        at: start + 8 * minute + 5000,
        fillPrice: 409.5,
      },
      { ...fill, action: "intent" },
      { ...fill, action: "hold" },
      { ...fill, action: "abstain", ruleStatus: "wait" },
      { ...fill, action: "blocked" },
      { ...fill, fillPrice: null },
      { ...fill, fillPrice: 0 },
      { ...fill, fillPrice: NaN },
      { ...fill, quantity: null },
      { ...fill, quantity: 0 },
      { ...fill, quantity: 1.5 },
      { ...fill, symbol: "TCS" },
      { ...fill, at: start + 40 * minute },
      { ...fill, at: now + 1 },
    ];
    const html = render(evidence, journal);
    expect(html.match(/data-fill-action=/g)).toHaveLength(2);
    expect(html).toContain('data-fill-action="buy"');
    expect(html).toContain('data-fill-action="sell"');
    expect(html).toContain("Saved hypothetical buy · 3 shares at 407.25");
    expect(html).toContain("journal");
    expect(html).toContain("completed at display");
    expect(html).not.toContain('data-fill-action="intent"');
  });

  it("does not move an actual fill onto the earlier signal bar when its journal bucket is missing or open", () => {
    const input = {
      ...evidence,
      bars: bars.filter(bar => bar.ts !== start + 6 * minute),
    };
    expect(render(input)).not.toContain("data-fill-action");
    const open = {
      ...evidence,
      bars: [{ ...bars[0], ts: now - 10_000, confirmedAt: null }],
    };
    expectBlank(render(open));
  });

  it("does not mark a fill in an incomplete 5m bucket", () => {
    const input = { ...evidence, bars: bars.slice(0, 8) };
    const projection = paperChartProjection("RELIANCE", input, [fill], 5, now);
    expect(projection.bars).toHaveLength(1);
    expect(projection.markers).toHaveLength(0);
  });

  it("shows an honest no-visible-fills message for waits without any marker", () => {
    const html = render(evidence, [
      {
        ...fill,
        action: "abstain",
        ruleStatus: "wait",
        fillPrice: null,
        quantity: null,
      },
    ]);
    expect(html).toContain(
      "No saved hypothetical fills in visible closed buckets."
    );
    expect(html).not.toContain("data-fill-action");
  });

  const groundedWait: AgentDecision = {
    ...fill,
    at: start + 5 * minute + 1000,
    barAt: start + 5 * minute,
    action: "hold",
    side: null,
    ruleStatus: "wait",
    fillPrice: null,
    quantity: null,
    analyst: {
      status: "agrees",
      completedAt: start + 5 * minute,
      noteVersion: PAPER_ANALYST_NOTE_VERSION,
      proposal: {
        stance: "flat",
        preferredRule: "none",
        abstain: false,
        reason: "Selected status is wait; RSI is 60.625.",
        citations: ["selectedStatus", "rsi14"],
      },
    },
  };

  it("puts the latest grounded note beneath its visible reviewed candle while a wait remains unmarked", () => {
    const result = render(evidence, [groundedWait]);
    expect(result).toContain(`data-reviewed-candle="${start + 4 * minute}"`);
    expect(result).toContain(`data-reviewed-close="${start + 5 * minute}"`);
    expect(result.indexOf("paper-chart-note")).toBeGreaterThan(
      result.indexOf("<figcaption>")
    );
    expect(result).toContain("Selected status is wait; RSI is 60.625.");
    expect(result).not.toContain("data-fill-action");
  });

  it("associates an exact five-minute boundary with the preceding visible completed bucket, not the journal-time bucket", () => {
    const projection = paperChartProjection(
      "RELIANCE",
      evidence,
      [groundedWait],
      5,
      now
    );
    expect([...projection.notes.keys()]).toEqual([start]);
    expect(projection.notes.get(start)?.completedAt).toBe(start + 5 * minute);
    const incomplete = {
      ...evidence,
      bars: bars.filter(bar => bar.ts !== start + 3 * minute),
    };
    expect(
      paperChartProjection("RELIANCE", incomplete, [groundedWait], 5, now).notes
        .size
    ).toBe(0);
  });

  it("does not carry notes into a stale receipt, a missing reviewed bar, or an unrelated symbol or close", () => {
    const noReviewedBar = {
      ...evidence,
      bars: bars.filter(bar => bar.ts !== start + 4 * minute),
    };
    for (const result of [
      render({ ...evidence, state: "stale" }, [groundedWait]),
      render(null, [groundedWait]),
      render(noReviewedBar, [groundedWait]),
      render(evidence, [{ ...groundedWait, symbol: "TCS" }]),
      render(evidence, [{ ...groundedWait, barAt: start + 6 * minute }]),
      render(evidence, [
        {
          ...groundedWait,
          analyst: { ...groundedWait.analyst!, noteVersion: undefined },
        },
      ]),
    ]) {
      expect(result).not.toContain("paper-chart-note");
      expect(result).not.toContain("60.625");
    }
  });

  it.each([
    "stale",
    "closed",
    "unconfigured",
    "connecting",
    "disconnected",
    "restricted",
  ] as const)(
    "hides all chart prices/axes/marks for %s despite cached bars",
    state => {
      expectBlank(
        render({ ...evidence, state, detail: "unsafe cached price 407.25" })
      );
    }
  );
  it("stays blank without owner-approved evidence", () =>
    expectBlank(render(null)));
  it("rejects mismatched receipt symbol", () =>
    expectBlank(render({ ...evidence, symbol: "TCS" })));
  it("rejects a selected index outside the eight-name universe", () =>
    expectBlank(render(evidence, [fill], now, "NIFTY")));
  it.each([
    { evidenceAt: null },
    { validUntil: null },
    { evidenceAt: now + 1 },
    { validUntil: now },
    { validUntil: now - 1 },
    { evidenceAt: NaN },
    { evidenceAt: start - 24 * 60 * minute },
  ])("rechecks invalid or expired receipt clocks %o on render", clocks => {
    expectBlank(render({ ...evidence, ...clocks }));
  });
  it("rechecks expiry at the exact deadline without waiting for a new receipt", () => {
    expect(render()).toContain("data-candle-ts");
    expectBlank(render(evidence, [fill], evidence.validUntil!));
  });
  it.each([
    "2026-12-03T15:15:00+05:30",
    "2026-12-03T09:14:59+05:30",
    "2026-12-05T10:00:00+05:30",
  ])(
    "rechecks cash market clock at %s even when a receipt claims live",
    stamp => {
      const clock = Date.parse(stamp);
      expectBlank(
        render(
          { ...evidence, evidenceAt: clock - 1000, validUntil: clock + 10_000 },
          [fill],
          clock
        )
      );
    }
  );
  it("keeps the chart visible while suppressing unvalidated historical proposal prose", () => {
    const legacy = {
      ...groundedWait,
      analyst: {
        ...groundedWait.analyst!,
        noteVersion: undefined,
        proposal: {
          ...groundedWait.analyst!.proposal!,
          reason: "Unvalidated historical fixture text.",
        },
      },
    };
    const result = render(evidence, [legacy]);
    expect(result).toContain("data-candle-ts");
    expect(result).not.toContain("Unvalidated historical fixture text.");
    expect(result).not.toContain("data-reviewed-candle");
  });
});
