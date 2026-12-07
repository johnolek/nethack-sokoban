import { describe, expect, it } from "vitest";
import { initialState, isSolved, step } from "./engine";
import { LEVELS } from "./level";
import { solutionChoices, solverResult } from "./choices";
import { pushListSteps } from "./solution";

describe("solutionChoices", () => {
  for (const level of LEVELS) {
    it(`lists the wiki solution first for ${level.id}`, () => {
      const [first] = solutionChoices(level);
      expect(first.source).toBe("wiki");
      expect(first.url).toContain(level.id);
    });
  }

  for (const level of LEVELS) {
    for (const objective of ["pushes", "moves"] as const) {
      const result = solverResult(level.id, objective);
      if (!result) continue;
      it(`has solver solutions for ${level.id} by ${objective} that replay to a solved level with the counts the solver claims`, () => {
        for (const solution of result.solutions) {
          let state = initialState(level);
          for (const solutionStep of pushListSteps(level, solution.pushes)) {
            for (const direction of solutionStep.walk) state = step(level, state, direction).state;
            state = step(level, state, solutionStep.push).state;
          }
          expect(isSolved(state)).toBe(true);
          expect(state.pushes).toBe(solution.pushCount);
          expect(state.moves).toBe(solution.moveCount);
        }
      });

      it(`has a best solver solution for ${level.id} by ${objective} no worse than the wiki's`, () => {
        const choices = solutionChoices(level);
        const wiki = choices.find((choice) => choice.source === "wiki")!;
        const best = result.solutions[0];
        if (objective === "pushes") expect(best.pushCount).toBeLessThanOrEqual(wiki.pushCount);
        else expect(best.moveCount).toBeLessThanOrEqual(wiki.moveCount);
      });
    }
  }
});
