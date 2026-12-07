import { describe, expect, it } from "vitest";
import { initialState, isSolved, step, travelPath, type Direction, type GameState } from "../game/engine";
import { cellIndex, LEVELS, type Level, type Trap } from "../game/level";
import { solve, solverSuccessors, trapBits, type Objective, type SolverLevel } from "./solver";

/** `@` hero, `0` boulder, `^` hole, `:` pit, `*` rolling-boulder trap */
function sketch(...picture: string[]): Level {
  const boulders: [number, number][] = [];
  const traps: Trap[] = [];
  let start: [number, number] = [0, 0];
  const rows = picture.map((line, y) =>
    line
      .split("")
      .map((symbol, x) => {
        if (symbol === "@") start = [x, y];
        if (symbol === "0") boulders.push([x, y]);
        if (symbol === "^") traps.push({ kind: "hole", x, y });
        if (symbol === ":") traps.push({ kind: "pit", x, y });
        if (symbol === "*") traps.push({ kind: "rolling", x, y });
        return "@0^:*".includes(symbol) ? "." : symbol;
      })
      .join(""),
  );
  return { id: "sketch", floor: 1, file: "sketch", rows, start, boulders, traps };
}

function stateKey(state: GameState): string {
  return `${state.player}|${[...state.boulders].sort().join(",")}|${[...state.traps.keys()].sort().join(",")}`;
}

/** Plain search over single steps with the real engine; the cheapest cost by the objective */
function engineOptimum(level: Level, objective: Objective): number {
  const start = initialState(level);
  const best = new Map<string, number>([[stateKey(start), 0]]);
  // Costs are 0 or 1 per step, so a double-ended queue gives shortest paths
  const queue: [GameState, number][] = [[start, 0]];
  while (queue.length > 0) {
    const [state, cost] = queue.shift()!;
    if (best.get(stateKey(state))! < cost) continue;
    if (isSolved(state)) return cost;
    for (const direction of ["h", "j", "k", "l", "y", "u", "b", "n"] as Direction[]) {
      const result = step(level, state, direction);
      if (result.state === state) continue;
      // The engine's own counters, so a push out of a pile costs no move
      const stepCost =
        objective === "moves" ? result.state.moves - state.moves : result.state.pushes - state.pushes;
      const key = stateKey(result.state);
      const known = best.get(key);
      if (known !== undefined && known <= cost + stepCost) continue;
      best.set(key, cost + stepCost);
      if (stepCost === 0) queue.unshift([result.state, cost]);
      else queue.push([result.state, cost + stepCost]);
    }
  }
  return Infinity;
}

/** Replays the solver's pushes through the engine, walking by the shortest path between them */
function replay(level: Level, pushes: { x: number; y: number; direction: string }[]): GameState {
  let state = initialState(level);
  for (const { x, y, direction } of pushes) {
    const dx = direction === "h" ? -1 : direction === "l" ? 1 : 0;
    const dy = direction === "k" ? -1 : direction === "j" ? 1 : 0;
    const walk = travelPath(level, state, cellIndex(level, x - dx, y - dy));
    if (walk === null) throw new Error(`cannot reach the push at ${x},${y}`);
    for (const walkStep of walk) state = step(level, state, walkStep).state;
    const result = step(level, state, direction as Direction);
    if (result.event.type !== "pushed") throw new Error(`push at ${x},${y} ${direction} failed`);
    state = result.state;
  }
  return state;
}

const SMALL_LEVELS: Record<string, Level> = {
  straight: sketch("|@0.^|"),
  spare: sketch("|....|", "|@00.|", "|..^^|", "|....|"),
  rolling: sketch("|.....|", "|@0*^^|", "|.0...|", "|.....|"),
  pitColumn: sketch("------", "|:...|", "|:...|", "|*...|", "|..0.|", "|.0..|", "|...@|", "------"),
  pile: sketch("--------", "|:-----|", "|:-----|", "|*-----|", "|...*0.|", "|....0.|", "|.....@|", "--------"),
};

describe("solve", () => {
  for (const [name, level] of Object.entries(SMALL_LEVELS)) {
    for (const objective of ["pushes", "moves"] as Objective[]) {
      it(`matches a brute-force engine search on ${name} for fewest ${objective}`, () => {
        const result = solve(level as SolverLevel, { objective, solutionCount: 1, timeLimitSeconds: 30 });
        const unpruned = solve(level as SolverLevel, { objective, solutionCount: 1, timeLimitSeconds: 30, disablePruning: true });
        expect(result.timedOut).toBe(false);
        expect(unpruned.solutions[0].pushCount).toBe(result.solutions[0].pushCount);
        expect(unpruned.solutions[0].moveCount).toBe(result.solutions[0].moveCount);
        const best = result.solutions[0];
        const finalState = replay(level, best.pushes);
        expect(isSolved(finalState)).toBe(true);
        expect(finalState.pushes).toBe(best.pushCount);
        expect(finalState.moves).toBe(best.moveCount);
        const claimed = objective === "pushes" ? best.pushCount : best.moveCount;
        expect(claimed).toBe(engineOptimum(level, objective));
      });
    }
  }
});

describe("solverSuccessors", () => {
  /** Seeded pseudo-random numbers. A failure replays the same way. */
  function seededRandom(seed: number): () => number {
    let value = seed;
    return () => {
      value = (value * 1103515245 + 12345) % 2147483648;
      return value / 2147483648;
    };
  }

  function openTrapMask(level: Level, state: GameState, bits: Map<string, number>): number {
    let mask = 0;
    for (const [cell, kind] of state.traps) {
      if (kind === "rolling") continue;
      mask |= 1 << bits.get(`${cell % level.rows[0].length},${Math.floor(cell / level.rows[0].length)}`)!;
    }
    return mask;
  }

  /** One entry per boulder, so a pile appears once for each boulder on it */
  function boulderList(state: GameState): number[] {
    return [...state.boulders].flatMap(([cell, count]) => Array<number>(count).fill(cell)).sort((a, b) => a - b);
  }

  /** Every push the engine allows, skipping the one the solver leaves out: breaking a door */
  function enginePushes(level: Level, state: GameState, bits: Map<string, number>): string[] {
    const width = level.rows[0].length;
    const results: string[] = [];
    for (const [from] of state.boulders) {
      (["h", "j", "k", "l"] as Direction[]).forEach((direction, index) => {
        const offset = [-1, width, -width, 1][index];
        const walk = travelPath(level, state, from - offset);
        if (walk === null) return;
        let standing = state;
        for (const walkStep of walk) standing = step(level, standing, walkStep).state;
        const result = step(level, standing, direction);
        if (result.event.type !== "pushed") return;
        if (result.state.brokenDoors.size > standing.brokenDoors.size) return;
        const boulders = boulderList(result.state);
        results.push(`${from}:${index}:${boulders}:${openTrapMask(level, result.state, bits)}:${result.state.player}`);
      });
    }
    return results.sort();
  }

  for (const [name, level] of Object.entries(SMALL_LEVELS)) {
    it(`agrees with the engine on every reachable position of ${name}`, () => {
      const bits = trapBits(level as SolverLevel);
      const width = level.rows[0].length;
      const seen = new Set<string>();
      const queue = [initialState(level)];
      while (queue.length > 0) {
        const state = queue.shift()!;
        const key = `${state.player}|${boulderList(state)}|${openTrapMask(level, state, bits)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const expected = enginePushes(level, state, bits);
        const actual = solverSuccessors(level as SolverLevel, boulderList(state), openTrapMask(level, state, bits), state.player)
          .map((outcome) => `${outcome.from}:${outcome.direction}:${outcome.boulders}:${outcome.openTraps}:${outcome.player}`)
          .sort();
        expect(actual).toEqual(expected);
        for (const push of expected) {
          const [from, direction] = push.split(":").map(Number);
          let next = state;
          for (const walkStep of travelPath(level, state, from - [-1, width, -width, 1][direction])!) {
            next = step(level, next, walkStep).state;
          }
          queue.push(step(level, next, (["h", "j", "k", "l"] as Direction[])[direction]).state);
        }
      }
    });
  }

  for (const level of LEVELS) {
    it(`agrees with the engine on random positions in ${level.id}`, () => {
      const random = seededRandom(level.id.charCodeAt(0) * 31 + level.id.charCodeAt(1));
      const bits = trapBits(level as SolverLevel);
      let state = initialState(level);
      for (let move = 0; move < 60 && !isSolved(state); move++) {
        const expected = enginePushes(level, state, bits);
        const actual = solverSuccessors(level as SolverLevel, boulderList(state), openTrapMask(level, state, bits), state.player)
          .map((outcome) => `${outcome.from}:${outcome.direction}:${outcome.boulders}:${outcome.openTraps}:${outcome.player}`)
          .sort();
        expect(actual).toEqual(expected);
        if (expected.length === 0) break;
        const [from, direction] = expected[Math.floor(random() * expected.length)].split(":").map(Number);
        const width = level.rows[0].length;
        const walk = travelPath(level, state, from - [-1, width, -width, 1][direction])!;
        for (const walkStep of walk) state = step(level, state, walkStep).state;
        state = step(level, state, (["h", "j", "k", "l"] as Direction[])[direction]).state;
      }
    });
  }
});
