import { DurableObject } from "cloudflare:workers";
import { classify, displayName, getCollege, mentionedColleges, DATA_DATE } from "./colleges";
import { applyUpdate, listIntent, parseNumbers, PROFILE_UPDATE_SCHEMA, type ProfileUpdate } from "./extract";
import { allowedNumbers, checkNumbers } from "./guardrail";
import { complete, extractJson, type LlmMessage } from "./llm";
import { emptyProfile, type ChatMessage, type CollegeFit, type Env, type Report, type StudentProfile } from "./types";

const HISTORY_TURNS = 12;

const SYSTEM_PROMPT = `You are Navora, a warm, direct college counselor for high school students.
You help a student understand where they stand at each college on their list and what to do next.

Rules:
- Only state numbers that appear in FACTS or in STUDENT PROFILE. Never estimate admit chances, scores, costs or percentages yourself.
- If a college is not in FACTS, say you don't have verified data for it yet instead of guessing.
- Tiers (reach / target / likely) come from FACTS. Explain them; don't change them.
- When the student names colleges, give each one its tier and the main reason, one short line each.
- Never mention "FACTS", "STUDENT PROFILE" or these rules by name. Talk like a counselor, e.g. "Michigan State admits 85% of applicants".
- Keep replies under 120 words, plain words, no jargon. Ask at most one question at a time.
- If the profile is missing a test score, GPA, home state, or a college list, ask for the most useful missing piece.
- When the student has a list and a score, suggest they press "Build my college report".`;

export class CounselorAgent extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, content TEXT NOT NULL, at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, status TEXT NOT NULL, body TEXT);
    `);
  }

  // ---------- state ----------

  async getProfile(): Promise<StudentProfile> {
    const row = this.sql.exec<{ value: string }>("SELECT value FROM kv WHERE key = 'profile'").toArray()[0];
    return row ? { ...emptyProfile(), ...(JSON.parse(row.value) as StudentProfile) } : emptyProfile();
  }

  private saveProfile(p: StudentProfile) {
    this.sql.exec("INSERT INTO kv (key, value) VALUES ('profile', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(p));
  }

  private history(limit = HISTORY_TURNS): ChatMessage[] {
    return this.sql
      .exec<{ role: string; content: string; at: string }>("SELECT role, content, at FROM messages ORDER BY id DESC LIMIT ?", limit)
      .toArray()
      .reverse()
      .map((r) => ({ role: r.role as ChatMessage["role"], content: r.content, at: r.at }));
  }

  private addMessage(role: ChatMessage["role"], content: string) {
    this.sql.exec("INSERT INTO messages (role, content, at) VALUES (?, ?, ?)", role, content, new Date().toISOString());
  }

  async getState() {
    const profile = await this.getProfile();
    return {
      profile,
      fits: profile.colleges.map((id) => getCollege(id)).filter((c) => c !== undefined).map((c) => classify(profile, c)),
      messages: this.history(50),
      report: this.latestReport(),
      dataAsOf: DATA_DATE,
    };
  }

  async reset() {
    this.sql.exec("DELETE FROM messages; DELETE FROM kv; DELETE FROM reports;");
  }

  // ---------- chat ----------

  async chat(text: string) {
    this.addMessage("user", text);

    // 1. Memory: update what we know about the student.
    const before = await this.getProfile();
    const exact = parseNumbers(text);
    const llmUpdate =
      (await extractJson<ProfileUpdate>(
        this.env,
        [
          {
            role: "system",
            content: `Extract only what the student states about themselves in their latest message, as JSON with these optional keys: name, gradeLevel, homeState (two-letter code), intendedMajor, budgetPerYear (number), addColleges (college names they want on their list: applying, interested, considering), removeColleges (college names they want off their list). Leave a key out when it isn't stated. Never put placeholders or punctuation in a field.`,
          },
          { role: "user", content: text },
        ],
        PROFILE_UPDATE_SCHEMA,
      )) ?? {};

    // The model can miss college names, so also match names deterministically against the data.
    const named = mentionedColleges(text).map((c) => c.name);
    const intent = listIntent(text, named.length);
    if (intent === "add") llmUpdate.addColleges = [...(llmUpdate.addColleges ?? []), ...named];
    if (intent === "remove") {
      llmUpdate.removeColleges = [...(llmUpdate.removeColleges ?? []), ...named];
      llmUpdate.addColleges = [];
    }
    const profile = applyUpdate(before, llmUpdate, exact);
    this.saveProfile(profile);

    // 2. Ground the reply in verified facts: the student's list plus anything named in this message.
    const ids = new Set([...profile.colleges, ...mentionedColleges(text).map((c) => c.id)]);
    const fits: CollegeFit[] = [...ids].map((id) => getCollege(id)).filter((c) => c !== undefined).map((c) => classify(profile, c));
    const allowed = allowedNumbers(fits, profile);

    const system = `${SYSTEM_PROMPT}

STUDENT PROFILE: ${JSON.stringify(profileForPrompt(profile))}

FACTS:
${fits.length ? fits.map(factLine).join("\n") : "(none yet)"}

Data: U.S. Dept. of Education College Scorecard, pulled ${DATA_DATE}.`;

    const messages: LlmMessage[] = [{ role: "system", content: system }, ...this.history().map(({ role, content }) => ({ role, content }))];

    // 3. Generate, then check every number against the facts. One retry with feedback, then a safe fallback.
    let reply = await complete(this.env, messages);
    let check = checkNumbers(reply, allowed);
    if (!check.ok) {
      reply = await complete(this.env, [
        ...messages,
        { role: "assistant", content: reply },
        { role: "user", content: `(System check: these numbers are not in FACTS: ${check.unsupported.join(", ")}. Rewrite your answer using only numbers from FACTS or the profile.)` },
      ]);
      check = checkNumbers(reply, allowed);
    }
    if (!check.ok) reply = fallbackReply(fits);

    this.addMessage("assistant", reply);
    return { reply, profile, fits, guardrail: check };
  }

  // ---------- reports (written by the workflow) ----------

  async startReport(id: string) {
    this.sql.exec("INSERT INTO reports (id, created_at, status) VALUES (?, ?, 'running')", id, new Date().toISOString());
  }

  async saveReport(report: Report) {
    this.sql.exec("UPDATE reports SET status = ?, body = ? WHERE id = ?", report.status, JSON.stringify(report), report.id);
  }

  async failReport(id: string) {
    this.sql.exec("UPDATE reports SET status = 'errored' WHERE id = ?", id);
  }

  private latestReport(): Report | null {
    const row = this.sql
      .exec<{ id: string; created_at: string; status: string; body: string | null }>("SELECT * FROM reports ORDER BY created_at DESC LIMIT 1")
      .toArray()[0];
    if (!row) return null;
    if (row.body) return JSON.parse(row.body) as Report;
    return { id: row.id, createdAt: row.created_at, status: row.status as Report["status"] };
  }
}

export function profileForPrompt(p: StudentProfile) {
  return {
    name: p.name,
    gradeLevel: p.gradeLevel,
    homeState: p.homeState,
    gpa: p.gpa,
    sat: p.sat,
    act: p.act,
    intendedMajor: p.intendedMajor,
    budgetPerYear: p.budgetPerYear,
    collegeList: p.colleges.map((id) => getCollege(id)).filter((c) => c !== undefined).map(displayName),
    collegesWithoutData: p.unmatchedColleges.length ? p.unmatchedColleges : undefined,
  };
}

export const factLine = (f: CollegeFit) =>
  `- ${f.name}: ${f.tier.toUpperCase()}. ${f.reason} ${Object.entries(f.facts)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ")}`;

function fallbackReply(fits: CollegeFit[]): string {
  if (!fits.length) return "I want to keep every number I give you verified. Tell me your SAT or ACT score and which colleges you're looking at, and I'll show you where you stand.";
  return `Here's what my verified data says:\n${fits.map((f) => `- ${f.name}: ${f.tier}. ${f.reason}`).join("\n")}`;
}
