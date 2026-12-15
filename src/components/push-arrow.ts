import type { Point } from "../game/swipe";

// Each side of a square's center line, as a share of the square
const LANE_SHARE = 0.18;
const HEAD_SHARE = 0.5;
const HEAD_HALF_WIDTH_SHARE = 0.6;

export interface PushArrow {
  line: Point[];
  head: Point[];
}

/**
 * An arrow from the boulder's edge through the centers of the squares it moves through.
 * A trip back along a row or column it already crossed runs beside the first trip.
 */
export function pushArrow(centers: Point[], cellWidth: number, cellHeight: number): PushArrow | null {
  if (centers.length < 2) return null;
  const corners = turningPoints(centers);
  const directions = corners.slice(1).map((corner, index) => unitStep(corners[index], corner));
  const lanes = laneOffsets(directions, cellWidth, cellHeight);
  const start = shift(corners[0], lanes[0]);
  const line = [offset(start, directions[0], directions[0].x !== 0 ? cellWidth / 2 : cellHeight / 2)];
  for (let index = 1; index < directions.length; index++) {
    const corner = corners[index];
    if (isReversal(directions[index - 1], directions[index])) {
      line.push(shift(corner, lanes[index - 1]), shift(corner, lanes[index]));
    } else {
      line.push(shift(shift(corner, lanes[index - 1]), lanes[index]));
    }
  }
  const last = directions.length - 1;
  const towardTip = directions[last];
  const tipSquare = shift(corners[corners.length - 1], lanes[last]);
  const headLength = Math.min(cellWidth, cellHeight) * HEAD_SHARE;
  const tip = offset(tipSquare, towardTip, headLength / 2);
  const base = offset(tipSquare, towardTip, -headLength / 2);
  line.push(base);
  const across = { x: -towardTip.y, y: towardTip.x };
  const halfWidth = headLength * HEAD_HALF_WIDTH_SHARE;
  return { line, head: [tip, offset(base, across, halfWidth), offset(base, across, -halfWidth)] };
}

/** The first and last points, and each point where the direction changes */
function turningPoints(centers: Point[]): Point[] {
  const corners = [centers[0]];
  for (let index = 1; index < centers.length - 1; index++) {
    const before = unitStep(centers[index - 1], centers[index]);
    const after = unitStep(centers[index], centers[index + 1]);
    if (before.x !== after.x || before.y !== after.y) corners.push(centers[index]);
  }
  corners.push(centers[centers.length - 1]);
  return corners;
}

/** Moves each leg off the center line on an axis the path travels both ways along */
function laneOffsets(directions: Point[], cellWidth: number, cellHeight: number): Point[] {
  const sides: number[] = [];
  const lastSign = { x: 0, y: 0 };
  const side = { x: -1, y: -1 };
  const reverses = { x: false, y: false };
  for (const direction of directions) {
    const axis = direction.x !== 0 ? "x" : "y";
    const sign = direction[axis];
    if (lastSign[axis] === -sign) {
      side[axis] = -side[axis];
      reverses[axis] = true;
    }
    lastSign[axis] = sign;
    sides.push(side[axis]);
  }
  return directions.map((direction, index) => {
    if (direction.x !== 0) return { x: 0, y: reverses.x ? sides[index] * cellHeight * LANE_SHARE : 0 };
    return { x: reverses.y ? sides[index] * cellWidth * LANE_SHARE : 0, y: 0 };
  });
}

function isReversal(before: Point, after: Point): boolean {
  return before.x === -after.x && before.y === -after.y;
}

function unitStep(from: Point, to: Point): Point {
  return { x: Math.sign(to.x - from.x), y: Math.sign(to.y - from.y) };
}

function shift(point: Point, by: Point): Point {
  return { x: point.x + by.x, y: point.y + by.y };
}

function offset(point: Point, direction: Point, distance: number): Point {
  return { x: point.x + direction.x * distance, y: point.y + direction.y * distance };
}
