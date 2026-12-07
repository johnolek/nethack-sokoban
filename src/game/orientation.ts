import { directionFor, DIRECTION_STEPS, type Direction } from "./engine";
import { findLevel, LEVELS, type Level } from "./level";

/** NetHack 3.7+ may mirror a Sokoban level when it creates it */
export interface Flip {
  horizontal: boolean;
  vertical: boolean;
}

export const NO_FLIP: Flip = { horizontal: false, vertical: false };

/** One function maps both ways because a mirror is its own inverse */
export function flipX(level: Level, flip: Flip, x: number): number {
  return flip.horizontal ? level.rows[0].length - 1 - x : x;
}

export function flipY(level: Level, flip: Flip, y: number): number {
  return flip.vertical ? level.rows.length - 1 - y : y;
}

/** The unflipped direction for a direction the player sees on screen */
export function levelDirection(flip: Flip, screenDirection: Direction): Direction {
  const step = DIRECTION_STEPS[screenDirection];
  const dx = flip.horizontal ? -step.dx : step.dx;
  const dy = flip.vertical ? -step.dy : step.dy;
  return directionFor(dx, dy)!;
}

export interface Route {
  level: Level;
  flip: Flip;
}

/** Reads `#2a`, `#2a-h`, `#2a-v` or `#2a-hv` */
export function parseRoute(hash: string): Route {
  const match = hash.replace(/^#/, "").match(/^([1-4][ab])(?:-([hv]+))?$/i);
  const level = match ? findLevel(match[1].toLowerCase()) : undefined;
  if (!match || !level) return { level: LEVELS[0], flip: NO_FLIP };
  const flips = (match[2] ?? "").toLowerCase();
  return { level, flip: { horizontal: flips.includes("h"), vertical: flips.includes("v") } };
}

export function routeHash(route: Route): string {
  const flips = `${route.flip.horizontal ? "h" : ""}${route.flip.vertical ? "v" : ""}`;
  return flips ? `#${route.level.id}-${flips}` : `#${route.level.id}`;
}
