import type { Glyph } from "./glyph";
import { ROLES, type Role, type Sex } from "./storage";

// The order of the squares in painted-tiles.png. Each role's male and female tiles come after these.
const TERRAIN_TILES: Glyph[] = [
  "floor",
  "verticalWall",
  "horizontalWall",
  "verticalDoor",
  "horizontalDoor",
  "upStairs",
  "downStairs",
  "boulder",
  "rollingBoulderTrap",
  "pit",
  "hole",
  "verticalOpenDoor",
  "horizontalOpenDoor",
];

export const TILE_COUNT = TERRAIN_TILES.length + ROLES.length * 2;

export function heroTile(role: Role, sex: Sex): number {
  return TERRAIN_TILES.length + ROLES.indexOf(role) * 2 + (sex === "female" ? 1 : 0);
}

export function glyphTile(glyph: Glyph, role: Role, sex: Sex): number {
  return glyph === "hero" ? heroTile(role, sex) : TERRAIN_TILES.indexOf(glyph);
}

/** The CSS background-position that shows one tile of the strip */
export function tilePosition(tile: number): string {
  return `${(tile / (TILE_COUNT - 1)) * 100}% 0`;
}
