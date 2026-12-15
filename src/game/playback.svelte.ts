import { Tween } from "svelte/motion";
import { DIRECTION_STEPS, initialState, rollFrames, step, type GameState } from "./engine";
import { cellIndex, cellX, cellY, type Level } from "./level";
import { lettersAfterPush, topLetters, type BoulderLetters } from "./letters";
import type { SolutionStep } from "./solution";

export const PLAYBACK_SPEEDS = [0.5, 1, 2, 4];
const FRAME_MS = 45;
const PUSH_MS = 200;

/** Plays a solution one push at a time: the walk to the boulder, then the push */
export class SolutionPlayback {
  /** The board after each number of pushes, from none to all */
  readonly states: GameState[];
  /** The boards to animate for each push: the walk to the boulder, then any roll */
  readonly frames: GameState[][];
  /** Each board's boulder letters, from none to all pushes */
  readonly letters: Map<number, string>[];
  /** The letter of the boulder each push moves */
  readonly movedLetters: (string | null)[];
  /** How many of each push's frames come before its boulder moves */
  private readonly walkFrameCounts: number[];
  pushesShown = $state(0);
  playing = $state(false);
  speed = $state(1);
  animating = $state(false);
  // Counts the current push's frames, then one more to hold on the result
  private readonly progress = new Tween(0);
  // Bumped when a step ends or is cut short. An older step's animation then stops.
  private generation = 0;
  // Each Play starts a new session. A loop from an earlier session stops.
  private playSession = 0;

  constructor(level: Level, steps: SolutionStep[], startLetters: BoulderLetters) {
    const states = [initialState(level)];
    const frames: GameState[][] = [];
    let letters = startLetters;
    const shownLetters = [topLetters(letters)];
    const movedLetters: (string | null)[] = [];
    const walkFrameCounts: number[] = [];
    for (const solutionStep of steps) {
      const pushFrames = [states[states.length - 1]];
      for (const direction of solutionStep.walk) {
        pushFrames.push(step(level, pushFrames[pushFrames.length - 1], direction).state);
      }
      walkFrameCounts.push(pushFrames.length);
      const standing = pushFrames[pushFrames.length - 1];
      const result = step(level, standing, solutionStep.push);
      const move = DIRECTION_STEPS[solutionStep.push];
      const boulderStart = cellIndex(level, cellX(level, standing.player) + move.dx, cellY(level, standing.player) + move.dy);
      if (result.event.type === "pushed" && result.event.rollPath.length > 0) {
        pushFrames.push(...rollFrames(standing, result.state, boulderStart, result.event.rollPath));
      }
      movedLetters.push(topLetters(letters).get(boulderStart) ?? null);
      letters = lettersAfterPush(letters, standing, result.state, boulderStart);
      shownLetters.push(topLetters(letters));
      frames.push(pushFrames);
      states.push(result.state);
    }
    this.states = states;
    this.frames = frames;
    this.letters = shownLetters;
    this.movedLetters = movedLetters;
    this.walkFrameCounts = walkFrameCounts;
  }

  get pushCount(): number {
    return this.frames.length;
  }

  get atEnd(): boolean {
    return this.pushesShown >= this.pushCount;
  }

  /** Pushes whose boulder has moved on the board as drawn, mid-animation included */
  get pushesMoved(): number {
    if (!this.animating) return this.pushesShown;
    const frame = Math.floor(this.progress.current);
    if (frame < this.walkFrameCounts[this.pushesShown]) return this.pushesShown;
    return this.pushesShown + 1;
  }

  /** Squares the next push's boulder moves through, until a push moves a different boulder */
  get nextPath(): number[] {
    if (this.pushesMoved >= this.pushCount) return [];
    const firstPush = this.pushesMoved + 1;
    const path = [this.states[firstPush].lastPushFrom!];
    for (let push = firstPush; push <= this.moveEnd(firstPush); push++) path.push(this.states[push].lastPushTo!);
    return path;
  }

  /** Whether the next push's boulder ends up in a hole or pit */
  get nextFillsTrap(): boolean {
    if (this.pushesMoved >= this.pushCount) return false;
    const end = this.states[this.moveEnd(this.pushesMoved + 1)];
    return !end.boulders.has(end.lastPushTo!);
  }

  /** The last push before one that moves a different boulder */
  private moveEnd(push: number): number {
    let last = push;
    while (last < this.pushCount && this.movesSameBoulder(last, last + 1)) last++;
    return last;
  }

  /** The first push after one that moves a different boulder */
  private moveStart(push: number): number {
    let first = push;
    while (first > 1 && this.movesSameBoulder(first - 1, first)) first--;
    return first;
  }

  private movesSameBoulder(push: number, nextPush: number): boolean {
    return this.states[nextPush].lastPushFrom === this.states[push].lastPushTo;
  }

  /** The board as drawn, partway through the current push's frames */
  get shownState(): GameState {
    const before = this.states[this.pushesShown];
    if (!this.animating) return before;
    const pushFrames = this.frames[this.pushesShown];
    const frame = Math.floor(this.progress.current);
    if (frame < pushFrames.length) return pushFrames[frame];
    return this.states[this.pushesShown + 1];
  }

  /** Letters for the board as drawn; mid-roll, the moving boulder keeps its letter */
  get shownLetters(): Map<number, string> {
    const before = this.letters[this.pushesShown];
    if (!this.animating) return before;
    const shown = this.shownState;
    if (shown === this.states[this.pushesShown + 1]) return this.letters[this.pushesShown + 1];
    const moved = this.movedLetters[this.pushesShown];
    const result = new Map<number, string>();
    for (const [cell] of shown.boulders) {
      const letter = before.get(cell) ?? moved;
      if (letter) result.set(cell, letter);
    }
    return result;
  }

  /** Plays the pushes that move the next boulder. Mid-move, finishes that move at once first. */
  async forwardMove(): Promise<void> {
    if (this.animating) this.skipTo(this.moveEnd(this.pushesShown + 1));
    if (this.atEnd) return;
    await this.play(this.moveEnd(this.pushesShown + 1));
  }

  /** Goes back to before the pushes that moved the last boulder, or the one moving now */
  backMove(): void {
    this.pause();
    const lastPush = this.animating ? this.pushesShown + 1 : this.pushesShown;
    if (lastPush === 0) return;
    this.skipTo(this.moveStart(lastPush) - 1);
  }

  private async forward(): Promise<void> {
    if (this.animating) this.finishStep();
    if (this.atEnd) return;
    const generation = ++this.generation;
    const frameCount = this.frames[this.pushesShown].length;
    this.animating = true;
    await this.progress.set(0, { duration: 0 });
    await this.progress.set(frameCount, { duration: (frameCount * FRAME_MS) / this.speed });
    if (generation !== this.generation) return;
    await this.progress.set(frameCount + 1, { duration: PUSH_MS / this.speed });
    if (generation !== this.generation) return;
    this.finishStep();
  }

  async play(lastPush = this.pushCount): Promise<void> {
    if (this.atEnd) this.pushesShown = 0;
    const session = ++this.playSession;
    this.playing = true;
    while (this.playing && session === this.playSession && this.pushesShown < lastPush) {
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

  private skipTo(pushesShown: number): void {
    this.generation++;
    this.animating = false;
    this.pushesShown = pushesShown;
  }
}
