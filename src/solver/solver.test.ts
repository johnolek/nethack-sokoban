import { describe, expect, it } from "vitest";
import { isSolved } from "../game/engine";
import { LEVELS } from "../game/level";
import { solve, solverSuccessors, type Objective, type SolverLevel } from "./solver";
import { engineOptimum, randomPositions, reachablePositions, replay, SMALL_LEVELS, type EnginePosition } from "./spec-helpers";

describe("solve", () => {
  for (const [name, level] of Object.entries(SMALL_LEVELS)) {
    for (const objective of ["pushes", "moves"] as Objective[]) {
      it(`matches a brute-force engine search on ${name} for fewest ${objective}`, () => {
        const result = solve(level as SolverLevel, { objective, solutionCount: 1, timeLimitSeconds: 30 });
        const unpruned = solve(level as SolverLevel, { objective, solutionCount: 1, timeLimitSeconds: 30, disablePruning: true });
        expect(result.timedOut).toBe(false);
        expect(unpruned.solutions[0].pushCount).toBe(result.solutions[0].pushCount);
        expect(unpruned.solutions[0].moveCount).toBe(result.solutions[0].moveCount);
        const best = result.solutions[0];
        const finalState = replay(level, best.pushes);
        expect(isSolved(finalState)).toBe(true);
        expect(finalState.pushes).toBe(best.pushCount);
        expect(finalState.moves).toBe(best.moveCount);
        const claimed = objective === "pushes" ? best.pushCount : best.moveCount;
        expect(claimed).toBe(engineOptimum(level, objective));
      });
    }
  }
});

describe("solverSuccessors", () => {
  function solverPushes(level: SolverLevel, position: EnginePosition): string[] {
    return solverSuccessors(level, position.boulders, position.openTraps, position.player)
      .map((outcome) => `${outcome.from}:${outcome.direction}:${outcome.boulders}:${outcome.openTraps}:${outcome.player}`)
      .sort();
  }

  for (const [name, level] of Object.entries(SMALL_LEVELS)) {
    it(`agrees with the engine on every reachable position of ${name}`, () => {
      for (const position of reachablePositions(level)) {
        expect(solverPushes(level as SolverLevel, position)).toEqual(position.pushes);
      }
    });
  }

  for (const level of LEVELS) {
    it(`agrees with the engine on random positions in ${level.id}`, () => {
      for (const position of randomPositions(level)) {
        expect(solverPushes(level as SolverLevel, position)).toEqual(position.pushes);
      }
    });
  }
});
