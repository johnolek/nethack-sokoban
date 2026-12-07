/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LEVELS, type Level } from "../game/level";
import { randomPositions, reachablePositions, SMALL_LEVELS, type EnginePosition } from "./spec-helpers";

// Built by `npm test` before the specs run
const BINARY = fileURLToPath(new URL("../../solver-rs/target/release/sokoban-solver", import.meta.url));

/** Runs the Rust solver with `input` on standard input and returns its standard output */
function rustSolver(command: "successors", input: string): string {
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
