// Builds src/data/colleges.json from the U.S. Dept. of Education College Scorecard API.
// Usage: SCORECARD_API_KEY=... node scripts/fetch-colleges.mjs   (DEMO_KEY works for a one-off pull)
import { writeFileSync, mkdirSync } from "node:fs";

const KEY = process.env.SCORECARD_API_KEY || "DEMO_KEY";
const FIELDS = {
  "id": "id",
  "school.name": "name",
  "school.city": "city",
  "school.state": "state",
  "school.ownership": "ownership",
  "latest.student.size": "undergrads",
  "latest.admissions.admission_rate.overall": "admitRate",
  "latest.admissions.sat_scores.25th_percentile.math": "sat25m",
  "latest.admissions.sat_scores.75th_percentile.math": "sat75m",
  "latest.admissions.sat_scores.25th_percentile.critical_reading": "sat25r",
  "latest.admissions.sat_scores.75th_percentile.critical_reading": "sat75r",
  "latest.admissions.act_scores.25th_percentile.cumulative": "act25",
  "latest.admissions.act_scores.75th_percentile.cumulative": "act75",
  "latest.cost.tuition.in_state": "tuitionIn",
  "latest.cost.tuition.out_of_state": "tuitionOut",
  "latest.completion.completion_rate_4yr_150nt": "gradRate",
  "latest.earnings.10_yrs_after_entry.median": "earnings10yr",
};

const QUERIES = [
  // Selective four-year schools
  "school.degrees_awarded.predominant=3&latest.admissions.admission_rate.overall__range=0..0.35&latest.student.size__range=1500..",
  // Large four-year schools (big state flagships and similar)
  "school.degrees_awarded.predominant=3&latest.student.size__range=25000..&latest.admissions.admission_rate.overall__range=0..1",
];

const byId = new Map();
for (const q of QUERIES) {
  for (let page = 0; page < 3; page++) {
    const url = `https://api.data.gov/ed/collegescorecard/v1/schools?api_key=${KEY}&${q}` +
      `&fields=${Object.keys(FIELDS).join(",")}&per_page=100&page=${page}&sort=latest.student.size:desc`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Scorecard ${res.status}: ${await res.text()}`);
    const body = await res.json();
    for (const r of body.results) {
      const row = {};
      for (const [src, dst] of Object.entries(FIELDS)) row[dst] = r[src] ?? null;
      byId.set(row.id, row);
    }
    if ((page + 1) * 100 >= body.metadata.total) break;
  }
}

const colleges = [...byId.values()]
  .filter((c) => c.admitRate !== null)
  .map((c) => ({
    ...c,
    ownership: c.ownership === 1 ? "public" : "private",
    sat25: c.sat25m && c.sat25r ? c.sat25m + c.sat25r : null,
    sat75: c.sat75m && c.sat75r ? c.sat75m + c.sat75r : null,
  }))
  .map(({ sat25m, sat75m, sat25r, sat75r, ...rest }) => rest)
  .sort((a, b) => a.name.localeCompare(b.name));

mkdirSync("src/data", { recursive: true });
writeFileSync(
  "src/data/colleges.json",
  JSON.stringify({ source: "U.S. Department of Education, College Scorecard API (latest)", fetchedAt: new Date().toISOString().slice(0, 10), colleges }, null, 1),
);
console.log(`wrote ${colleges.length} colleges`);
