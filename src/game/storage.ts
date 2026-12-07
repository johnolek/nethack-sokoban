import type { Direction } from "./engine";
import type { RunFloor } from "./deal";

/** One undoable action: a single step, or every step of a tap-to-travel walk */
export type Action = Direction[];

export interface SavedAttempt {
  actions: Action[];
  undos: number;
}

export type Drawing = "ascii" | "tiles";

const ATTEMPT_KEY_PREFIX = "sokoban.attempt.";
const DRAWING_KEY = "sokoban.drawing";
const RUN_KEY = "sokoban.run";

function attemptKey(levelId: string): string {
  return `${ATTEMPT_KEY_PREFIX}${levelId}`;
}

export interface FloorResult {
  moves: number;
  pushes: number;
}

export interface SavedRun {
  floors: RunFloor[];
  floorIndex: number;
  /** The current floor's play so far */
  actions: Action[];
  results: FloorResult[];
  startedAt: number;
  finishedAt: number | null;
}

function loadJson<T>(key: string): T | null {
  const text = localStorage.getItem(key);
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function loadAttempt(levelId: string): SavedAttempt | null {
  return loadJson<SavedAttempt>(attemptKey(levelId));
}

export function saveAttempt(levelId: string, attempt: SavedAttempt): void {
  localStorage.setItem(attemptKey(levelId), JSON.stringify(attempt));
}

export function loadDrawing(): Drawing {
  return localStorage.getItem(DRAWING_KEY) === "ascii" ? "ascii" : "tiles";
}

export function saveDrawing(drawing: Drawing): void {
  localStorage.setItem(DRAWING_KEY, drawing);
}

export function loadRun(): SavedRun | null {
  return loadJson<SavedRun>(RUN_KEY);
}

export function saveRun(run: SavedRun): void {
  localStorage.setItem(RUN_KEY, JSON.stringify(run));
}
