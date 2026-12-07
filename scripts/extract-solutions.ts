// Reads the Sokoban walkthroughs from a NetHackWiki XML dump and writes
// src/game/solutions.json. Run: node scripts/extract-solutions.ts <dump.xml>
import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

interface ExtractedLevel {
  id: string;
  boulders: [number, number][];
}

const WIKI_PAGE_URL_PREFIX = "https://nethackwiki.com/wiki/";
const WIKI_DIRECTIONS: Record<string, string> = { u: "k", d: "j", l: "h", r: "l" };
const PUSH_PATTERN = /'''([A-Z])'''\s*([udlr*][udlr* ]*)/g;

function pageTitle(levelId: string): string {
  return `Sokoban Level ${levelId}`;
}

async function readPages(dumpPath: string, titles: Set<string>): Promise<Map<string, string>> {
  const pages = new Map<string, string>();
  const lines = createInterface({ input: createReadStream(dumpPath, "utf8") });
  let title: string | null = null;
  let text: string[] | null = null;
  for await (const line of lines) {
    const titleMatch = line.match(/<title>(.*)<\/title>/);
    if (titleMatch) title = titleMatch[1];
    if (!title || !titles.has(title)) continue;
    if (text === null) {
      const start = line.indexOf("<text");
      if (start === -1) continue;
      text = [line.slice(line.indexOf(">", start) + 1)];
    } else {
      text.push(line);
    }
    const joined = text.join("\n");
    if (joined.includes("</text>")) {
      pages.set(title, decodeEntities(joined.slice(0, joined.indexOf("</text>"))));
      text = null;
      title = null;
      if (pages.size === titles.size) break;
    }
  }
  return pages;
}

function decodeEntities(text: string): string {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}

function strategyLines(page: string): string[] {
  const lines = page.split("\n");
  const start = lines.findIndex((line) => /^==\s*Strategy\s*==/.test(line));
  const end = lines.findIndex((line, index) => index > start && /^==[^=]/.test(line));
  return lines.slice(start + 1, end === -1 ? undefined : end);
}

/** Boulder letters in the first map, keyed by column and row within that map */
function firstMapLetters(lines: string[]): Map<string, [number, number]> {
  const firstRow = lines.findIndex((line) => /^ +[-|]/.test(line));
  const letters = new Map<string, [number, number]>();
  for (let row = firstRow; row < lines.length && lines[row].startsWith(" "); row++) {
    const mapPart = lines[row].split("'''")[0];
    for (let column = 0; column < mapPart.length; column++) {
      if (/[A-Z]/.test(mapPart[column])) letters.set(mapPart[column], [column, row - firstRow]);
    }
  }
  return letters;
}

/** Shifts the wiki map's letters onto the level's boulders. The wiki draws its maps with a margin. */
function alignLetters(levelId: string, letters: Map<string, [number, number]>, level: ExtractedLevel) {
  const boulderKeys = new Set(level.boulders.map(([x, y]) => `${x},${y}`));
  const [anchorX, anchorY] = letters.get("A")!;
  for (const [x, y] of level.boulders) {
    const dx = x - anchorX;
    const dy = y - anchorY;
    const shifted = [...letters].map(([letter, [column, row]]) => [letter, [column + dx, row + dy]] as const);
    if (shifted.every(([, [sx, sy]]) => boulderKeys.has(`${sx},${sy}`))) {
      if (shifted.length !== level.boulders.length) {
        throw new Error(`${levelId}: wiki names ${shifted.length} boulders, the level has ${level.boulders.length}`);
      }
      return Object.fromEntries(shifted);
    }
  }
  throw new Error(`${levelId}: the wiki's lettered map does not match the level's boulders`);
}

function pushes(lines: string[]): [string, string][] {
  const result: [string, string][] = [];
  for (const line of lines) {
    if (!line.startsWith(" ")) continue;
    for (const match of line.matchAll(PUSH_PATTERN)) {
      const directions = match[2].replace(/[\s*]/g, "").replace(/[udlr]/g, (wiki) => WIKI_DIRECTIONS[wiki]);
      result.push([match[1], directions]);
    }
  }
  return result;
}

/** Wiki markup reduced to the plain words a reader sees */
function plainText(wikitext: string): string {
  return wikitext
    .replace(/'{2,3}/g, "")
    .replace(/\[\[[^|\]]*\|([^\]]*)\]\]/g, "$1")
    .replace(/\[\[([^\]]*)\]\]/g, "$1")
    .replace(/\[https?:\/\/\S+ ([^\]]*)\]/g, "$1")
    .replace(/\{\{[^}]*\}\}/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The walkthrough's prose, each paragraph tied to the first push line after it.
 * Paragraphs before the notation explanation describe the page, not a stage, so they are left out.
 */
function notes(lines: string[]): { pushLine: number; text: string }[] {
  const result: { pushLine: number; text: string }[] = [];
  let pushLine = 0;
  let pastNotation = false;
  for (const line of lines) {
    if (line.startsWith(" ")) {
      pushLine += [...line.matchAll(PUSH_PATTERN)].length;
      continue;
    }
    const text = plainText(line);
    if (!text) continue;
    if (/shortened to/.test(text)) {
      pastNotation = true;
      continue;
    }
    // Pointers to videos are not about a stage of the solution
    if (pastNotation && !/video/i.test(text)) result.push({ pushLine, text });
  }
  return result;
}

const dumpPath = process.argv[2];
if (!dumpPath) {
  console.error("usage: node scripts/extract-solutions.ts <nethackwiki-dump.xml>");
  process.exit(1);
}
const levelsPath = new URL("../src/game/levels.json", import.meta.url);
const levels = JSON.parse(readFileSync(levelsPath, "utf8")) as ExtractedLevel[];
const pages = await readPages(dumpPath, new Set(levels.map((level) => pageTitle(level.id))));

const solutions = Object.fromEntries(
  levels.map((level) => {
    const page = pages.get(pageTitle(level.id));
    if (!page) throw new Error(`${level.id}: page not found in the dump`);
    const lines = strategyLines(page);
    const letters = alignLetters(level.id, firstMapLetters(lines), level);
    const url = `${WIKI_PAGE_URL_PREFIX}${pageTitle(level.id).replace(/ /g, "_")}`;
    return [level.id, { url, letters, pushes: pushes(lines), notes: notes(lines) }];
  }),
);
const outputPath = new URL("../src/game/solutions.json", import.meta.url);
writeFileSync(outputPath, JSON.stringify(solutions, null, 1) + "\n");
console.log(`wrote ${Object.keys(solutions).length} solutions`);
