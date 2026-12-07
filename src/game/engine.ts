import {
  cellIndex,
  cellX,
  cellY,
  insideLevel,
  isDoor,
  isStoneOrWall,
  terrainAt,
  type Level,
  type TrapKind,
} from "./level.ts";

/** NetHack's movement keys, also used to record moves */
export type Direction = "h" | "j" | "k" | "l" | "y" | "u" | "b" | "n";

export interface Step {
  dx: number;
  dy: number;
}

export const DIRECTION_STEPS: Record<Direction, Step> = {
  h: { dx: -1, dy: 0 },
  j: { dx: 0, dy: 1 },
  k: { dx: 0, dy: -1 },
  l: { dx: 1, dy: 0 },
  y: { dx: -1, dy: -1 },
  u: { dx: 1, dy: -1 },
  b: { dx: -1, dy: 1 },
  n: { dx: 1, dy: 1 },
};

export const DIRECTIONS = Object.keys(DIRECTION_STEPS) as Direction[];

export function directionFor(dx: number, dy: number): Direction | undefined {
  return DIRECTIONS.find((direction) => {
    const step = DIRECTION_STEPS[direction];
    return step.dx === dx && step.dy === dy;
  });
}

export interface GameState {
  player: number;
  /** Boulders per cell. A rolling boulder can stop on top of another. */
  boulders: ReadonlyMap<number, number>;
  /** Pits and holes not yet filled, and the rolling-boulder traps */
  traps: ReadonlyMap<number, TrapKind>;
  /** Doors the hero opened */
  openDoors: ReadonlySet<number>;
  /** Closed doors a rolling boulder crashed through */
  brokenDoors: ReadonlySet<number>;
  moves: number;
  pushes: number;
  /** The square the most recently pushed boulder started from */
  lastPushFrom: number | null;
  /** Where that boulder came to rest, or the pit or hole it plugged */
  lastPushTo: number | null;
}

export type BlockReason =
  | "wall"
  | "squeeze"
  | "boulderStuck"
  | "diagonalPush"
  | "trap"
  | "diagonalIntoDoorway"
  | "diagonalOutOfDoorway";

export type StepEvent =
  | { type: "moved" }
  | { type: "openedDoor" }
  | {
      type: "pushed";
      rolled: boolean;
      /** The squares a rolling boulder crossed, ending where it stopped or plugged a hole */
      rollPath: number[];
      filled: TrapKind | null;
      brokeDoor: boolean;
      /** A second boulder on the square stayed put */
      heroStayed: boolean;
    }
  | { type: "blocked"; reason: BlockReason; trap?: TrapKind };

export interface StepResult {
  state: GameState;
  event: StepEvent;
}

export function initialState(level: Level): GameState {
  const boulders = new Map<number, number>();
  for (const [x, y] of level.boulders) {
    const cell = cellIndex(level, x, y);
    boulders.set(cell, (boulders.get(cell) ?? 0) + 1);
  }
  const traps = new Map<number, TrapKind>();
  for (const trap of level.traps) {
    traps.set(cellIndex(level, trap.x, trap.y), trap.kind);
  }
  return {
    player: cellIndex(level, level.start[0], level.start[1]),
    boulders,
    traps,
    openDoors: new Set(),
    brokenDoors: new Set(),
    lastPushFrom: null,
    lastPushTo: null,
    moves: 0,
    pushes: 0,
  };
}

export function isSolved(state: GameState): boolean {
  for (const kind of state.traps.values()) {
    if (kind !== "rolling") return false;
  }
  return true;
}

export function hasBoulder(state: GameState, cell: number): boolean {
  return (state.boulders.get(cell) ?? 0) > 0;
}

export function boulderCount(state: GameState): number {
  let count = 0;
  for (const onCell of state.boulders.values()) count += onCell;
  return count;
}

/** A doorway that still has a door, open or shut. Diagonal steps need a broken door. */
function isIntactDoorway(level: Level, state: GameState, x: number, y: number): boolean {
  return isDoor(terrainAt(level, x, y)) && !state.brokenDoors.has(cellIndex(level, x, y));
}

function isClosedDoor(level: Level, state: GameState, x: number, y: number): boolean {
  return isIntactDoorway(level, state, x, y) && !state.openDoors.has(cellIndex(level, x, y));
}

/** NetHack's test_move() refusals for doorways, checked before anything else */
function doorwayBlock(level: Level, state: GameState, x: number, y: number, move: Step): BlockReason | null {
  if (move.dx === 0 || move.dy === 0) return null;
  if (isIntactDoorway(level, state, x + move.dx, y + move.dy)) return "diagonalIntoDoorway";
  if (isIntactDoorway(level, state, x, y)) return "diagonalOutOfDoorway";
  return null;
}

/** Terrain nobody walks or pushes into */
function isBlockingTerrain(level: Level, state: GameState, x: number, y: number): boolean {
  return isStoneOrWall(terrainAt(level, x, y)) || isClosedDoor(level, state, x, y);
}

/** NetHack's bad_rock() under Sokoban rules: a boulder, wall or stone */
function isBadRock(level: Level, state: GameState, x: number, y: number): boolean {
  if (isStoneOrWall(terrainAt(level, x, y))) return true;
  if (!insideLevel(level, x, y)) return true;
  return hasBoulder(state, cellIndex(level, x, y));
}

/** Sokoban forbids every diagonal step between two boulders or walls */
function isTightSqueeze(level: Level, state: GameState, x: number, y: number, step: Step): boolean {
  if (step.dx === 0 || step.dy === 0) return false;
  return isBadRock(level, state, x + step.dx, y) && isBadRock(level, state, x, y + step.dy);
}

function openTrapAt(state: GameState, cell: number): TrapKind | null {
  const kind = state.traps.get(cell);
  if (kind === "pit" || kind === "hole") return kind;
  return null;
}

function withBoulderMoved(boulders: ReadonlyMap<number, number>, from: number, to: number | null) {
  const next = new Map(boulders);
  const left = (next.get(from) ?? 0) - 1;
  if (left > 0) next.set(from, left);
  else next.delete(from);
  if (to !== null) next.set(to, (next.get(to) ?? 0) + 1);
  return next;
}

function blocked(state: GameState, reason: BlockReason, trap?: TrapKind): StepResult {
  if (trap) return { state, event: { type: "blocked", reason, trap } };
  return { state, event: { type: "blocked", reason } };
}

/** Moves the hero one square, pushing a boulder if one is there. */
export function step(level: Level, state: GameState, direction: Direction): StepResult {
  const move = DIRECTION_STEPS[direction];
  const x = cellX(level, state.player);
  const y = cellY(level, state.player);
  const targetX = x + move.dx;
  const targetY = y + move.dy;
  if (isStoneOrWall(terrainAt(level, targetX, targetY))) return blocked(state, "wall");
  const doorway = doorwayBlock(level, state, x, y, move);
  if (doorway) return blocked(state, doorway);
  if (isClosedDoor(level, state, targetX, targetY)) return openDoor(level, state, targetX, targetY);
  if (isTightSqueeze(level, state, x, y, move)) return blocked(state, "squeeze");

  const target = cellIndex(level, targetX, targetY);
  if (hasBoulder(state, target)) return push(level, state, target, move);

  const trap = openTrapAt(state, target);
  if (trap) return blocked(state, "trap", trap);

  return { state: { ...state, player: target, moves: state.moves + 1 }, event: { type: "moved" } };
}

/** NetHack's autoopen: walking into a closed door opens it and the hero stays put */
function openDoor(level: Level, state: GameState, x: number, y: number): StepResult {
  const openDoors = new Set([...state.openDoors, cellIndex(level, x, y)]);
  return { state: { ...state, openDoors }, event: { type: "openedDoor" } };
}

/** NetHack's moverock(): the boulder at `from` moves one square along `move` */
function push(level: Level, state: GameState, from: number, move: Step): StepResult {
  const nextX = cellX(level, from) + move.dx;
  const nextY = cellY(level, from) + move.dy;
  if (!insideLevel(level, nextX, nextY) || isBlockingTerrain(level, state, nextX, nextY)) {
    return blocked(state, "boulderStuck");
  }
  const next = cellIndex(level, nextX, nextY);
  if (hasBoulder(state, next)) return blocked(state, "boulderStuck");
  if (move.dx !== 0 && move.dy !== 0) return blocked(state, "diagonalPush");

  const trapAhead = state.traps.get(next);
  let boulders: Map<number, number>;
  let traps = state.traps;
  let brokenDoors = state.brokenDoors;
  let filled: TrapKind | null = null;
  let rolled = false;
  let rollPath: number[] = [];

  if (trapAhead === "pit" || trapAhead === "hole") {
    boulders = withBoulderMoved(state.boulders, from, null);
    traps = withoutTrap(state.traps, next);
    filled = trapAhead;
  } else if (trapAhead === "rolling") {
    const roll = rollBoulder(level, state, from, move);
    boulders = roll.boulders;
    traps = roll.traps;
    brokenDoors = roll.brokenDoors;
    filled = roll.filled;
    rolled = true;
    rollPath = roll.path;
  } else {
    boulders = withBoulderMoved(state.boulders, from, next);
  }

  const heroStayed = (boulders.get(from) ?? 0) > 0;
  const brokeDoor = brokenDoors !== state.brokenDoors;
  return {
    state: {
      player: heroStayed ? state.player : from,
      boulders,
      traps,
      openDoors: state.openDoors,
      brokenDoors,
      moves: heroStayed ? state.moves : state.moves + 1,
      pushes: state.pushes + 1,
      lastPushFrom: from,
      lastPushTo: rolled ? rollPath[rollPath.length - 1] : next,
    },
    event: { type: "pushed", rolled, rollPath, filled, brokeDoor, heroStayed },
  };
}

function withoutTrap(traps: ReadonlyMap<number, TrapKind>, cell: number) {
  const next = new Map(traps);
  next.delete(cell);
  return next;
}

interface RollResult {
  boulders: Map<number, number>;
  traps: ReadonlyMap<number, TrapKind>;
  brokenDoors: ReadonlySet<number>;
  filled: TrapKind | null;
  path: number[];
}

/**
 * A boulder pushed onto a Sokoban rolling-boulder trap rolls on (hack.c moverock).
 * Sokoban traps have no launch spot, so launch_obj() rolls it until it drops into
 * a pit or hole, or until the square ahead is wall or stone.
 */
function rollBoulder(level: Level, state: GameState, from: number, move: Step): RollResult {
  const boulders = withBoulderMoved(state.boulders, from, null);
  let brokenDoors = state.brokenDoors;
  const path: number[] = [];
  let x = cellX(level, from);
  let y = cellY(level, from);
  while (insideLevel(level, x + move.dx, y + move.dy)) {
    x += move.dx;
    y += move.dy;
    const cell = cellIndex(level, x, y);
    path.push(cell);
    const trap = openTrapAt(state, cell);
    if (trap) {
      return { boulders, traps: withoutTrap(state.traps, cell), brokenDoors, filled: trap, path };
    }
    // A boulder in the path takes over the roll. Each square keeps its count.
    if (isClosedDoor(level, { ...state, brokenDoors }, x, y)) {
      brokenDoors = new Set([...brokenDoors, cell]);
    }
    if (isStoneOrWall(terrainAt(level, x + move.dx, y + move.dy))) break;
  }
  const restingCell = cellIndex(level, x, y);
  boulders.set(restingCell, (boulders.get(restingCell) ?? 0) + 1);
  return { boulders, traps: state.traps, brokenDoors, filled: null, path };
}

/** Boards showing a rolled boulder on each square of its path, before the push's result */
export function rollFrames(before: GameState, after: GameState, boulderStart: number, rollPath: number[]): GameState[] {
  const boulders = withBoulderMoved(before.boulders, boulderStart, null);
  return rollPath.map((cell) => ({
    ...before,
    player: after.player,
    lastPushFrom: boulderStart,
    lastPushTo: cell,
    boulders: new Map([...boulders, [cell, (boulders.get(cell) ?? 0) + 1]]),
  }));
}

/** True when the hero can step from `cell` along `direction` without pushing anything */
function canWalk(level: Level, state: GameState, cell: number, direction: Direction): boolean {
  const move = DIRECTION_STEPS[direction];
  const x = cellX(level, cell);
  const y = cellY(level, cell);
  const targetX = x + move.dx;
  const targetY = y + move.dy;
  if (!insideLevel(level, targetX, targetY)) return false;
  if (isBlockingTerrain(level, state, targetX, targetY)) return false;
  if (doorwayBlock(level, state, x, y, move)) return false;
  if (isTightSqueeze(level, state, x, y, move)) return false;
  const target = cellIndex(level, targetX, targetY);
  if (hasBoulder(state, target)) return false;
  return openTrapAt(state, target) === null;
}

/** Shortest walk to `target` that pushes nothing, or null when there is none */
export function travelPath(level: Level, state: GameState, target: number): Direction[] | null {
  if (target === state.player) return [];
  const cameFrom = new Map<number, { cell: number; direction: Direction }>();
  const queue = [state.player];
  const visited = new Set(queue);
  while (queue.length > 0) {
    const cell = queue.shift()!;
    for (const direction of DIRECTIONS) {
      if (!canWalk(level, state, cell, direction)) continue;
      const move = DIRECTION_STEPS[direction];
      const next = cellIndex(level, cellX(level, cell) + move.dx, cellY(level, cell) + move.dy);
      if (visited.has(next)) continue;
      visited.add(next);
      cameFrom.set(next, { cell, direction });
      if (next === target) return walkBack(cameFrom, target);
      queue.push(next);
    }
  }
  return null;
}

function walkBack(cameFrom: Map<number, { cell: number; direction: Direction }>, target: number) {
  const path: Direction[] = [];
  let cell = target;
  for (let link = cameFrom.get(cell); link; link = cameFrom.get(cell)) {
    path.unshift(link.direction);
    cell = link.cell;
  }
  return path;
}
