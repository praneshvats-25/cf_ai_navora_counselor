// End-to-end check against a running deployment (local or workers.dev).
// Usage: node scripts/smoke.mjs [baseUrl]   default http://127.0.0.1:8787
const base = (process.argv[2] || "http://127.0.0.1:8787").replace(/\/$/, "");
const sessionId = `smoke-${Date.now()}`;
const post = (path, body) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId, ...body }) }).then(async (r) => {
    if (!r.ok) throw new Error(`${path} ${r.status} ${await r.text()}`);
    return r.json();
  });
const get = (path) => fetch(base + path).then((r) => r.json());
const ok = (cond, msg) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok  ${msg}`);
};

const page = await fetch(base + "/");
ok(page.ok && (await page.text()).includes("Navora"), "UI is served");

const first = await post("/api/chat", {
  message: "Hi! I'm a junior from Michigan with a 1400 on the SAT and a 3.8 GPA. I'm applying to Michigan State, Purdue and Georgia Tech.",
});
console.log("\nreply 1:\n" + first.reply + "\n");
ok(first.profile.sat === 1400 && first.profile.gpa === 3.8 && first.profile.homeState === "MI", "profile parsed (SAT, GPA, state)");
ok(first.profile.colleges.length >= 3, `college list remembered (${first.profile.colleges.length})`);
ok(first.guardrail.ok, "reply passed the number guardrail");

const second = await post("/api/chat", { message: "Which of those is my safest bet?" });
console.log("reply 2:\n" + second.reply + "\n");
ok(second.profile.colleges.length >= 3, "memory carried into the next turn");

const state = await get(`/api/state?sessionId=${sessionId}`);
ok(state.messages.length === 4, "history stored in the Durable Object");

const { reportId } = await post("/api/report", {});
let status = "queued";
for (let i = 0; i < 60 && !["complete", "errored", "terminated"].includes(status); i++) {
  await new Promise((r) => setTimeout(r, 2000));
  status = (await get(`/api/report/${reportId}`)).status;
}
ok(status === "complete", `workflow finished (${status})`);
const after = await get(`/api/state?sessionId=${sessionId}`);
console.log("\nplan (" + after.report.planSource + "):\n" + after.report.plan + "\n");
ok(after.report.status === "complete" && after.report.fits.length >= 3, "report saved back to memory");

await post("/api/reset", {});
console.log("\nall checks passed");
