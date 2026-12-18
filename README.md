# cf_ai_navora_counselor

An AI college counselor that runs entirely on Cloudflare and **never makes up a number**.

A high school student chats (or talks) about their grades, test scores, home state and the colleges they like. The counselor remembers all of it, tells them where they stand at each college (reach, target or likely) using federal data, and builds a written college plan in a durable background workflow.

It's a small slice of [Navora](https://getnavora.net), the college-counseling product I built and run, rebuilt from scratch on Cloudflare's developer platform for this assignment.

**Live demo:** https://cf-ai-navora-counselor.cf-ai-navora-counselor.workers.dev

## How it covers the assignment

| Required piece | What this app uses |
|---|---|
| LLM | **Llama 3.3 70B** on Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`), for replies, the written plan, and JSON-mode profile extraction |
| Workflow / coordination | **Cloudflare Workflows** (`CollegeReportWorkflow`): load profile → match colleges → write plan (retries with backoff) → save report. A **Worker** routes the API |
| User input (chat or voice) | Chat UI served as **Workers static assets**; voice input through the browser's speech recognition (mic button) |
| Memory / state | One **SQLite-backed Durable Object** per student (`CounselorAgent`): profile, full chat history and reports survive reloads and new sessions |

## Architecture

```
Browser (public/: chat + voice)
   │  POST /api/chat, GET /api/state, POST /api/report
   ▼
Worker (src/index.ts) ──────────────► Workflow: CollegeReportWorkflow (src/workflow.ts)
   │                                     1. load student profile   (from the Durable Object)
   ▼                                     2. match colleges         (deterministic)
Durable Object: CounselorAgent           3. write plan             (Workers AI, retried)
(src/counselor.ts, SQLite)               4. save report            (back into the Durable Object)
   │  messages / profile / reports
   ▼
Workers AI: Llama 3.3 70B  +  College Scorecard data (src/data/colleges.json)
```

## The idea worth looking at: a number guardrail

Counseling advice is only useful if the numbers are real. An LLM will happily say "you have a 72% chance" or invent a tuition figure, so this app separates **facts** from **writing**:

1. **Facts are computed, not generated.** Admit rates, SAT/ACT middle-50% ranges, tuition, graduation rates and earnings come from the U.S. Department of Education's College Scorecard (147 colleges, pulled with `scripts/fetch-colleges.mjs`). The reach/target/likely tier comes from a transparent rule in `src/colleges.ts`, not from the model.
2. **Scores and colleges are parsed deterministically.** SAT, ACT, GPA, state and budget are read with plain parsing, and college names are matched against the dataset (`src/extract.ts`, `src/colleges.ts`). The LLM (JSON mode) only fills fuzzy fields like intended major, and deterministic values always win.
3. **Every reply is checked.** `src/guardrail.ts` pulls every number out of the model's answer and checks it against the facts it was given and what the student said. If anything is unsupported, the model gets one retry with the offending numbers named. If it still fails, the user gets a deterministic summary of verified facts instead.

The plan in the workflow goes through the same check, and the UI labels when a fallback was used.

## Run it

Requirements: Node 20+ and a Cloudflare account (free plan works).

```bash
npm install
npx wrangler login        # Workers AI runs remotely, even in local dev
npm run dev               # http://localhost:8787
npm run deploy            # deploys to <name>.<your-subdomain>.workers.dev
```

No Cloudflare account handy? `npm run dev:offline` runs the full app locally (Durable Object, Workflow, UI) with a stub in place of Workers AI that only restates verified facts.

Tests and checks:

```bash
npm test                              # unit tests: fit rule, number guardrail, parsing
npm run typecheck
node scripts/smoke.mjs [baseUrl]      # end to end: chat, memory, workflow, report
npm run data                          # refresh college data from College Scorecard
```

## API

| Method | Path | What it does |
|---|---|---|
| POST | `/api/chat` `{sessionId, message}` | Reply, updated profile, tiers, guardrail result |
| GET | `/api/state?sessionId=` | Profile, tiers, history, latest report |
| POST | `/api/report` `{sessionId}` | Starts the report workflow, returns `reportId` |
| GET | `/api/report/:id` | Workflow status |
| POST | `/api/reset` `{sessionId}` | Forgets the student |

## Limits and next steps

- Tiers are a counselor's rule of thumb (scores against the middle 50%, plus admit rate), not a probability model. Navora's production version also uses GPA, course rigor and essays.
- 147 colleges (selective schools plus large universities). Colleges outside the data are kept on the student's list as "no data yet" rather than guessed.
- The session id lives in `localStorage`; there's no login.
- Next: stream replies over a WebSocket from the Durable Object, add Vectorize for scholarship matching, and use Cloudflare Realtime for true voice conversations.

Built with AI-assisted coding (Claude). The prompts used are in [PROMPTS.md](PROMPTS.md).
