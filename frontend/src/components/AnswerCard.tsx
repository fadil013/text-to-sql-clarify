import { useState } from "react";
import type { FinalAnswer } from "../types";

function formatCell(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return String(v);
}

export default function AnswerCard({ a }: { a: FinalAnswer }) {
  const [showSql, setShowSql] = useState(false);
  const [copied, setCopied] = useState(false);
  const cols = a.rows_preview.length ? Object.keys(a.rows_preview[0]) : [];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(a.sql);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard can be blocked; the SQL is still selectable */
    }
  };

  return (
    <div className="space-y-3">
      <p className="whitespace-pre-wrap leading-relaxed">{a.answer}</p>

      {a.assumptions.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Assumptions">
          {a.assumptions.map((s, i) => (
            <span key={i} className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-xs text-amber-200">
              {s}
            </span>
          ))}
        </div>
      )}

      {cols.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-slate-800">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-900 text-xs uppercase tracking-wide text-slate-400">
              <tr>{cols.map((c) => <th key={c} className="px-3 py-2 font-medium">{c}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {a.rows_preview.map((row, i) => (
                <tr key={i}>{cols.map((c) => <td key={c} className="px-3 py-1.5 tabular-nums">{formatCell(row[c])}</td>)}</tr>
              ))}
            </tbody>
          </table>
          <div className="border-t border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs text-slate-400">
            {a.row_count > a.rows_preview.length
              ? `Showing the first ${a.rows_preview.length} of ${a.row_count} rows`
              : `${a.row_count} row${a.row_count === 1 ? "" : "s"}`}
            {a.truncated && " · result hit the row cap"}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button onClick={() => setShowSql((v) => !v)} className="rounded-md border border-slate-700 px-2.5 py-1 text-slate-300 hover:bg-slate-800" aria-expanded={showSql}>
          {showSql ? "Hide SQL" : "Show SQL"}
        </button>
        {a.clarification_involved && <span className="rounded-md bg-sky-500/10 px-2 py-1 text-sky-300">used your clarification</span>}
        {a.repairs.length > 0 && (
          <span className="rounded-md bg-violet-500/10 px-2 py-1 text-violet-300">
            self-repaired {a.repairs.length}×
          </span>
        )}
        <span className="rounded-md bg-emerald-500/10 px-2 py-1 text-emerald-300">validated · read-only</span>
      </div>

      {showSql && (
        <div className="relative">
          <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-900 p-3 text-xs leading-relaxed text-slate-200">{a.sql}</pre>
          <button onClick={copy} className="absolute right-2 top-2 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-xs hover:bg-slate-700">
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      )}
    </div>
  );
}
