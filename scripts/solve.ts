// Runs the Rust solver on one level and writes src/game/solved/<level>-<objective>.json.
// Build it first: cargo build --release --manifest-path solver-rs/Cargo.toml
// Run: node scripts/solve.ts <level> <pushes|moves> [seconds] [memory megabytes] [phases] [threads]
// Without threads the search uses every core. The memory is shared between them.
// phases is a comma list of search weights such as 5,3,2,1.5,1 that share the time.
// 3@1 is weight 3 with boulders kept within 1 square of where a known solution's boulders rested.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { DIRECTION_STEPS, initialState, step } from "../src/game/engine.ts";
import { findLevel } from "../src/game/level.ts";
import { SOLUTIONS, solutionSteps } from "../src/game/solution.ts";
import type { Objective, SolverLevel, SolverPush, SolverResult } from "../src/solver/solver.ts";

const [levelId, objectiveArgument, secondsArgument = "3600", memoryArgument = "8000", phasesArgument = "5,3,2,1.5,1", threadsArgument] =
  process.argv.slice(2);
const objective = objectiveArgument as Objective;
if (!levelId || (objective !== "pushes" && objective !== "moves")) {
  console.error("usage: node scripts/solve.ts <level> <pushes|moves> [seconds] [memory megabytes] [phases] [threads]");
  process.exit(1);
}

const levels = JSON.parse(readFileSync(new URL("../src/game/levels.json", import.meta.url), "utf8")) as SolverLevel[];
const level = levels.find((candidate) => candidate.id === levelId);
if (!level) throw new Error(`no level ${levelId}`);

const binary = fileURLToPath(new URL("../solver-rs/target/release/sokoban-solver", import.meta.url));
if (!existsSync(binary)) throw new Error("no Rust solver binary; run cargo build --release in solver-rs");

/** The wiki solution as the solver writes pushes: each boulder's square before it moves */
function wikiPushes(levelId: string): SolverPush[] {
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

const outputDirectory = new URL("../src/game/solved/", import.meta.url);
mkdirSync(outputDirectory, { recursive: true });

function savedResult(savedObjective: Objective): SolverResult | null {
  const file = new URL(`${levelId}-${savedObjective}.json`, outputDirectory);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as SolverResult;
}

function phase(text: string): { weight: number; vicinity?: number } {
  const [weight, vicinity] = text.split("@").map(Number);
  return vicinity === undefined ? { weight } : { weight, vicinity };
}

// Every saved solution is a seed, so a run never ends with a worse file than it started with
const savedSolutions = (["pushes", "moves"] as Objective[]).flatMap((saved) => savedResult(saved)?.solutions ?? []);
const request = {
  level,
  objective,
  solutionCount: 3,
  timeLimitSeconds: Number(secondsArgument),
  memoryMegabytes: Number(memoryArgument),
  phases: phasesArgument.split(",").map(phase),
  threads: threadsArgument === undefined ? undefined : Number(threadsArgument),
  seeds: [wikiPushes(levelId), ...savedSolutions.map((solution) => solution.pushes)],
  provenLowerBound: savedResult(objective)?.lowerBound ?? 0,
};

const outputFile = fileURLToPath(new URL(`${levelId}-${objective}.json`, outputDirectory));
const solver = spawn(binary, ["solve"], { stdio: ["pipe", "pipe", "inherit"] });
solver.stdin.end(JSON.stringify(request));

// The solver writes a result line on every improvement. The app's dev server shows each one.
let lastLine = "";
for await (const line of createInterface({ input: solver.stdout })) {
  lastLine = line;
  // A rename swaps the whole file at once, so the dev server never reads half of one
  writeFileSync(`${outputFile}.partial`, line + "\n");
  renameSync(`${outputFile}.partial`, outputFile);
}

const exitCode = await new Promise<number | null>((resolve) => solver.on("close", resolve));
if (exitCode !== 0) throw new Error(`the solver stopped with exit code ${exitCode}`);

const result = JSON.parse(lastLine) as SolverResult;
const counts = result.solutions.map((solution) => `${solution.pushCount} pushes / ${solution.moveCount} moves`);
console.log(
  `${levelId} ${objective}: ${counts.join("; ") || "none"}, lower bound ${result.lowerBound}, ` +
    `${result.seconds}s, timed out: ${result.timedOut}`,
);
