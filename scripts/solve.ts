// Runs the solver on one level and writes src/game/solved/<level>-<objective>.json.
// Run: node --max-old-space-size=12000 scripts/solve.ts <level> <pushes|moves> [seconds] [solutions] [weights]
// weights is a comma list such as 5,3,2,1.5,1
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { getHeapStatistics } from "node:v8";
import { DIRECTION_STEPS, initialState, step } from "../src/game/engine.ts";
import { findLevel } from "../src/game/level.ts";
import { SOLUTIONS, solutionSteps } from "../src/game/solution.ts";
import { solve, type Objective, type SolverLevel, type SolverPush } from "../src/solver/solver.ts";

const [levelId, objectiveArgument, secondsArgument = "3600", countArgument = "3", weightsArgument = "5,3,2,1.5,1"] =
  process.argv.slice(2);
const objective = objectiveArgument as Objective;
if (!levelId || (objective !== "pushes" && objective !== "moves")) {
  console.error("usage: node scripts/solve.ts <level> <pushes|moves> [seconds] [solutions]");
  process.exit(1);
}

const levels = JSON.parse(readFileSync(new URL("../src/game/levels.json", import.meta.url), "utf8")) as SolverLevel[];
const level = levels.find((candidate) => candidate.id === levelId);
if (!level) throw new Error(`no level ${levelId}`);

// Running out of heap would crash Node and lose every result. A phase stops at this share of it.
const HEAP_SHARE_BEFORE_STOPPING = 0.8;
const heapLimit = getHeapStatistics().heap_size_limit;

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
const outputFile = new URL(`${levelId}-${objective}.json`, outputDirectory);

const result = solve(level, {
  onImprovement: (partial) => writeFileSync(outputFile, JSON.stringify(partial) + "\n"),
  seeds: [wikiPushes(levelId)],
  onSeed: (accepted, cost) => console.log(`${levelId} ${objective}: wiki seed ${accepted ? `accepted at ${cost}` : "rejected"}`),
  objective,
  solutionCount: Number(countArgument),
  timeLimitSeconds: Number(secondsArgument),
  weights: weightsArgument.split(",").map(Number),
  onProgress: (expanded, stored, bound, weight) => {
    const memoryMb = Math.round(process.memoryUsage().heapUsed / 1e6);
    console.log(`${levelId} ${objective} w${weight}: ${expanded} expanded, ${stored} stored, bound ${bound}, ${memoryMb} MB`);
  },
  shouldStop: () => process.memoryUsage().heapUsed > heapLimit * HEAP_SHARE_BEFORE_STOPPING,
  onSolution: (cost, distinctFound) => console.log(`${levelId} ${objective}: found ${cost} (${distinctFound} distinct)`),
});

writeFileSync(outputFile, JSON.stringify(result) + "\n");
const counts = result.solutions.map((solution) => `${solution.pushCount} pushes / ${solution.moveCount} moves`);
console.log(
  `${levelId} ${objective}: ${counts.join("; ") || "none"}, lower bound ${result.lowerBound}, ` +
    `${result.seconds}s, timed out: ${result.timedOut}`,
);
