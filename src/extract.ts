import { findCollege } from "./colleges";
import type { StudentProfile } from "./types";

/** What one chat message can tell us about the student. */
export interface ProfileUpdate {
  name?: string;
  gradeLevel?: string;
  homeState?: string;
  gpa?: number;
  sat?: number;
  act?: number;
  intendedMajor?: string;
  budgetPerYear?: number;
  addColleges?: string[];
  removeColleges?: string[];
}

/** JSON schema handed to Workers AI JSON mode for the fuzzy fields. */
export const PROFILE_UPDATE_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string" },
    gradeLevel: { type: "string", description: "e.g. junior, senior" },
    homeState: { type: "string", description: "two-letter US state code" },
    intendedMajor: { type: "string" },
    budgetPerYear: { type: "number", description: "dollars per year the family can pay" },
    addColleges: { type: "array", items: { type: "string" }, description: "colleges the student wants on their list" },
    removeColleges: { type: "array", items: { type: "string" }, description: "colleges the student wants removed" },
  },
} as const;

const STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO",
  connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID",
  illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA",
  maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN",
  mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV",
  "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
  "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR",
  pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD",
  tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA",
  "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "district of columbia": "DC",
};
const STATE_CODES = new Set(Object.values(STATES));

export function toStateCode(s: string | undefined): string | undefined {
  if (!s) return undefined;
  const t = s.trim();
  if (STATE_CODES.has(t.toUpperCase()) && t.length === 2) return t.toUpperCase();
  return STATES[t.toLowerCase()];
}

const ADD_RE = /\b(apply(?:ing)?|applied|interested|considering|thinking (?:about|of)|looking at|on my list|add|dream school|want to (?:go|attend)|wanna go|i like|i love|visit(?:ed|ing)?|early (?:decision|action))\b/i;
const REMOVE_RE = /\b(remove|drop|take (?:it |them )?off|cross (?:it |them )?off|not interested|no longer|don'?t want|do not want|ruled out|instead of)\b/i;

/** Whether a message is adding colleges to the list, removing them, or just asking about them. */
export function listIntent(text: string, mentionedCount: number): "add" | "remove" | null {
  if (REMOVE_RE.test(text)) return "remove";
  if (ADD_RE.test(text)) return "add";
  // A bare list ("Purdue, Rice and UCLA") with no question is an add.
  if (mentionedCount >= 2 && !text.includes("?")) return "add";
  return null;
}

/** Keeps a model-extracted text field only if it looks like real words. */
export const cleanText = (s: unknown, max: number) => {
  if (typeof s !== "string") return undefined;
  const t = s.trim().replace(/\s+/g, " ");
  return /[A-Za-z]{2,}/.test(t) && t.length <= max ? t : undefined;
};

/**
 * Deterministic parsing for the numbers that matter most. Scores are never left to the model:
 * a misread SAT changes every tier.
 */
export function parseNumbers(text: string): ProfileUpdate {
  const u: ProfileUpdate = {};
  const t = text.replace(/,/g, "");
  const sat = t.match(/\bSAT\b[^0-9]{0,15}(\d{3,4})\b|\b(\d{3,4})\s*(?:on (?:the|my) )?SAT\b/i);
  if (sat) {
    const n = Number(sat[1] ?? sat[2]);
    if (n >= 400 && n <= 1600) u.sat = n;
  }
  const act = t.match(/\bACT\b[^0-9]{0,15}(\d{1,2})\b|\b(\d{1,2})\s*(?:on (?:the|my) )?ACT\b/i);
  if (act) {
    const n = Number(act[1] ?? act[2]);
    if (n >= 1 && n <= 36) u.act = n;
  }
  const gpa = t.match(/\bGPA\b[^0-9]{0,15}(\d(?:\.\d{1,2})?)\b|\b(\d\.\d{1,2})\s*(?:unweighted\s*)?GPA\b/i);
  if (gpa) {
    const n = Number(gpa[1] ?? gpa[2]);
    if (n > 0 && n <= 4.0) u.gpa = n;
  }
  const state = text.match(/\b(?:from|live in|living in|in-state (?:in|for)|resident of)\s+([A-Z][a-z]+(?: [A-Z][a-z]+)?|[A-Z]{2})\b/);
  const code = toStateCode(state?.[1]);
  if (code) u.homeState = code;
  const budget = t.match(/\$\s?(\d{4,6})\s*(?:\/|a|per)\s*(?:year|yr)/i);
  if (budget) u.budgetPerYear = Number(budget[1]);
  return u;
}

/** Applies an update. Deterministic numbers win over anything the model extracted. */
export function applyUpdate(profile: StudentProfile, llm: ProfileUpdate, exact: ProfileUpdate): StudentProfile {
  const p: StudentProfile = { ...profile, colleges: [...profile.colleges], unmatchedColleges: [...profile.unmatchedColleges] };
  p.name = cleanText(llm.name, 60) ?? p.name;
  p.gradeLevel = cleanText(llm.gradeLevel, 30) ?? p.gradeLevel;
  p.intendedMajor = cleanText(llm.intendedMajor, 60) ?? p.intendedMajor;
  const state = exact.homeState ?? toStateCode(cleanText(llm.homeState, 30));
  if (state) p.homeState = state;
  const budget = exact.budgetPerYear ?? (typeof llm.budgetPerYear === "number" ? llm.budgetPerYear : undefined);
  if (budget && budget > 0 && budget < 200000) p.budgetPerYear = Math.round(budget);
  if (exact.gpa !== undefined) p.gpa = exact.gpa;
  if (exact.sat !== undefined) p.sat = exact.sat;
  if (exact.act !== undefined) p.act = exact.act;

  for (const name of (llm.addColleges ?? []).filter((n) => cleanText(n, 80))) {
    const c = findCollege(name);
    if (c && !p.colleges.includes(c.id)) p.colleges.push(c.id);
    if (!c && !p.unmatchedColleges.includes(name)) p.unmatchedColleges.push(name.slice(0, 80));
  }
  for (const name of (llm.removeColleges ?? []).filter((n) => cleanText(n, 80))) {
    const c = findCollege(name);
    if (c) p.colleges = p.colleges.filter((id) => id !== c.id);
    p.unmatchedColleges = p.unmatchedColleges.filter((n) => n.toLowerCase() !== name.toLowerCase());
  }
  p.colleges = p.colleges.slice(0, 20);
  p.unmatchedColleges = p.unmatchedColleges.slice(0, 10);
  return p;
}
