import {
  ArrowDownRight,
  ArrowUpRight,
  AudioLines,
  CircleHelp,
  LoaderCircle,
  LockKeyhole,
  Radar,
  ChartNoAxesCombined,
  Send,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { trpc } from "@/lib/trpc";
import type { ChatAnswer } from "../../../server/lens/chat";
import { dayTime } from "./format";

const starters = [
  {
    label: "What is the book saying?",
    icon: CircleHelp,
    ask: () => "What is the book saying?",
  },
  {
    label: "What is the bot doing?",
    icon: CircleHelp,
    ask: () => "What is the bot doing?",
  },
  {
    label: "Summarize the live quote",
    icon: Radar,
    ask: (symbol: string) =>
      `Summarize the live quote and volume for ${symbol}.`,
  },
  {
    label: "Explain the trend signal",
    icon: TrendingUp,
    ask: (symbol: string) => `Explain the current trend signal for ${symbol}.`,
  },
  {
    label: "Check bid–ask liquidity",
    icon: AudioLines,
    ask: (symbol: string) =>
      `What do the spread and visible bid–ask depth show for ${symbol}?`,
  },
  {
    label: "Read the technical indicators",
    icon: ChartNoAxesCombined,
    ask: (symbol: string) => `Show RSI, ATR and relative volume for ${symbol}.`,
  },
  {
    label: "Explain the risk limits",
    icon: ShieldCheck,
    ask: () =>
      "Explain the risk limits and freshness checks for the live workflow.",
  },
];

type Message = { question: string; answer?: ChatAnswer; error?: string };
export function Copilot({
  symbol,
  signedIn,
  allowed,
  signIn,
}: {
  symbol: string;
  signedIn: boolean;
  allowed: boolean;
  signIn: () => void;
}) {
  const request = trpc.lens.ask.useMutation();
  const [text, setText] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const thread = useRef<HTMLDivElement>(null);
  const waiting = useRef(false);
  useEffect(() => {
    const node = thread.current;
    if (node && messages.length) node.scrollTop = node.scrollHeight;
  }, [messages]);

  async function send(raw: string) {
    const question = raw.trim();
    if (question.length < 2 || waiting.current) return;
    if (!signedIn) {
      signIn();
      return;
    }
    if (!allowed) return;
    waiting.current = true;
    setText("");
    setMessages(prev => [...prev.slice(-14), { question }]);
    try {
      const answer = await request.mutateAsync({ text: question, symbol });
      setMessages(prev => [...prev.slice(0, -1), { question, answer }]);
    } catch (error) {
      const detail =
        error instanceof Error ? error.message : "Please try again.";
      setMessages(prev => [...prev.slice(0, -1), { question, error: detail }]);
      setText(question);
    } finally {
      waiting.current = false;
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(text);
  }
  return (
    <section
      className="lens-card copilot-panel"
      aria-labelledby="copilot-title"
    >
      <div className="panel-title copilot-title">
        <span className="copilot-icon">
          <Sparkles size={20} />
        </span>
        <div>
          <h2 id="copilot-title">Market Copilot</h2>
          <p>Saved paper book and verified market evidence</p>
        </div>
        <span className="lens-chip ai-chip">
          <i /> AI
        </span>
      </div>
      <div className="copilot-thread" ref={thread} aria-live="polite">
        {!messages.length ? (
          <div className="copilot-start">
            <span className="assistant-orbit" aria-hidden="true">
              <Sparkles size={24} />
            </span>
            <h3>What are you watching?</h3>
            <p>
              Read the private saved paper book or bot tape, or ask about an NSE
              quote, a strategy signal, or what the order book actually shows.
            </p>
            <div className="chat-suggestions">
              {starters.map(({ label, icon: Icon, ask }) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    if (!signedIn) {
                      setText(ask(symbol));
                      signIn();
                    } else void send(ask(symbol));
                  }}
                  disabled={signedIn && !allowed}
                >
                  <Icon size={15} />
                  <span>{label}</span>
                  <ArrowUpRight size={13} />
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((message, i) => (
            <div className="chat-turn" key={`${i}-${message.question}`}>
              <div className="chat-user">{message.question}</div>
              <div className="chat-answer">
                <span className="chat-speaker">
                  <Sparkles size={14} /> NSE LENS
                </span>
                {message.answer ? (
                  <>
                    <p>{message.answer.text}</p>
                    <div className="chat-evidence">
                      {message.answer.mode === "ai-routed"
                        ? "AI-routed · verified fields only"
                        : "Rules-based response"}
                      {message.answer.evidence
                        ? ` · ${message.answer.evidence.source} · At reply: ${message.answer.evidence.state}${message.answer.evidence.exchangeAt ? ` · Last trade / index update ${dayTime.format(message.answer.evidence.exchangeAt)} IST` : ""}${message.answer.evidence.providerAt ? ` · Packet ${dayTime.format(message.answer.evidence.providerAt)} IST` : ""}${message.answer.evidence.receivedAt ? ` · Receipt ${dayTime.format(message.answer.evidence.receivedAt)} IST` : ""}`
                        : ""}
                    </div>
                  </>
                ) : message.error ? (
                  <p className="negative">{message.error}</p>
                ) : (
                  <p>
                    <LoaderCircle className="spin" size={15} /> Checking the
                    available evidence…
                  </p>
                )}
              </div>
            </div>
          ))
        )}
      </div>
      <div className="copilot-input">
        {!signedIn ? (
          <button
            type="button"
            className="lens-btn sign-in-chat"
            onClick={signIn}
          >
            <LockKeyhole size={15} /> Sign in to use the copilot{" "}
            <ArrowDownRight size={14} />
          </button>
        ) : allowed ? (
          <form onSubmit={submit}>
            <label className="sr-only" htmlFor="lens-chat">
              Your question
            </label>
            <input
              id="lens-chat"
              value={text}
              onChange={e => setText(e.target.value)}
              maxLength={500}
              placeholder={`Ask about ${symbol}…`}
            />
            <button
              type="submit"
              disabled={text.trim().length < 2 || request.isPending}
              aria-label="Send question"
            >
              {request.isPending ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <Send size={16} />
              )}
            </button>
          </form>
        ) : (
          <p className="chat-restricted">
            <LockKeyhole size={14} /> This desk is restricted to its configured
            owner.
          </p>
        )}
        <p className="ai-caption">
          <CircleHelp size={12} /> Chat cannot buy or sell. Book answers use
          saved paper records only, not live observations. Do not paste
          credentials or private records.
        </p>
      </div>
    </section>
  );
}
