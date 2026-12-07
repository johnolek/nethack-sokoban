import { describe, expect, it } from "vitest";
import { isSolved } from "./engine";
import { findLevel } from "./level";
import { SolutionPlayback } from "./playback.svelte";
import { SOLUTIONS } from "./solution";

describe("SolutionPlayback", () => {
  it("ends on a solved board and steps back one push at a time", () => {
    const playback = new SolutionPlayback(findLevel("2a")!, SOLUTIONS["2a"]);
    expect(isSolved(playback.states[playback.pushCount])).toBe(true);
    playback.pushesShown = 2;
    playback.back();
    expect(playback.pushesShown).toBe(1);
    expect(playback.shownState).toBe(playback.states[1]);
  });
});
