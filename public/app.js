// Navora counselor UI: plain JS, no build step.
const $ = (id) => document.getElementById(id);

const sessionId = (() => {
  let id = localStorage.getItem("navora-session");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("navora-session", id);
  }
  return id;
})();

const api = async (path, opts = {}) => {
  const res = await fetch(path, {
    ...opts,
    headers: { "content-type": "application/json" },
    body: opts.body ? JSON.stringify({ sessionId, ...opts.body }) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
};

// ---------- rendering ----------

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function addMessage(role, text) {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.innerHTML = esc(text).replace(/\n/g, "<br>");
  $("messages").appendChild(div);
  $("messages").scrollTop = $("messages").scrollHeight;
  return div;
}

const LABELS = {
  name: "Name", gradeLevel: "Grade", homeState: "Home state", gpa: "GPA", sat: "SAT", act: "ACT",
  intendedMajor: "Major", budgetPerYear: "Budget / year",
};

function renderProfile(p) {
  const rows = Object.entries(LABELS)
    .filter(([k]) => p[k] !== undefined && p[k] !== null && p[k] !== "")
    .map(([k, label]) => `<dt>${label}</dt><dd>${esc(k === "budgetPerYear" ? `$${Number(p[k]).toLocaleString()}` : p[k])}</dd>`);
  if (p.unmatchedColleges?.length) rows.push(`<dt>No data yet</dt><dd>${esc(p.unmatchedColleges.join(", "))}</dd>`);
  $("profile").innerHTML = rows.join("") || `<dd class="muted">Nothing yet. Tell me about yourself.</dd>`;
}

function fitItem(f) {
  return `<li><span class="tier ${f.tier}">${f.tier}</span><strong>${esc(f.name)}</strong><br><span class="small">${esc(f.reason)}</span></li>`;
}

function renderFits(fits) {
  $("fits").innerHTML = fits.length ? fits.map(fitItem).join("") : `<li class="muted">Name a few colleges in the chat.</li>`;
}

function renderReport(r) {
  if (!r) return;
  if (r.status === "running") {
    $("reportStatus").textContent = "Building your report…";
    return;
  }
  if (r.status === "errored") {
    $("reportStatus").textContent = "The report failed. Try again.";
    return;
  }
  $("reportStatus").textContent = `Report built ${new Date(r.createdAt).toLocaleString()}${r.planSource === "fallback" ? " (verified-facts summary)" : ""}`;
  $("reportBody").innerHTML = `<div class="plan">${esc(r.plan || "").replace(/\n/g, "<br>")}</div>` +
    (r.suggestions?.length ? `<h3>Worth a look</h3><ul class="fits">${r.suggestions.map(fitItem).join("")}</ul>` : "");
}

async function refresh() {
  const s = await api(`/api/state?sessionId=${sessionId}`);
  renderProfile(s.profile);
  renderFits(s.fits);
  renderReport(s.report);
  $("dataAsOf").textContent = s.dataAsOf;
  return s;
}

// ---------- chat ----------

async function send(text) {
  text = text.trim();
  if (!text) return;
  addMessage("user", text);
  $("input").value = "";
  $("send").disabled = true;
  const pending = addMessage("assistant pending", "Thinking…");
  try {
    const r = await api("/api/chat", { method: "POST", body: { message: text } });
    pending.remove();
    addMessage("assistant", r.reply);
    renderProfile(r.profile);
    renderFits(r.fits.filter((f) => r.profile.colleges.includes(f.id)));
  } catch (e) {
    pending.remove();
    addMessage("assistant error", `Sorry, that failed (${e.message}).`);
  } finally {
    $("send").disabled = false;
    $("input").focus();
  }
}

$("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  send($("input").value);
});

// ---------- report (Cloudflare Workflow) ----------

$("report").addEventListener("click", async () => {
  $("report").disabled = true;
  $("reportBody").innerHTML = "";
  $("reportStatus").textContent = "Starting the report workflow…";
  try {
    const { reportId } = await api("/api/report", { method: "POST", body: {} });
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const st = await fetch(`/api/report/${reportId}`).then((r) => r.json());
      $("reportStatus").textContent = `Workflow: ${st.status}…`;
      if (st.status === "complete" || st.status === "errored" || st.status === "terminated") break;
    }
    await refresh();
  } catch (e) {
    $("reportStatus").textContent = `Report failed: ${e.message}`;
  } finally {
    $("report").disabled = false;
  }
});

$("reset").addEventListener("click", async () => {
  await api("/api/reset", { method: "POST", body: {} });
  $("messages").innerHTML = "";
  $("reportBody").innerHTML = "";
  $("reportStatus").textContent = "";
  await refresh();
  greet();
});

// ---------- voice input (browser speech recognition) ----------

const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
if (!Speech) {
  $("mic").disabled = true;
  $("mic").title = "Voice input isn't supported in this browser";
} else {
  const rec = new Speech();
  rec.lang = "en-US";
  rec.interimResults = true;
  let listening = false;
  rec.onresult = (e) => {
    const text = [...e.results].map((r) => r[0].transcript).join("");
    $("input").value = text;
    if (e.results[e.results.length - 1].isFinal) send(text);
  };
  rec.onend = () => {
    listening = false;
    $("mic").classList.remove("on");
  };
  $("mic").addEventListener("click", () => {
    if (listening) return rec.stop();
    listening = true;
    $("mic").classList.add("on");
    rec.start();
  });
}

// ---------- boot ----------

function greet() {
  addMessage("assistant", "Hi, I'm Navora. Tell me your grade, home state, SAT or ACT score, and the colleges you're thinking about, and I'll show you where you stand at each one. Every number I give you comes from federal data, never a guess.");
}

refresh()
  .then((s) => {
    if (s.messages.length) s.messages.forEach((m) => addMessage(m.role, m.content));
    else greet();
  })
  .catch(() => greet());
