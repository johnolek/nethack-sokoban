import { describe, expect, it } from "vitest";
import { isSolved } from "./engine";
import { cellIndex, findLevel } from "./level";
import { SolutionPlayback } from "./playback.svelte";
import { wikiLetters } from "./letters";
import { SOLUTIONS, solutionSteps, type SolutionStep } from "./solution";
import { sketch } from "../solver/spec-helpers";

describe("SolutionPlayback", () => {
  it("ends on a solved board", () => {
    const level = findLevel("2a")!;
    const playback = new SolutionPlayback(level, solutionSteps(level, SOLUTIONS["2a"]), wikiLetters(level, SOLUTIONS["2a"]));
    expect(isSolved(playback.states[playback.pushCount])).toBe(true);
  });

  it("steps back to before the pushes that moved the last boulder", () => {
    const level = sketch("|@0...|", "|.....|", "|..0..|");
    const steps: SolutionStep[] = [
      { walk: [], push: "l" },
      { walk: [], push: "l" },
      { walk: ["h", "j", "j"], push: "l" },
    ];
    const playback = new SolutionPlayback(level, steps, new Map());
    playback.pushesShown = 3;
    playback.backMove();
    expect(playback.pushesShown).toBe(2);
    playback.backMove();
    expect(playback.pushesShown).toBe(0);
    playback.pushesShown = 1;
    playback.backMove();
    expect(playback.pushesShown).toBe(0);
  });

  it("traces the next push's boulder through the pushes in a row that move it", () => {
    const level = sketch("|@0...|", "|.....|", "|..0..|");
    const steps: SolutionStep[] = [
      { walk: [], push: "l" },
      { walk: [], push: "l" },
      { walk: ["h", "j", "j"], push: "l" },
    ];
    const playback = new SolutionPlayback(level, steps, new Map());
    expect(playback.nextPath).toEqual([cellIndex(level, 2, 0), cellIndex(level, 3, 0), cellIndex(level, 4, 0)]);
    playback.pushesShown = 1;
    expect(playback.nextPath).toEqual([cellIndex(level, 3, 0), cellIndex(level, 4, 0)]);
    playback.pushesShown = 2;
    expect(playback.nextPath).toEqual([cellIndex(level, 3, 2), cellIndex(level, 4, 2)]);
    expect(playback.nextFillsTrap).toBe(false);
    playback.pushesShown = 3;
    expect(playback.nextPath).toEqual([]);
  });

  it("says whether the next push's boulder ends its run in a hole", () => {
    const level = sketch("|@0.^|");
    const steps: SolutionStep[] = [
      { walk: [], push: "l" },
      { walk: [], push: "l" },
    ];
    const playback = new SolutionPlayback(level, steps, new Map());
    expect(playback.nextPath).toEqual([cellIndex(level, 2, 0), cellIndex(level, 3, 0), cellIndex(level, 4, 0)]);
    expect(playback.nextFillsTrap).toBe(true);
  });
});
