import { directionFor, type Direction } from "./engine";

export interface Point {
  x: number;
  y: number;
}

/** What a finger's drag asks for: a step in a screen direction, or a counterclockwise circle */
export type Swipe = Direction | "circle";

// Longer than a tap's wobble, shorter than a deliberate flick
export const SWIPE_MIN_PX = 24;

// Eight equal slices of the circle: an axis counts once it is longer than tan(22.5°) of the other
const AXIS_COUNTS_RATIO = Math.tan(Math.PI / 8);

// A smaller loop is a finger's wobble
const CIRCLE_MIN_RADIUS_PX = 20;
// 1 is a perfect circle. A swipe out and back along one line is 0.
const CIRCLE_MIN_ROUNDNESS = 0.7;
// How far from its start the finger may end, as a share of the distance it drew
const CIRCLE_MAX_GAP_SHARE = 0.25;

/** What lifting the finger would ask for after it dragged along `path`, or null for nothing */
export function swipeAlong(path: Point[]): Swipe | null {
  if (isCounterclockwiseCircle(path)) return "circle";
  const start = path[0];
  const end = path[path.length - 1];
  return swipeDirection(end.x - start.x, end.y - start.y);
}

/** The screen direction a finger has dragged, or null until it has gone far enough to be a swipe */
export function swipeDirection(dx: number, dy: number): Direction | null {
  if (Math.hypot(dx, dy) < SWIPE_MIN_PX) return null;
  const stepX = Math.abs(dx) > AXIS_COUNTS_RATIO * Math.abs(dy) ? Math.sign(dx) : 0;
  const stepY = Math.abs(dy) > AXIS_COUNTS_RATIO * Math.abs(dx) ? Math.sign(dy) : 0;
  return directionFor(stepX, stepY) ?? null;
}

function isCounterclockwiseCircle(path: Point[]): boolean {
  const area = enclosedArea(path);
  // Screen y grows downward, so a counterclockwise loop encloses a negative area
  if (area > -Math.PI * CIRCLE_MIN_RADIUS_PX ** 2) return false;
  const drawn = drawnLength(path);
  const gap = distance(path[0], path[path.length - 1]);
  if (gap > CIRCLE_MAX_GAP_SHARE * drawn) return false;
  const roundness = (4 * Math.PI * -area) / (drawn + gap) ** 2;
  return roundness >= CIRCLE_MIN_ROUNDNESS;
}

/** The shoelace area inside the path once a straight line closes it back to its start */
function enclosedArea(path: Point[]): number {
  let doubled = 0;
  for (let index = 0; index < path.length; index++) {
    const from = path[index];
    const to = path[(index + 1) % path.length];
    doubled += from.x * to.y - to.x * from.y;
  }
  return doubled / 2;
}

function drawnLength(path: Point[]): number {
  let length = 0;
  for (let index = 1; index < path.length; index++) {
    length += distance(path[index - 1], path[index]);
  }
  return length;
}

function distance(from: Point, to: Point): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}
