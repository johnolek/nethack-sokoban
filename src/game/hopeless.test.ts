import { describe, expect, it } from "vitest";
import { initialState, step } from "./engine";
import { isHopeless } from "./hopeless";
import { LEVELS, type Level } from "./level";
import { SOLUTIONS, solutionSteps } from "./solution";

describe("isHopeless", () => {
  for (const level of LEVELS) {
    it(`never fires along the wiki solution for ${level.id}`, () => {
      let state = initialState(level);
      expect(isHopeless(level, state)).toBe(false);
      for (const solutionStep of solutionSteps(level, SOLUTIONS[level.id])) {
        for (const direction of solutionStep.walk) state = step(level, state, direction).state;
        state = step(level, state, solutionStep.push).state;
        expect(isHopeless(level, state)).toBe(false);
      }
    });
  }

  it("fires when the only boulder sits in a corner, and not when it can still reach the hole", () => {
    const room = (boulder: [number, number]): Level => ({
      id: "room",
      floor: 1,
      file: "room",
      rows: ["-----", "|...|", "|...|", "|...|", "-----"],
      start: [3, 1],
      boulders: [boulder],
      traps: [{ kind: "hole", x: 3, y: 3 }],
    });
    expect(isHopeless(room([1, 1]), initialState(room([1, 1])))).toBe(true);
    expect(isHopeless(room([2, 2]), initialState(room([2, 2])))).toBe(false);
  });
});
