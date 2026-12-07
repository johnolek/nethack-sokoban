import {
  DIRECTION_STEPS,
  initialState,
  isSolved,
  step,
  travelPath,
  type Direction,
  type GameState,
} from "./engine.ts";
import { cellIndex, cellX, cellY, type Level } from "./level.ts";
import solutionData from "./solutions.json" with { type: "json" };

/** A NetHackWiki walkthrough: boulders named by letter, then each letter's pushes in order */
export interface WikiSolution {
  url: string;
  /** Each boulder's x and y at the start */
  letters: Record<string, number[]>;
  /** Letter, then that boulder's pushes as movement keys */
  pushes: string[][];
  /** The walkthrough's prose, each tied to the first push line after it */
  notes: { pushLine: number; text: string }[];
}

export const SOLUTIONS = solutionData as Record<string, WikiSolution>;

/** One push of the solution, with the walk that gets the hero behind the boulder */
export interface SolutionStep {
  walk: Direction[];
  push: Direction;
  /** For a wiki solution, the push line in the walkthrough this push comes from */
  pushLine?: number;
}

/**
 * Replays the walkthrough through the engine.
 * The wiki predates 5.0's rolling-boulder traps, which plug holes early.
 * Pushes that no longer apply are dropped.
 */
export function solutionSteps(level: Level, solution: WikiSolution): SolutionStep[] {
  const positions = new Map<string, number>();
  for (const [letter, [x, y]] of Object.entries(solution.letters)) positions.set(letter, cellIndex(level, x, y));
  let state = initialState(level);
  const steps: SolutionStep[] = [];
  for (const [pushLine, [letter, directions]] of solution.pushes.entries()) {
    let rolledTo: Direction | null = null;
    for (const push of directions as Iterable<Direction>) {
      const boulder = positions.get(letter);
      if (boulder === undefined) break;
      // A rolled boulder stops only against a wall. More pushes that way cannot move it.
      if (push === rolledTo) continue;
      rolledTo = null;
      const walk = walkBehind(level, state, boulder, push, `${letter} (push ${steps.length + 1})`);
      for (const direction of walk) state = step(level, state, direction).state;
      const result = step(level, state, push);
      if (result.event.type !== "pushed") {
        throw new Error(`${level.id}: boulder ${letter} would not move ${push} (push ${steps.length + 1})`);
      }
      const boulderAfter = boulderMovedTo(state, result.state, boulder);
      if (boulderAfter === null) positions.delete(letter);
      else positions.set(letter, boulderAfter);
      if (result.event.rolled) rolledTo = push;
      state = result.state;
      steps.push({ walk, push, pushLine });
      if (isSolved(state)) return steps;
    }
  }
  return steps;
}

function walkBehind(level: Level, state: GameState, boulder: number, push: Direction, letter: string): Direction[] {
  const move = DIRECTION_STEPS[push];
  const standing = cellIndex(level, cellX(level, boulder) - move.dx, cellY(level, boulder) - move.dy);
  const walk = travelPath(level, state, standing);
  if (walk === null) throw new Error(`${level.id}: the hero cannot reach boulder ${letter}`);
  return walk;
}

/** Where the pushed boulder ended up, or null when it plugged a hole or pit */
export function boulderMovedTo(before: GameState, after: GameState, from: number): number | null {
  for (const [cell, count] of after.boulders) {
    const countBefore = cell === from ? (before.boulders.get(cell) ?? 0) - 1 : (before.boulders.get(cell) ?? 0);
    if (count > countBefore) return cell;
  }
  return null;
}

/** One push of a solver solution: the boulder's square before it moves, and the direction */
export interface PositionedPush {
  x: number;
  y: number;
  direction: string;
}

/** Turns a list of pushes into steps, walking the hero behind each boulder by the shortest path */
export function pushListSteps(level: Level, pushes: PositionedPush[]): SolutionStep[] {
  let state = initialState(level);
  const steps: SolutionStep[] = [];
  for (const [index, { x, y, direction }] of pushes.entries()) {
    const push = direction as Direction;
    const walk = walkBehind(level, state, cellIndex(level, x, y), push, `at ${x},${y} (push ${index + 1})`);
    for (const walkStep of walk) state = step(level, state, walkStep).state;
    const result = step(level, state, push);
    if (result.event.type !== "pushed") throw new Error(`${level.id}: push ${index + 1} at ${x},${y} failed`);
    state = result.state;
    steps.push({ walk, push });
  }
  return steps;
}

/** The walkthrough's note for the stage a push belongs to, or null before the first note */
export function wikiNote(solution: WikiSolution, pushLine: number): string | null {
  const earlier = solution.notes.filter((note) => note.pushLine <= pushLine);
  if (earlier.length === 0) return null;
  const stageLine = earlier[earlier.length - 1].pushLine;
  return earlier
    .filter((note) => note.pushLine === stageLine)
    .map((note) => note.text)
    .join(" ");
}
