import { LEVELS } from "./level";
import type { Flip } from "./orientation";

export interface RunFloor {
  levelId: string;
  flip: Flip;
}

export const FLOOR_COUNT = 4;

/**
 * Picks each floor the way NetHack 5.0 does: one of its two variants (dungeon.lua),
 * and each axis mirrored on its own coin flip (sp_lev.c flip_level_rnd)
 */
export function dealFloors(random: () => number = Math.random): RunFloor[] {
  const floors: RunFloor[] = [];
  for (let floor = 1; floor <= FLOOR_COUNT; floor++) {
    const variants = LEVELS.filter((level) => level.floor === floor);
    const level = variants[Math.floor(random() * variants.length)];
    const horizontal = random() < 0.5;
    const vertical = random() < 0.5;
    floors.push({ levelId: level.id, flip: { horizontal, vertical } });
  }
  return floors;
}
