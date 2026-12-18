import data from "./data/colleges.json";
import type { College, CollegeFit, StudentProfile, Tier } from "./types";

export const COLLEGES: College[] = (data as { colleges: College[] }).colleges;
export const DATA_SOURCE = (data as { source: string; fetchedAt: string }).source;
export const DATA_DATE = (data as { fetchedAt: string }).fetchedAt;

const byId = new Map(COLLEGES.map((c) => [c.id, c]));

/** "Georgia Institute of Technology-Main Campus" -> "Georgia Institute of Technology". */
export const displayName = (c: College) => c.name.replace(/-Main Campus$/, "").replace(/-/g, " – ");
export const getCollege = (id: number) => byId.get(id);

// Common nicknames -> College Scorecard id.
const ALIASES: Record<string, number> = {
  mit: 166683,
  cmu: 211440,
  "carnegie mellon": 211440,
  "georgia tech": 139755,
  gatech: 139755,
  umich: 170976,
  "u of m": 170976,
  "university of michigan": 170976,
  michigan: 170976,
  msu: 171100,
  "michigan state": 171100,
  ucla: 110662,
  berkeley: 110635,
  "uc berkeley": 110635,
  cal: 110635,
  ucsd: 110680,
  "uc san diego": 110680,
  uci: 110653,
  "uc irvine": 110653,
  ucsb: 110705,
  "uc santa barbara": 110705,
  ucd: 110644,
  "uc davis": 110644,
  usc: 123961,
  nyu: 193900,
  "ut austin": 228778,
  "texas": 228778,
  uiuc: 145637,
  "illinois": 145637,
  "u of i": 145637,
  "penn state": 214777,
  psu: 214777,
  upenn: 215062,
  penn: 215062,
  "ohio state": 204796,
  osu: 204796,
  purdue: 243780,
  "uw": 236948,
  "university of washington": 236948,
  "uw madison": 240444,
  wisconsin: 240444,
  unc: 199120,
  "unc chapel hill": 199120,
  uva: 234076,
  "virginia tech": 233921,
  vt: 233921,
  "texas a&m": 228723,
  tamu: 228723,
  uf: 134130,
  "university of florida": 134130,
  fsu: 134097,
  gt: 139755,
  jhu: 162928,
  "johns hopkins": 162928,
  wustl: 179867,
  washu: 179867,
  uchicago: 144050,
  "u chicago": 144050,
  bu: 164988,
  bc: 164924,
  "notre dame": 152080,
  "cal poly": 110422,
  "cal poly slo": 110422,
  "sjsu": 122755,
  "san jose state": 122755,
  "asu": 104151,
  "arizona state": 104151,
  "umd": 163286,
  maryland: 163286,
  "rutgers": 186380,
  "columbia": 190150,
  "nc state": 199193,
  "indiana": 151351,
  "iu": 151351,
  "minnesota": 174066,
  "colorado": 126614,
  "cu boulder": 126614,
};

const STOP = new Set(["the", "of", "at", "in", "and", "university", "college", "campus", "main", "city", "new", "state"]);

export const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const tokens = (s: string) => normalize(s).split(" ").filter((t) => t && !STOP.has(t));

// Nicknames that are also states, cities or common words: fine when the student is naming a
// college for their list, too ambiguous when scanning free text ("I'm from Michigan").
const AMBIGUOUS = new Set(["michigan", "texas", "illinois", "indiana", "maryland", "wisconsin", "minnesota", "colorado", "penn", "cal", "columbia", "u of m", "u of i", "gt", "vt", "uw", "bu", "bc", "iu", "osu", "msu", "ucd"]);

/** Colleges named in free text (full names or nicknames), for grounding facts in a reply. */
export function mentionedColleges(text: string): College[] {
  let t = ` ${normalize(text)} `;
  const phrases: [string, number][] = [
    ...Object.entries(ALIASES).filter(([a]) => !AMBIGUOUS.has(a)),
    ...COLLEGES.map((c) => [c.name.split("-")[0], c.id] as [string, number]),
  ]
    .map(([a, id]) => [normalize(a), id] as [string, number])
    .filter(([a]) => a.length >= 3)
    .sort((a, b) => b[0].length - a[0].length); // longest first, so "michigan state" beats "michigan"
  const found: College[] = [];
  for (const [phrase, id] of phrases) {
    const needle = ` ${phrase} `;
    if (!t.includes(needle)) continue;
    t = t.split(needle).join(" | ");
    const c = byId.get(id);
    if (c && !found.includes(c)) found.push(c);
  }
  return found.slice(0, 8);
}

/** Finds a college by name or nickname. Returns undefined rather than guessing. */
export function findCollege(query: string): College | undefined {
  const q = normalize(query);
  if (!q) return undefined;
  const alias = ALIASES[q] ?? ALIASES[q.replace(/ and /g, " & ")];
  if (alias) return byId.get(alias);

  const qt = tokens(query);
  if (qt.length === 0) return undefined;
  let best: { c: College; score: number } | undefined;
  for (const c of COLLEGES) {
    const ct = new Set(tokens(c.name));
    const hits = qt.filter((t) => ct.has(t)).length;
    if (hits === 0) continue;
    // Every query word must match, and penalize extra words in the college name.
    if (hits < qt.length) continue;
    const score = hits / ct.size;
    if (!best || score > best.score) best = { c, score };
  }
  return best && best.score >= 0.5 ? best.c : undefined;
}

// ---------- formatting (the only way numbers enter prompts) ----------

export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const money = (x: number) => `$${Math.round(x).toLocaleString("en-US")}`;

export function collegeFacts(c: College, profile: StudentProfile): Record<string, string> {
  const f: Record<string, string> = { location: `${c.city}, ${c.state}`, type: c.ownership };
  if (c.admitRate !== null) f.admitRate = pct(c.admitRate);
  if (c.sat25 !== null && c.sat75 !== null) f.satMiddle50 = `${c.sat25}-${c.sat75}`;
  if (c.act25 !== null && c.act75 !== null) f.actMiddle50 = `${c.act25}-${c.act75}`;
  const inState = profile.homeState && profile.homeState === c.state;
  const tuition = inState ? c.tuitionIn : c.tuitionOut;
  if (tuition !== null) f[inState ? "tuitionInState" : "tuitionOutOfState"] = money(tuition);
  if (c.gradRate !== null) f.graduationRate = pct(c.gradRate);
  if (c.earnings10yr !== null) f.medianEarnings10yrs = money(c.earnings10yr);
  if (c.undergrads !== null) f.undergrads = c.undergrads.toLocaleString("en-US");
  return f;
}

// ---------- fit ----------

type ScorePos = "below" | "within" | "above";

function scorePosition(profile: StudentProfile, c: College): { pos: ScorePos; label: string } | undefined {
  if (profile.sat && c.sat25 !== null && c.sat75 !== null) {
    const pos: ScorePos = profile.sat < c.sat25 ? "below" : profile.sat > c.sat75 ? "above" : "within";
    return { pos, label: `SAT ${profile.sat} vs. middle 50% of ${c.sat25}-${c.sat75}` };
  }
  if (profile.act && c.act25 !== null && c.act75 !== null) {
    const pos: ScorePos = profile.act < c.act25 ? "below" : profile.act > c.act75 ? "above" : "within";
    return { pos, label: `ACT ${profile.act} vs. middle 50% of ${c.act25}-${c.act75}` };
  }
  return undefined;
}

/**
 * Transparent counselor rule of thumb, not a probability:
 * - Under 15% admit rate is a reach for everyone.
 * - Below the middle 50% of scores is a reach.
 * - Inside the middle 50% is a target (a reach if the school admits under 35%).
 * - Above the middle 50% is likely at schools admitting 50%+, otherwise a target.
 * - With no test score, the admit rate alone decides.
 */
export function classify(profile: StudentProfile, c: College): CollegeFit {
  const facts = collegeFacts(c, profile);
  const ar = c.admitRate ?? 0;
  const arText = c.admitRate !== null ? `admits ${pct(c.admitRate)} of applicants` : "has no published admit rate";
  const sp = scorePosition(profile, c);
  let tier: Tier;
  let reason: string;

  if (c.admitRate !== null && ar < 0.15) {
    tier = "reach";
    reason = `${displayName(c)} ${arText}, so it is a reach for every applicant.`;
  } else if (!sp) {
    tier = ar < 0.35 ? "reach" : ar < 0.65 ? "target" : "likely";
    reason = `${displayName(c)} ${arText}. Share an SAT or ACT score for a sharper read.`;
  } else if (sp.pos === "below") {
    tier = "reach";
    reason = `Your ${sp.label} is below the range, and it ${arText}.`;
  } else if (sp.pos === "within") {
    tier = ar < 0.35 ? "reach" : "target";
    reason = `Your ${sp.label} is inside the range, and it ${arText}.`;
  } else {
    tier = ar >= 0.5 ? "likely" : "target";
    reason = `Your ${sp.label} is above the range, and it ${arText}.`;
  }
  return { id: c.id, name: displayName(c), tier, reason, facts };
}

/**
 * Suggests colleges not already on the list where the student is a target or likely admit,
 * favoring strong graduation rates and, when a budget is known, tuition within it.
 */
export function suggest(profile: StudentProfile, limit = 4): CollegeFit[] {
  if (!profile.sat && !profile.act) return [];
  const onList = new Set(profile.colleges);
  const scored = COLLEGES.filter((c) => !onList.has(c.id) && c.gradRate !== null)
    .map((c) => ({ c, fit: classify(profile, c) }))
    .filter(({ fit }) => fit.tier !== "reach")
    .filter(({ c }) => {
      if (!profile.budgetPerYear) return true;
      const t = profile.homeState === c.state ? c.tuitionIn : c.tuitionOut;
      return t !== null && t <= profile.budgetPerYear;
    })
    .sort((a, b) => {
      const home = (c: College) => (profile.homeState && c.state === profile.homeState ? 0.05 : 0);
      return (b.c.gradRate ?? 0) + home(b.c) - ((a.c.gradRate ?? 0) + home(a.c));
    });
  const targets = scored.filter((s) => s.fit.tier === "target").slice(0, Math.ceil(limit / 2));
  const likely = scored.filter((s) => s.fit.tier === "likely").slice(0, limit - targets.length);
  return [...targets, ...likely].map((s) => s.fit);
}
