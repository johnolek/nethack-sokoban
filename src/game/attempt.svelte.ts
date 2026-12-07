import {
  DIRECTION_STEPS,
  initialState,
  isSolved,
  rollFrames,
  step,
  travelPath,
  type Direction,
  type GameState,
  type StepEvent,
} from "./engine";
import { cellIndex, cellX, cellY, type Level } from "./level";
import type { Action, SavedAttempt } from "./storage";

export type AttemptEvent = StepEvent | { type: "unreachable" };

/** One play of a level. It keeps every state since the start for undo. */
export class Attempt {
  readonly level: Level;
  states: GameState[] = $state.raw([]);
  actions: Action[] = $state.raw([]);
  undos = $state(0);
  hints = $state(0);
  lastEvent: AttemptEvent | null = $state.raw(null);
  /** Boards to animate through before showing the current one: a walk, or a boulder rolling */
  frames: GameState[] | null = $state.raw(null);
  current: GameState = $derived(this.states[this.states.length - 1]);
  solved = $derived(isSolved(this.current));
  canUndo = $derived(this.states.length > 1);

  constructor(level: Level, saved: SavedAttempt | null = null) {
    this.level = level;
    this.states = [initialState(level)];
    if (saved) this.replay(saved.actions, saved.undos);
    this.hints = saved?.hints ?? 0;
  }

  snapshot(): SavedAttempt {
    return { actions: this.actions, undos: this.undos, hints: this.hints };
  }

  /** Steps the hero along an unflipped direction */
  move(direction: Direction): void {
    const before = this.current;
    this.perform([direction]);
    this.frames = this.rollingFrames(before, direction);
  }

  /** Walks to `target` without pushing. Undo takes back the whole walk. */
  travel(target: number): void {
    const path = travelPath(this.level, this.current, target);
    if (path === null) {
      this.lastEvent = { type: "unreachable" };
      return;
    }
    if (path.length === 0) return;
    const before = this.current;
    this.perform(path);
    this.frames = this.walkFrames(before, path);
  }

  undo(): void {
    if (!this.canUndo) return;
    this.states = this.states.slice(0, -1);
    this.actions = this.actions.slice(0, -1);
    this.undos += 1;
    this.lastEvent = null;
    this.frames = null;
  }

  /** Goes back to the board after `stateCount - 1` actions in one step, counted as one undo */
  undoTo(stateCount: number): void {
    if (stateCount < 1 || stateCount >= this.states.length) return;
    this.states = this.states.slice(0, stateCount);
    this.actions = this.actions.slice(0, stateCount - 1);
    this.undos += 1;
    this.lastEvent = null;
    this.frames = null;
  }

  restart(): void {
    this.states = [initialState(this.level)];
    this.actions = [];
    this.undos = 0;
    this.hints = 0;
    this.lastEvent = null;
    this.frames = null;
  }

  private perform(action: Action): void {
    const before = this.current;
    const after = this.play(before, action);
    if (after === before) return;
    this.states = [...this.states, after];
    this.actions = [...this.actions, action];
  }

  /** Plays every step of `action` and keeps the last step's event */
  private play(state: GameState, action: Action): GameState {
    let next = state;
    for (const direction of action) {
      const result = step(this.level, next, direction);
      next = result.state;
      this.lastEvent = result.event;
    }
    return next;
  }

  /** The board before each step of a walk */
  private walkFrames(start: GameState, path: Action): GameState[] {
    const frames = [start];
    for (const direction of path.slice(0, -1)) {
      frames.push(step(this.level, frames[frames.length - 1], direction).state);
    }
    return frames;
  }

  private rollingFrames(before: GameState, direction: Direction): GameState[] | null {
    const event = this.lastEvent;
    if (event?.type !== "pushed" || event.rollPath.length === 0) return null;
    const move = DIRECTION_STEPS[direction];
    const heroX = cellX(this.level, before.player);
    const heroY = cellY(this.level, before.player);
    const boulderStart = cellIndex(this.level, heroX + move.dx, heroY + move.dy);
    return rollFrames(before, this.current, boulderStart, event.rollPath);
  }

  private replay(actions: Action[], undos: number): void {
    const states = [this.current];
    for (const action of actions) {
      const state = this.play(states[states.length - 1], action);
      if (state !== states[states.length - 1]) states.push(state);
    }
    this.states = states;
    this.actions = actions.slice(0, states.length - 1);
    this.undos = undos;
    this.lastEvent = null;
  }
}
