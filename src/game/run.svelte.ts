import { Attempt } from "./attempt.svelte";
import { dealFloors, type RunFloor } from "./deal";
import type { Direction } from "./engine";
import { cellX, cellY, findLevel, terrainAt, type Level } from "./level";
import type { Flip } from "./orientation";
import type { FloorResult, SavedRun } from "./storage";

/** A practice game: four random floors climbed in order, with no undo */
export class Run {
  readonly floors: RunFloor[];
  readonly startedAt: number;
  floorIndex = $state(0);
  results: FloorResult[] = $state.raw([]);
  finishedAt: number | null = $state(null);
  attempt: Attempt;

  constructor(saved: SavedRun) {
    this.floors = saved.floors;
    this.startedAt = saved.startedAt;
    this.floorIndex = saved.floorIndex;
    this.results = saved.results;
    this.finishedAt = saved.finishedAt;
    this.attempt = $state.raw(new Attempt(floorLevel(saved.floors[saved.floorIndex]), { actions: saved.actions, undos: 0 }));
  }

  get level(): Level {
    return floorLevel(this.floors[this.floorIndex]);
  }

  get flip(): Flip {
    return this.floors[this.floorIndex].flip;
  }

  get finished(): boolean {
    return this.finishedAt !== null;
  }

  get onTopFloor(): boolean {
    return this.floorIndex === this.floors.length - 1;
  }

  static deal(startedAt: number): Run {
    return new Run({ floors: dealFloors(), floorIndex: 0, actions: [], results: [], startedAt, finishedAt: null });
  }

  snapshot(): SavedRun {
    return {
      floors: this.floors,
      floorIndex: this.floorIndex,
      actions: this.attempt.actions,
      results: this.results,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
    };
  }

  /** Every move so far, on finished floors and this one */
  totalMoves(): number {
    const finishedMoves = this.results.reduce((sum, result) => sum + result.moves, 0);
    return this.finished ? finishedMoves : finishedMoves + this.attempt.current.moves;
  }

  totalPushes(): number {
    const finishedPushes = this.results.reduce((sum, result) => sum + result.pushes, 0);
    return this.finished ? finishedPushes : finishedPushes + this.attempt.current.pushes;
  }

  move(direction: Direction, now: number): void {
    if (this.finished) return;
    this.attempt.move(direction);
    this.finishOnLastFill(now);
  }

  travel(target: number, now: number): void {
    if (this.finished) return;
    this.attempt.travel(target);
    this.finishOnLastFill(now);
  }

  /** The hero stands on the up stairs of a floor below the top */
  get canClimb(): boolean {
    if (this.onTopFloor || this.finished) return false;
    const hero = this.attempt.current.player;
    return terrainAt(this.level, cellX(this.level, hero), cellY(this.level, hero)) === "<";
  }

  climb(): void {
    if (!this.canClimb) return;
    this.results = [...this.results, this.floorResult()];
    this.floorIndex += 1;
    this.attempt = new Attempt(floorLevel(this.floors[this.floorIndex]));
  }

  /** The run ends when the top floor's last hole is filled */
  private finishOnLastFill(now: number): void {
    if (!this.onTopFloor || !this.attempt.solved) return;
    this.results = [...this.results, this.floorResult()];
    this.finishedAt = now;
  }

  private floorResult(): FloorResult {
    return { moves: this.attempt.current.moves, pushes: this.attempt.current.pushes };
  }
}

function floorLevel(floor: RunFloor): Level {
  return findLevel(floor.levelId)!;
}
