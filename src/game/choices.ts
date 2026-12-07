import type { Objective, SolverResult, SolverSolution } from "../solver/solver";
import { DIRECTION_STEPS, initialState, step } from "./engine";
import type { Level } from "./level";
import { pushListSteps, SOLUTIONS, solutionSteps, wikiNote, type SolutionStep } from "./solution";

// The best solution and two runners-up per objective
const RANKED_COUNT = 3;

// Written by scripts/solve.ts, one file per level and objective
const SOLVER_RESULTS = import.meta.glob<SolverResult>("./solved/*.json", { eager: true, import: "default" });

/** A solution the viewer can play: the wiki's, or one the solver found */
export interface SolutionChoice {
  id: string;
  source: "wiki" | "solver";
  objective: Objective | null;
  /** 0 for the solver's best, then 1 and up for the runners-up shown */
  rank: number;
  /** The search finished. No solution beats this one. */
  proven: boolean;
  /** No solution can cost less than this, in the objective's unit */
  lowerBound: number;
  steps: SolutionStep[];
  pushCount: number;
  moveCount: number;
  url: string | null;
  /** Each push as the boulder's square and direction, to tell identical solutions apart */
  signature: string;
  /** The walkthrough's note for each push; empty for the solver's solutions */
  notes: (string | null)[];
}

export function solverResult(levelId: string, objective: Objective): SolverResult | null {
  return SOLVER_RESULTS[`./solved/${levelId}-${objective}.json`] ?? null;
}

/** The wiki's solution, then each objective's best and runners-up. A runner-up already listed is left out. */
export function solutionChoices(level: Level): SolutionChoice[] {
  const wiki = SOLUTIONS[level.id];
  const wikiSteps = solutionSteps(level, wiki);
  const wikiChoice = choice(level, "wiki", "wiki", null, 0, false, 0, wikiSteps, wiki.url);
  wikiChoice.notes = wikiSteps.map((solutionStep) => wikiNote(wiki, solutionStep.pushLine ?? 0));
  const choices = [wikiChoice];
  const seen = new Set([wikiChoice.signature]);
  const found = solverSolutions(level.id);
  for (const objective of ["pushes", "moves"] as Objective[]) {
    const lowerBound = solverResult(level.id, "pushes")?.lowerBound ?? 0;
    for (const [rank, solution] of ranked(found, objective).entries()) {
      // Only the pushes search has a proven lower bound; reaching it proves the best is optimal
      const proven = rank === 0 && objective === "pushes" && lowerBound >= solution.pushCount;
      const steps = pushListSteps(level, solution.pushes);
      const bound = objective === "pushes" ? lowerBound : 0;
      const candidate = choice(level, `${objective}-${rank}`, "solver", objective, rank, proven, bound, steps, null);
      // The best stays even when it matches another entry. That keeps its "fewest" label.
      if (rank > 0 && seen.has(candidate.signature)) continue;
      seen.add(candidate.signature);
      choices.push(candidate);
    }
  }
  return choices;
}

/** Every solution either search found for the level; each search may find the other's best */
function solverSolutions(levelId: string): SolverSolution[] {
  return (["pushes", "moves"] as Objective[]).flatMap((objective) => solverResult(levelId, objective)?.solutions ?? []);
}

/** The best three for an objective, each plugging a different set of boulders than those before it */
function ranked(solutions: SolverSolution[], objective: Objective): SolverSolution[] {
  const cost = (solution: SolverSolution) => (objective === "pushes" ? solution.pushCount : solution.moveCount);
  const sorted = [...solutions].sort((a, b) => cost(a) - cost(b));
  const kept: SolverSolution[] = [];
  const pluggedSets = new Set<string>();
  for (const solution of sorted) {
    const plugged = solution.pluggedBoulders.join(" ");
    if (pluggedSets.has(plugged)) continue;
    pluggedSets.add(plugged);
    kept.push(solution);
    if (kept.length === RANKED_COUNT) break;
  }
  return kept;
}

function choice(
  level: Level,
  id: string,
  source: "wiki" | "solver",
  objective: Objective | null,
  rank: number,
  proven: boolean,
  lowerBound: number,
  steps: SolutionStep[],
  url: string | null,
): SolutionChoice {
  let state = initialState(level);
  const pushes: string[] = [];
  for (const solutionStep of steps) {
    for (const direction of solutionStep.walk) state = step(level, state, direction).state;
    const move = DIRECTION_STEPS[solutionStep.push];
    pushes.push(`${state.player + move.dx + move.dy * level.rows[0].length}${solutionStep.push}`);
    state = step(level, state, solutionStep.push).state;
  }
  const signature = pushes.join(" ");
  return { id, source, objective, rank, proven, lowerBound, steps, pushCount: state.pushes, moveCount: state.moves, url, signature, notes: [] };
}
