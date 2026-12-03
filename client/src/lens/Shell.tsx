import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  ChartNoAxesCombined,
  ChevronRight,
  CircleHelp,
  FlaskConical,
  Hexagon,
  LayoutDashboard,
  LockKeyhole,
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

const links = [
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
    to: "/market",
    label: "Market Terminal",
    crumb: "Market Terminal",
    icon: LayoutDashboard,
  },
  {
    to: "/strategies",
    label: "Signal Lab",
    crumb: "Signal Lab",
    icon: ChartNoAxesCombined,
  },
  {
    to: "/intelligence",
    label: "Intelligence",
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
export function FeedBadge({ state }: { state: MarketState }) {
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

export function Shell({
  children,
  state,
  selectedSymbol,
  showFeedBadge = true,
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
  showClock?: boolean;
  openSetup: boolean;
  setOpenSetup: (v: boolean) => void;
  signedIn: boolean;
  accountName?: string | null;
  logout: () => void;
}) {
  const [path] = useLocation();
  const url = path === "/" ? "/paper" : path;
  const active = links.find(item => item.to === url) ?? links[0];
  return (
    <div className="lens-shell">
      <aside className="lens-sidebar">
        <Link
          href="/"
          className="lens-brand"
          aria-label="ZEE-BOT Paper Desk home"
        >
          <BrandMark />
          <span>
            <strong>
              ZEE<span>-BOT</span>
            </strong>
            <small>NSE cash · evidence before action</small>
          </span>
        </Link>
        <div className="rail-block">
          <p className="eyebrow rail-label">WORKSPACE</p>
          <nav aria-label="Primary navigation">
            {links.map(({ to, label, icon: Icon }) => (
              <Link
                href={
                  selectedSymbol
                    ? `${to}?symbol=${encodeURIComponent(selectedSymbol)}`
                    : to
                }
                key={to}
                aria-label={
                  to === "/agent" ? "Live Agent · routing off" : label
                }
                aria-current={url === to ? "page" : undefined}
                className={`rail-link${url === to ? " active" : ""}${to === "/agent" ? " rail-live-secondary" : ""}`}
                title={label}
              >
                <Icon size={17} />
                <span>{label}</span>
                {to === "/agent" ? (
                  <small className="rail-routing-off">Off</small>
                ) : url === to ? (
                  <ChevronRight className="nav-arrow" size={14} />
                ) : null}
              </Link>
            ))}
          </nav>
        </div>
        <div className="rail-bottom">
          <button
            className="rail-link"
            type="button"
            onClick={() => setOpenSetup(true)}
            title="Feed configuration"
          >
            <PlugZap size={17} />
            <span>Feed Setup</span>
          </button>
          <div className="rail-promise">
            <span className="shield-tile">
              <ShieldCheck size={18} />
            </span>
            <div>
              <strong>Hypothetical workspace</strong>
              <small>Live routing off</small>
            </div>
          </div>
          <div className="rail-foot">
            <span>PRIVATE WORKSPACE</span>
            {showClock && <span>V1.1</span>}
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
            {showClock && <DeskClock />}
            {showFeedBadge && <FeedBadge state={state} />}
            <button
              type="button"
              className="header-help"
              aria-label="Feed setup and usage information"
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
          <DialogTitle>Set up the private workspace</DialogTitle>
          <DialogDescription>
            Market data and real broker execution use separate credentials.
            Configure them securely on the server; never enter tokens in this
            browser.
          </DialogDescription>
          <ol className="setup-steps">
            <li>
              <span>1</span>
              <div>
                <strong>Sign in with Manus</strong>
                <p>
                  Use the same account email that will own the private feed.
                </p>
              </div>
            </li>
            <li>
              <span>2</span>
              <div>
                <strong>Configure separate market and broker access</strong>
                <p>
                  Open{" "}
                  <a
                    href="https://account.upstox.com/developer/apps"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Upstox Developer Apps <ArrowUpRight size={12} />
                  </a>
                  , generate the read-only Analytics token for market
                  observations, and configure separate broker order
                  authorization for the Live Agent. Analytics access alone
                  cannot place orders.
                </p>
              </div>
            </li>
            <li>
              <span>3</span>
              <div>
                <strong>Store credentials and owner scope securely</strong>
                <p>
                  Add <code>UPSTOX_ANALYTICS_TOKEN</code> and{" "}
                  <code>LENS_OWNER_EMAIL</code> when ready. Use protected
                  secrets in managed Preview or a private server{" "}
                  <code>.env</code> in a checkout. Never paste the token in
                  chat. Restart the server after editing its configuration.
                </p>
              </div>
            </li>
            <li>
              <span>4</span>
              <div>
                <strong>Optional: enable company filings</strong>
                <p>
                  Confirm that your StockInsights India API plan permits private
                  display and the real-money entry guard. Store{" "}
                  <code>STOCKINSIGHTS_API_KEY</code> and set{" "}
                  <code>LENS_DISCLOSURES_ALLOWED</code> to <code>true</code> on
                  the server. Then check the feed in Intelligence Desk. This is
                  not an editorial-news subscription. Guarded runs remain
                  blocked without this licensed source; market-only must be
                  deliberately selected.
                </p>
              </div>
            </li>
            <li>
              <span>5</span>
              <div>
                <strong>Verify the live workflow before consent</strong>
                <p>
                  Open Live Agent to inspect broker access, durable storage,
                  server execution settings and account reconciliation. A
                  confirmed Start can release the app-local halt for one bounded
                  run. A broker kill switch still blocks it. Halt does not
                  cancel broker orders or exit positions.
                </p>
              </div>
            </li>
          </ol>
          <div className="setup-private">
            <LockKeyhole size={15} />
            <span>
              Live market data is visible to the configured owner only. The
              copilot’s AI never receives the raw feed.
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
