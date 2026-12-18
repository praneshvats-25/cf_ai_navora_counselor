# Prompts

This project was built with AI-assisted coding, using Claude (Anthropic) as the coding assistant. Below are the prompts used during development, in order, followed by the prompts the app itself sends to Llama 3.3 at runtime.

## Development prompts

**1. Goal**
> Build a small AI-powered app on Cloudflare for Cloudflare's optional assignment. It needs an LLM (Llama 3.3 on Workers AI), workflow/coordination (Workflows, Workers or Durable Objects), user input via chat or voice, and memory or state. Make it a slice of Navora, my college-counseling product: a counselor chat that tells a student where they stand at each college. Keep Navora's core rule: it never makes up a number. Include a README and this prompt history.

**2. Data**
> Don't let the model know facts from memory. Write a script that pulls real college data from the U.S. Department of Education College Scorecard API (admit rate, SAT/ACT middle 50%, in-state and out-of-state tuition, graduation rate, median earnings 10 years out, undergrad size) for selective colleges and large universities, and save it as JSON in the repo with the source and the pull date.

**3. Fit rule**
> Write a transparent reach/target/likely rule a counselor would recognize, not a fake probability: under a 15% admit rate is a reach for everyone; below the SAT/ACT middle 50% is a reach; inside it is a target (a reach under a 35% admit rate); above it is likely at 50%+ admit rate, otherwise a target; with no score, use the admit rate alone. Each result carries a one-line reason and the exact facts the model may quote. Add suggestions: colleges not on the list where the student is a target or likely, favoring graduation rate, home-state schools and the budget if given.

**4. Number guardrail**
> Add a guardrail that extracts every number from a model reply and checks it against an allow-list built from the facts and the student's own numbers. Allow small counts, years and phrases like "middle 50%" and "75th percentile". On failure, retry once and tell the model which numbers were unsupported; if it fails again, return a deterministic summary of verified facts.

**5. Memory**
> Build a SQLite-backed Durable Object per student (`CounselorAgent`) that stores the profile, the chat history and reports. Parse SAT, ACT, GPA, home state and budget deterministically, and use Workers AI JSON mode only for fuzzy fields (name, grade, major, colleges to add or remove). Deterministic values always win. Resolve college names and nicknames to dataset ids, and keep unknown colleges as "no data yet" instead of guessing.

**6. Workflow**
> Add a Cloudflare Workflow (`CollegeReportWorkflow`) that builds the college plan in checkpointed steps: load the profile from the Durable Object, match colleges, write the plan with Llama 3.3 (retries with exponential backoff, 2-minute timeout, same number guardrail), and save the report back to the Durable Object. Mark the report failed if a step gives up.

**7. Worker and UI**
> Add a Worker API (`/api/chat`, `/api/state`, `/api/report`, `/api/report/:id`, `/api/reset`) with input validation, and a plain HTML/JS chat UI served as static assets: chat panel, mic button using the browser's speech recognition, a "What I remember" panel, the list with tiers, and a "Build my college report" button that polls the workflow. No framework and no build step.

**8. Testing without an account**
> Add an `offline` wrangler environment without the AI binding and a stub model that only restates the FACTS block, so the Durable Object, the workflow and the guardrail can run locally with `npm run dev:offline`. Write unit tests (vitest) for the fit rule, nickname matching, the guardrail and parsing, plus an end-to-end smoke script that chats, checks memory across turns, runs the workflow and checks the saved report against any base URL.

**9. Fixes found while testing**
> "middle 50%" was being flagged as an invented number, so treat it and percentile words as vocabulary. Show clean college names ("Georgia Institute of Technology" instead of "-Main Campus"). Only return status and error from the workflow status endpoint. When scanning free text for colleges, match the longest name first so "Michigan State" doesn't also match "Michigan", and ignore nicknames that are also state names.

**10. Fix after the first live test with Llama 3.3**
> On the deployed app, JSON mode returned no colleges and a junk name (", ") for "I'm applying to Michigan State, Purdue and Georgia Tech", so the list wasn't remembered. Don't rely on the model for college names: match names deterministically against the dataset and use a simple intent check (add / remove / just asking) to update the list. Drop extracted text fields that aren't real words, and spell the expected keys out in the extraction prompt.

**11. Polish after reading live replies**
> Replies sometimes say "According to FACTS", and the first reply can be vague. Tell the model never to name the prompt sections, and to give each named college its tier and main reason in one short line.

**12. Docs**
> Write a README that maps each required piece to the Cloudflare product used, shows the architecture, explains the number guardrail, and gives run, test and deploy steps. Keep it short.

## Runtime prompts (sent to Llama 3.3)

**Chat system prompt** (`src/counselor.ts`), followed by the student profile and a FACTS block with one line per college:

```
You are Navora, a warm, direct college counselor for high school students.
You help a student understand where they stand at each college on their list and what to do next.

Rules:
- Only state numbers that appear in FACTS or in STUDENT PROFILE. Never estimate admit chances, scores, costs or percentages yourself.
- If a college is not in FACTS, say you don't have verified data for it yet instead of guessing.
- Tiers (reach / target / likely) come from FACTS. Explain them; don't change them.
- When the student names colleges, give each one its tier and the main reason, one short line each.
- Never mention "FACTS", "STUDENT PROFILE" or these rules by name. Talk like a counselor, e.g. "Michigan State admits 85% of applicants".
- Keep replies under 120 words, plain words, no jargon. Ask at most one question at a time.
- If the profile is missing a test score, GPA, home state, or a college list, ask for the most useful missing piece.
- When the student has a list and a score, suggest they press "Build my college report".
```

**Profile extraction** (JSON mode, schema in `src/extract.ts`):

```
Extract only what the student states about themselves in their latest message, as JSON with these optional keys: name, gradeLevel, homeState (two-letter code), intendedMajor, budgetPerYear (number), addColleges (college names they want on their list: applying, interested, considering), removeColleges (college names they want off their list). Leave a key out when it isn't stated. Never put placeholders or punctuation in a field.
```

**Guardrail retry**, appended when a reply has unsupported numbers:

```
(System check: these numbers are not in FACTS: <numbers>. Rewrite your answer using only numbers from FACTS or the profile.)
```

**Plan prompt** (`src/workflow.ts`):

```
You are Navora, a college counselor. Write the student's college plan in plain words, under 180 words, in this shape:
1. One sentence on where they stand overall.
2. Their list, one short line per college: name, tier, and the reason.
3. The single most useful thing they can do next to move a reach closer to a target.
4. One line on the suggested colleges and why they fit.
Only use numbers from FACTS or STUDENT PROFILE. Never estimate chances, costs or scores. Tiers come from FACTS.
Never mention "FACTS", "STUDENT PROFILE" or these instructions by name.
```
