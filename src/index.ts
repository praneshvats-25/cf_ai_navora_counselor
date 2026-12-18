import type { Env } from "./types";

export { CounselorAgent } from "./counselor";
export { CollegeReportWorkflow } from "./workflow";

const SESSION_RE = /^[A-Za-z0-9-]{8,64}$/;
const MAX_MESSAGE = 2000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });

const bad = (msg: string, status = 400) => json({ error: msg }, status);

const counselor = (env: Env, sessionId: string) => env.COUNSELOR.get(env.COUNSELOR.idFromName(sessionId));

async function body<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);

    try {
      // POST /api/chat { sessionId, message } -> counselor reply (memory lives in the Durable Object)
      if (url.pathname === "/api/chat" && req.method === "POST") {
        const b = await body<{ sessionId?: string; message?: string }>(req);
        if (!b?.sessionId || !SESSION_RE.test(b.sessionId)) return bad("invalid sessionId");
        const message = (b.message ?? "").trim();
        if (!message) return bad("empty message");
        if (message.length > MAX_MESSAGE) return bad(`message over ${MAX_MESSAGE} characters`);
        return json(await counselor(env, b.sessionId).chat(message));
      }

      // GET /api/state?sessionId= -> profile, list tiers, history, latest report
      if (url.pathname === "/api/state" && req.method === "GET") {
        const sessionId = url.searchParams.get("sessionId") ?? "";
        if (!SESSION_RE.test(sessionId)) return bad("invalid sessionId");
        return json(await counselor(env, sessionId).getState());
      }

      // POST /api/report { sessionId } -> starts the CollegeReportWorkflow
      if (url.pathname === "/api/report" && req.method === "POST") {
        const b = await body<{ sessionId?: string }>(req);
        if (!b?.sessionId || !SESSION_RE.test(b.sessionId)) return bad("invalid sessionId");
        const reportId = crypto.randomUUID();
        await counselor(env, b.sessionId).startReport(reportId);
        await env.REPORT_WORKFLOW.create({ id: reportId, params: { sessionId: b.sessionId, reportId } });
        return json({ reportId }, 202);
      }

      // GET /api/report/:id -> workflow status (running / complete / errored)
      const m = url.pathname.match(/^\/api\/report\/([0-9a-f-]{36})$/);
      if (m && req.method === "GET") {
        const instance = await env.REPORT_WORKFLOW.get(m[1]);
        const { status, error } = await instance.status();
        return json({ status, error: error ?? null });
      }

      // POST /api/reset { sessionId } -> forget this student
      if (url.pathname === "/api/reset" && req.method === "POST") {
        const b = await body<{ sessionId?: string }>(req);
        if (!b?.sessionId || !SESSION_RE.test(b.sessionId)) return bad("invalid sessionId");
        await counselor(env, b.sessionId).reset();
        return json({ ok: true });
      }

      return bad("not found", 404);
    } catch (err) {
      console.error(err);
      return bad("something went wrong, try again", 500);
    }
  },
} satisfies ExportedHandler<Env>;
