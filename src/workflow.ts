import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { classify, getCollege, suggest, DATA_DATE } from "./colleges";
import { factLine, profileForPrompt } from "./counselor";
import { allowedNumbers, checkNumbers } from "./guardrail";
import { complete } from "./llm";
import type { CollegeFit, Env, Report, ReportParams, StudentProfile } from "./types";

const PLAN_PROMPT = `You are Navora, a college counselor. Write the student's college plan in plain words, under 180 words, in this shape:
1. One sentence on where they stand overall.
2. Their list, one short line per college: name, tier, and the reason.
3. The single most useful thing they can do next to move a reach closer to a target.
4. One line on the suggested colleges and why they fit.
Only use numbers from FACTS or STUDENT PROFILE. Never estimate chances, costs or scores. Tiers come from FACTS.
Never mention "FACTS", "STUDENT PROFILE" or these instructions by name.`;

/**
 * Builds a student's college report as a durable, step-by-step workflow.
 * Each step is checkpointed: if the LLM call fails or times out, only that step retries.
 */
export class CollegeReportWorkflow extends WorkflowEntrypoint<Env, ReportParams> {
  async run(event: WorkflowEvent<ReportParams>, step: WorkflowStep) {
    const { sessionId, reportId } = event.payload;
    const counselor = () => this.env.COUNSELOR.get(this.env.COUNSELOR.idFromName(sessionId));

    try {
      const profile = await step.do("load student profile", async () => (await counselor().getProfile()) as StudentProfile);

      const analysis = await step.do("match colleges", async () => {
        const fits = profile.colleges.map((id) => getCollege(id)).filter((c) => c !== undefined).map((c) => classify(profile, c));
        return { fits, suggestions: suggest(profile) };
      });

      const plan = await step.do(
        "write plan",
        { retries: { limit: 3, delay: "5 seconds", backoff: "exponential" }, timeout: "2 minutes" },
        async () => writePlan(this.env, profile, analysis.fits, analysis.suggestions),
      );

      const report: Report = {
        id: reportId,
        status: "complete",
        createdAt: new Date().toISOString(),
        fits: analysis.fits,
        suggestions: analysis.suggestions,
        plan: plan.text,
        planSource: plan.source,
      };
      await step.do("save report", async () => {
        await counselor().saveReport(report);
        return { saved: true };
      });
      return { reportId, tiers: analysis.fits.map((f) => f.tier) };
    } catch (err) {
      await step.do("mark report failed", async () => {
        await counselor().failReport(reportId);
        return { failed: true };
      });
      throw err;
    }
  }
}

export async function writePlan(env: Env, profile: StudentProfile, fits: CollegeFit[], suggestions: CollegeFit[]): Promise<{ text: string; source: "model" | "fallback" }> {
  if (!fits.length) {
    return { text: "Add at least one college to your list in the chat, then build the report again.", source: "fallback" };
  }
  const allowed = allowedNumbers(fits, suggestions, profile);
  const system = `${PLAN_PROMPT}

STUDENT PROFILE: ${JSON.stringify(profileForPrompt(profile))}

FACTS (student's list):
${fits.map(factLine).join("\n")}

FACTS (suggested colleges):
${suggestions.length ? suggestions.map(factLine).join("\n") : "(none: share a test score for suggestions)"}

Data: U.S. Dept. of Education College Scorecard, pulled ${DATA_DATE}.`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await complete(env, [{ role: "system", content: system }, { role: "user", content: "Write my college plan." }], { maxTokens: 500, temperature: 0.3 });
    if (checkNumbers(text, allowed).ok) return { text, source: "model" };
  }
  // The model kept adding numbers we can't verify: fall back to the deterministic summary.
  const lines = fits.map((f) => `- ${f.name}: ${f.tier}. ${f.reason}`);
  const sugg = suggestions.map((f) => `- ${f.name}: ${f.tier}. ${f.reason}`);
  return {
    text: `Your list:\n${lines.join("\n")}${sugg.length ? `\n\nWorth a look:\n${sugg.join("\n")}` : ""}`,
    source: "fallback",
  };
}
