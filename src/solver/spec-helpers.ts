import { initialState, isSolved, step, travelPath, type Direction, type GameState } from "../game/engine";
import { cellIndex, type Level, type Trap } from "../game/level";
import { trapBits, type Objective, type SolverLevel } from "./solver";

const PUSH_KEYS = ["h", "j", "k", "l"] as Direction[];

/** `@` hero, `0` boulder, `^` hole, `:` pit, `*` rolling-boulder trap */
export function sketch(...picture: string[]): Level {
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

export const SMALL_LEVELS: Record<string, Level> = {
  straight: sketch("|@0.^|"),
  spare: sketch("|....|", "|@00.|", "|..^^|", "|....|"),
  rolling: sketch("|.....|", "|@0*^^|", "|.0...|", "|.....|"),
  pitColumn: sketch("------", "|:...|", "|:...|", "|*...|", "|..0.|", "|.0..|", "|...@|", "------"),
  pile: sketch("--------", "|:-----|", "|:-----|", "|*-----|", "|...*0.|", "|....0.|", "|.....@|", "--------"),
};

function stateKey(state: GameState): string {
  return `${state.player}|${[...state.boulders].sort().join(",")}|${[...state.traps.keys()].sort().join(",")}`;
}

/** Plain search over single steps with the real engine; the cheapest cost by the objective */
export function engineOptimum(level: Level, objective: Objective): number {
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

/** Replays a solver's pushes through the engine, walking by the shortest path between them */
export function replay(level: Level, pushes: { x: number; y: number; direction: string }[]): GameState {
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

/** A position as the solvers take it, with every push the engine allows from it */
export interface EnginePosition {
  boulders: number[];
  openTraps: number;
  player: number;
  /** Each push as `from:direction:boulders:openTraps:player`, sorted */
  pushes: string[];
}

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

/** Every push the engine allows, skipping the one the solvers leave out: breaking a door */
function enginePushes(level: Level, state: GameState, bits: Map<string, number>): string[] {
  const width = level.rows[0].length;
  const results: string[] = [];
  for (const [from] of state.boulders) {
    PUSH_KEYS.forEach((direction, index) => {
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

function enginePosition(level: Level, state: GameState, bits: Map<string, number>): EnginePosition {
  return {
    boulders: boulderList(state),
    openTraps: openTrapMask(level, state, bits),
    player: state.player,
    pushes: enginePushes(level, state, bits),
  };
}

/** The engine's state after the hero walks behind the boulder and makes one of `enginePushes`' pushes */
function afterPush(level: Level, state: GameState, push: string): GameState {
  const [from, direction] = push.split(":").map(Number);
  const width = level.rows[0].length;
  let next = state;
  for (const walkStep of travelPath(level, state, from - [-1, width, -width, 1][direction])!) {
    next = step(level, next, walkStep).state;
  }
  return step(level, next, PUSH_KEYS[direction]).state;
}

/** Every position the engine can reach from the level's start */
export function reachablePositions(level: Level): EnginePosition[] {
  const bits = trapBits(level as SolverLevel);
  const positions: EnginePosition[] = [];
  const seen = new Set<string>();
  const queue = [initialState(level)];
  while (queue.length > 0) {
    const state = queue.shift()!;
    const position = enginePosition(level, state, bits);
    const key = `${position.player}|${position.boulders}|${position.openTraps}`;
    if (seen.has(key)) continue;
    seen.add(key);
    positions.push(position);
    for (const push of position.pushes) queue.push(afterPush(level, state, push));
  }
  return positions;
}

/** The positions along 60 random pushes from the level's start */
export function randomPositions(level: Level): EnginePosition[] {
  const random = seededRandom(level.id.charCodeAt(0) * 31 + level.id.charCodeAt(1));
  const bits = trapBits(level as SolverLevel);
  const positions: EnginePosition[] = [];
  let state = initialState(level);
  for (let move = 0; move < 60 && !isSolved(state); move++) {
    const position = enginePosition(level, state, bits);
    positions.push(position);
    if (position.pushes.length === 0) break;
    state = afterPush(level, state, position.pushes[Math.floor(random() * position.pushes.length)]);
  }
  return positions;
}
