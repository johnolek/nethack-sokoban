// Runs scripts/solve.ts and then scripts/solve-endings.ts on every level, a few jobs at a time,
// then prints the saved results. A level whose fewest pushes are proven is skipped for pushes.
// Run: node scripts/solve-all.ts [seconds per job] [memory megabytes per job] [jobs at once] [phases] [objectives]
// phases is as scripts/solve.ts takes it. objectives is pushes, moves or pushes,moves
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import type { Objective, SolverLevel, SolverResult } from "../src/solver/solver.ts";
import { exitUnlessMemoryFits, savedResult } from "./solver-files.ts";

const [seconds = "600", memory = "6000", jobsAtOnce = "2", phases = "5,3,2,1.5,1", objectivesArgument = "pushes,moves"] =
  process.argv.slice(2);
const objectives = objectivesArgument.split(",") as Objective[];
exitUnlessMemoryFits(Number(memory) * Number(jobsAtOnce));
const levels = JSON.parse(readFileSync(new URL("../src/game/levels.json", import.meta.url), "utf8")) as SolverLevel[];
const solveScript = fileURLToPath(new URL("./solve.ts", import.meta.url));
const endingsScript = fileURLToPath(new URL("./solve-endings.ts", import.meta.url));
// Each ending gets a fifth of a job's time. Endings stop growing at the first one that runs out.
const secondsPerEnding = String(Math.ceil(Number(seconds) / 5));
const threadsPerJob = String(Math.max(1, Math.floor(availableParallelism() / Number(jobsAtOnce))));

/** True when the lower bound has reached the best solution, so no search can shorten it */
function isProvenOptimal(pushes: SolverResult | null): boolean {
  if (!pushes || pushes.solutions.length === 0) return false;
  return pushes.lowerBound >= pushes.solutions[0].pushCount;
}

const jobs: { levelId: string; objective: Objective }[] = [];
for (const level of levels) {
  for (const objective of objectives) {
    if (objective === "pushes" && isProvenOptimal(savedResult(level.id, "pushes"))) {
      console.log(`${level.id} pushes: proven optimal, skipped`);
      continue;
    }
    jobs.push({ levelId: level.id, objective });
  }
}

async function run(script: string, scriptArguments: string[]): Promise<void> {
  const child = spawn("node", [script, ...scriptArguments], { stdio: "inherit" });
  const exitCode = await new Promise<number | null>((resolve) => child.on("close", resolve));
  if (exitCode !== 0) console.error(`${scriptArguments.join(" ")}: stopped with exit code ${exitCode}`);
}

async function runJobs(): Promise<void> {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    await run(solveScript, [job.levelId, job.objective, seconds, memory, phases, threadsPerJob]);
    await run(endingsScript, [job.levelId, job.objective, secondsPerEnding, memory, "30", "30", threadsPerJob]);
  }
}

await Promise.all(Array.from({ length: Number(jobsAtOnce) }, runJobs));

for (const level of levels) {
  const pushes = savedResult(level.id, "pushes");
  const moves = savedResult(level.id, "moves");
  if (!pushes || !moves) continue;
  const proven = isProvenOptimal(pushes) ? "proven" : `lower bound ${pushes.lowerBound}`;
  console.log(`${level.id}: ${pushes.solutions[0].pushCount} pushes (${proven}), ${moves.solutions[0].moveCount} moves`);
}
