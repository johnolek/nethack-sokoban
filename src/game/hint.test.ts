import { describe, expect, it } from "vitest";
import { solve } from "../solver/solver";
import { initialState, step } from "./engine";
import { hintLevel, knownHint, knownPushes, lastKnownState } from "./hint";
import { findLevel } from "./level";
import { SOLUTIONS, solutionSteps } from "./solution";

describe("hintLevel", () => {
  it("restarts the solver from partway through a solution, without the plugged holes", () => {
    const level = findLevel("2a")!;
    let state = initialState(level);
    for (const solutionStep of solutionSteps(level, SOLUTIONS["2a"]).slice(0, 40)) {
      for (const direction of solutionStep.walk) state = step(level, state, direction).state;
      state = step(level, state, solutionStep.push).state;
    }
    const position = hintLevel(level, state);
    expect(position.traps.length).toBe(state.traps.size);
    expect(position.boulders.length).toBe([...state.boulders.values()].reduce((sum, count) => sum + count, 0));
    expect(position.start).toEqual([state.player % level.rows[0].length, Math.floor(state.player / level.rows[0].length)]);
  });

  it("solves 1b from a third of the way through its wiki solution", () => {
    const level = findLevel("1b")!;
    let state = initialState(level);
    const steps = solutionSteps(level, SOLUTIONS["1b"]);
    for (const solutionStep of steps.slice(0, Math.floor(steps.length / 3))) {
      for (const direction of solutionStep.walk) state = step(level, state, direction).state;
      state = step(level, state, solutionStep.push).state;
    }
    let found = false;
    const result = solve(hintLevel(level, state), {
      objective: "pushes",
      solutionCount: 1,
      timeLimitSeconds: 4,
      weights: [10],
      onSolution: () => (found = true),
      shouldStop: () => found,
    });
    expect(result.solutions.length).toBe(1);
  });
});

describe("knownHint", () => {
  it("gives the solution's next push on its path and finds where an attempt left it", () => {
    const level = findLevel("2a")!;
    const steps = solutionSteps(level, SOLUTIONS["2a"]);
    const table = knownPushes(level, [steps]);
    let state = initialState(level);
    const states = [state];
    for (const solutionStep of steps.slice(0, 3)) {
      for (const direction of solutionStep.walk) state = step(level, state, direction).state;
      state = step(level, state, solutionStep.push).state;
      states.push(state);
    }
    expect(knownHint(level, state, table)?.push).toBe(steps[3].push);
    const offPath = step(level, { ...state, player: state.player }, "h").state;
    expect(lastKnownState([...states, offPath], table)).toBeGreaterThanOrEqual(3);
  });
});
