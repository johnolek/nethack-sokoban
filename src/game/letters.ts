import type { GameState } from "./engine";
import { cellIndex, type Level } from "./level";
import { boulderMovedTo, type WikiSolution } from "./solution";

/** The letters of the boulders on each square; the last is the one on top of a pile */
export type BoulderLetters = Map<number, string[]>;

/** The wiki's names for the boulders, so its notes can refer to them */
export function wikiLetters(level: Level, wiki: WikiSolution): BoulderLetters {
  const letters: BoulderLetters = new Map();
  for (const [letter, [x, y]] of Object.entries(wiki.letters)) {
    const cell = cellIndex(level, x, y);
    letters.set(cell, [...(letters.get(cell) ?? []), letter]);
  }
  return letters;
}

/** Moves the top letter from `from` to wherever its boulder went, or drops it when the boulder plugged a trap */
export function lettersAfterPush(letters: BoulderLetters, before: GameState, after: GameState, from: number): BoulderLetters {
  const next: BoulderLetters = new Map([...letters].map(([cell, onCell]) => [cell, [...onCell]]));
  const onFrom = next.get(from) ?? [];
  const moved = onFrom.pop();
  if (onFrom.length === 0) next.delete(from);
  const to = boulderMovedTo(before, after, from);
  if (moved !== undefined && to !== null) next.set(to, [...(next.get(to) ?? []), moved]);
  return next;
}

/** The letter to draw on each square: the top boulder's */
export function topLetters(letters: BoulderLetters): Map<number, string> {
  return new Map([...letters].map(([cell, onCell]) => [cell, onCell[onCell.length - 1]]));
}
