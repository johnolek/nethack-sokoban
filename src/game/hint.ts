import type { SolverLevel } from "../solver/solver";
import { DIRECTION_STEPS, initialState, step, travelPath, type Direction, type GameState } from "./engine.ts";
import type { Level } from "./level";
import type { SolutionStep } from "./solution";

/** The current position as a level the solver can start from; doors the hero opened or a boulder broke are floor */
export function hintLevel(level: Level, state: GameState): SolverLevel {
  const width = level.rows[0].length;
  const passable = new Set([...state.openDoors, ...state.brokenDoors]);
  const rows = level.rows.map((row, y) =>
    row
      .split("")
      .map((symbol, x) => (passable.has(y * width + x) ? "." : symbol))
      .join(""),
  );
  const boulders = [...state.boulders].flatMap(([cell, count]) =>
    Array.from({ length: count }, () => [cell % width, Math.floor(cell / width)]),
  );
  const traps = [...state.traps].map(([cell, kind]) => ({ kind, x: cell % width, y: Math.floor(cell / width) }));
  return { id: level.id, rows, start: [state.player % width, Math.floor(state.player / width)], boulders, traps };
}

/** One push a known solution makes from a position: where the boulder is and which way it goes */
export interface KnownPush {
  boulder: number;
  push: Direction;
}

/** Identifies a position by its boulders and open traps; the hero may stand anywhere */
export function positionKey(state: GameState): string {
  const boulders = [...state.boulders].flatMap(([cell, count]) => Array<number>(count).fill(cell)).sort((a, b) => a - b);
  const traps = [...state.traps.keys()].sort((a, b) => a - b);
  return `${boulders}|${traps}`;
}

/** Every position the given solutions pass through, with the push each makes next */
export function knownPushes(level: Level, solutions: SolutionStep[][]): Map<string, KnownPush[]> {
  const table = new Map<string, KnownPush[]>();
  const width = level.rows[0].length;
  for (const steps of solutions) {
    let state = initialState(level);
    for (const solutionStep of steps) {
      for (const direction of solutionStep.walk) state = step(level, state, direction).state;
      const move = DIRECTION_STEPS[solutionStep.push];
      const known = table.get(positionKey(state)) ?? [];
      known.push({ boulder: state.player + move.dx + move.dy * width, push: solutionStep.push });
      table.set(positionKey(state), known);
      state = step(level, state, solutionStep.push).state;
    }
  }
  return table;
}

/** A known solution's next push from here, if the hero can get behind that boulder */
export function knownHint(level: Level, state: GameState, table: Map<string, KnownPush[]>): KnownPush | null {
  const width = level.rows[0].length;
  for (const known of table.get(positionKey(state)) ?? []) {
    const move = DIRECTION_STEPS[known.push];
    if (travelPath(level, state, known.boulder - move.dx - move.dy * width) !== null) return known;
  }
  return null;
}

/** The last board in the attempt that a known solution also reaches, counting the start as 0 */
export function lastKnownState(states: GameState[], table: Map<string, KnownPush[]>): number {
  for (let index = states.length - 1; index > 0; index--) {
    if (table.has(positionKey(states[index]))) return index;
  }
  return 0;
}
