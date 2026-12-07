import type { Direction } from "./engine";

/** One undoable action: a single step, or every step of a tap-to-travel walk */
export type Action = Direction[];

export interface SavedAttempt {
  actions: Action[];
  undos: number;
}

export type Drawing = "ascii" | "tiles";

const ATTEMPT_KEY_PREFIX = "sokoban.attempt.";
const DRAWING_KEY = "sokoban.drawing";

function attemptKey(levelId: string): string {
  return `${ATTEMPT_KEY_PREFIX}${levelId}`;
}

export function loadAttempt(levelId: string): SavedAttempt | null {
  const text = localStorage.getItem(attemptKey(levelId));
  if (!text) return null;
  try {
    return JSON.parse(text) as SavedAttempt;
  } catch {
    return null;
  }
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
