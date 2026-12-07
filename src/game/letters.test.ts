import { describe, expect, it } from "vitest";
import { DIRECTION_STEPS, initialState, step } from "./engine";
import { findLevel } from "./level";
import { lettersAfterPush, topLetters, wikiLetters } from "./letters";
import { SOLUTIONS, solutionSteps } from "./solution";

describe("lettersAfterPush", () => {
  it("follows 2a's letters through the wiki's opening moves", () => {
    const level = findLevel("2a")!;
    const width = level.rows[0].length;
    let letters = wikiLetters(level, SOLUTIONS["2a"]);
    let state = initialState(level);
    // B dd, then C l
    for (const solutionStep of solutionSteps(level, SOLUTIONS["2a"]).slice(0, 3)) {
      for (const direction of solutionStep.walk) state = step(level, state, direction).state;
      const move = DIRECTION_STEPS[solutionStep.push];
      const from = state.player + move.dx + move.dy * width;
      const after = step(level, state, solutionStep.push).state;
      letters = lettersAfterPush(letters, state, after, from);
      state = after;
    }
    const shown = topLetters(letters);
    expect(shown.get(5 * width + 8)).toBe("B");
    expect(shown.get(4 * width + 8)).toBe("C");
    expect(shown.size).toBe(16);
  });
});
