/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isSolved } from "../game/engine";
import { LEVELS, type Level } from "../game/level";
import type { Objective, SolverResult, SolverSolution } from "./solver";
import { engineOptimum, randomPositions, reachablePositions, replay, SMALL_LEVELS, type EnginePosition } from "./spec-helpers";

// Built by `npm test` before the specs run
const BINARY = fileURLToPath(new URL("../../solver-rs/target/release/sokoban-solver", import.meta.url));

/** Runs the Rust solver with `input` on standard input and returns its standard output */
function rustSolver(command: "successors" | "solve", input: string): string {
  if (!existsSync(BINARY)) throw new Error("no Rust solver binary; run cargo build --release in solver-rs");
  return execFileSync(BINARY, [command], { input, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["pipe", "pipe", "ignore"] });
}

/** The Rust solver's pushes from each position, each as `from:direction:boulders:openTraps:player`, sorted */
function rustPushes(level: Level, positions: EnginePosition[]): string[][] {
  const lines = [level, ...positions.map(({ boulders, openTraps, player }) => ({ boulders, openTraps, player }))];
  const output = rustSolver("successors", lines.map((line) => JSON.stringify(line)).join("\n"));
  return output
    .trimEnd()
    .split("\n")
    .map((line) =>
      (JSON.parse(line) as { from: number; direction: number; boulders: number[]; openTraps: number; player: number }[])
        .map((outcome) => `${outcome.from}:${outcome.direction}:${outcome.boulders}:${outcome.openTraps}:${outcome.player}`)
        .sort(),
    );
}

/** The Rust solver's final result: the last line it writes */
function rustSolve(level: Level, objective: Objective, disablePruning: boolean, threads: number): SolverResult {
  const request = { level, objective, solutionCount: 1, timeLimitSeconds: 30, memoryMegabytes: 64, phases: [{ weight: 1 }], disablePruning, threads };
  const lines = rustSolver("solve", JSON.stringify(request)).trimEnd().split("\n");
  return JSON.parse(lines[lines.length - 1]) as SolverResult;
}

describe("the Rust solver", () => {
  for (const [name, level] of Object.entries(SMALL_LEVELS)) {
    for (const objective of ["pushes", "moves"] as Objective[]) {
      it(`matches a brute-force engine search on ${name} for fewest ${objective}`, () => {
        const result = rustSolve(level, objective, false, 3);
        const unpruned = rustSolve(level, objective, true, 1);
        expect(result.timedOut).toBe(false);
        const best = result.solutions[0];
        const finalState = replay(level, best.pushes);
        expect(isSolved(finalState)).toBe(true);
        expect(finalState.pushes).toBe(best.pushCount);
        expect(finalState.moves).toBe(best.moveCount);
        const cost = (solution: SolverSolution) => (objective === "pushes" ? solution.pushCount : solution.moveCount);
        expect(cost(best)).toBe(engineOptimum(level, objective));
        // Two searches may find different solutions of the same cost
        expect(cost(unpruned.solutions[0])).toBe(cost(best));
        expect(result.lowerBound).toBe(objective === "pushes" ? best.pushCount : 0);
      });
    }
  }
});

describe("the Rust solver's successors", () => {
  for (const [name, level] of Object.entries(SMALL_LEVELS)) {
    it(`agree with the engine on every reachable position of ${name}`, () => {
      const positions = reachablePositions(level);
      expect(rustPushes(level, positions)).toEqual(positions.map((position) => position.pushes));
    });
  }

  for (const level of LEVELS) {
    it(`agree with the engine on random positions in ${level.id}`, () => {
      const positions = randomPositions(level);
      expect(rustPushes(level, positions)).toEqual(positions.map((position) => position.pushes));
    });
  }
});
