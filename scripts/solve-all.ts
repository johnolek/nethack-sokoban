// Runs scripts/solve.ts on every level, a few jobs at a time, then prints the saved results.
// Run: node scripts/solve-all.ts [seconds per job] [memory megabytes per job] [jobs at once] [phases] [objectives]
// phases is as scripts/solve.ts takes it. objectives is pushes, moves or pushes,moves
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import type { Objective, SolverLevel, SolverResult } from "../src/solver/solver.ts";

const [seconds = "600", memory = "6000", jobsAtOnce = "2", phases = "5,3,2,1.5,1", objectivesArgument = "pushes,moves"] =
  process.argv.slice(2);
const objectives = objectivesArgument.split(",") as Objective[];
const levels = JSON.parse(readFileSync(new URL("../src/game/levels.json", import.meta.url), "utf8")) as SolverLevel[];
const solveScript = fileURLToPath(new URL("./solve.ts", import.meta.url));
const threadsPerJob = String(Math.max(1, Math.floor(availableParallelism() / Number(jobsAtOnce))));

const jobs = levels.flatMap((level) => objectives.map((objective) => ({ levelId: level.id, objective })));

async function runJobs(): Promise<void> {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const solver = spawn("node", [solveScript, job.levelId, job.objective, seconds, memory, phases, threadsPerJob], { stdio: "inherit" });
    const exitCode = await new Promise<number | null>((resolve) => solver.on("close", resolve));
    if (exitCode !== 0) console.error(`${job.levelId} ${job.objective}: stopped with exit code ${exitCode}`);
  }
}

await Promise.all(Array.from({ length: Number(jobsAtOnce) }, runJobs));

function savedResult(levelId: string, objective: Objective): SolverResult {
  return JSON.parse(readFileSync(new URL(`../src/game/solved/${levelId}-${objective}.json`, import.meta.url), "utf8")) as SolverResult;
}

for (const level of levels) {
  const pushes = savedResult(level.id, "pushes");
  const moves = savedResult(level.id, "moves");
  const fewestPushes = pushes.solutions[0].pushCount;
  const proven = pushes.lowerBound >= fewestPushes ? "proven" : `lower bound ${pushes.lowerBound}`;
  console.log(`${level.id}: ${fewestPushes} pushes (${proven}), ${moves.solutions[0].moveCount} moves`);
}
