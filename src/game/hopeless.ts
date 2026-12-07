import { provablyUnsolvable, trapBits } from "../solver/solver";
import type { GameState } from "./engine";
import type { Level } from "./level";

/** The position can never be solved: too few boulders can still reach a pit or hole */
export function isHopeless(level: Level, state: GameState): boolean {
  const bits = trapBits(level);
  const width = level.rows[0].length;
  let openTraps = 0;
  for (const [cell, kind] of state.traps) {
    if (kind !== "rolling") openTraps |= 1 << bits.get(`${cell % width},${Math.floor(cell / width)}`)!;
  }
  const boulders = [...state.boulders].flatMap(([cell, count]) => Array<number>(count).fill(cell));
  return provablyUnsolvable(level, boulders, openTraps);
}

/** How many states in, counting the start as 0, the attempt first became hopeless; null if it never did */
export function firstHopelessState(level: Level, states: GameState[]): number | null {
  const index = states.findIndex((state) => isHopeless(level, state));
  return index === -1 ? null : index;
}
