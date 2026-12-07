import { describe, expect, it } from "vitest";
import { withLevelSolve, withRunFinished } from "./records";

describe("withLevelSolve", () => {
  it("keeps the fewest moves and pushes and counts clean solves", () => {
    const first = withLevelSolve({ levels: {}, run: null }, "1b", { moves: 200, pushes: 90, undos: 2, hints: 0 });
    const second = withLevelSolve(first, "1b", { moves: 180, pushes: 95, undos: 0, hints: 0 });
    expect(second.levels["1b"]).toEqual({ solves: 2, cleanSolves: 1, fewestMoves: 180, fewestPushes: 90 });
  });

  it("does not count a solve with a hint as clean", () => {
    const records = withLevelSolve({ levels: {}, run: null }, "2a", { moves: 400, pushes: 150, undos: 0, hints: 1 });
    expect(records.levels["2a"].cleanSolves).toBe(0);
  });
});

describe("withRunFinished", () => {
  it("keeps the fastest time and fewest moves across runs", () => {
    const first = withRunFinished({ levels: {}, run: null }, { ms: 3_000_000, moves: 900 });
    const second = withRunFinished(first, { ms: 2_500_000, moves: 950 });
    expect(second.run).toEqual({ runs: 2, fastestMs: 2_500_000, fewestMoves: 900 });
  });
});
