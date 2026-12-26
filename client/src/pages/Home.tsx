import { ArrowUpRight, LockKeyhole, PlugZap } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { useLocation, useRoute, useSearch } from "wouter";
import {
  INSTRUMENTS,
  isRegularMarketWindow,
  type MarketState,
} from "@shared/lensMarket";
import { AGENT_UNIVERSE } from "@shared/lensAgent";
import { LIVE_QUOTE_MAX_AGE_MS } from "@shared/lensLimits";
import type { EvidenceSummary } from "@shared/lensEvidence";
import type { Signal, StrategyId } from "@shared/lensStrategy";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";
import { Shell } from "@/lens/Shell";
import { useReceiptAge } from "@/lens/receiptClock";
import { SignalLab } from "@/lens/SignalLab";
import { LiveQuantSignalsPanel } from "@/lens/LiveQuantSignalsPanel";
import BacktestLab from "@/lens/BacktestLab";
import LiveMarketDesk from "@/lens/LiveMarketDesk";
import "@/lens/lens.css";

const StockDeepDiveDesk = lazy(() => import("@/lens/StockDeepDiveDesk"));
const StockScreenerDesk = lazy(() => import("@/lens/StockScreenerDesk"));
const MacroCrossAssetDesk = lazy(() => import("@/lens/MacroCrossAssetDesk"));
const OrderBlockDesk = lazy(() => import("@/lens/OrderBlockDesk"));
const AlgoTestingDesk = lazy(() => import("@/lens/AlgoTestingDesk"));
const AgentDesk = lazy(() => import("@/lens/AgentDesk"));
const IntelligenceDesk = lazy(() => import("@/lens/IntelligenceDesk"));
const PaperDesk = lazy(() => import("@/lens/PaperDesk"));
const ShadowDesk = lazy(() => import("@/lens/ShadowDesk"));

const titles: Record<
  string,
  { number: string; eyebrow: string; title: string; subtitle: string }
> = {
  "/": {
    number: "01",
    eyebrow: "INDIAN & GLOBAL MARKETS",
    title: "Market Terminal",
    subtitle:
      "Live Indian NSE/BSE and global OHLCV charts, multi-stock relative comparison, deterministic technical indicators, and source-cited AI Financial Copilot.",
  },
  "/market": {
    number: "01",
    eyebrow: "INDIAN & GLOBAL MARKETS",
    title: "Market Terminal",
    subtitle:
      "Live Indian NSE/BSE and global OHLCV charts, multi-stock relative comparison, deterministic technical indicators, and source-cited AI Financial Copilot.",
  },
  "/orderblock": {
    number: "02",
    eyebrow: "INSTITUTIONAL FLOW · TREDYE ENGINE",
    title: "Order Block & Flow Terminal",
    subtitle:
      "220 NSE F&O order-flow confluence, Volume-at-Price POC ladders, backtested causal Order Blocks (OB_RULES), alerts, and retest backtester. Manual review only.",
  },
  "/algolab": {
    number: "03",
    eyebrow: "ALGO TESTING & OPTIMIZATION LAB",
    title: "Algo Testing Lab",
    subtitle:
      "Import and test other traders' strategies on live NSE & global data, run 70/30 Walk-Forward & 250-run Monte Carlo stress tests, compare algos head-to-head, and auto-backtest improved variants.",
  },
  "/analyze": {
    number: "02",
    eyebrow: "EQUITY RESEARCH",
    title: "Stock Deep-Dive",
    subtitle:
      "Company profile, deterministic EMA/RSI/MACD/Bollinger telemetry, analyst targets, institutional holders, financial statements, and earnings filings.",
  },
  "/screener": {
    number: "03",
    eyebrow: "MULTI-METRIC SCANNER",
    title: "Stock Screener",
    subtitle:
      "Filter and rank Indian NSE bluechips and global leaders by technical bias, RSI regime, EMA 50/200 trend alignment, momentum, and volatility.",
  },
  "/macro": {
    number: "04",
    eyebrow: "CROSS-ASSET INTELLIGENCE",
    title: "Macro, Forex, Crypto & Options",
    subtitle:
      "US Treasury yield curve, live USD/INR and global currency converter, 24/7 crypto snapshots, commodities, and US options chain explorer.",
  },
  "/strategies": {
    number: "05",
    eyebrow: "QUANT RULES",
    title: "Signal Lab",
    subtitle:
      "Evaluate deterministic trend, breakout, and mean-reversion signals across live NSE equities alongside Upstox candle rules.",
  },
  "/paper": {
    number: "06",
    eyebrow: "HYPOTHETICAL LEDGER",
    title: "Paper Desk",
    subtitle:
      "Review qualified NSE cash evidence, the rules it fired, and hypothetical decisions. Live routing is off.",
  },
  "/shadow": {
    number: "07",
    eyebrow: "POLICY REPLAY",
    title: "Shadow Desk",
    subtitle:
      "Hypothetical sampled evidence and isolated policy replay. Not real-money execution.",
  },
  "/intelligence": {
    number: "08",
    eyebrow: "DISCLOSURE GUARD",
    title: "Intelligence Desk",
    subtitle:
      "Check NSE market evidence and company filings separately. See what is ready, what is missing, and why it matters.",
  },
  "/research": {
    number: "09",
    eyebrow: "HISTORICAL VALIDATION",
    title: "Backtest Lab",
    subtitle:
      "Test fixed rules on historical bars and evaluate a later sample separately.",
  },
  "/agent": {
    number: "10",
    eyebrow: "CONTROL ROOM · ROUTING OFF",
    title: "Live Agent",
    subtitle:
      "Inspect a fixed rule in Decision Preview. Real-money broker routing stays disabled unless explicitly verified and armed.",
  },
};

export default function Home() {
  const [path] = useLocation();
  const [matchAnalyze, analyzeParams] = useRoute("/analyze/:symbol");
  const search = useSearch();

  const [symbol, updateSymbol] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get("symbol");
    return INSTRUMENTS.some(item => item.symbol === requested)
      ? requested!
      : "RELIANCE";
  });

  const setSymbol = (next: string) => {
    if (!INSTRUMENTS.some(item => item.symbol === next)) return;
    updateSymbol(next);
    const url = new URL(window.location.href);
    url.searchParams.set("symbol", next);
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`
    );
  };

  useEffect(() => {
    const requested = new URLSearchParams(search).get("symbol");
    if (requested && INSTRUMENTS.some(item => item.symbol === requested)) {
      updateSymbol(requested);
    }
  }, [search]);

  const [setup, setSetup] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [now, setNow] = useState(Date.now);
  const auth = useAuth();

  const isLiveResearchRoute =
    path === "/" ||
    path === "/market" ||
    path === "/orderblock" ||
    path === "/algolab" ||
    path === "/analyze" ||
    matchAnalyze ||
    path === "/screener" ||
    path === "/macro";

  const agentPage = path === "/agent";
  const paperPage = path === "/paper";
  const paperSymbol = AGENT_UNIVERSE.some(item => item.symbol === symbol)
    ? symbol
    : AGENT_UNIVERSE[0].symbol;
  const [previewSymbol, setPreviewSymbol] = useState<string>();
  const marketSymbol = agentPage ? (previewSymbol ?? paperSymbol) : symbol;

  const desk = trpc.lens.market.useQuery(
    { symbol: marketSymbol },
    {
      enabled: !paperPage && !isLiveResearchRoute,
      retry: false,
      refetchInterval: 4000,
      staleTime: 0,
      refetchOnWindowFocus: true,
    }
  );

  const access = trpc.lens.deskAccess.useQuery(undefined, {
    enabled: auth.isAuthenticated && !loggingOut,
    retry: false,
    refetchInterval: 4000,
    refetchOnWindowFocus: true,
  });

  const queryClient = useQueryClient();
  const accessReceiptAge = useReceiptAge(access.dataUpdatedAt, now);
  const receiptAge = useReceiptAge(desk.dataUpdatedAt, now);

  const workspaceAccess = Boolean(
    auth.user &&
      !loggingOut &&
      !access.isError &&
      accessReceiptAge < 12_000 &&
      access.data?.workspaceAccess &&
      access.data.ownerId === auth.user.id
  );
  const ownerId = workspaceAccess ? auth.user?.id : undefined;

  const sessionData =
    !paperPage &&
    !isLiveResearchRoute &&
    ownerId !== undefined &&
    !desk.isPlaceholderData &&
    desk.data?.ownerId === ownerId &&
    desk.data.symbol === marketSymbol
      ? desk.data
      : undefined;

  const instrument =
    INSTRUMENTS.find(item => item.symbol === marketSymbol) ??
    INSTRUMENTS.find(item => item.symbol === "RELIANCE")!;

  const titleKey = matchAnalyze ? "/analyze" : path;
  const title = titles[titleKey] ?? titles["/"];

  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 1000);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("pageshow", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("pageshow", update);
    };
  }, []);

  useEffect(() => {
    if (ownerId !== undefined) {
      void queryClient.invalidateQueries({
        queryKey: getQueryKey(trpc.lens.market),
      });
    }
  }, [queryClient, ownerId]);

  const estimatedServerNow = sessionData
    ? Math.max(now, sessionData.serverAt + receiptAge)
    : now;

  const quotes =
    sessionData?.quotes.map(q => {
      if (q.state !== "live") return q;
      const oldest = Math.min(
        q.exchangeAt ?? 0,
        q.providerAt ?? 0,
        q.receivedAt ?? 0
      );
      const item = INSTRUMENTS.find(i => i.symbol === q.symbol)!;
      const state: MarketState = desk.isError
        ? "disconnected"
        : !isRegularMarketWindow(item, estimatedServerNow)
          ? "closed"
          : receiptAge > 7000 ||
              estimatedServerNow - oldest >= LIVE_QUOTE_MAX_AGE_MS
            ? "stale"
            : "live";
      return state === "live"
        ? q
        : {
            ...q,
            state,
            price: null,
            previousClose: null,
            volume: null,
            depth: [],
            spreadBps: null,
          };
    }) ?? [];

  const quote = quotes.find(item => item.symbol === marketSymbol);
  const state: MarketState = desk.isError
    ? "disconnected"
    : (quote?.state ??
      sessionData?.state ??
      (desk.data?.state === "unconfigured"
        ? "unconfigured"
        : desk.data && !auth.loading
          ? "restricted"
          : "connecting"));

  const rawEvidence = (
    sessionData as typeof sessionData & { evidence?: EvidenceSummary }
  )?.evidence;
  const evidence =
    state === "live" &&
    !desk.isError &&
    rawEvidence?.state === "live" &&
    rawEvidence.symbol === marketSymbol &&
    rawEvidence.validUntil !== null &&
    estimatedServerNow < rawEvidence.validUntil &&
    isRegularMarketWindow(instrument, estimatedServerNow)
      ? rawEvidence
      : undefined;

  const evidenceState: MarketState =
    path === "/intelligence" && state === "live" && !evidence ? "stale" : state;

  const detail = desk.isError
    ? "The terminal cannot reach the market service. Live values are withheld."
    : state === "stale" && sessionData?.state === "live"
      ? "The last quote is too old to use. Waiting for a fresh streaming update."
      : state === "closed" && sessionData?.state === "live"
        ? "The continuous session has ended. Retained candles are not live."
        : (sessionData?.detail ??
          (state === "restricted"
            ? "Private owner sign-in and feed configuration are required."
            : state === "unconfigured"
              ? "Private owner sign-in and the read-only feed setup are required."
              : "Checking this instrument’s connection…"));

  const signalValidUntil = sessionData?.eligibility.signalValidUntil ?? null;
  const signalsFresh =
    state === "live" &&
    signalValidUntil !== null &&
    estimatedServerNow < signalValidUntil;

  const signals =
    state === "live" && sessionData?.signals
      ? (Object.fromEntries(
          Object.entries(sessionData.signals).map(([id, signal]) => [
            id,
            signalsFresh
              ? signal
              : signal.status === "warming"
                ? { ...signal, asOf: null }
                : {
                    strategy: id,
                    status: "unavailable",
                    rule: "Fresh confirmed candle required",
                    reason:
                      "Retained candle-derived signals are withheld until fresh evidence qualifies.",
                    asOf: null,
                  },
          ])
        ) as Record<StrategyId, Signal>)
      : undefined;

  async function logout() {
    setLoggingOut(true);
    const queryKey = getQueryKey(trpc.lens);
    await queryClient.cancelQueries({ queryKey });
    try {
      await auth.logout();
    } catch {
      setSetup(true);
    } finally {
      await queryClient.resetQueries({ queryKey });
      setLoggingOut(false);
    }
  }

  const analyzeSymbol =
    matchAnalyze && analyzeParams?.symbol
      ? decodeURIComponent(analyzeParams.symbol)
      : new URLSearchParams(search).get("symbol") ?? "RELIANCE.NS";

  return (
    <Shell
      state={evidenceState}
      selectedSymbol={paperPage ? paperSymbol : symbol}
      showFeedBadge={!paperPage}
      liveResearchBadge={isLiveResearchRoute}
      showClock={true}
      openSetup={setup}
      setOpenSetup={setSetup}
      signedIn={auth.isAuthenticated}
      accountName={auth.user?.name}
      logout={logout}
    >
      <div className="workspace-heading">
        <div>
          <div className="eyebrow workspace-overline">
            <span>{title.number}</span>
            <i /> {title.eyebrow}
          </div>
          <h1>{title.title}</h1>
          <p>{title.subtitle}</p>
        </div>
        <button
          className="lens-btn page-setup"
          type="button"
          onClick={() => setSetup(true)}
        >
          <PlugZap size={15} /> Broker settings <ArrowUpRight size={14} />
        </button>
      </div>

      {path === "/" || path === "/market" ? (
        <LiveMarketDesk
          initialSymbol={
            new URLSearchParams(search).get("symbol") ?? "RELIANCE.NS"
          }
        />
      ) : path === "/orderblock" ? (
        <Suspense
          fallback={
            <div className="lens-card fin-empty-box" role="status">
              Loading Order Block &amp; Flow Terminal…
            </div>
          }
        >
          <OrderBlockDesk />
        </Suspense>
      ) : path === "/algolab" ? (
        <Suspense
          fallback={
            <div className="lens-card fin-empty-box" role="status">
              Loading Algo Testing Lab…
            </div>
          }
        >
          <AlgoTestingDesk />
        </Suspense>
      ) : path === "/analyze" || matchAnalyze ? (
        <Suspense
          fallback={
            <div className="lens-card fin-empty-box" role="status">
              Loading Stock Deep-Dive workspace…
            </div>
          }
        >
          <StockDeepDiveDesk initialSymbol={analyzeSymbol} />
        </Suspense>
      ) : path === "/screener" ? (
        <Suspense
          fallback={
            <div className="lens-card fin-empty-box" role="status">
              Loading Stock Screener…
            </div>
          }
        >
          <StockScreenerDesk />
        </Suspense>
      ) : path === "/macro" ? (
        <Suspense
          fallback={
            <div className="lens-card fin-empty-box" role="status">
              Loading Macro &amp; Cross-Asset Desk…
            </div>
          }
        >
          <MacroCrossAssetDesk />
        </Suspense>
      ) : path === "/strategies" ? (
        <>
          <LiveQuantSignalsPanel />
          <div style={{ marginTop: 18 }}>
            <SignalLab
              instrument={instrument}
              select={setSymbol}
              signals={signals}
              continuous={
                signalsFresh
                  ? (sessionData?.eligibility.contiguousCandles ?? 0)
                  : 0
              }
            />
          </div>
        </>
      ) : path === "/intelligence" ? (
        <Suspense
          fallback={
            <div className="lens-card access-card" role="status">
              Loading Intelligence Desk…
            </div>
          }
        >
          <IntelligenceDesk
            key={ownerId ?? "locked"}
            instrument={instrument}
            select={setSymbol}
            state={evidenceState}
            detail={
              evidenceState === "stale" && state === "live"
                ? "The evidence validity window has expired. Waiting for a new verified packet."
                : detail
            }
            evidence={evidence}
            serverNow={estimatedServerNow}
            signalValidUntil={signalValidUntil}
            ownerId={ownerId}
            signedIn={auth.isAuthenticated}
            signIn={() => startLogin()}
            openSetup={() => setSetup(true)}
          />
        </Suspense>
      ) : agentPage ? (
        <Suspense
          fallback={
            <div className="lens-card access-card" role="status">
              Loading live control room…
            </div>
          }
        >
          <AgentDesk
            key={ownerId ?? "locked"}
            ownerId={ownerId}
            signedIn={auth.isAuthenticated}
            signIn={() => startLogin()}
            openSetup={() => setSetup(true)}
            now={now}
            selectedSymbol={symbol}
            selectPreviewSymbol={setPreviewSymbol}
            previewMarket={{
              symbol: marketSymbol,
              state,
              detail,
              evidence,
              now: estimatedServerNow,
              signalValidUntil,
            }}
          />
        </Suspense>
      ) : paperPage || path === "/shadow" ? (
        workspaceAccess && ownerId !== undefined ? (
          <Suspense
            fallback={
              <div className="lens-card access-card" role="status">
                Loading hypothetical workspace…
              </div>
            }
          >
            {paperPage ? (
              <PaperDesk
                key={ownerId}
                ownerId={ownerId}
                signedIn={auth.isAuthenticated}
                signIn={() => startLogin()}
                openSetup={() => setSetup(true)}
                now={now}
                selectedSymbol={paperSymbol}
                selectSymbol={setSymbol}
              />
            ) : (
              <ShadowDesk
                key={ownerId}
                ownerId={ownerId}
                signedIn={auth.isAuthenticated}
                signIn={() => startLogin()}
                openSetup={() => setSetup(true)}
                now={now}
              />
            )}
          </Suspense>
        ) : (
          <section className="lens-card access-card">
            <LockKeyhole size={22} />
            <h2>Owner-scoped hypothetical ledger</h2>
            <p>
              Sign in and set <code>LENS_OWNER_EMAIL</code> to unlock private
              Paper &amp; Shadow trading ledgers. All live market research,
              Stock Deep-Dive, Screener, Macro &amp; AI Copilot workspaces
              remain open without broker credentials.
            </p>
            <button
              className="lens-btn primary"
              type="button"
              onClick={
                auth.isAuthenticated ? () => setSetup(true) : () => startLogin()
              }
            >
              {auth.isAuthenticated
                ? "Verify owner access"
                : "Sign in as owner"}
            </button>
          </section>
        )
      ) : workspaceAccess ? (
        <BacktestLab key={ownerId} />
      ) : (
        <section className="lens-card access-card">
          <span className="section-icon">
            <LockKeyhole size={22} />
          </span>
          <h2>Owner-scoped historical backtest desk</h2>
          <p>
            {auth.isAuthenticated
              ? "Set LENS_OWNER_EMAIL to match your Manus account to unlock custom CSV backtesting."
              : "Sign in to run custom historical rule backtests against your own datasets."}
          </p>
          {!auth.isAuthenticated ? (
            <button
              className="lens-btn primary"
              type="button"
              onClick={() => startLogin()}
            >
              Sign in with Manus <ArrowUpRight size={14} />
            </button>
          ) : (
            <button
              className="lens-btn"
              type="button"
              onClick={() => setSetup(true)}
            >
              See setup <ArrowUpRight size={14} />
            </button>
          )}
        </section>
      )}

      <footer className="desk-footer">
        <span>
          <i /> ZEE-BOT TRADE PRO · INDIA NSE/BSE &amp; GLOBAL INTELLIGENCE
        </span>
        <span>
          Research &amp; hypothetical paper ledgers only. Live broker routing is
          disabled.
        </span>
      </footer>
    </Shell>
  );
}
