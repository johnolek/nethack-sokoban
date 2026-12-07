import { Tween } from "svelte/motion";
import { initialState, step, type GameState } from "./engine";
import type { Level } from "./level";
import { solutionSteps, type WikiSolution } from "./solution";

export const PLAYBACK_SPEEDS = [0.5, 1, 2, 4];
const SQUARE_MS = 45;
const PUSH_MS = 200;

/** Plays a solution one push at a time: the walk to the boulder, then the push */
export class SolutionPlayback {
  readonly solution: WikiSolution;
  /** The board after each number of pushes, from none to all */
  readonly states: GameState[];
  /** The squares the hero crosses before each push, starting where the hero stands */
  readonly walks: number[][];
  pushesShown = $state(0);
  playing = $state(false);
  speed = $state(1);
  animating = $state(false);
  // Counts squares walked, then one more for the push
  private readonly progress = new Tween(0);
  // Bumped when a step ends or is cut short. An older step's animation then stops.
  private generation = 0;
  // Each Play starts a new session. A loop from an earlier session stops.
  private playSession = 0;

  constructor(level: Level, solution: WikiSolution) {
    this.solution = solution;
    const states = [initialState(level)];
    const walks: number[][] = [];
    for (const solutionStep of solutionSteps(level, solution)) {
      let state = states[states.length - 1];
      const squares = [state.player];
      for (const direction of solutionStep.walk) {
        state = step(level, state, direction).state;
        squares.push(state.player);
      }
      walks.push(squares);
      states.push(step(level, state, solutionStep.push).state);
    }
    this.states = states;
    this.walks = walks;
  }

  get pushCount(): number {
    return this.walks.length;
  }

  get atEnd(): boolean {
    return this.pushesShown >= this.pushCount;
  }

  /** The board as drawn, with the hero partway along the current walk */
  get shownState(): GameState {
    const before = this.states[this.pushesShown];
    if (!this.animating) return before;
    const walk = this.walks[this.pushesShown];
    const square = Math.floor(this.progress.current);
    if (square < walk.length) return { ...before, player: walk[square] };
    return this.states[this.pushesShown + 1];
  }

  async forward(): Promise<void> {
    if (this.animating) this.finishStep();
    if (this.atEnd) return;
    const generation = ++this.generation;
    const walk = this.walks[this.pushesShown];
    this.animating = true;
    await this.progress.set(0, { duration: 0 });
    await this.progress.set(walk.length, { duration: (walk.length * SQUARE_MS) / this.speed });
    if (generation !== this.generation) return;
    await this.progress.set(walk.length + 1, { duration: PUSH_MS / this.speed });
    if (generation !== this.generation) return;
    this.finishStep();
  }

  back(): void {
    this.pause();
    if (this.animating) {
      this.cancelStep();
      return;
    }
    this.pushesShown = Math.max(0, this.pushesShown - 1);
  }

  async play(): Promise<void> {
    if (this.atEnd) this.pushesShown = 0;
    const session = ++this.playSession;
    this.playing = true;
    while (this.playing && session === this.playSession && !this.atEnd) {
      await this.forward();
    }
    if (session === this.playSession) this.playing = false;
  }

  pause(): void {
    this.playing = false;
  }

  private finishStep(): void {
    this.generation++;
    this.animating = false;
    this.pushesShown += 1;
  }

  private cancelStep(): void {
    this.generation++;
    this.animating = false;
  }
}
