import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import type { MacroContext as MacroPayload } from "../../../server/lens/macro";
import "./macro.css";

// Receipt lifetime is a UI observation bound, not a release/tick freshness claim.
const RECEIPT_MS = 5 * 60_000;
const stamp = (at: number | null) =>
  at === null
    ? "Not normalized (no explicit timezone / invalid date)"
    : new Date(at).toISOString();
type Receipt = {
  data: MacroPayload & { ownerId: number };
  receivedAt: number;
  monotonicAt: number;
};
export default function MacroContext({
  signedIn,
  ownerId,
}: {
  signedIn: boolean;
  ownerId?: number;
}) {
  const allowed = signedIn && ownerId !== undefined;
  const ownerRef = useRef(ownerId);
  const allowedRef = useRef(allowed);
  ownerRef.current = ownerId;
  allowedRef.current = allowed;
  const generation = useRef(0);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [notice, setNotice] = useState(
    "Open context to request official release headlines."
  );
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  // Deliberately disabled: opening/refreshing is the only request trigger.
  const query = trpc.lens.macroContext.useQuery(undefined, {
    enabled: false,
    retry: false,
    refetchInterval: false,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  useEffect(() => {
    generation.current++;
    setReceipt(null);
    setExpired(false);
    setBusy(false);
    setNotice("Open context to request official release headlines.");
    return () => {
      generation.current++;
    };
  }, [ownerId, signedIn]);
  useEffect(() => {
    if (!receipt) return;
    const remaining = Math.max(
      0,
      RECEIPT_MS - (performance.now() - receipt.monotonicAt)
    );
    const timer = window.setTimeout(() => setExpired(true), remaining);
    return () => window.clearTimeout(timer);
  }, [receipt]);
  async function refresh() {
    if (!allowedRef.current || busy) return;
    const owner = ownerRef.current;
    const request = ++generation.current;
    setBusy(true);
    setReceipt(null); // An error must not fall back to old query/cache content.
    setExpired(false);
    setNotice("Reading bounded official RSS headline metadata…");
    try {
      const result = await query.refetch();
      if (
        generation.current !== request ||
        !allowedRef.current ||
        ownerRef.current !== owner
      )
        return;
      if (result.isError || !result.data || result.data.ownerId !== owner)
        throw new Error("unavailable");
      setReceipt({
        data: result.data,
        receivedAt: Date.now(),
        monotonicAt: performance.now(),
      });
      setNotice(
        "Context set received. Server cache/backoff can limit repeated publisher reads."
      );
    } catch {
      if (generation.current === request)
        setNotice(
          "Context unavailable. Previous headlines are withheld. Refresh manually to retry."
        );
    } finally {
      if (generation.current === request) setBusy(false);
    }
  }
  const current =
    allowed &&
    receipt?.data.ownerId === ownerId &&
    !expired &&
    performance.now() - receipt.monotonicAt < RECEIPT_MS
      ? receipt
      : null;
  return (
    <section
      className="lens-card macro-context"
      aria-labelledby="macro-context-heading"
    >
      <header>
        <div>
          <div className="eyebrow">OFFICIAL / CONTEXT ONLY</div>
          <h2 id="macro-context-heading">Policy release headlines</h2>
        </div>
        <button
          type="button"
          className="lens-btn"
          disabled={!allowed || busy || query.isFetching}
          onClick={refresh}
        >
          {busy
            ? "Reading…"
            : receipt || expired
              ? "Refresh context"
              : "Open context"}
        </button>
      </header>
      <p>
        RBI and Federal Reserve monetary-policy RSS metadata only. Latest
        publisher-ordered releases are a contextual set, not live ticks, numeric
        consensus, sentiment, forecasts or trade signals. No release is labeled
        new.
      </p>
      <p className="macro-notice" role="status">
        {!allowed
          ? "Private owner sign-in required. No headline request is made while signed out."
          : expired
            ? "Browser receipt expired. Headlines withheld until manual Refresh."
            : notice}
      </p>
      {current && (
        <>
          <p className="macro-receipt">
            Browser receipt: {stamp(current.receivedAt)} · valid for this view
            for up to 5 minutes; this is not publication freshness. Server
            response: {stamp(current.data.serverAt)}.
          </p>
          <div className="macro-providers">
            {current.data.providers.map(provider => (
              <article key={provider.provider}>
                <div className="macro-provider-heading">
                  <h3>{provider.label}</h3>
                  <span className={`macro-status ${provider.status}`}>
                    {provider.status === "available"
                      ? "Available · context set"
                      : "Unavailable"}
                  </span>
                </div>
                <p>{provider.detail}</p>
                <dl className="macro-clocks">
                  <div>
                    <dt>Server read attempt</dt>
                    <dd>{stamp(provider.attemptedAt)}</dd>
                  </div>
                  <div>
                    <dt>Server fetched-at</dt>
                    <dd>
                      {provider.fetchedAt === null
                        ? "Not available"
                        : stamp(provider.fetchedAt)}
                    </dd>
                  </div>
                  <div>
                    <dt>Next permitted on-demand read</dt>
                    <dd>{stamp(provider.nextReadAt)}</dd>
                  </div>
                </dl>
                {provider.status === "available" && (
                  <ol className="macro-releases">
                    {provider.releases.map(release => (
                      <li key={release.id}>
                        <a
                          href={release.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          referrerPolicy="no-referrer"
                        >
                          {release.title}
                        </a>
                        <dl>
                          <div>
                            <dt>Publisher date (raw)</dt>
                            <dd>
                              {release.publisherDateRaw ?? "Not supplied"}
                            </dd>
                          </div>
                          <div>
                            <dt>Publisher date (UTC)</dt>
                            <dd>{stamp(release.publisherDateAt)}</dd>
                          </div>
                          <div>
                            <dt>First observed in this server process</dt>
                            <dd>{stamp(release.firstSeenAt)}</dd>
                          </div>
                          <div>
                            <dt>This metadata revision first observed</dt>
                            <dd>{stamp(release.revisionFirstSeenAt)}</dd>
                          </div>
                        </dl>
                        <small>
                          First-seen is in-memory observation only, not
                          publication time or evidence this is new. No
                          historical reconstruction.
                        </small>
                      </li>
                    ))}
                  </ol>
                )}
              </article>
            ))}
          </div>
        </>
      )}
      <footer>
        Headline and official HTTPS publisher links only; no full-text fetch or
        redistribution feed. Offset-free publisher dates remain unnormalized.
        In-memory cache and first-seen history reset on restart and are bounded;
        repeat appearances after eviction are not new releases.
      </footer>
    </section>
  );
}
