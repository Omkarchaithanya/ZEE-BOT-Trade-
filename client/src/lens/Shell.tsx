import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  ChartNoAxesCombined,
  ChevronRight,
  CircleHelp,
  Filter,
  FlaskConical,
  Globe,
  Hexagon,
  Layers,
  LayoutDashboard,
  LockKeyhole,
  Microscope,
  Palette,
  PlugZap,
  Radio,
  ScanLine,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { startLogin } from "@/const";
import type { MarketState } from "@shared/lensMarket";
import { clockTime, stateName } from "./format";

const intelligenceLinks = [
  {
    to: "/market",
    label: "Market Terminal",
    crumb: "Market Terminal · Live NSE & Global",
    icon: LayoutDashboard,
  },
  {
    to: "/orderblock",
    label: "Order Blocks",
    crumb: "Order Block & Flow Terminal · 220 NSE F&O",
    icon: Layers,
  },
  {
    to: "/algolab",
    label: "Algo Testing Lab",
    crumb: "Algo & Strategy Testing Lab · Import, Arena & Auto-Improve",
    icon: FlaskConical,
  },
  {
    to: "/analyze",
    label: "Stock Deep-Dive",
    crumb: "Stock Deep-Dive · Technicals, Financials & Filings",
    icon: Microscope,
  },
  {
    to: "/screener",
    label: "Stock Screener",
    crumb: "Multi-Metric Stock Screener",
    icon: Filter,
  },
  {
    to: "/macro",
    label: "Macro & Global",
    crumb: "Macro, Forex, Crypto & Options",
    icon: Globe,
  },
];

const deskLinks = [
  {
    to: "/strategies",
    label: "Signal Lab",
    crumb: "Signal Lab · Quant Rules",
    icon: ChartNoAxesCombined,
  },
  {
    to: "/paper",
    label: "Paper Desk",
    crumb: "Paper Desk · Hypothetical",
    icon: FlaskConical,
  },
  {
    to: "/shadow",
    label: "Shadow Desk",
    crumb: "Shadow Desk · Hypothetical",
    icon: Radio,
  },
  {
    to: "/intelligence",
    label: "Filings Guard",
    crumb: "Intelligence Desk",
    icon: ShieldCheck,
  },
  {
    to: "/research",
    label: "Backtest Lab",
    crumb: "Backtest Lab",
    icon: FlaskConical,
  },
  {
    to: "/agent",
    label: "Live Agent",
    crumb: "Live Agent · Routing off",
    icon: ScanLine,
  },
];

const allLinks = [...intelligenceLinks, ...deskLinks];

export function BrandMark({ small = false }: { small?: boolean }) {
  return (
    <div className={`lens-logo${small ? " small" : ""}`} aria-hidden="true">
      <Hexagon />
      <svg viewBox="0 0 24 24" fill="none">
        <path
          d="m5 15 5-5 4 3 5-6m-4 0h4v4"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export function FeedBadge({
  state,
  liveResearch = false,
}: {
  state: MarketState;
  liveResearch?: boolean;
}) {
  if (liveResearch) {
    return (
      <span className="lens-chip feed-chip is-live">
        <i />
        LIVE DATA
      </span>
    );
  }
  return (
    <span className={`lens-chip feed-chip is-${state}`}>
      <i />
      {stateName[state]}
    </span>
  );
}

function DeskClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span className="desk-clock" title="Indian Standard Time">
      <span>{clockTime.format(now)}</span> <small>IST</small>
    </span>
  );
}

type DeskThemeId = "quant-cyan" | "bloomberg-amber" | "daylight";

const DESK_THEME_KEY = "zeebot_desk_theme_v1";

const DESK_THEMES: Array<{ id: DeskThemeId; label: string; dot: string }> = [
  { id: "quant-cyan", label: "AI Cyan", dot: "#22d3ee" },
  { id: "bloomberg-amber", label: "Amber", dot: "#f59e0b" },
  { id: "daylight", label: "Light", dot: "#0284c7" },
];

function ThemeSwitcher() {
  const [theme, setTheme] = useState<DeskThemeId>(() => {
    if (typeof window === "undefined") return "quant-cyan";
    const saved = window.localStorage.getItem(DESK_THEME_KEY);
    if (
      saved === "quant-cyan" ||
      saved === "bloomberg-amber" ||
      saved === "daylight"
    ) {
      return saved;
    }
    return "quant-cyan";
  });

  useEffect(() => {
    document.documentElement.dataset.deskTheme = theme;
    try {
      window.localStorage.setItem(DESK_THEME_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  return (
    <div className="theme-switcher" role="group" aria-label="Color theme">
      <Palette size={13} className="theme-switcher-icon" aria-hidden="true" />
      {DESK_THEMES.map(item => (
        <button
          key={item.id}
          type="button"
          className={`theme-pill${theme === item.id ? " is-active" : ""}`}
          onClick={() => setTheme(item.id)}
          aria-pressed={theme === item.id}
        >
          <span className="theme-dot" style={{ background: item.dot }} />
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function Shell({
  children,
  state,
  selectedSymbol,
  showFeedBadge = true,
  liveResearchBadge = false,
  showClock = true,
  openSetup,
  setOpenSetup,
  signedIn,
  accountName,
  logout,
}: {
  children: ReactNode;
  state: MarketState;
  selectedSymbol?: string;
  showFeedBadge?: boolean;
  liveResearchBadge?: boolean;
  showClock?: boolean;
  openSetup: boolean;
  setOpenSetup: (v: boolean) => void;
  signedIn: boolean;
  accountName?: string | null;
  logout: () => void;
}) {
  const [path] = useLocation();
  const normalizedUrl =
    path === "/"
      ? "/market"
      : path.startsWith("/analyze")
        ? "/analyze"
        : path;
  const active = allLinks.find(item => item.to === normalizedUrl) ?? allLinks[0];

  const renderLink = ({
    to,
    label,
    icon: Icon,
  }: (typeof allLinks)[number]) => {
    const isActive = normalizedUrl === to;
    const href =
      selectedSymbol && (to === "/strategies" || to === "/paper" || to === "/intelligence")
        ? `${to}?symbol=${encodeURIComponent(selectedSymbol)}`
        : to;
    return (
      <Link
        href={href}
        key={to}
        aria-label={to === "/agent" ? "Live Agent · routing off" : label}
        aria-current={isActive ? "page" : undefined}
        className={`rail-link${isActive ? " active" : ""}${
          to === "/agent" ? " rail-live-secondary" : ""
        }`}
        title={label}
      >
        <Icon size={16} />
        <span>{label}</span>
        {to === "/agent" ? (
          <small className="rail-routing-off">Off</small>
        ) : isActive ? (
          <ChevronRight className="nav-arrow" size={14} />
        ) : null}
      </Link>
    );
  };

  return (
    <div className="lens-shell">
      <aside className="lens-sidebar">
        <Link
          href="/"
          className="lens-brand"
          aria-label="ZEE-BOT Trade Pro home"
        >
          <BrandMark />
          <span>
            <strong>
              ZEE<span>-BOT</span>
            </strong>
            <small>NSE &amp; global · live intelligence</small>
          </span>
        </Link>

        <div className="rail-block" style={{ marginBottom: 14 }}>
          <p className="eyebrow rail-label">INTELLIGENCE</p>
          <nav aria-label="Financial intelligence navigation">
            {intelligenceLinks.map(renderLink)}
          </nav>
        </div>

        <div className="rail-block">
          <p className="eyebrow rail-label">TRADING DESK</p>
          <nav aria-label="Trading desk navigation">
            {deskLinks.map(renderLink)}
          </nav>
        </div>

        <div className="rail-bottom">
          <button
            className="rail-link"
            type="button"
            onClick={() => setOpenSetup(true)}
            title="Optional broker feed configuration"
          >
            <PlugZap size={16} />
            <span>Broker Setup</span>
          </button>
          <div className="rail-promise">
            <span className="shield-tile">
              <ShieldCheck size={17} />
            </span>
            <div>
              <strong>Paper &amp; Research</strong>
              <small>Live routing off</small>
            </div>
          </div>
          <div className="rail-foot">
            <span>ZEE-BOT PRO</span>
            {showClock && <span>V2.0</span>}
          </div>
        </div>
      </aside>

      <div className="desk-frame">
        <header className="desk-header">
          <div className="desk-crumb">
            <span>Workspace</span>
            <ChevronRight size={13} />
            <strong>{active.crumb}</strong>
          </div>
          <div className="desk-tools">
            <ThemeSwitcher />
            {showClock && <DeskClock />}
            {showFeedBadge && (
              <FeedBadge state={state} liveResearch={liveResearchBadge} />
            )}
            <button
              type="button"
              className="header-help"
              aria-label="Broker feed setup and usage information"
              onClick={() => setOpenSetup(true)}
            >
              <CircleHelp size={18} />
            </button>
          </div>
        </header>
        <main className="desk-main">{children}</main>
      </div>

      <Dialog open={openSetup} onOpenChange={setOpenSetup}>
        <DialogContent className="setup-dialog" showCloseButton={false}>
          <button
            type="button"
            className="plain-icon setup-close"
            aria-label="Close setup"
            onClick={() => setOpenSetup(false)}
          >
            <X size={18} />
          </button>
          <div className="dialog-symbol">
            <Radio size={22} />
          </div>
          <DialogTitle>Optional Broker &amp; Owner Desk Setup</DialogTitle>
          <DialogDescription>
            Market Terminal, Stock Deep-Dive, Screener, Macro &amp; Global, and
            AI Financial Copilot run live out of the box. Configure Upstox
            credentials below only if you want owner-scoped Upstox V3 streaming
            or private Paper/Shadow ledgers.
          </DialogDescription>
          <ol className="setup-steps">
            <li>
              <span>1</span>
              <div>
                <strong>Sign in with Manus</strong>
                <p>
                  Use the same account email that owns your private Paper &amp;
                  Shadow workspaces.
                </p>
              </div>
            </li>
            <li>
              <span>2</span>
              <div>
                <strong>Optional: Upstox V3 read-only Analytics token</strong>
                <p>
                  Open{" "}
                  <a
                    href="https://account.upstox.com/developer/apps"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Upstox Developer Apps <ArrowUpRight size={12} />
                  </a>{" "}
                  and configure <code>UPSTOX_ANALYTICS_TOKEN</code> and{" "}
                  <code>LENS_OWNER_EMAIL</code> on the server.
                </p>
              </div>
            </li>
            <li>
              <span>3</span>
              <div>
                <strong>Optional: NSE corporate filings guard</strong>
                <p>
                  Store <code>STOCKINSIGHTS_API_KEY</code> and set{" "}
                  <code>LENS_DISCLOSURES_ALLOWED=true</code> for real-money
                  entry guards.
                </p>
              </div>
            </li>
          </ol>
          <div className="setup-private">
            <LockKeyhole size={15} />
            <span>
              Live broker routing remains disabled by default. AI Copilot cannot
              place, modify, or cancel orders.
            </span>
          </div>
          <div className="setup-actions">
            {!signedIn ? (
              <button
                type="button"
                className="lens-btn primary"
                onClick={() => startLogin()}
              >
                Sign in <ArrowDownRight size={15} />
              </button>
            ) : (
              <div className="setup-user">
                <Activity size={16} />{" "}
                {accountName ? `Signed in as ${accountName}` : "Signed in"}
                <button type="button" onClick={logout}>
                  Sign out
                </button>
              </div>
            )}
            <a
              className="lens-btn"
              href="https://upstox.com/developer/api-documentation/analytics-token/"
              target="_blank"
              rel="noreferrer"
            >
              Token guide <ArrowUpRight size={15} />
            </a>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
