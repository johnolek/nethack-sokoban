// Shortens a level's best saved solution from its end. It takes the position k pushes before the
// end and searches for the cheapest way to finish from there, for growing k. When that search runs
// out of time it goes on with a narrower one. A shorter whole solution is saved.
// Run: node scripts/solve-endings.ts <level> <pushes|moves> [seconds per ending] [memory megabytes] [first k] [k step] [threads]
import { initialState, step, type GameState } from "../src/game/engine.ts";
import { hintLevel } from "../src/game/hint.ts";
import { findLevel } from "../src/game/level.ts";
import { pushListSteps } from "../src/game/solution.ts";
import type { Objective, SolverPush, SolverSolution } from "../src/solver/solver.ts";
import { exitUnlessMemoryFits, runSolver, savedResult, savedSolutions, saveResult, solverLevel, wikiPushes, type Phase } from "./solver-files.ts";

const [levelId, objectiveArgument, seconds = "120", memory = "8000", firstK = "30", kStep = "30", threadsArgument] =
  process.argv.slice(2);
const objective = objectiveArgument as Objective;
const gameLevel = findLevel(levelId ?? "");
if (!gameLevel || (objective !== "pushes" && objective !== "moves")) {
  console.error("usage: node scripts/solve-endings.ts <level> <pushes|moves> [seconds per ending] [memory megabytes] [first k] [k step] [threads]");
  process.exit(1);
}
const threads = threadsArgument === undefined ? undefined : Number(threadsArgument);
exitUnlessMemoryFits(Number(memory));

function cost(counts: { pushCount: number; moveCount: number }): number {
  return objective === "pushes" ? counts.pushCount : counts.moveCount;
}

function cheapestSaved(): SolverSolution {
  const [cheapest] = savedSolutions(levelId).sort((a, b) => cost(a) - cost(b));
  if (!cheapest) throw new Error(`no saved solution for ${levelId}; run scripts/solve.ts first`);
  return cheapest;
}

/** The engine's state after the pushes, walking the hero behind each boulder by the shortest path */
function stateAfter(pushes: SolverPush[]): GameState {
  let state = initialState(gameLevel!);
  for (const solutionStep of pushListSteps(gameLevel!, pushes)) {
    for (const direction of solutionStep.walk) state = step(gameLevel!, state, direction).state;
    state = step(gameLevel!, state, solutionStep.push).state;
  }
  return state;
}

/** Saves the whole solution next to those already saved */
async function saveWholeSolution(pushes: SolverPush[]): Promise<void> {
  // A run with no search phase only replays its seeds. That fills in each one's counts and plugged boulders.
  const merged = await runSolver(
    {
      level: solverLevel(levelId),
      objective,
      solutionCount: 3,
      timeLimitSeconds: 0,
      memoryMegabytes: 16,
      threads: 1,
      phases: [],
      seeds: [pushes, wikiPushes(levelId), ...savedSolutions(levelId).map((solution) => solution.pushes)],
      provenLowerBound: savedResult(levelId, objective)?.lowerBound ?? 0,
    },
    () => {},
  );
  saveResult(levelId, objective, merged);
}

const EXACT: Phase = { weight: 1 };
// Boulders stay on squares the known solution uses. The search is far smaller, so it reaches further back.
const ON_KNOWN_SQUARES: Phase = { weight: 1, vicinity: 0 };

let best = cheapestSaved();
console.log(`${levelId} ${objective}: starting from ${best.pushCount} pushes / ${best.moveCount} moves`);
let k = Number(firstK);
for (const phase of [EXACT, ON_KNOWN_SQUARES]) {
  for (; ; k += Number(kStep)) {
    const keptPushes = Math.max(0, best.pushes.length - k);
    const state = stateAfter(best.pushes.slice(0, keptPushes));
    const costBeforeEnding = cost({ pushCount: state.pushes, moveCount: state.moves });
    const ending = await runSolver(
      {
        level: hintLevel(gameLevel, state),
        objective,
        solutionCount: 1,
        timeLimitSeconds: Number(seconds),
        memoryMegabytes: Number(memory),
        threads,
        phases: [phase],
        seeds: [best.pushes.slice(keptPushes)],
        provenLowerBound: 0,
      },
      () => {},
    );
    const endingCost = cost(ending.solutions[0]);
    const searched = phase === EXACT ? "every ending" : "endings on known squares";
    const finished = ending.timedOut ? "ran out of time" : `searched ${searched}`;
    console.log(`${levelId} ${objective}: last ${best.pushes.length - keptPushes} pushes cost ${cost(best) - costBeforeEnding}, best found ${endingCost}, ${finished}`);
    if (costBeforeEnding + endingCost < cost(best)) {
      await saveWholeSolution([...best.pushes.slice(0, keptPushes), ...ending.solutions[0].pushes]);
      best = cheapestSaved();
      console.log(`${levelId} ${objective}: saved ${best.pushCount} pushes / ${best.moveCount} moves`);
    }
    if (ending.timedOut || keptPushes === 0) break;
  }
  // The exact search already covered the whole solution, so the narrower one has nothing to add
  if (k >= best.pushes.length) break;
}
