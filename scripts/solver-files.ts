// What the solve scripts share: the saved result files, and a run of the Rust solver.
// Build the solver first: cargo build --release --manifest-path solver-rs/Cargo.toml
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { constants, setPriority, totalmem } from "node:os";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { DIRECTION_STEPS, initialState, step } from "../src/game/engine.ts";
import { findLevel } from "../src/game/level.ts";
import { SOLUTIONS, solutionSteps } from "../src/game/solution.ts";
import type { Objective, SolverLevel, SolverPush, SolverResult, SolverSolution } from "../src/solver/solver.ts";

const BINARY = fileURLToPath(new URL("../solver-rs/target/release/sokoban-solver", import.meta.url));
const SOLVED_DIRECTORY = new URL("../src/game/solved/", import.meta.url);

// A run may bring the memory in use on this machine up to this share. Past it a Mac swaps, freezes and can crash.
const MOST_MEMORY_SHARE = 0.75;

/** Megabytes every process on this machine holds right now */
function megabytesInUse(): number {
  const kilobytes = execFileSync("ps", ["-Ao", "rss="], { encoding: "utf8" });
  return kilobytes.split("\n").reduce((sum, line) => sum + Number(line), 0) / 1024;
}

/** Ends the script when solver runs with this much memory in total would crowd the machine */
export function exitUnlessMemoryFits(megabytes: number): void {
  const machine = totalmem() / 2 ** 20;
  const inUse = megabytesInUse();
  const most = Math.max(0, Math.floor(machine * MOST_MEMORY_SHARE - inUse));
  if (megabytes <= most) return;
  console.error(
    `${megabytes} MB is too much: ${Math.round(inUse)} MB of this machine's ${Math.round(machine)} MB is already in use. ` +
      `Ask for at most ${most} MB in total.`,
  );
  process.exit(1);
}

export interface Phase {
  weight: number;
  /** Boulders stay within this many squares of where a known solution's boulders rested */
  vicinity?: number;
}

export interface SolveRequest {
  level: SolverLevel;
  objective: Objective;
  solutionCount: number;
  timeLimitSeconds: number;
  /** The most the solver may hold: its tables and its lists of waiting positions together */
  memoryMegabytes: number;
  /** Left out, the solver uses every core */
  threads?: number;
  phases: Phase[];
  seeds: SolverPush[][];
  provenLowerBound: number;
}

export function solverLevel(levelId: string): SolverLevel {
  const levels = JSON.parse(readFileSync(new URL("../src/game/levels.json", import.meta.url), "utf8")) as SolverLevel[];
  const level = levels.find((candidate) => candidate.id === levelId);
  if (!level) throw new Error(`no level ${levelId}`);
  return level;
}

/** A comma list such as 5,3@1,1. 3@1 is weight 3 with a vicinity of 1. */
export function phasesFrom(text: string): Phase[] {
  return text.split(",").map((phase) => {
    const [weight, vicinity] = phase.split("@").map(Number);
    return vicinity === undefined ? { weight } : { weight, vicinity };
  });
}

/** The wiki solution as the solver writes pushes: each boulder's square before it moves */
export function wikiPushes(levelId: string): SolverPush[] {
  const gameLevel = findLevel(levelId)!;
  const width = gameLevel.rows[0].length;
  let state = initialState(gameLevel);
  const pushes: SolverPush[] = [];
  for (const solutionStep of solutionSteps(gameLevel, SOLUTIONS[levelId])) {
    for (const direction of solutionStep.walk) state = step(gameLevel, state, direction).state;
    const move = DIRECTION_STEPS[solutionStep.push];
    const boulder = state.player + move.dx + move.dy * width;
    pushes.push({ x: boulder % width, y: Math.floor(boulder / width), direction: solutionStep.push as SolverPush["direction"] });
    state = step(gameLevel, state, solutionStep.push).state;
  }
  return pushes;
}

export function savedResult(levelId: string, objective: Objective): SolverResult | null {
  const file = new URL(`${levelId}-${objective}.json`, SOLVED_DIRECTORY);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as SolverResult;
}

/** Every solution saved for the level, by either objective */
export function savedSolutions(levelId: string): SolverSolution[] {
  return (["pushes", "moves"] as Objective[]).flatMap((objective) => savedResult(levelId, objective)?.solutions ?? []);
}

export function saveResult(levelId: string, objective: Objective, result: SolverResult): void {
  mkdirSync(SOLVED_DIRECTORY, { recursive: true });
  const file = fileURLToPath(new URL(`${levelId}-${objective}.json`, SOLVED_DIRECTORY));
  // A rename swaps the whole file at once, so the app's dev server never reads half of one
  writeFileSync(`${file}.partial`, JSON.stringify(result) + "\n");
  renameSync(`${file}.partial`, file);
}

/** Runs the solver. It reports a result on every improvement, and the last one is returned. */
export async function runSolver(request: SolveRequest, onResult: (result: SolverResult) => void): Promise<SolverResult> {
  if (!existsSync(BINARY)) throw new Error("no Rust solver binary; run cargo build --release in solver-rs");
  const solver = spawn(BINARY, ["solve"], { stdio: ["pipe", "pipe", "inherit"] });
  // The search keeps every core busy. At the lowest priority the rest of the machine stays responsive.
  if (solver.pid !== undefined) setPriority(solver.pid, constants.priority.PRIORITY_LOW);
  solver.stdin.end(JSON.stringify(request));
  let last: SolverResult | null = null;
  for await (const line of createInterface({ input: solver.stdout })) {
    last = JSON.parse(line) as SolverResult;
    onResult(last);
  }
  const exitCode = await new Promise<number | null>((resolve) => solver.on("close", resolve));
  if (exitCode !== 0 || last === null) throw new Error(`the solver stopped with exit code ${exitCode}`);
  return last;
}
