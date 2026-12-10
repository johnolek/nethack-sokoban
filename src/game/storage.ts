import type { Direction } from "./engine";
import type { RunFloor } from "./deal";

/** One undoable action: a single step, or every step of a tap-to-travel walk */
export type Action = Direction[];

export interface SavedAttempt {
  actions: Action[];
  undos: number;
  /** Missing from attempts saved before hints existed */
  hints?: number;
}

export type Drawing = "ascii" | "tiles";

/** NetHack 5.0's roles, in the order their tiles appear */
export const ROLES = [
  "archeologist",
  "barbarian",
  "caveDweller",
  "healer",
  "knight",
  "monk",
  "cleric",
  "ranger",
  "rogue",
  "samurai",
  "tourist",
  "valkyrie",
  "wizard",
] as const;

export type Role = (typeof ROLES)[number];

export type Sex = "male" | "female";

const ATTEMPT_KEY_PREFIX = "sokoban.attempt.";
const DRAWING_KEY = "sokoban.drawing";
const RUN_KEY = "sokoban.run";
const ROLE_KEY = "sokoban.role";
const ZOOM_KEY = "sokoban.zoom";
const LETTERS_KEY = "sokoban.letters";
const LAST_PUSH_KEY = "sokoban.lastPush";
const SWIPE_TRAIL_KEY = "sokoban.swipeTrail";
const SEX_KEY = "sokoban.sex";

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

/** Off unless chosen, so a phone shows the whole level for planning */
export function loadZoom(): boolean {
  return localStorage.getItem(ZOOM_KEY) === "on";
}

export function saveZoom(zoom: boolean): void {
  localStorage.setItem(ZOOM_KEY, zoom ? "on" : "off");
}

/** On unless turned off, since the wiki's notes name boulders by letter */
export function loadLetters(): boolean {
  return localStorage.getItem(LETTERS_KEY) !== "off";
}

export function saveLetters(letters: boolean): void {
  localStorage.setItem(LETTERS_KEY, letters ? "on" : "off");
}

/** On unless turned off, as chess boards show the last move */
export function loadLastPush(): boolean {
  return localStorage.getItem(LAST_PUSH_KEY) !== "off";
}

export function saveLastPush(lastPush: boolean): void {
  localStorage.setItem(LAST_PUSH_KEY, lastPush ? "on" : "off");
}

/** On unless turned off, so a first swipe shows it was seen */
export function loadSwipeTrail(): boolean {
  return localStorage.getItem(SWIPE_TRAIL_KEY) !== "off";
}

export function saveSwipeTrail(swipeTrail: boolean): void {
  localStorage.setItem(SWIPE_TRAIL_KEY, swipeTrail ? "on" : "off");
}

export function loadRole(): Role {
  const saved = localStorage.getItem(ROLE_KEY);
  return ROLES.find((role) => role === saved) ?? "tourist";
}

export function saveRole(role: Role): void {
  localStorage.setItem(ROLE_KEY, role);
}

export function loadSex(): Sex {
  return localStorage.getItem(SEX_KEY) === "female" ? "female" : "male";
}

export function saveSex(sex: Sex): void {
  localStorage.setItem(SEX_KEY, sex);
}

export function loadRun(): SavedRun | null {
  return loadJson<SavedRun>(RUN_KEY);
}

export function saveRun(run: SavedRun): void {
  localStorage.setItem(RUN_KEY, JSON.stringify(run));
}
