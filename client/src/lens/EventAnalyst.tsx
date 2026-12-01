import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import type { MacroContext as MacroPayload } from "../../../server/lens/macro";
import type { EventAnalystResult } from "../../../server/lens/eventAnalyst";
import "./macro.css";

const RECEIPT_MS = 5 * 60_000;
const stamp = (at: number | null) =>
  at === null ? "Not normalized / not supplied" : new Date(at).toISOString();
type Receipt<T> = { data: T; at: number };
export default function EventAnalyst(props: {
  signedIn: boolean;
  ownerId?: number;
}) {
  return (
    <EventAnalystSession
      key={`${props.signedIn}:${props.ownerId ?? "locked"}`}
      {...props}
    />
  );
}
function EventAnalystSession({
  signedIn,
  ownerId,
}: {
  signedIn: boolean;
  ownerId?: number;
}) {
  const allowed = signedIn && ownerId !== undefined;
  const [denied, setDenied] = useState(false);
  const [sources, setSources] = useState<Receipt<
    MacroPayload & { ownerId: number }
  > | null>(null);
  const [result, setResult] = useState<Receipt<EventAnalystResult> | null>(
    null
  );
  const [revisionId, setRevisionId] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => performance.now());
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [notice, setNotice] = useState(
    "Read official sources, then select one recorded RBI revision. No automatic model calls."
  );
  const active = useRef(true);
  const flight = useRef(false);
  const query = trpc.lens.macroContext.useQuery(undefined, {
    enabled: false,
    retry: false,
    refetchInterval: false,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  const mutation = trpc.lens.eventAnalyst.useMutation({ retry: false });
  useEffect(() => {
    active.current = true;
    const timer = window.setInterval(() => setNow(performance.now()), 1_000);
    return () => {
      active.current = false;
      window.clearInterval(timer);
    };
  }, []);
  const authorized = allowed && !denied;
  const currentSources =
    authorized &&
    sources?.data.ownerId === ownerId &&
    now - sources.at < RECEIPT_MS
      ? sources.data
      : null;
  const lane = currentSources?.providers.find(row => row.provider === "rbi");
  const releases = lane?.status === "available" ? lane.releases : [];
  const selected = releases.find(row => row.revisionId === revisionId);
  const currentResult =
    authorized &&
    !busy &&
    result?.data.ownerId === ownerId &&
    result.data.source.revisionId === selected?.revisionId &&
    now - result.at < RECEIPT_MS
      ? result.data
      : null;
  function accessFailure(error: unknown) {
    const code = (error as { data?: { code?: string } })?.data?.code;
    if (code === "UNAUTHORIZED" || code === "FORBIDDEN") {
      setDenied(true);
      setSources(null);
      setResult(null);
    }
  }
  async function readSources() {
    if (!authorized || flight.current || performance.now() < cooldownUntil)
      return;
    flight.current = true;
    setBusy(true);
    setSources(null);
    setResult(null);
    setRevisionId("");
    // Local guard supplements the source's server-side cache/backoff and coalescing.
    setCooldownUntil(performance.now() + 5_000);
    setNotice("Reading official headline metadata only; no model requested.");
    try {
      const response = await query.refetch();
      if (!active.current) return;
      if (response.isError) {
        accessFailure(response.error);
        throw new Error("unavailable");
      }
      if (!response.data || response.data.ownerId !== ownerId) {
        setDenied(true);
        throw new Error("unavailable");
      }
      setSources({ data: response.data, at: performance.now() });
      setNow(performance.now());
      setNotice(
        "Select one RBI metadata revision. Classification sends only that public headline to the platform model."
      );
    } catch {
      if (active.current)
        setNotice(
          "Source request unavailable. Previous sources and results withheld. Retry manually later."
        );
    } finally {
      flight.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function analyze() {
    if (
      !authorized ||
      !selected ||
      flight.current ||
      performance.now() < cooldownUntil
    )
      return;
    const requestedRevision = selected.revisionId;
    flight.current = true;
    setBusy(true);
    setResult(null);
    setCooldownUntil(performance.now() + 30_000);
    setNotice(
      "Explicit one-item classification requested. No tools, private data or market inputs are sent."
    );
    try {
      const data = await mutation.mutateAsync({
        provider: "rbi",
        revisionId: requestedRevision,
        consent: true,
      });
      if (!active.current) return;
      if (
        data.ownerId !== ownerId ||
        data.source.revisionId !== requestedRevision
      ) {
        setDenied(true);
        setSources(null);
        throw new Error("unavailable");
      }
      setResult({ data, at: performance.now() });
      setNow(performance.now());
      setCooldownUntil(
        performance.now() + Math.max(0, data.nextRequestAt - data.serverAt)
      );
      setNotice(data.detail);
    } catch (error) {
      if (active.current) {
        accessFailure(error);
        setNotice(
          "Classification request unavailable. Previous result withheld. Refresh sources if the recorded revision changed; retry manually later."
        );
      }
    } finally {
      flight.current = false;
      if (active.current) setBusy(false);
    }
  }
  return (
    <section
      className="lens-card macro-context"
      aria-labelledby="event-analyst-heading"
    >
      <header>
        <div>
          <div className="eyebrow">OFFICIAL SOURCE / ONE-ITEM REQUEST</div>
          <h2 id="event-analyst-heading">RBI event analyst</h2>
        </div>
        <button
          className="lens-btn"
          type="button"
          disabled={!authorized || busy || now < cooldownUntil}
          onClick={readSources}
        >
          {busy ? "Request in progress…" : "Read / refresh RBI sources"}
        </button>
      </header>
      <p>
        Headline classification only. No full release, uploads, market data,
        private ledger or StockInsights payload is sent to AI. No sentiment,
        forecast, price target or buy/sell recommendation. Reading sources never
        invokes the model.
      </p>
      <p className="macro-notice" role="status" aria-live="polite">
        {!authorized
          ? "Owner access required. Retained sources and classifications are withheld."
          : sources && !currentSources
            ? "Source receipt expired. Refresh manually; old headlines and results withheld."
            : notice}
        {authorized && now < cooldownUntil ? " Request cooldown active." : ""}
      </p>
      {authorized && currentSources && (
        <>
          <label htmlFor="event-analyst-revision">
            Recorded RBI headline revision
          </label>{" "}
          <select
            id="event-analyst-revision"
            className="lens-select"
            value={revisionId}
            disabled={busy || releases.length === 0}
            onChange={event => {
              setRevisionId(event.target.value);
              setResult(null);
            }}
          >
            <option value="">
              {releases.length
                ? "Select one official headline"
                : "RBI source unavailable"}
            </option>
            {releases.map(release => (
              <option key={release.revisionId} value={release.revisionId}>
                {release.title}
              </option>
            ))}
          </select>
          {selected && (
            <article>
              <p>
                <a
                  href={selected.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                >
                  {selected.title}
                </a>
              </p>
              <dl>
                <div>
                  <dt>Publisher</dt>
                  <dd>Reserve Bank of India</dd>
                </div>
                <div>
                  <dt>Publisher date (raw)</dt>
                  <dd>{selected.publisherDateRaw ?? "Not supplied"}</dd>
                </div>
                <div>
                  <dt>Publisher date (UTC)</dt>
                  <dd>{stamp(selected.publisherDateAt)}</dd>
                </div>
                <div>
                  <dt>First observed in process</dt>
                  <dd>{stamp(selected.firstSeenAt)}</dd>
                </div>
                <div>
                  <dt>Revision first observed</dt>
                  <dd>{stamp(selected.revisionFirstSeenAt)}</dd>
                </div>
                <div>
                  <dt>Source fetched-at</dt>
                  <dd>{stamp(selected.fetchedAt)}</dd>
                </div>
                <div>
                  <dt>Recorded revision ID</dt>
                  <dd>{selected.revisionId}</dd>
                </div>
              </dl>
              <button
                className="lens-btn"
                type="button"
                disabled={busy || now < cooldownUntil}
                onClick={analyze}
              >
                Request AI classification · one public headline
              </button>
            </article>
          )}
        </>
      )}
      {currentResult && (
        <article aria-label="Official event classification result">
          <h3>
            {currentResult.mode === "source-only"
              ? "SOURCE ONLY / UNKNOWN"
              : currentResult.abstained
                ? "MODEL ABSTAINED / UNKNOWN"
                : "MODEL HEADLINE CLASSIFICATION"}
          </h3>
          <dl>
            <div>
              <dt>Event type</dt>
              <dd>{currentResult.eventType}</dd>
            </div>
            <div>
              <dt>Model</dt>
              <dd>{currentResult.model ?? "Not used successfully"}</dd>
            </div>
            <div>
              <dt>Classification server time</dt>
              <dd>{stamp(currentResult.serverAt)}</dd>
            </div>
          </dl>
          <blockquote>
            <p>“{currentResult.quote}”</p>
          </blockquote>
          <p>
            Exact substring of the recorded publisher headline.{" "}
            {currentResult.detail}
          </p>
        </article>
      )}
      {authorized && result && !currentResult && !busy && (
        <p>
          Classification withheld: selection or receipt is no longer current.
          Request explicitly again.
        </p>
      )}
      <footer>
        First-seen and revision clocks are bounded in-memory observations, not
        publication time or evidence of a new release. No historical
        reconstruction. Receipts expire after five minutes. This lane cannot
        change trading controls.
      </footer>
    </section>
  );
}
