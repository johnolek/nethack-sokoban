import { describe, expect, it } from "vitest";
import { isSolved } from "./engine";
import { cellIndex, findLevel } from "./level";
import { SolutionPlayback } from "./playback.svelte";
import { wikiLetters } from "./letters";
import { SOLUTIONS, solutionSteps, type SolutionStep } from "./solution";
import { sketch } from "../solver/spec-helpers";

describe("SolutionPlayback", () => {
  it("ends on a solved board and steps back one push at a time", () => {
    const level = findLevel("2a")!;
    const playback = new SolutionPlayback(level, solutionSteps(level, SOLUTIONS["2a"]), wikiLetters(level, SOLUTIONS["2a"]));
    expect(isSolved(playback.states[playback.pushCount])).toBe(true);
    playback.pushesShown = 2;
    playback.back();
    expect(playback.pushesShown).toBe(1);
    expect(playback.shownState).toBe(playback.states[1]);
  });

  it("names the next push's boulder and where that boulder stops after its pushes in a row", () => {
    const level = sketch("|@0...|", "|.....|", "|..0..|");
    const steps: SolutionStep[] = [
      { walk: [], push: "l" },
      { walk: [], push: "l" },
      { walk: ["h", "j", "j"], push: "l" },
    ];
    const playback = new SolutionPlayback(level, steps, new Map());
    expect(playback.nextBoulder).toBe(cellIndex(level, 2, 0));
    expect(playback.nextDestination).toBe(cellIndex(level, 4, 0));
    playback.pushesShown = 1;
    expect(playback.nextBoulder).toBe(cellIndex(level, 3, 0));
    expect(playback.nextDestination).toBe(cellIndex(level, 4, 0));
    playback.pushesShown = 2;
    expect(playback.nextBoulder).toBe(cellIndex(level, 3, 2));
    expect(playback.nextDestination).toBe(cellIndex(level, 4, 2));
    playback.pushesShown = 3;
    expect(playback.nextBoulder).toBeNull();
    expect(playback.nextDestination).toBeNull();
  });
});
