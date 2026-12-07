// Runs the Rust solver on one level and writes src/game/solved/<level>-<objective>.json.
// Run: node scripts/solve.ts <level> <pushes|moves> [seconds] [memory megabytes] [phases] [threads]
// phases is a comma list of search weights such as 5,3,2,1.5,1 that share the time.
// 3@1 is weight 3 with boulders kept within 1 square of where a known solution's boulders rested.
// Without threads the search uses every core. The memory is shared between them.
import type { Objective } from "../src/solver/solver.ts";
import { exitUnlessMemoryFits, phasesFrom, runSolver, savedResult, savedSolutions, saveResult, solverLevel, wikiPushes } from "./solver-files.ts";

const [levelId, objectiveArgument, secondsArgument = "3600", memoryArgument = "8000", phasesArgument = "5,3,2,1.5,1", threadsArgument] =
  process.argv.slice(2);
const objective = objectiveArgument as Objective;
if (!levelId || (objective !== "pushes" && objective !== "moves")) {
  console.error("usage: node scripts/solve.ts <level> <pushes|moves> [seconds] [memory megabytes] [phases] [threads]");
  process.exit(1);
}
exitUnlessMemoryFits(Number(memoryArgument));

const result = await runSolver(
  {
    level: solverLevel(levelId),
    objective,
    solutionCount: 3,
    timeLimitSeconds: Number(secondsArgument),
    memoryMegabytes: Number(memoryArgument),
    threads: threadsArgument === undefined ? undefined : Number(threadsArgument),
    phases: phasesFrom(phasesArgument),
    // Every saved solution is a seed, so a run never ends with a worse file than it started with
    seeds: [wikiPushes(levelId), ...savedSolutions(levelId).map((solution) => solution.pushes)],
    provenLowerBound: savedResult(levelId, objective)?.lowerBound ?? 0,
  },
  // The app's dev server shows each improvement as it is saved
  (improved) => saveResult(levelId, objective, improved),
);

const counts = result.solutions.map((solution) => `${solution.pushCount} pushes / ${solution.moveCount} moves`);
console.log(
  `${levelId} ${objective}: ${counts.join("; ") || "none"}, lower bound ${result.lowerBound}, ` +
    `${result.seconds}s, timed out: ${result.timedOut}`,
);
