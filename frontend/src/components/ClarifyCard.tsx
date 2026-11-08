import { useState } from "react";
import type { ClarificationRequest } from "../types";

interface Props {
  c: ClarificationRequest;
  resolved?: string;
  disabled: boolean;
  onChoose: (choice: string) => void;
}

/** One-tap clarification: 2-4 concrete options plus "Other". Never an open-ended interrogation. */
export default function ClarifyCard({ c, resolved, disabled, onChoose }: Props) {
  const [other, setOther] = useState("");
  const [otherOpen, setOtherOpen] = useState(false);
  const locked = disabled || resolved !== undefined;

  return (
    <div className="space-y-3">
      <p className="font-medium">{c.question}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Clarification options">
        {c.options.map((o) => (
          <button
            key={o}
            disabled={locked}
            onClick={() => onChoose(o)}
            className={`rounded-full border px-3.5 py-1.5 text-sm transition ${
              resolved === o
                ? "border-sky-400 bg-sky-500/20 text-sky-100"
                : "border-slate-600 bg-slate-800/60 hover:border-sky-400 hover:bg-slate-800 disabled:opacity-40 disabled:hover:border-slate-600"
            }`}
          >
            {o}
          </button>
        ))}
        {c.allow_free_text && !locked && (
          <button onClick={() => setOtherOpen((v) => !v)} className="rounded-full border border-dashed border-slate-600 px-3.5 py-1.5 text-sm text-slate-300 hover:border-sky-400">
            Other…
          </button>
        )}
      </div>
      {otherOpen && !locked && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (other.trim()) onChoose(other.trim());
          }}
        >
          <input
            autoFocus
            value={other}
            onChange={(e) => setOther(e.target.value)}
            maxLength={200}
            placeholder="Tell me what you mean"
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm outline-none focus:border-sky-400"
          />
          <button className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium hover:bg-sky-500 disabled:opacity-40" disabled={!other.trim()}>
            Send
          </button>
        </form>
      )}
      {resolved !== undefined && <p className="text-xs text-slate-400">You chose: {resolved}</p>}
    </div>
  );
}
