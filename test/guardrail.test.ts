import { describe, expect, it } from "vitest";
import { allowedNumbers, checkNumbers } from "../src/guardrail";

const facts = [{ facts: { admitRate: "85%", satMiddle50: "1180-1360", tuitionInState: "$17,256" } }, { sat: 1300, gpa: 3.8 }];

describe("number guardrail", () => {
  const allowed = allowedNumbers(...facts);

  it("accepts numbers that come from the facts or the student", () => {
    const r = checkNumbers("MSU admits 85% of applicants; its middle 50% SAT is 1180-1360 and in-state tuition is $17,256. Your 1300 and 3.8 GPA fit.", allowed);
    expect(r).toEqual({ ok: true, unsupported: [] });
  });

  it("accepts '85 percent' for a fact stored as 85%", () => {
    expect(checkNumbers("about 85 percent get in", allowed).ok).toBe(true);
  });

  it("flags invented numbers", () => {
    const r = checkNumbers("You have a 72% chance and tuition is about $18,000.", allowed);
    expect(r.ok).toBe(false);
    expect(r.unsupported).toEqual(["72%", "18000"]);
  });

  it("lets small counts, years and vocabulary through", () => {
    expect(checkNumbers("Your score sits at the 75th percentile, inside the middle 50%, as a 12th grade student.", allowed).ok).toBe(true);
    expect(checkNumbers("Here are 3 steps for fall 2027.", allowed).ok).toBe(true);
  });
});
