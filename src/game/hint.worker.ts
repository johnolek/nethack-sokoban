import { solve, type SolverLevel, type SolverPush } from "../solver/solver";

export interface HintRequest {
  level: SolverLevel;
  seconds: number;
}

// Stops at the first solution: a hint needs one good next push, not the best plan
self.onmessage = (event: MessageEvent<HintRequest>) => {
  let found = false;
  const result = solve(event.data.level, {
    objective: "pushes",
    solutionCount: 1,
    timeLimitSeconds: event.data.seconds,
    weights: [5],
    onSolution: () => (found = true),
    shouldStop: () => found,
  });
  const firstPush: SolverPush | null = result.solutions[0]?.pushes[0] ?? null;
  self.postMessage(firstPush);
};
