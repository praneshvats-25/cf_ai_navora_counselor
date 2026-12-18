import { describe, expect, it } from "vitest";
import { applyUpdate, parseNumbers, toStateCode } from "../src/extract";
import { emptyProfile } from "../src/types";

describe("parseNumbers", () => {
  it("reads SAT, ACT, GPA, state and budget", () => {
    expect(parseNumbers("I got a 1,450 on the SAT, a 33 ACT and a 3.9 GPA. I'm from Ohio and can pay $25,000 a year")).toEqual({
      sat: 1450,
      act: 33,
      gpa: 3.9,
      homeState: "OH",
      budgetPerYear: 25000,
    });
    expect(parseNumbers("SAT: 1320")).toEqual({ sat: 1320 });
  });

  it("ignores impossible scores", () => {
    expect(parseNumbers("SAT 2400, ACT 40, GPA 4.7")).toEqual({});
  });
});

describe("applyUpdate", () => {
  it("deterministic numbers win, colleges resolve to ids, unknown ones are kept aside", () => {
    const p = applyUpdate(emptyProfile(), { addColleges: ["Purdue", "Hogwarts"], homeState: "Indiana" }, { sat: 1400 });
    expect(p.sat).toBe(1400);
    expect(p.homeState).toBe("IN");
    expect(p.colleges).toHaveLength(1);
    expect(p.unmatchedColleges).toEqual(["Hogwarts"]);
    const q = applyUpdate(p, { removeColleges: ["Purdue"] }, {});
    expect(q.colleges).toEqual([]);
  });

  it("maps state names and codes", () => {
    expect(toStateCode("new york")).toBe("NY");
    expect(toStateCode("tx")).toBe("TX");
    expect(toStateCode("Narnia")).toBeUndefined();
  });
});

describe("listIntent and cleanText", () => {
  it("tells adding, removing and asking apart", async () => {
    const { listIntent } = await import("../src/extract");
    expect(listIntent("I'm applying to Michigan State, Purdue and Georgia Tech.", 3)).toBe("add");
    expect(listIntent("Purdue, Rice and UCLA", 3)).toBe("add");
    expect(listIntent("Drop Georgia Tech from my list", 1)).toBe("remove");
    expect(listIntent("What about UCLA?", 1)).toBeNull();
  });

  it("drops junk the model returns for text fields", async () => {
    const { cleanText } = await import("../src/extract");
    expect(cleanText(", ", 60)).toBeUndefined();
    expect(cleanText("  Maya ", 60)).toBe("Maya");
    expect(cleanText(42, 60)).toBeUndefined();
    const p = applyUpdate(emptyProfile(), { name: ", ", intendedMajor: "Computer Science" }, {});
    expect(p.name).toBeUndefined();
    expect(p.intendedMajor).toBe("Computer Science");
  });
});
