// Reads the eight Sokoban level files from a NetHack source checkout and
// writes src/game/levels.json. Run: node scripts/extract-levels.ts <nethack-src>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface LevelSource {
  id: string;
  floor: number;
  file: string;
}

// NetHackWiki names; floor 1 is the entry level, built from soko4-*
const LEVEL_SOURCES: LevelSource[] = [
  { id: "1a", floor: 1, file: "soko4-2.lua" },
  { id: "1b", floor: 1, file: "soko4-1.lua" },
  { id: "2a", floor: 2, file: "soko3-2.lua" },
  { id: "2b", floor: 2, file: "soko3-1.lua" },
  { id: "3a", floor: 3, file: "soko2-2.lua" },
  { id: "3b", floor: 3, file: "soko2-1.lua" },
  { id: "4a", floor: 4, file: "soko1-1.lua" },
  { id: "4b", floor: 4, file: "soko1-2.lua" },
];

const TRAP_KINDS: Record<string, string> = {
  pit: "pit",
  hole: "hole",
  "rolling boulder": "rolling",
};

function mapRows(lua: string): string[] {
  const match = lua.match(/des\.map\(\[\[\n([\s\S]*?)\]\]\)/);
  if (!match) throw new Error("no des.map block");
  const rows = match[1].split("\n");
  if (rows[rows.length - 1] === "") rows.pop();
  const width = Math.max(...rows.map((row) => row.length));
  return rows.map((row) => row.padEnd(width, " "));
}

function coordinateCalls(lua: string, pattern: RegExp): RegExpMatchArray[] {
  return [...lua.matchAll(pattern)];
}

function setCell(rows: string[], x: number, y: number, symbol: string): void {
  const row = rows[y];
  rows[y] = row.slice(0, x) + symbol + row.slice(x + 1);
}

function extractLevel(source: LevelSource, datDir: string) {
  const lua = readFileSync(join(datDir, source.file), "utf8");
  const rows = mapRows(lua);

  const boulders = coordinateCalls(lua, /des\.object\("boulder",\s*(\d+),\s*(\d+)\)/g).map(
    (match) => [Number(match[1]), Number(match[2])],
  );

  const traps = coordinateCalls(lua, /des\.trap\("([a-z ]+)",\s*(\d+),\s*(\d+)\)/g).map((match) => {
    const kind = TRAP_KINDS[match[1]];
    if (!kind) throw new Error(`${source.file}: unexpected trap ${match[1]}`);
    return { kind, x: Number(match[2]), y: Number(match[3]) };
  });

  for (const match of coordinateCalls(lua, /des\.door\("[a-z]+",\s*(\d+),\s*(\d+)\)/g)) {
    setCell(rows, Number(match[1]), Number(match[2]), "+");
  }

  const upStair = lua.match(/des\.stair\("up",\s*(\d+),\s*(\d+)\)/);
  if (upStair) setCell(rows, Number(upStair[1]), Number(upStair[2]), "<");

  // The hero arrives on the down stairs, or on floor 1 on the branch stairs
  const arrival =
    lua.match(/des\.stair\("down",\s*(\d+),\s*(\d+)\)/) ??
    lua.match(/des\.levregion\(\{\s*region\s*=\s*\{(\d+),(\d+),\d+,\d+\},\s*type\s*=\s*"branch"/);
  if (!arrival) throw new Error(`${source.file}: no arrival stair`);
  const start = [Number(arrival[1]), Number(arrival[2])];
  setCell(rows, start[0], start[1], ">");

  return { id: source.id, floor: source.floor, file: source.file, rows, start, boulders, traps };
}

const nethackDir = process.argv[2];
if (!nethackDir) {
  console.error("usage: node scripts/extract-levels.ts <nethack-source-dir>");
  process.exit(1);
}
const datDir = join(nethackDir, "dat");
const levels = LEVEL_SOURCES.map((source) => extractLevel(source, datDir));
const outputPath = new URL("../src/game/levels.json", import.meta.url);
writeFileSync(outputPath, JSON.stringify(levels, null, 1) + "\n");
console.log(`wrote ${levels.length} levels`);
