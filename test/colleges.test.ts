import { describe, expect, it } from "vitest";
import { classify, findCollege, getCollege, mentionedColleges, suggest, COLLEGES } from "../src/colleges";
import { emptyProfile } from "../src/types";

const byName = (n: string) => COLLEGES.find((c) => c.name === n)!;

describe("findCollege", () => {
  it("resolves nicknames and full names", () => {
    expect(findCollege("MIT")?.name).toBe("Massachusetts Institute of Technology");
    expect(findCollege("georgia tech")?.name).toBe("Georgia Institute of Technology-Main Campus");
    expect(findCollege("Michigan State")?.name).toBe("Michigan State University");
    expect(findCollege("UCLA")?.name).toBe("University of California-Los Angeles");
    expect(findCollege("Rice")?.name).toBe("Rice University");
    expect(findCollege("Purdue University")?.name).toBe("Purdue University-Main Campus");
  });

  it("does not guess when unsure", () => {
    expect(findCollege("Hogwarts")).toBeUndefined();
    expect(findCollege("")).toBeUndefined();
  });

  it("every nickname points at a college in the dataset", async () => {
    const src = await import("node:fs").then((fs) => fs.readFileSync("src/colleges.ts", "utf8"));
    const ids = [...src.matchAll(/:\s(\d{6}),/g)].map((m) => Number(m[1]));
    expect(ids.length).toBeGreaterThan(40);
    for (const id of ids) expect(getCollege(id), `alias id ${id}`).toBeDefined();
  });
});

describe("mentionedColleges", () => {
  it("prefers the longer name and ignores states", () => {
    const names = mentionedColleges("I'm from Michigan and like Michigan State and Georgia Tech").map((c) => c.name);
    expect(names).toContain("Michigan State University");
    expect(names).toContain("Georgia Institute of Technology-Main Campus");
    expect(names).not.toContain("University of Michigan-Ann Arbor");
  });
});

describe("classify", () => {
  const mit = byName("Massachusetts Institute of Technology");
  const msu = byName("Michigan State University");

  it("under 15% admit rate is always a reach", () => {
    expect(classify({ ...emptyProfile(), sat: 1600 }, mit).tier).toBe("reach");
  });

  it("uses the SAT middle 50% at a high admit rate school", () => {
    const below = classify({ ...emptyProfile(), sat: (msu.sat25 ?? 0) - 10 }, msu);
    const within = classify({ ...emptyProfile(), sat: msu.sat25 ?? 0 }, msu);
    const above = classify({ ...emptyProfile(), sat: (msu.sat75 ?? 0) + 10 }, msu);
    expect([below.tier, within.tier, above.tier]).toEqual(["reach", "target", "likely"]);
  });

  it("falls back to ACT, then to admit rate alone", () => {
    expect(classify({ ...emptyProfile(), act: 36 }, msu).tier).toBe("likely");
    const noScore = classify(emptyProfile(), msu);
    expect(noScore.reason).toMatch(/Share an SAT or ACT/);
  });

  it("quotes in-state tuition only for in-state students", () => {
    expect(classify({ ...emptyProfile(), homeState: "MI" }, msu).facts).toHaveProperty("tuitionInState");
    expect(classify({ ...emptyProfile(), homeState: "OH" }, msu).facts).toHaveProperty("tuitionOutOfState");
  });
});

describe("suggest", () => {
  it("only suggests targets and likely admits that are not already on the list", () => {
    const p = { ...emptyProfile(), sat: 1400, homeState: "MI", colleges: [byName("Michigan State University").id] };
    const s = suggest(p);
    expect(s.length).toBeGreaterThan(0);
    for (const f of s) {
      expect(f.tier).not.toBe("reach");
      expect(p.colleges).not.toContain(f.id);
    }
  });

  it("respects a budget", () => {
    const p = { ...emptyProfile(), sat: 1400, homeState: "MI", budgetPerYear: 20000 };
    for (const f of suggest(p)) {
      const tuition = f.facts.tuitionInState ?? f.facts.tuitionOutOfState;
      expect(Number(tuition.replace(/[$,]/g, ""))).toBeLessThanOrEqual(20000);
    }
  });

  it("needs a test score", () => {
    expect(suggest(emptyProfile())).toEqual([]);
  });
});
