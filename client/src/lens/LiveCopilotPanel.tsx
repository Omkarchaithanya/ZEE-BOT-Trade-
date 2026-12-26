import { Bot, Send, ShieldAlert, ShieldCheck, Sparkles } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Streamdown } from "streamdown";
import { trpc } from "@/lib/trpc";
import type { ResearchCopilotResult } from "@shared/financialResearch";

type ChatTurn = {
  id: string;
  role: "user" | "assistant";
  text: string;
  meta?: Pick<
    ResearchCopilotResult,
    "blockedExecution" | "citations" | "symbolsAnalyzed" | "modelUsed"
  >;
};

export function LiveCopilotPanel({
  activeSymbol,
  compact = false,
}: {
  activeSymbol: string;
  compact?: boolean;
}) {
  const [input, setInput] = useState("");
  const [turns, setTurns] = useState<ChatTurn[]>([
    {
      id: "welcome",
      role: "assistant",
      text: `Ready for live Indian NSE/BSE and global equity research. Ask about **${activeSymbol}** technicals, RSI/MACD, support & resistance, valuation, financials, ownership, or macro/USD-INR.`,
    },
  ]);

  const askMutation = trpc.research.copilotAsk.useMutation();

  const presets = [
    `Analyze ${activeSymbol} technicals, RSI, and key pivots`,
    `What is the valuation and analyst outlook for ${activeSymbol}?`,
    `Compare ${activeSymbol} against NIFTY 50`,
    `Summarize US Treasury yields and USD/INR macro`,
  ];

  async function sendQuestion(rawQuestion: string) {
    const q = rawQuestion.trim();
    if (!q || askMutation.isPending) return;
    setInput("");

    const userId = `u-${Date.now()}`;
    setTurns(prev => [...prev, { id: userId, role: "user", text: q }]);

    try {
      const res = await askMutation.mutateAsync({
        question: q,
        activeSymbol,
      });
      setTurns(prev => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: res.answer,
          meta: {
            blockedExecution: res.blockedExecution,
            citations: res.citations,
            symbolsAnalyzed: res.symbolsAnalyzed,
            modelUsed: res.modelUsed,
          },
        },
      ]);
    } catch (err) {
      setTurns(prev => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          text: `Unable to reach the research copilot right now: ${
            err instanceof Error ? err.message : "Network error"
          }`,
        },
      ]);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void sendQuestion(input);
  }

  return (
    <section className={`lens-card fin-copilot ${compact ? "is-compact" : ""}`}>
      <div className="fin-panel-head">
        <div className="fin-panel-title">
          <span className="fin-icon-tile">
            <Bot size={16} />
          </span>
          <div>
            <h3>AI Financial Copilot</h3>
            <small>Live Yahoo · Quant Engine · SEC EDGAR · Source-cited</small>
          </div>
        </div>
        <span className="fin-badge fin-badge-safe" title="Chat cannot place or route broker orders">
          <ShieldCheck size={12} /> NO ORDER ROUTING
        </span>
      </div>

      <div className="fin-copilot-presets">
        {presets.map(p => (
          <button
            key={p}
            type="button"
            className="fin-preset-chip"
            disabled={askMutation.isPending}
            onClick={() => void sendQuestion(p)}
          >
            <Sparkles size={11} /> {p}
          </button>
        ))}
      </div>

      <div className="fin-copilot-thread" role="log" aria-live="polite">
        {turns.map(t => (
          <div key={t.id} className={`fin-turn is-${t.role}`}>
            {t.meta?.blockedExecution && (
              <div className="fin-blocked-banner">
                <ShieldAlert size={14} /> Order execution blocked by safety policy
              </div>
            )}
            <div className="fin-turn-body">
              {t.role === "assistant" ? (
                <Streamdown>{t.text}</Streamdown>
              ) : (
                <p>{t.text}</p>
              )}
            </div>
            {t.meta && t.meta.citations.length > 0 && (
              <div className="fin-citations">
                {t.meta.citations.map((c, idx) => (
                  <span key={`${c.label}-${idx}`} className="fin-cite-pill">
                    {c.source} · {c.asOf}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
        {askMutation.isPending && (
          <div className="fin-turn is-assistant fin-loading-turn">
            Fetching live structured market &amp; quantitative telemetry…
          </div>
        )}
      </div>

      <form className="fin-copilot-form" onSubmit={handleSubmit}>
        <input
          type="text"
          value={input}
          onChange={e => setInput(e.target.value)}
          placeholder={`Ask about ${activeSymbol}, NIFTY, AAPL financials, USD/INR…`}
          aria-label="Ask AI Financial Copilot"
        />
        <button
          type="submit"
          className="lens-btn primary"
          disabled={!input.trim() || askMutation.isPending}
        >
          <Send size={14} /> Ask
        </button>
      </form>
    </section>
  );
}
