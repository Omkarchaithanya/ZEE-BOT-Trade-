import {
  Activity,
  ArrowUpRight,
  LockKeyhole,
  PlugZap,
  Radio,
  ShieldCheck,
} from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { useLocation, useSearch } from "wouter";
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
import { Copilot } from "@/lens/Copilot";
import { useReceiptAge } from "@/lens/receiptClock";
import {
  Benchmarks,
  DepthPanel,
  PricePanel,
  Watchlist,
} from "@/lens/MarketPanels";
import { SignalLab, SignalPreview } from "@/lens/SignalLab";
import BacktestLab from "@/lens/BacktestLab";
import "@/lens/lens.css";

const AgentDesk = lazy(() => import("@/lens/AgentDesk"));
const IntelligenceDesk = lazy(() => import("@/lens/IntelligenceDesk"));
const PaperDesk = lazy(() => import("@/lens/PaperDesk"));
const ShadowDesk = lazy(() => import("@/lens/ShadowDesk"));

const titles: Record<
  string,
  { number: string; title: string; subtitle: string }
> = {
  "/": {
    number: "01",
    title: "Paper Desk",
    subtitle:
      "Review qualified NSE cash evidence, the rules it fired, and hypothetical decisions. Live routing is off.",
  },
  "/market": {
    number: "02",
    title: "Market Terminal",
    subtitle:
      "Follow Indian equities with verified market data and a copilot that shows its sources.",
  },
  "/strategies": {
    number: "02",
    title: "Signal Lab",
    subtitle:
      "See which rule fired, what evidence it used, and when it chose not to act.",
  },
  "/agent": {
    number: "01",
    title: "Live Agent",
    subtitle:
      "Inspect a fixed rule in Decision Preview. Separately, authorize and verify a bounded real-money run.",
  },
  "/research": {
    number: "05",
    title: "Backtest Lab",
    subtitle:
      "Test fixed rules on historical bars and evaluate a later sample separately.",
  },
  "/paper": {
    number: "01",
    title: "Paper Desk",
    subtitle:
      "Review qualified NSE cash evidence, the rules it fired, and hypothetical decisions. Live routing is off.",
  },
  "/shadow": {
    number: "04",
    title: "Shadow Desk",
    subtitle:
      "Hypothetical sampled evidence and isolated policy replay. Not real-money execution.",
  },
  "/intelligence": {
    number: "06",
    title: "Intelligence Desk",
    subtitle:
      "Check NSE market evidence and company filings separately. See what is ready, what is missing, and why it matters.",
  },
};

export default function Home() {
  const [path] = useLocation();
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
    if (requested && INSTRUMENTS.some(item => item.symbol === requested))
      updateSymbol(requested);
  }, [search]);
  const [setup, setSetup] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [now, setNow] = useState(Date.now);
  const auth = useAuth();
  const agentPage = path === "/agent";
  const paperPage = path === "/paper" || path === "/";
  const paperSymbol = AGENT_UNIVERSE.some(item => item.symbol === symbol)
    ? symbol
    : AGENT_UNIVERSE[0].symbol;
  const [previewSymbol, setPreviewSymbol] = useState<string>();
  const marketSymbol = agentPage ? (previewSymbol ?? paperSymbol) : symbol;
  const desk = trpc.lens.market.useQuery(
    { symbol: marketSymbol },
    {
      // Paper renders only its separately qualified, owner-scoped chart projection.
      enabled: !paperPage,
      retry: false,
      refetchInterval: 2000,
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
    ownerId !== undefined &&
    !desk.isPlaceholderData &&
    desk.data?.ownerId === ownerId &&
    desk.data.symbol === marketSymbol
      ? desk.data
      : undefined;
  const instrument =
    INSTRUMENTS.find(item => item.symbol === marketSymbol) ??
    INSTRUMENTS.find(item => item.symbol === "RELIANCE")!;
  const title = titles[path] ?? titles["/"];
  // Even if a tab is suspended or the next request fails, an expired packet must stop looking live.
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
    if (ownerId !== undefined)
      void queryClient.invalidateQueries({
        queryKey: getQueryKey(trpc.lens.market),
      });
  }, [queryClient, ownerId]);
  // Advance the server clock by receipt age, but fail closed if the local clock is ahead.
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
  const showConnection = state === "unconfigured" || state === "restricted";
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

  return (
    <Shell
      state={evidenceState}
      selectedSymbol={paperPage ? paperSymbol : symbol}
      showFeedBadge={!paperPage}
      showClock={!paperPage || workspaceAccess}
      openSetup={setup}
      setOpenSetup={setSetup}
      signedIn={auth.isAuthenticated}
      accountName={auth.user?.name}
      logout={logout}
    >
      <div className="workspace-heading">
        <div>
          <div className="eyebrow workspace-overline">
            {(!paperPage || workspaceAccess) && <span>{title.number}</span>}
            <i /> INDIAN MARKETS
          </div>
          <h1>{title.title}</h1>
          <p>{title.subtitle}</p>
        </div>
        <button
          className="lens-btn primary page-setup"
          type="button"
          onClick={() => setSetup(true)}
        >
          <PlugZap size={16} />{" "}
          {!paperPage && showConnection ? "Connect live feed" : "Feed settings"}{" "}
          <ArrowUpRight size={15} />
        </button>
      </div>
      {path === "/market" ? (
        <>
          <div
            className={`desk-notice ${state === "live" ? "notice-live" : ""}`}
          >
            <span className="desk-notice-icon">
              {state === "live" ? <Activity size={17} /> : <Radio size={17} />}
            </span>
            <div>
              <strong>
                {state === "live"
                  ? "Verified streaming data"
                  : showConnection
                    ? "Live feed is not connected for this session"
                    : state === "closed"
                      ? "Continuous session is closed"
                      : "Live quote not verified"}
              </strong>
              <span>
                {state === "live"
                  ? "Upstox V3 · NSE cash equities and indices"
                  : showConnection
                    ? "No delayed or simulated prices are shown in this workspace."
                    : detail}
              </span>
            </div>
            <span className="notice-mode">
              <ShieldCheck size={14} /> OBSERVATION ONLY
            </span>
          </div>
          <Benchmarks quotes={quotes} symbol={symbol} select={setSymbol} />
          <div className="terminal-columns">
            <div className="terminal-stack">
              <PricePanel
                instrument={instrument}
                select={setSymbol}
                quote={quote}
                bars={sessionData?.bars ?? []}
                state={state}
                source={sessionData?.source ?? "Upstox V3"}
                detail={detail}
                setup={() => setSetup(true)}
              />
              <Watchlist quotes={quotes} symbol={symbol} select={setSymbol} />
            </div>
            <div className="terminal-stack">
              <Copilot
                key={ownerId ?? "locked"}
                symbol={symbol}
                signedIn={auth.isAuthenticated}
                allowed={workspaceAccess}
                signIn={() => startLogin()}
              />
              <DepthPanel instrument={instrument} quote={quote} />
              <SignalPreview instrument={instrument} signal={signals?.trend} />
            </div>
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
      ) : path === "/strategies" ? (
        <SignalLab
          instrument={instrument}
          select={setSymbol}
          signals={signals}
          continuous={
            signalsFresh ? (sessionData?.eligibility.contiguousCandles ?? 0) : 0
          }
        />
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
            <h2>Private hypothetical workspace</h2>
            <p>
              Verified owner access is required. Quotes, virtual inventory and
              hypothetical returns are withheld.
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
          <h2>Private historical workspace</h2>
          <p>
            {auth.isAuthenticated
              ? "Set the project’s owner email to match your Manus account to unlock this desk."
              : "Sign in to test fixed rules against your own timestamped data."}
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
          <i /> ZEE-BOT · INDIA / ASIA-KOLKATA
        </span>
        <span>Paper results are hypothetical. Live routing is off.</span>
      </footer>
    </Shell>
  );
}
