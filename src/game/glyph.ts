import { hasBoulder, type GameState } from "./engine";
import { cellIndex, isStoneOrWall, terrainAt, type Level } from "./level";

export type Glyph =
  | "stone"
  | "verticalWall"
  | "horizontalWall"
  | "floor"
  | "verticalDoor"
  | "horizontalDoor"
  | "verticalOpenDoor"
  | "horizontalOpenDoor"
  | "upStairs"
  | "downStairs"
  | "pit"
  | "hole"
  | "rollingBoulderTrap"
  | "boulder"
  | "hero";

/** What lies on the floor of a square, ignoring the hero and boulders */
export function groundGlyph(level: Level, state: GameState, x: number, y: number): Glyph {
  const cell = cellIndex(level, x, y);
  const trap = state.traps.get(cell);
  if (trap === "pit") return "pit";
  if (trap === "hole") return "hole";
  if (trap === "rolling") return "rollingBoulderTrap";
  const symbol = terrainAt(level, x, y);
  if (symbol === "|") return "verticalWall";
  if (symbol === "-") return "horizontalWall";
  if (symbol === "<") return "upStairs";
  if (symbol === ">") return "downStairs";
  if (symbol === "+") return doorGlyph(level, state, x, y);
  if (symbol === ".") return "floor";
  return "stone";
}

/** The hero or a boulder on the square, if any */
export function objectGlyph(level: Level, state: GameState, x: number, y: number): Glyph | null {
  const cell = cellIndex(level, x, y);
  if (state.player === cell) return "hero";
  if (hasBoulder(state, cell)) return "boulder";
  return null;
}

function doorGlyph(level: Level, state: GameState, x: number, y: number): Glyph {
  const cell = cellIndex(level, x, y);
  if (state.brokenDoors.has(cell)) return "floor";
  const open = state.openDoors.has(cell);
  // A door set in a vertical wall has wall above and below it
  if (isStoneOrWall(terrainAt(level, x, y - 1))) return open ? "verticalOpenDoor" : "verticalDoor";
  return open ? "horizontalOpenDoor" : "horizontalDoor";
}
