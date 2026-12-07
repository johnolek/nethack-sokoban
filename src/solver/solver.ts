// Searches for the fewest pushes or moves that fill every pit and hole.
// The board model copies the game engine's rules on flat arrays for speed.
// It imports nothing, which lets plain `node` run it. Specs compare it with the engine.

export interface SolverLevel {
  id: string;
  rows: string[];
  start: number[];
  boulders: number[][];
  traps: { kind: string; x: number; y: number }[];
}

export type Objective = "pushes" | "moves";

/** One push: the boulder's square before it moves, and the direction as a movement key */
export interface SolverPush {
  x: number;
  y: number;
  direction: "h" | "j" | "k" | "l";
}

export interface SolverSolution {
  pushes: SolverPush[];
  pushCount: number;
  moveCount: number;
  /** Starting squares of the boulders that plug a pit or hole, as "x,y" */
  pluggedBoulders: string[];
}

export interface SolverResult {
  objective: Objective;
  /** The best solution first, then runners-up that each plug a different set of boulders */
  solutions: SolverSolution[];
  /** The search stopped early. Better solutions may exist. */
  timedOut: boolean;
  /**
   * No solution costs less than this. It equals the best cost when that one is proven optimal.
   * Always 0 for moves, whose search bound is not proven safe.
   */
  lowerBound: number;
  expanded: number;
  seconds: number;
}

export interface SolveOptions {
  objective: Objective;
  solutionCount: number;
  timeLimitSeconds: number;
  /** Switches off the dead-boulder prunes. Specs use it to show they change nothing. */
  disablePruning?: boolean;
  /**
   * Search phases in order, each trusting the lower bound this many times over, sharing the time.
   * Above 1 finds solutions sooner. A final 1 proves the lower bound.
   */
  weights?: number[];
  onProgress?: (expanded: number, stored: number, bound: number, weight: number) => void;
  onSolution?: (cost: number, distinctFound: number) => void;
  /** Ends the current phase early, like running out of time. The caller uses it to watch memory. */
  shouldStop?: () => boolean;
  /** Known solutions to start from, such as the wiki's. The search then keeps only better ones. */
  seeds?: SolverPush[][];
  onSeed?: (accepted: boolean, cost: number) => void;
  /** Called with the solutions so far whenever a better one turns up, so they can be saved while the search runs */
  onImprovement?: (partial: SolverResult) => void;
}

const NONE = 0;
const PIT = 1;
const HOLE = 2;
const ROLLING = 3;
const UNREACHABLE = 1 << 20;
const ORTHOGONAL_KEYS = ["h", "j", "k", "l"] as const;

/** The level's fixed layout, as flat arrays indexed by y * width + x */
class Board {
  readonly width: number;
  readonly height: number;
  readonly size: number;
  /** Walls and stone: they stop the hero, pushes and rolls */
  readonly solid: Uint8Array;
  /** Closed doors stop the hero and pushes. They are not "bad rock" for squeezes. */
  readonly door: Uint8Array;
  readonly trapKind: Uint8Array;
  /** Each pit and hole's bit in a state's open-trap mask */
  readonly trapBit: Int32Array;
  readonly orthogonal: number[];
  readonly allSteps: { dx: number; dy: number }[];

  constructor(level: SolverLevel) {
    this.width = level.rows[0].length;
    this.height = level.rows.length;
    this.size = this.width * this.height;
    this.solid = new Uint8Array(this.size);
    this.door = new Uint8Array(this.size);
    this.trapKind = new Uint8Array(this.size);
    this.trapBit = new Int32Array(this.size).fill(-1);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const symbol = level.rows[y][x];
        const cell = y * this.width + x;
        if (symbol === "-" || symbol === "|" || symbol === " ") this.solid[cell] = 1;
        if (symbol === "+") this.door[cell] = 1;
      }
    }
    let bit = 0;
    for (const trap of level.traps) {
      const cell = trap.y * this.width + trap.x;
      this.trapKind[cell] = trap.kind === "pit" ? PIT : trap.kind === "hole" ? HOLE : ROLLING;
      if (trap.kind !== "rolling") this.trapBit[cell] = bit++;
    }
    if (bit > 30) throw new Error(`${level.id}: too many pits and holes for a 31-bit mask`);
    this.orthogonal = [-1, this.width, -this.width, 1];
    this.allSteps = [
      { dx: -1, dy: 0 },
      { dx: 0, dy: 1 },
      { dx: 0, dy: -1 },
      { dx: 1, dy: 0 },
      { dx: -1, dy: -1 },
      { dx: 1, dy: -1 },
      { dx: -1, dy: 1 },
      { dx: 1, dy: 1 },
    ];
  }

  x(cell: number): number {
    return cell % this.width;
  }

  y(cell: number): number {
    return Math.floor(cell / this.width);
  }

  inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  isOpenTrap(cell: number, openTraps: number): boolean {
    const bit = this.trapBit[cell];
    return bit >= 0 && (openTraps & (1 << bit)) !== 0;
  }
}

interface State {
  /** Boulder squares, sorted. A square appears once per boulder piled on it. */
  boulders: number[];
  openTraps: number;
  player: number;
}

/** The squares the hero can walk to and how far each is, by the engine's 8-direction rules */
function walkDistances(board: Board, state: State, occupied: Uint8Array, distances: Int32Array): void {
  distances.fill(UNREACHABLE);
  const queue = new Int32Array(board.size);
  let head = 0;
  let tail = 0;
  distances[state.player] = 0;
  queue[tail++] = state.player;
  while (head < tail) {
    const cell = queue[head++];
    const x = board.x(cell);
    const y = board.y(cell);
    for (const { dx, dy } of board.allSteps) {
      const targetX = x + dx;
      const targetY = y + dy;
      if (!board.inside(targetX, targetY)) continue;
      const target = targetY * board.width + targetX;
      if (distances[target] !== UNREACHABLE) continue;
      if (board.solid[target] || board.door[target] || occupied[target]) continue;
      if (board.isOpenTrap(target, state.openTraps)) continue;
      if (dx !== 0 && dy !== 0 && isBadRock(board, occupied, x + dx, y) && isBadRock(board, occupied, x, y + dy)) {
        continue;
      }
      distances[target] = distances[cell] + 1;
      queue[tail++] = target;
    }
  }
}

function isBadRock(board: Board, occupied: Uint8Array, x: number, y: number): boolean {
  if (!board.inside(x, y)) return true;
  const cell = y * board.width + x;
  return board.solid[cell] === 1 || occupied[cell] > 0;
}

interface PushOutcome {
  boulders: number[];
  openTraps: number;
  /** Where the hero ends up: the square the boulder left, or the same square when a pile remains there */
  player: number;
  heroStayed: boolean;
  plugged: boolean;
  /** Where the pushed boulder came to rest, or -1 when it plugged a trap */
  restedAt: number;
}

/** The engine's push, including rolling-boulder traps. Null when the push is impossible. */
function push(board: Board, state: State, occupied: Uint8Array, from: number, direction: number): PushOutcome | null {
  const step = board.orthogonal[direction];
  const dx = direction === 0 ? -1 : direction === 3 ? 1 : 0;
  const dy = direction === 1 ? 1 : direction === 2 ? -1 : 0;
  const nextX = board.x(from) + dx;
  const nextY = board.y(from) + dy;
  if (!board.inside(nextX, nextY)) return null;
  const next = from + step;
  if (board.solid[next] || board.door[next] || occupied[next]) return null;
  const kind = board.trapKind[next];
  if (board.isOpenTrap(next, state.openTraps)) {
    return outcome(occupied, state.boulders, from, from - step, -1, state.openTraps & ~(1 << board.trapBit[next]));
  }
  if (kind === ROLLING) return roll(board, state, occupied, from, dx, dy);
  return outcome(occupied, state.boulders, from, from - step, next, state.openTraps);
}

/** One boulder leaves `from`; the hero steps there from `behind` unless more boulders are piled on it */
function outcome(
  occupied: Uint8Array,
  boulders: number[],
  from: number,
  behind: number,
  restedAt: number,
  openTraps: number,
): PushOutcome {
  const heroStayed = occupied[from] > 1;
  return {
    boulders: movedBoulder(boulders, from, restedAt),
    openTraps,
    player: heroStayed ? behind : from,
    heroStayed,
    plugged: restedAt === -1,
    restedAt,
  };
}

/** Sokoban rolling-boulder traps have no launch spot. The boulder rolls until a pit, a hole or a wall stops it. */
function roll(board: Board, state: State, occupied: Uint8Array, from: number, dx: number, dy: number): PushOutcome | null {
  let x = board.x(from);
  let y = board.y(from);
  while (board.inside(x + dx, y + dy)) {
    x += dx;
    y += dy;
    const cell = y * board.width + x;
    if (board.isOpenTrap(cell, state.openTraps)) {
      return outcome(occupied, state.boulders, from, from - dx - dy * board.width, -1, state.openTraps & ~(1 << board.trapBit[cell]));
    }
    // The engine breaks a closed door here. Doors stay shut in this model.
    if (board.door[cell]) return null;
    if (!board.inside(x + dx, y + dy) || board.solid[(y + dy) * board.width + x + dx]) break;
  }
  // A roll that ends on a boulder piles them on one square, as the engine does
  return outcome(occupied, state.boulders, from, from - dx - dy * board.width, y * board.width + x, state.openTraps);
}

/** The boulder list with one boulder taken off `removed` and, unless it plugged a trap, put on `added` */
function movedBoulder(boulders: number[], removed: number, added: number): number[] {
  const result = [...boulders];
  result.splice(result.indexOf(removed), 1);
  if (added === -1) return result;
  result.push(added);
  result.sort((a, b) => a - b);
  return result;
}

/**
 * The fewest pushes to plug a pit or hole with a lone boulder starting on each square.
 * It ignores other boulders and lets the hero stand on any square but a wall. That keeps it from overestimating.
 */
function loneBoulderDistances(board: Board, allTraps: number): Int32Array {
  const result = new Int32Array(board.size).fill(UNREACHABLE);
  const seen = new Int32Array(board.size);
  const queue = new Int32Array(board.size);
  const noBoulders = new Uint8Array(board.size);
  for (let start = 0; start < board.size; start++) {
    if (board.solid[start] || board.door[start]) continue;
    seen.fill(-1);
    seen[start] = 0;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    search: while (head < tail) {
      const cell = queue[head++];
      for (let direction = 0; direction < 4; direction++) {
        const behind = cell - board.orthogonal[direction];
        if (behind < 0 || behind >= board.size || board.solid[behind] || board.door[behind]) continue;
        const outcome = push(board, { boulders: [cell], openTraps: allTraps, player: behind }, noBoulders, cell, direction);
        if (!outcome) continue;
        if (outcome.plugged) {
          result[start] = seen[cell] + 1;
          break search;
        }
        if (seen[outcome.restedAt] === -1) {
          seen[outcome.restedAt] = seen[cell] + 1;
          queue[tail++] = outcome.restedAt;
        }
      }
    }
  }
  return result;
}

function countBits(mask: number): number {
  let count = 0;
  for (let rest = mask; rest !== 0; rest &= rest - 1) count++;
  return count;
}

/**
 * A boulder that can never move again: on each axis a wall, two dead squares, or another
 * stuck boulder hems it in. The usual Sokoban freeze test.
 */
function isFrozen(
  board: Board,
  occupied: Uint8Array,
  distances: Int32Array,
  openTraps: number,
  cell: number,
  checking: Set<number>,
): boolean {
  checking.add(cell);
  const frozen =
    isBlockedOnAxis(board, occupied, distances, openTraps, cell, 1, checking) &&
    isBlockedOnAxis(board, occupied, distances, openTraps, cell, board.width, checking);
  checking.delete(cell);
  return frozen;
}

function isBlockedOnAxis(
  board: Board,
  occupied: Uint8Array,
  distances: Int32Array,
  openTraps: number,
  cell: number,
  stride: number,
  checking: Set<number>,
): boolean {
  const before = cell - stride;
  const after = cell + stride;
  if (isWallForBoulder(board, before) || isWallForBoulder(board, after)) return true;
  if (isDeadSquare(board, distances, openTraps, before) && isDeadSquare(board, distances, openTraps, after)) return true;
  for (const neighbor of [before, after]) {
    if (!occupied[neighbor]) continue;
    // The standard test counts a boulder already being checked as a wall
    if (checking.has(neighbor) || isFrozen(board, occupied, distances, openTraps, neighbor, checking)) return true;
  }
  return false;
}

/** A square a boulder can be pushed onto but never get out of to plug anything */
function isDeadSquare(board: Board, distances: Int32Array, openTraps: number, cell: number): boolean {
  return !board.isOpenTrap(cell, openTraps) && distances[cell] >= UNREACHABLE;
}

function isWallForBoulder(board: Board, cell: number): boolean {
  return cell < 0 || cell >= board.size || board.solid[cell] === 1 || board.door[cell] === 1;
}

/** A lower bound on the pushes left: the cheapest movable boulders, one per open pit or hole */
function pushesLeftAtLeast(
  board: Board,
  boulders: number[],
  openTraps: number,
  distances: Int32Array,
  occupied: Uint8Array,
  detectFrozen: boolean,
): number {
  const needed = countBits(openTraps);
  if (needed === 0) return 0;
  const checking = new Set<number>();
  const costs = boulders
    .map((cell) =>
      detectFrozen && isFrozen(board, occupied, distances, openTraps, cell, checking) ? UNREACHABLE : distances[cell],
    )
    .sort((a, b) => a - b);
  if (costs.length < needed || costs[needed - 1] >= UNREACHABLE) return UNREACHABLE;
  let total = 0;
  for (let index = 0; index < needed; index++) total += costs[index];
  return total;
}

/** A Map split across shards. One JavaScript Map holds at most 2^24 entries. */
class ShardedMap {
  private readonly shards: Map<string, number>[] = Array.from({ length: 64 }, () => new Map());

  get(key: string): number | undefined {
    return this.shard(key).get(key);
  }

  set(key: string, value: number): void {
    this.shard(key).set(key, value);
  }

  private shard(key: string): Map<string, number> {
    let hash = 0;
    for (let index = 0; index < key.length; index++) hash = (hash * 31 + key.charCodeAt(index)) | 0;
    return this.shards[hash & 63];
  }
}

/** Min-heap of node numbers ordered by f, then by larger g so deeper nodes come first */
class OpenList {
  private nodes: number[] = [];
  private readonly f: number[];
  private readonly g: number[];

  constructor(f: number[], g: number[]) {
    this.f = f;
    this.g = g;
  }

  get size(): number {
    return this.nodes.length;
  }

  push(node: number): void {
    const nodes = this.nodes;
    nodes.push(node);
    let index = nodes.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!this.before(nodes[index], nodes[parent])) break;
      [nodes[index], nodes[parent]] = [nodes[parent], nodes[index]];
      index = parent;
    }
  }

  pop(): number {
    const nodes = this.nodes;
    const top = nodes[0];
    const last = nodes.pop()!;
    if (nodes.length > 0) {
      nodes[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < nodes.length && this.before(nodes[left], nodes[smallest])) smallest = left;
        if (right < nodes.length && this.before(nodes[right], nodes[smallest])) smallest = right;
        if (smallest === index) break;
        [nodes[index], nodes[smallest]] = [nodes[smallest], nodes[index]];
        index = smallest;
      }
    }
    return top;
  }

  /** The smallest g + h among live nodes, a lower bound on any solution still to be found */
  lowestBound(g: number[], h: number[], keys: string[], bestG: ShardedMap): number {
    let lowest = UNREACHABLE;
    for (const node of this.nodes) {
      if (bestG.get(keys[node])! < g[node]) continue;
      lowest = Math.min(lowest, g[node] + h[node]);
    }
    return lowest;
  }

  private before(a: number, b: number): boolean {
    if (this.f[a] !== this.f[b]) return this.f[a] < this.f[b];
    return this.g[a] > this.g[b];
  }
}

function stateKey(state: State, objective: Objective, normalizedPlayer: number): string {
  const player = objective === "moves" ? state.player : normalizedPlayer;
  return String.fromCharCode(...state.boulders, state.openTraps & 0xffff, state.openTraps >>> 16, player);
}

/** The lowest square the hero can reach, which stands for the whole reachable area */
function reachableRepresentative(distances: Int32Array): number {
  for (let cell = 0; cell < distances.length; cell++) {
    if (distances[cell] !== UNREACHABLE) return cell;
  }
  return -1;
}

/** Every push the hero can make from this position, by the solver's model. Specs compare it with the engine. */
export function solverSuccessors(
  level: SolverLevel,
  boulders: number[],
  openTraps: number,
  player: number,
): { from: number; direction: number; boulders: number[]; openTraps: number; player: number }[] {
  const board = new Board(level);
  const occupied = new Uint8Array(board.size);
  const walk = new Int32Array(board.size);
  const state: State = { boulders: [...boulders].sort((a, b) => a - b), openTraps, player };
  for (const cell of state.boulders) occupied[cell]++;
  walkDistances(board, state, occupied, walk);
  const result = [];
  for (const from of new Set(state.boulders)) {
    for (let direction = 0; direction < 4; direction++) {
      if (!canStandBehind(board, walk, from, direction)) continue;
      const outcome = push(board, state, occupied, from, direction);
      if (outcome) result.push({ from, direction, boulders: outcome.boulders, openTraps: outcome.openTraps, player: outcome.player });
    }
  }
  return result;
}

/** Each pit and hole's bit in the open-trap mask, in the order the level lists them */
export function trapBits(level: SolverLevel): Map<string, number> {
  const board = new Board(level);
  const bits = new Map<string, number>();
  for (const trap of level.traps) {
    const bit = board.trapBit[trap.y * board.width + trap.x];
    if (bit >= 0) bits.set(`${trap.x},${trap.y}`, bit);
  }
  return bits;
}

function canStandBehind(board: Board, walk: Int32Array, from: number, direction: number): boolean {
  const behindX = board.x(from) - (direction === 0 ? -1 : direction === 3 ? 1 : 0);
  const behindY = board.y(from) - (direction === 1 ? 1 : direction === 2 ? -1 : 0);
  return board.inside(behindX, behindY) && walk[from - board.orthogonal[direction]] !== UNREACHABLE;
}

export function solve(level: SolverLevel, options: SolveOptions): SolverResult {
  const started = Date.now();
  const weights = options.weights ?? [1];
  const board = new Board(level);
  const allTraps = level.traps.reduce((mask, trap) => {
    const bit = board.trapBit[trap.y * board.width + trap.x];
    return bit >= 0 ? mask | (1 << bit) : mask;
  }, 0);
  const distances = loneBoulderDistances(board, allTraps);
  const occupied = new Uint8Array(board.size);
  const walk = new Int32Array(board.size);
  const start: State = {
    boulders: level.boulders.map(([x, y]) => y * board.width + x).sort((a, b) => a - b),
    openTraps: allTraps,
    player: level.start[1] * board.width + level.start[0],
  };

  // The best solution for each set of plugged boulders, kept across phases
  const kept = new Map<string, SolverSolution & { cost: number }>();
  let expanded = 0;
  let timedOut = false;
  let lowerBound = 0;

  for (const seed of options.seeds ?? []) addSeed(seed);

  // Greedier weights find solutions sooner. The last phase, at weight 1, proves the bound.
  for (const [index, weight] of weights.entries()) {
    const phasesLeft = weights.length - index;
    const secondsLeft = options.timeLimitSeconds - (Date.now() - started) / 1000;
    const phase = searchPhase(weight, Date.now() + (secondsLeft / phasesLeft) * 1000);
    if (weight === 1) {
      timedOut = !phase.exhausted;
      if (options.objective === "pushes") lowerBound = phase.exhausted ? bestCost() : Math.min(bestCost(), phase.lowestBound);
    }
  }

  return result(timedOut, lowerBound);

  function result(stoppedEarly: boolean, bound: number): SolverResult {
    const solutions = [...kept.values()].sort((a, b) => a.cost - b.cost).slice(0, options.solutionCount);
    return {
      objective: options.objective,
      solutions: solutions.map(({ cost: _cost, ...solution }) => solution),
      timedOut: stoppedEarly,
      lowerBound: bound,
      expanded,
      seconds: (Date.now() - started) / 1000,
    };
  }

  /**
   * Pushes out of a pile cost no step, so the moves bound allows each needed boulder one free push.
   * That is not proven to never overestimate, so moves results claim no lower bound.
   */
  function boundFor(pushesLeft: number, openTraps: number): number {
    if (options.objective === "pushes") return pushesLeft;
    return Math.max(0, pushesLeft - countBits(openTraps));
  }

  function bestCost(): number {
    let best = UNREACHABLE;
    for (const solution of kept.values()) best = Math.min(best, solution.cost);
    return best;
  }

  /** A path must cost less than this to be worth following */
  function costToBeat(): number {
    if (kept.size < options.solutionCount) return UNREACHABLE;
    const costs = [...kept.values()].map((solution) => solution.cost).sort((a, b) => a - b);
    return costs[options.solutionCount - 1];
  }

  /** Counts the state's boulders onto the shared grid, or clears them off it */
  function setOccupied(state: State, value: number): void {
    for (const cell of state.boulders) occupied[cell] = value === 0 ? 0 : occupied[cell] + 1;
  }

  /** Replays a known solution with this model and keeps it when every push is legal and it solves the level */
  function addSeed(pushes: SolverPush[]): void {
    let state = start;
    for (const { x, y, direction } of pushes) {
      const from = y * board.width + x;
      const index = ORTHOGONAL_KEYS.indexOf(direction);
      setOccupied(state, 1);
      walkDistances(board, state, occupied, walk);
      const outcome = occupied[from] && canStandBehind(board, walk, from, index) ? push(board, state, occupied, from, index) : null;
      setOccupied(state, 0);
      if (!outcome) {
        options.onSeed?.(false, 0);
        return;
      }
      state = { boulders: outcome.boulders, openTraps: outcome.openTraps, player: outcome.player };
    }
    const cost = options.objective === "moves" ? movesFor(pushes) : pushes.length;
    options.onSeed?.(state.openTraps === 0, cost);
    if (state.openTraps === 0) keepIfDistinct(pushes, cost);
  }

  function searchPhase(weight: number, deadline: number): { exhausted: boolean; lowestBound: number } {
    // Each node is a key (boulders, open traps, hero area) plus the hero's square
    const keys: string[] = [];
    const players: number[] = [];
    const parent: number[] = [];
    const parentPush: number[] = [];
    const g: number[] = [];
    const h: number[] = [];
    const f: number[] = [];
    const bestG = new ShardedMap();
    const open = new OpenList(f, g);
    addNode(start, -1, -1, 0);

    while (open.size > 0) {
      const node = open.pop();
      if (bestG.get(keys[node])! < g[node]) continue;
      if (g[node] + h[node] >= costToBeat()) continue;
      const state = decode(node);
      setOccupied(state, 1);
      walkDistances(board, state, occupied, walk);
      expanded++;
      if ((expanded & 0x3fff) === 0) {
        options.onProgress?.(expanded, keys.length, g[node] + h[node], weight);
        if (Date.now() > deadline || options.shouldStop?.()) {
          setOccupied(state, 0);
          open.push(node);
          return { exhausted: false, lowestBound: open.lowestBound(g, h, keys, bestG) };
        }
      }
      const successors: [State, number, number][] = [];
      for (const from of new Set(state.boulders)) {
        for (let direction = 0; direction < 4; direction++) {
          if (!canStandBehind(board, walk, from, direction)) continue;
          const outcome = push(board, state, occupied, from, direction);
          if (!outcome) continue;
          const behind = from - board.orthogonal[direction];
          const stepCost = options.objective === "moves" ? walk[behind] + (outcome.heroStayed ? 0 : 1) : 1;
          successors.push([
            { boulders: outcome.boulders, openTraps: outcome.openTraps, player: outcome.player },
            from * 4 + direction,
            g[node] + stepCost,
          ]);
        }
      }
      setOccupied(state, 0);
      for (const [next, pushCode, cost] of successors) addNode(next, node, pushCode, cost);
    }
    return { exhausted: true, lowestBound: bestCost() };

    function decode(node: number): State {
      const key = keys[node];
      const boulders: number[] = [];
      for (let index = 0; index < key.length - 3; index++) boulders.push(key.charCodeAt(index));
      const openTraps = key.charCodeAt(key.length - 3) | (key.charCodeAt(key.length - 2) << 16);
      return { boulders, openTraps, player: players[node] };
    }

    function addNode(state: State, from: number, pushCode: number, cost: number): void {
      setOccupied(state, 1);
      walkDistances(board, state, occupied, walk);
      const key = stateKey(state, options.objective, reachableRepresentative(walk));
      const known = bestG.get(key);
      const seenCheaper = known !== undefined && known <= cost;
      const left = seenCheaper
        ? UNREACHABLE
        : pushesLeftAtLeast(board, state.boulders, state.openTraps, distances, occupied, !options.disablePruning);
      setOccupied(state, 0);
      if (seenCheaper) return;
      if (left >= UNREACHABLE && !options.disablePruning) return;
      const bound = left >= UNREACHABLE ? 0 : boundFor(left, state.openTraps);
      if (cost + bound >= costToBeat()) return;
      bestG.set(key, cost);
      const node = keys.length;
      keys.push(key);
      players.push(state.player);
      parent.push(from);
      parentPush.push(pushCode);
      g.push(cost);
      h.push(bound);
      f.push(cost + weight * bound);
      if (state.openTraps === 0) keepIfDistinct(pathTo(node), cost);
      else open.push(node);
    }

    function pathTo(goal: number): SolverPush[] {
      const pushes: SolverPush[] = [];
      for (let node = goal; parent[node] !== -1; node = parent[node]) {
        const from = Math.floor(parentPush[node] / 4);
        pushes.push({ x: board.x(from), y: board.y(from), direction: ORTHOGONAL_KEYS[parentPush[node] % 4] });
      }
      return pushes.reverse();
    }
  }

  function keepIfDistinct(pushes: SolverPush[], cost: number): void {
    const plugged = pluggedBoulders(pushes);
    const signature = plugged.join(" ");
    const previous = kept.get(signature);
    if (previous && previous.cost <= cost) return;
    kept.set(signature, { pushes, pushCount: pushes.length, moveCount: movesFor(pushes), pluggedBoulders: plugged, cost });
    options.onSolution?.(cost, kept.size);
    options.onImprovement?.(result(true, 0));
  }

  /** Follows each boulder by identity to see which ones end up in a pit or hole */
  function pluggedBoulders(pushes: SolverPush[]): string[] {
    let state = start;
    const origin = new Map(start.boulders.map((cell) => [cell, `${board.x(cell)},${board.y(cell)}`]));
    const plugged: string[] = [];
    for (const { x, y, direction } of pushes) {
      const from = y * board.width + x;
      setOccupied(state, 1);
      const outcome = push(board, state, occupied, from, ORTHOGONAL_KEYS.indexOf(direction))!;
      setOccupied(state, 0);
      const name = origin.get(from)!;
      origin.delete(from);
      if (outcome.plugged) plugged.push(name);
      else origin.set(outcome.restedAt, name);
      state = { boulders: outcome.boulders, openTraps: outcome.openTraps, player: outcome.player };
    }
    return plugged.sort();
  }

  function movesFor(pushes: SolverPush[]): number {
    let state = start;
    let moves = 0;
    for (const { x, y, direction } of pushes) {
      const from = y * board.width + x;
      const index = ORTHOGONAL_KEYS.indexOf(direction);
      setOccupied(state, 1);
      walkDistances(board, state, occupied, walk);
      const outcome = push(board, state, occupied, from, index)!;
      moves += walk[from - board.orthogonal[index]] + (outcome.heroStayed ? 0 : 1);
      setOccupied(state, 0);
      state = { boulders: outcome.boulders, openTraps: outcome.openTraps, player: outcome.player };
    }
    return moves;
  }
}


// Each level's lone-boulder distances, worked out once
const hopelessnessBoards = new WeakMap<SolverLevel, { board: Board; distances: Int32Array; allTraps: number }>();

/**
 * True only when the position certainly cannot be solved: fewer usable boulders remain than open
 * pits and holes. Doors count as open, since the hero can open them, so a door never causes a false alarm.
 */
export function provablyUnsolvable(level: SolverLevel, boulders: number[], openTraps: number): boolean {
  let prepared = hopelessnessBoards.get(level);
  if (!prepared) {
    const board = new Board({ ...level, rows: level.rows.map((row) => row.replace(/\+/g, ".")) });
    const allTraps = level.traps.reduce((mask, trap) => {
      const bit = board.trapBit[trap.y * board.width + trap.x];
      return bit >= 0 ? mask | (1 << bit) : mask;
    }, 0);
    prepared = { board, distances: loneBoulderDistances(board, allTraps), allTraps };
    hopelessnessBoards.set(level, prepared);
  }
  const occupied = new Uint8Array(prepared.board.size);
  for (const cell of boulders) occupied[cell]++;
  const left = pushesLeftAtLeast(prepared.board, boulders, openTraps, prepared.distances, occupied, true);
  return left >= UNREACHABLE;
}
