import { describe, expect, it } from "vitest";
import { disagreement } from "../scripts/key-compare.ts";

// Source: PUT-30's review: the key audit must compare the whole accepted set, so a missing or wrong alsoAccepted is caught.
// The reading is the AoPS wiki's own text for AMC 12B 2012 Problem 12.
const WIKI = "D or E (both were accepted)";

describe("key audit comparison", () => {
  it("agrees when the committed answer and alternate are exactly the contest's two accepted choices", () => {
    expect(disagreement("amc12", "E", ["D"], WIKI)).toBeUndefined();
  });
  it("rejects a key missing the alternate the contest accepted", () => {
    expect(disagreement("amc12", "E", [], WIKI)).toMatch(/missing D/);
  });
  it("rejects an alternate the contest did not accept", () => {
    expect(disagreement("amc12", "E", ["A"], WIKI)).toMatch(/missing D.*not accepted by the reading: A/);
    expect(disagreement("amc12", "C", ["B"], "C")).toMatch(/not accepted by the reading: B/);
  });
  it("rejects a different single answer and reports a key with no correct choice as flawed", () => {
    expect(disagreement("amc10", "B", [], "C")).toMatch(/missing C/);
    expect(disagreement("amc12", "E", [], "None of the official answer choices were correct.")).toBe("flawed");
  });
  it("reads AIME integers with leading zeros and a pair of accepted answers", () => {
    expect(disagreement("aime", "80", ["81"], "080 or 081 (both were accepted)")).toBeUndefined();
    expect(disagreement("aime", "80", [], "080 or 081 (both were accepted)")).toMatch(/missing 81/);
    expect(disagreement("aime", "59", [], "059")).toBeUndefined();
  });
});
