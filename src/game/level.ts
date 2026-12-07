import levelData from "./levels.json" with { type: "json" };

export type TrapKind = "pit" | "hole" | "rolling";

export interface Trap {
  kind: TrapKind;
  x: number;
  y: number;
}

/** One Sokoban level as written in NetHack's dat/soko*.lua, unflipped. */
export interface Level {
  id: string;
  floor: number;
  file: string;
  /** Terrain only: `-` `|` walls, ` ` stone, `.` floor, `+` door, `<` up stairs, `>` arrival */
  rows: string[];
  start: [number, number];
  boulders: [number, number][];
  traps: Trap[];
}

export const LEVELS = levelData as Level[];

export function findLevel(id: string): Level | undefined {
  return LEVELS.find((level) => level.id === id);
}

export function levelWidth(level: Level): number {
  return level.rows[0].length;
}

export function levelHeight(level: Level): number {
  return level.rows.length;
}

export function cellIndex(level: Level, x: number, y: number): number {
  return y * levelWidth(level) + x;
}

export function cellX(level: Level, cell: number): number {
  return cell % levelWidth(level);
}

export function cellY(level: Level, cell: number): number {
  return Math.floor(cell / levelWidth(level));
}

export function insideLevel(level: Level, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < levelWidth(level) && y < levelHeight(level);
}

/** The terrain symbol, with everything outside the map counted as stone */
export function terrainAt(level: Level, x: number, y: number): string {
  if (!insideLevel(level, x, y)) return " ";
  return level.rows[y][x];
}

/** NetHack's IS_STWALL */
export function isStoneOrWall(symbol: string): boolean {
  return symbol === "-" || symbol === "|" || symbol === " ";
}

export function isDoor(symbol: string): boolean {
  return symbol === "+";
}

/** Holes and pits that still need a boulder */
export function countOpenTraps(traps: ReadonlyMap<number, TrapKind>): number {
  let count = 0;
  for (const kind of traps.values()) {
    if (kind !== "rolling") count++;
  }
  return count;
}
