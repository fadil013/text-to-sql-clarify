import { useCallback, useEffect, useRef, useState } from "react";
import { ask, clarify, examples as fetchExamples, newSession } from "./api";
import AnswerCard from "./components/AnswerCard";
import ClarifyCard from "./components/ClarifyCard";
import type { AskResult, Turn } from "./types";

const FALLBACK_EXAMPLES = [
  "How many customers signed up last month?",
  "Who was our best customer last month?",
  "How many active customers do we have?",
];

function Bubble({ children, tone = "assistant" }: { children: React.ReactNode; tone?: "assistant" | "user" | "refuse" | "error" }) {
  const styles = {
    user: "ml-auto bg-sky-600 text-white",
    assistant: "mr-auto border border-slate-800 bg-slate-900",
    refuse: "mr-auto border border-amber-500/40 bg-amber-500/10",
    error: "mr-auto border border-rose-500/40 bg-rose-500/10",
  }[tone];
  return <div className={`max-w-[92%] rounded-2xl px-4 py-3 text-[15px] sm:max-w-[85%] ${styles}`}>{children}</div>;
}

export default function App() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [boot, setBoot] = useState<string | null>(null);
  const [ex, setEx] = useState<string[]>(FALLBACK_EXAMPLES);
  const idRef = useRef(1);
  const bottomRef = useRef<HTMLDivElement>(null);

  const startSession = useCallback(async () => {
    setBoot(null);
    try {
      setSessionId(await newSession());
    } catch (e) {
      setBoot(e instanceof Error ? e.message : "Could not reach the API");
    }
  }, []);

  useEffect(() => {
    void startSession();
    void fetchExamples().then((l) => l.length && setEx(l.filter((q) => !/drop table/i.test(q)))).catch(() => undefined);
  }, [startSession]);

  useEffect(() => {
    // block body on purpose: an effect must return a cleanup function or nothing
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns]);

  const push = (t: Turn) => setTurns((p) => [...p, t]);
  const nextId = () => idRef.current++;

  /** Run a request, replacing the "thinking" placeholder with the result (or a clean error). */
  const run = async (originalQuestion: string, call: () => Promise<AskResult>) => {
    const pendingId = nextId();
    push({ id: pendingId, role: "pending" });
    setBusy(true);
    let result: AskResult;
    try {
      result = await call();
    } catch (e) {
      result = { kind: "error", answer: null, clarification: null, refusal_reason: "", error_message: e instanceof Error ? e.message : "Request failed" };
    }
    setTurns((p) => p.map((t) => (t.id === pendingId ? { id: pendingId, role: "assistant", result, originalQuestion } : t)));
    setBusy(false);
  };

  const send = (q: string) => {
    const text = q.trim();
    if (!text || busy || !sessionId) return;
    push({ id: nextId(), role: "user", text });
    setInput("");
    void run(text, () => ask(sessionId, text));
  };

  const choose = (turn: Extract<Turn, { role: "assistant" }>, choice: string) => {
    const c = turn.result.clarification;
    if (!c || !sessionId || busy) return;
    setTurns((p) => p.map((t) => (t.id === turn.id ? { ...turn, resolved: choice } : t)));
    push({ id: nextId(), role: "user", text: choice });
    void run(turn.originalQuestion, () => clarify(sessionId, turn.originalQuestion, c.ambiguity_type, choice));
  };

  const reset = async () => {
    setTurns([]);
    setSessionId(null);
    await startSession(); // a fresh session also forgets remembered clarification choices
  };

  const lastId = turns.length ? turns[turns.length - 1].id : -1;

  return (
    <div className="mx-auto flex min-h-screen max-w-3xl flex-col px-4">
      <header className="flex items-center justify-between py-5">
        <div>
          <h1 className="text-lg font-semibold">Ask your data</h1>
          <p className="text-xs text-slate-400">Asks when your question is unclear · every query validated, read-only</p>
        </div>
        <button onClick={reset} className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800">
          New chat
        </button>
      </header>

      <main className="flex-1 space-y-3 pb-4" aria-live="polite">
        {boot && (
          <Bubble tone="error">
            <p>Can’t reach the server: {boot}</p>
            <p className="mt-1 text-xs text-slate-400">Start it with <code>uvicorn app.api:app</code>.</p>
            <button onClick={startSession} className="mt-2 rounded-md border border-slate-600 px-2.5 py-1 text-xs hover:bg-slate-800">Retry</button>
          </Bubble>
        )}

        {turns.length === 0 && !boot && (
          <div className="pt-10 text-center">
            <p className="text-slate-300">Ask a business question in plain English.</p>
            <p className="mt-1 text-sm text-slate-500">If it’s ambiguous I’ll ask one quick question instead of guessing.</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {ex.map((q) => (
                <button key={q} onClick={() => send(q)} disabled={!sessionId} className="rounded-full border border-slate-700 px-3.5 py-1.5 text-sm text-slate-300 hover:border-sky-400 disabled:opacity-40">
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((t) => {
          if (t.role === "user") return <div key={t.id} className="flex"><Bubble tone="user">{t.text}</Bubble></div>;
          if (t.role === "pending")
            return <div key={t.id} className="flex"><Bubble><span className="animate-pulse text-slate-400">Thinking…</span></Bubble></div>;
          const r = t.result;
          return (
            <div key={t.id} className="flex">
              {r.kind === "answer" && r.answer && <Bubble><AnswerCard a={r.answer} /></Bubble>}
              {r.kind === "clarify" && r.clarification && (
                <Bubble>
                  <ClarifyCard c={r.clarification} resolved={t.resolved} disabled={busy || t.id !== lastId} onChoose={(c) => choose(t, c)} />
                </Bubble>
              )}
              {r.kind === "refuse" && (
                <Bubble tone="refuse"><p className="font-medium text-amber-200">I can’t help with that</p><p className="mt-1 text-sm text-slate-300">{r.refusal_reason}</p></Bubble>
              )}
              {r.kind === "error" && (
                <Bubble tone="error"><p className="font-medium text-rose-200">Something went wrong</p><p className="mt-1 text-sm text-slate-300">{r.error_message}</p></Bubble>
              )}
            </div>
          );
        })}
        <div ref={bottomRef} />
      </main>

      <form
        onSubmit={(e) => { e.preventDefault(); send(input); }}
        className="sticky bottom-0 flex gap-2 bg-slate-950/90 pb-5 pt-2 backdrop-blur"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          maxLength={500}
          placeholder={sessionId ? "Ask about customers, revenue, products…" : "Connecting…"}
          disabled={!sessionId}
          aria-label="Your question"
          className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 outline-none focus:border-sky-400 disabled:opacity-50"
        />
        <button disabled={busy || !input.trim() || !sessionId} className="rounded-xl bg-sky-600 px-5 py-3 font-medium hover:bg-sky-500 disabled:opacity-40">
          Ask
        </button>
      </form>
    </div>
  );
}
