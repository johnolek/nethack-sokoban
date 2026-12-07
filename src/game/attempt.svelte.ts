import {
  initialState,
  isSolved,
  step,
  travelPath,
  type Direction,
  type GameState,
  type StepEvent,
} from "./engine";
import type { Level } from "./level";
import { loadAttempt, saveAttempt, type Action } from "./storage";

export type AttemptEvent = StepEvent | { type: "unreachable" };

/** One play of a level. It keeps every state since the start for undo. */
export class Attempt {
  readonly level: Level;
  states: GameState[] = $state.raw([]);
  actions: Action[] = $state.raw([]);
  undos = $state(0);
  lastEvent: AttemptEvent | null = $state.raw(null);
  /** The squares the hero crossed on the last tap-to-travel walk, start included */
  walk: number[] | null = $state.raw(null);
  current: GameState = $derived(this.states[this.states.length - 1]);
  solved = $derived(isSolved(this.current));
  canUndo = $derived(this.states.length > 1);

  constructor(level: Level) {
    this.level = level;
    this.states = [initialState(level)];
    const saved = loadAttempt(level.id);
    if (saved) this.replay(saved.actions, saved.undos);
  }

  /** Steps the hero along an unflipped direction */
  move(direction: Direction): void {
    this.walk = null;
    this.perform([direction]);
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
    this.walk = this.walkedSquares(before, path);
  }

  undo(): void {
    if (!this.canUndo) return;
    this.states = this.states.slice(0, -1);
    this.actions = this.actions.slice(0, -1);
    this.undos += 1;
    this.lastEvent = null;
    this.walk = null;
    this.save();
  }

  restart(): void {
    this.states = [initialState(this.level)];
    this.actions = [];
    this.undos = 0;
    this.lastEvent = null;
    this.walk = null;
    this.save();
  }

  private perform(action: Action): void {
    const before = this.current;
    const after = this.play(before, action);
    if (after === before) return;
    this.states = [...this.states, after];
    this.actions = [...this.actions, action];
    this.save();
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

  private walkedSquares(start: GameState, path: Action): number[] {
    const squares = [start.player];
    let state = start;
    for (const direction of path) {
      state = step(this.level, state, direction).state;
      squares.push(state.player);
    }
    return squares;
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

  private save(): void {
    saveAttempt(this.level.id, { actions: this.actions, undos: this.undos });
  }
}
