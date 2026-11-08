// Mirrors app/pipeline.py AskResult and app/schemas.py FinalAnswer / app/clarification.py ClarificationRequest.
export interface RepairAttempt {
  [key: string]: unknown;
}

export interface FinalAnswer {
  answer: string;
  sql: string;
  rows_preview: Record<string, unknown>[];
  assumptions: string[];
  clarification_involved: boolean;
  row_count: number;
  truncated: boolean;
  repairs: RepairAttempt[];
}

export interface ClarificationRequest {
  question: string;
  options: string[];
  allow_free_text: boolean;
  ambiguity_type: string;
}

export interface AskResult {
  kind: "answer" | "clarify" | "refuse" | "error";
  answer: FinalAnswer | null;
  clarification: ClarificationRequest | null;
  refusal_reason: string;
  error_message: string;
}

export type Turn =
  | { id: number; role: "user"; text: string }
  | { id: number; role: "assistant"; result: AskResult; originalQuestion: string; resolved?: string }
  | { id: number; role: "pending" };
