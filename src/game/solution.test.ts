import { describe, expect, it } from "vitest";
import { initialState, isSolved, step } from "./engine";
import { LEVELS } from "./level";
import { SOLUTIONS, solutionSteps } from "./solution";

describe("NetHackWiki solutions", () => {
  for (const level of LEVELS) {
    it(`solve ${level.id}`, () => {
      let state = initialState(level);
      for (const solutionStep of solutionSteps(level, SOLUTIONS[level.id])) {
        for (const direction of solutionStep.walk) state = step(level, state, direction).state;
        state = step(level, state, solutionStep.push).state;
      }
      expect(isSolved(state)).toBe(true);
    });
  }
});
