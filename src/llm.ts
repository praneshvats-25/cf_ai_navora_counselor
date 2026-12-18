import type { Env } from "./types";

export const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

type TextResult = { response?: unknown };

/** Plain text completion on Workers AI. */
export async function complete(env: Env, messages: LlmMessage[], opts: { maxTokens?: number; temperature?: number } = {}): Promise<string> {
  if (env.MOCK_AI === "1") return mockComplete(messages);
  const out = (await env.AI.run(MODEL, {
    messages,
    max_tokens: opts.maxTokens ?? 600,
    temperature: opts.temperature ?? 0.4,
  })) as TextResult;
  return typeof out.response === "string" ? out.response.trim() : JSON.stringify(out.response ?? "");
}

/** Structured extraction with Workers AI JSON mode. Returns null instead of throwing. */
export async function extractJson<T>(env: Env, messages: LlmMessage[], schema: object): Promise<T | null> {
  if (env.MOCK_AI === "1") return null;
  try {
    const out = (await env.AI.run(MODEL, {
      messages,
      max_tokens: 300,
      temperature: 0,
      response_format: { type: "json_schema", json_schema: schema },
    } as never)) as TextResult;
    const r = out.response;
    if (r && typeof r === "object") return r as T;
    if (typeof r === "string") return JSON.parse(r) as T;
  } catch (err) {
    console.warn("extractJson failed", err);
  }
  return null;
}

/**
 * Offline stand-in used by `npm run dev:offline` and the smoke test. It only restates the
 * FACTS block it was given, so it exercises the same guardrail path as the real model.
 */
function mockComplete(messages: LlmMessage[]): string {
  const system = messages.find((m) => m.role === "system")?.content ?? "";
  const facts = [...system.matchAll(/FACTS[^:\n]*:\n([\s\S]*?)(?:\n\n|$)/g)].map((m) => m[1].trim()).filter((f) => f && !f.startsWith("(none")).join("\n");
  const last = messages.filter((m) => m.role === "user").at(-1)?.content ?? "";
  if (facts) return `(offline mode) Here is what my data says:\n${facts}`;
  return `(offline mode) Got it: "${last.slice(0, 80)}". What's your SAT or ACT score, and which colleges are on your list?`;
}
