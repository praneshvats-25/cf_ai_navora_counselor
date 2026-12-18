import type { CounselorAgent } from "./counselor";

export interface Env {
  AI: Ai;
  ASSETS: Fetcher;
  COUNSELOR: DurableObjectNamespace<CounselorAgent>;
  REPORT_WORKFLOW: Workflow<ReportParams>;
  /** Set to "1" to run without Workers AI (local demos and tests). */
  MOCK_AI?: string;
}

/** Everything the counselor remembers about one student. */
export interface StudentProfile {
  name?: string;
  gradeLevel?: string;
  homeState?: string; // two-letter code, e.g. "MI"
  gpa?: number; // unweighted, 4.0 scale
  sat?: number; // total, 400-1600
  act?: number; // composite, 1-36
  intendedMajor?: string;
  budgetPerYear?: number; // dollars the family can pay per year
  colleges: number[]; // College Scorecard ids on the student's list
  unmatchedColleges: string[]; // names we could not find in our data
}

export const emptyProfile = (): StudentProfile => ({ colleges: [], unmatchedColleges: [] });

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  at: string;
}

export interface College {
  id: number;
  name: string;
  city: string;
  state: string;
  ownership: "public" | "private";
  undergrads: number | null;
  admitRate: number | null;
  sat25: number | null;
  sat75: number | null;
  act25: number | null;
  act75: number | null;
  tuitionIn: number | null;
  tuitionOut: number | null;
  gradRate: number | null;
  earnings10yr: number | null;
}

export type Tier = "reach" | "target" | "likely";

export interface CollegeFit {
  id: number;
  name: string;
  tier: Tier;
  /** One-line, plain-English reason for the tier. Every number in it comes from `facts`. */
  reason: string;
  /** The exact figures the model is allowed to quote about this college. */
  facts: Record<string, string>;
}

export interface GuardrailResult {
  ok: boolean;
  unsupported: string[];
}

export interface Report {
  id: string;
  status: "running" | "complete" | "errored";
  createdAt: string;
  fits?: CollegeFit[];
  suggestions?: CollegeFit[];
  plan?: string;
  planSource?: "model" | "fallback";
}

export interface ReportParams {
  sessionId: string;
  reportId: string;
}
