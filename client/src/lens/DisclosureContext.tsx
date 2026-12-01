import { useState } from "react";
import { ArrowUpRight, FileText, RefreshCw } from "lucide-react";
import { INSTRUMENTS, type Instrument } from "@shared/lensMarket";
import type { DisclosureSnapshot } from "@shared/lensDisclosures";
import "./disclosure.css";

export type DisclosureView = {
  allowed: boolean;
  snapshot: DisclosureSnapshot | null;
  label: string;
  notice: string;
  current: boolean;
  now: number;
  serverAt: number | null;
  receivedAt: number | null;
  polling: boolean;
  pending: boolean;
  cooldown: boolean;
  canRefresh: boolean;
};
const formatter = new Intl.DateTimeFormat("en-IN", {
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZone: "Asia/Kolkata",
});
const clock = (at: number | null | undefined) =>
  at != null && Number.isFinite(at) && at > 0 && at <= 8_640_000_000_000_000
    ? `${formatter.format(at)} IST`
    : "Not available";
const equities = new Set(
  INSTRUMENTS.filter(item => item.kind === "equity").map(item => item.symbol)
);
// The server validates official document URLs. Keep a second presentation boundary.
function officialLink(value: string): string | null {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const nse =
      ["nsearchives.nseindia.com", "archives.nseindia.com"].includes(host) &&
      url.pathname.startsWith("/corporate/");
    const bse =
      host === "www.bseindia.com" &&
      /^\/xml-data\/corpfiling\/(?:AttachLive|AttachHis)\//.test(url.pathname);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      (nse || bse) &&
      /\.(?:pdf|docx?)$/i.test(url.pathname) &&
      !url.pathname.includes("..") &&
      !/\/\//.test(url.pathname)
      ? url.href
      : null;
  } catch {
    return null;
  }
}
export default function DisclosureContext({
  instrument,
  view,
  refresh,
}: {
  instrument: Instrument;
  view: DisclosureView;
  refresh: () => void;
}) {
  const [watchlist, setWatchlist] = useState(false);
  const eligible =
    instrument.kind === "equity" && equities.has(instrument.symbol);
  const snapshot = view.snapshot;
  const items =
    view.current && eligible
      ? (snapshot?.items ?? []).filter(
          item =>
            equities.has(item.symbol) &&
            (watchlist || item.symbol === instrument.symbol) &&
            officialLink(item.originalUrl)
        )
      : [];
  const cooldown = view.cooldown;
  return (
    <section
      id="issuer-disclosures"
      className="lens-card disclosure-context"
      aria-labelledby="issuer-disclosures-heading"
      tabIndex={-1}
    >
      <header className="disclosure-header">
        <div className="disclosure-title">
          <span className="section-icon">
            <FileText size={18} />
          </span>
          <div>
            <div className="eyebrow">02 / ISSUER EVIDENCE</div>
            <h2 id="issuer-disclosures-heading">Company disclosures</h2>
          </div>
        </div>
        <span
          className={`disclosure-state ${view.current ? "current" : ""}`}
          role="status"
        >
          {view.label}
        </span>
        <button
          type="button"
          className="lens-btn"
          disabled={!view.canRefresh}
          onClick={refresh}
        >
          <RefreshCw size={13} aria-hidden="true" />
          {view.pending
            ? "Checking source…"
            : cooldown
              ? "Source cooldown"
              : "Check disclosures"}
        </button>
      </header>
      <p className="disclosure-intro">
        Source-linked NSE issuer documents via StockInsights. Context only,
        independent of market hours. A filing is not a directional signal, a
        verified delivery receipt or proof of complete coverage.
      </p>
      <div className="disclosure-scope">
        <div>
          <span className="eyebrow">DISPLAY SCOPE</span>
          <strong>
            {eligible
              ? watchlist
                ? "Eight NSE cash equities"
                : instrument.symbol
              : `${instrument.symbol} · not eligible`}
          </strong>
        </div>
        <label>
          <input
            type="checkbox"
            checked={watchlist}
            disabled={!eligible}
            onChange={event => setWatchlist(event.target.checked)}
          />{" "}
          Show fixed eight-name watchlist
        </label>
      </div>
      <p className="disclosure-notice" role="status">
        {view.notice}
      </p>
      <p className="disclosure-polling">
        {view.allowed
          ? view.pending
            ? "A source check is in progress."
            : view.polling
              ? "Polling saved server status… No provider read is implied."
              : "Saved status polled every 10 seconds while this desk is open."
          : "Owner access required; polling and checks are disabled."}{" "}
        Provider reads occur only on an explicit check or an already-armed
        guarded worker, subject to server cooldown.
      </p>
      <dl className="disclosure-clocks">
        <div>
          <dt>Last source attempt</dt>
          <dd>{clock(snapshot?.attemptedAt)}</dd>
        </div>
        <div>
          <dt>Last complete response</dt>
          <dd>
            {clock(
              snapshot?.status === "available" || snapshot?.status === "stale"
                ? snapshot.fetchedAt
                : null
            )}
          </dd>
        </div>
        <div>
          <dt>Next permitted source read</dt>
          <dd>{clock(snapshot?.nextReadAt)}</dd>
        </div>
        <div>
          <dt>Response expiry</dt>
          <dd>{clock(snapshot?.validUntil)}</dd>
        </div>
        <div>
          <dt>Disclosure server response</dt>
          <dd>{clock(view.serverAt)}</dd>
        </div>
        <div>
          <dt>Browser status receipt</dt>
          <dd>{clock(view.receivedAt)}</dd>
        </div>
      </dl>
      {!eligible ? (
        <div className="disclosure-empty">
          Issuer disclosures apply only to the fixed eight cash equities.
          Indices are not eligible; selecting an equity changes the display, not
          provider scope.
        </div>
      ) : !view.current ? (
        <div className="disclosure-empty">
          No current complete response to display. Missing, expired, failed or
          incomplete data is not an empty successful response. Previous records
          are withheld.
        </div>
      ) : items.length === 0 ? (
        <div className="disclosure-empty">
          <strong>Complete response · no matching linked records</strong>
          <p>
            {snapshot?.items.length === 0
              ? "The returned bounded source response was empty."
              : "No display-eligible records matched this scope in the current response."}{" "}
            This does not establish that no filing exists or guarantee full
            coverage.
          </p>
        </div>
      ) : (
        <ol className="disclosure-records">
          {items.map(item => (
            <li key={`${item.id}:${item.revisionId}`}>
              <div className="disclosure-record-heading">
                <strong>{item.symbol}</strong>
                <a
                  href={officialLink(item.originalUrl)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                >
                  Official exchange document{" "}
                  <ArrowUpRight size={13} aria-hidden="true" />
                </a>
              </div>
              <p>
                Issuer disclosure metadata · read the official document for its
                content. No sentiment, summary or trade direction is inferred.
              </p>
              <dl>
                <div>
                  <dt>Publication · raw source value</dt>
                  <dd>{item.publishedDateRaw}</dd>
                </div>
                <div>
                  <dt>Publication · normalized IST</dt>
                  <dd>{clock(item.publishedAt)}</dd>
                </div>
                <div>
                  <dt>First seen · this server process</dt>
                  <dd>{clock(item.firstSeenAt)}</dd>
                </div>
                <div>
                  <dt>This revision first seen · process</dt>
                  <dd>{clock(item.revisionFirstSeenAt)}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ol>
      )}
      <footer>
        First-seen clocks are bounded in-memory observations and reset on
        restart or eviction, not publication clocks. Re-fetching or seeing a
        revision does not make a document newly published. No full-text
        redistribution, editorial feed or provider AI fields are displayed.
      </footer>
    </section>
  );
}
