import type { GuardrailResult } from "./types";

/**
 * Number guardrail: the model may only state figures that exist in the facts we gave it
 * (or that the student told us). Anything else is treated as made up.
 *
 * Small counting numbers (0-10) and calendar years are allowed so the model can write
 * "3 steps" or "fall 2027" naturally.
 */

const NUM_RE = /\$?\d[\d,]*(?:\.\d+)?%?(?:-\d[\d,]*(?:\.\d+)?%?)?/g;

/** Canonical form: strip $ and commas, keep a trailing % as part of the token. */
const canon = (s: string) => s.replace(/[$,]/g, "").replace(/\.0+(?=%|$)/, "");

function explode(token: string): string[] {
  // "1310-1480" -> ["1310", "1480"]; "61%" -> ["61%"]
  return token.split("-").filter(Boolean).map(canon);
}

/** Builds the allow-list from any nested structure of facts. */
export function allowedNumbers(...sources: unknown[]): Set<string> {
  const out = new Set<string>();
  const visit = (v: unknown) => {
    if (v === null || v === undefined) return;
    if (typeof v === "number") {
      out.add(canon(String(v)));
      return;
    }
    if (typeof v === "string") {
      for (const m of v.match(NUM_RE) ?? []) for (const n of explode(m)) {
        out.add(n);
        // "61%" also allows "61 percent"
        if (n.endsWith("%")) out.add(n.slice(0, -1));
      }
      return;
    }
    if (Array.isArray(v)) return v.forEach(visit);
    if (typeof v === "object") return Object.values(v as object).forEach(visit);
  };
  sources.forEach(visit);
  return out;
}

const isFreebie = (n: string) => {
  const x = Number(n.replace("%", ""));
  if (Number.isNaN(x)) return true;
  if (!n.endsWith("%") && Number.isInteger(x) && x >= 0 && x <= 10) return true;
  if (!n.endsWith("%") && Number.isInteger(x) && x >= 2024 && x <= 2035) return true; // years
  return false;
};

// Vocabulary that contains digits but states no fact.
const PHRASES = /\bmiddle 50(?:%| percent)|\b(?:25|75)th(?: percentile)?\b|\btop \d{1,2}\b|\b\d{1,2}(?:st|nd|rd|th) grade\b/gi;

export function checkNumbers(text: string, allowed: Set<string>): GuardrailResult {
  const unsupported: string[] = [];
  for (const m of text.replace(PHRASES, " ").match(NUM_RE) ?? []) {
    for (const n of explode(m)) {
      if (isFreebie(n) || allowed.has(n) || allowed.has(n.replace("%", ""))) continue;
      unsupported.push(n);
    }
  }
  return { ok: unsupported.length === 0, unsupported: [...new Set(unsupported)] };
}
