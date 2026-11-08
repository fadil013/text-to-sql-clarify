import type { AskResult } from "./types";

async function post<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const j = await res.json();
      if (j?.detail) detail = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
    } catch {
      /* keep the status text */
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const newSession = () => post<{ session_id: string }>("/api/sessions").then((r) => r.session_id);

export const ask = (sessionId: string, question: string) =>
  post<AskResult>("/api/ask", { session_id: sessionId, question });

export const clarify = (sessionId: string, originalQuestion: string, ambiguityType: string, choice: string) =>
  post<AskResult>("/api/clarify", {
    session_id: sessionId,
    original_question: originalQuestion,
    ambiguity_type: ambiguityType,
    choice,
  });

export const examples = () => fetch("/api/examples").then((r) => (r.ok ? (r.json() as Promise<string[]>) : []));
