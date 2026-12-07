import { describe, expect, it } from "vitest";
import { initialState, isSolved, step, travelPath, type Direction, type GameState } from "./engine";
import { cellIndex, type Level, type Trap } from "./level";
import { levelDirection, parseRoute, routeHash } from "./orientation";

/** `@` hero, `0` boulder, `^` hole, `:` pit, `*` rolling-boulder trap */
function sketch(...picture: string[]): Level {
  const boulders: [number, number][] = [];
  const traps: Trap[] = [];
  let start: [number, number] = [0, 0];
  const rows = picture.map((line, y) =>
    line
      .split("")
      .map((symbol, x) => {
        if (symbol === "@") start = [x, y];
        if (symbol === "0") boulders.push([x, y]);
        if (symbol === "^") traps.push({ kind: "hole", x, y });
        if (symbol === ":") traps.push({ kind: "pit", x, y });
        if (symbol === "*") traps.push({ kind: "rolling", x, y });
        return "@0^:*".includes(symbol) ? "." : symbol;
      })
      .join(""),
  );
  return { id: "test", floor: 1, file: "test", rows, start, boulders, traps };
}

function play(level: Level, moves: Direction[]): GameState {
  let state = initialState(level);
  for (const move of moves) state = step(level, state, move).state;
  return state;
}

function bouldersAt(level: Level, state: GameState): string[] {
  return [...state.boulders].map(([cell, count]) => {
    const x = cell % level.rows[0].length;
    const y = Math.floor(cell / level.rows[0].length);
    return `${x},${y}x${count}`;
  });
}

describe("step", () => {
  it("pushes a boulder onto open floor", () => {
    const level = sketch("|.@0..|");
    const result = step(level, initialState(level), "l");
    expect(result.event).toEqual({
      type: "pushed",
      rolled: false,
      rollPath: [],
      filled: null,
      brokeDoor: false,
      heroStayed: false,
    });
    expect(result.state.player).toBe(cellIndex(level, 3, 0));
    expect(bouldersAt(level, result.state)).toEqual(["4,0x1"]);
    expect(result.state.pushes).toBe(1);
  });

  it("will not push a boulder into another boulder or a wall", () => {
    const intoBoulder = sketch("|@00.|");
    const intoWall = sketch("|.@0|");
    expect(step(intoBoulder, initialState(intoBoulder), "l").event).toEqual({ type: "blocked", reason: "boulderStuck" });
    expect(step(intoWall, initialState(intoWall), "l").event).toEqual({ type: "blocked", reason: "boulderStuck" });
  });

  it("will not push a boulder diagonally", () => {
    const level = sketch("|@..|", "|.0.|", "|...|");
    expect(step(level, initialState(level), "n").event).toEqual({ type: "blocked", reason: "diagonalPush" });
  });

  it("forbids a diagonal step between two boulders", () => {
    const level = sketch("|@0.|", "|0..|", "|...|");
    expect(step(level, initialState(level), "n").event).toEqual({ type: "blocked", reason: "squeeze" });
  });

  it("forbids a diagonal step between a boulder and a wall", () => {
    const level = sketch("|.--|", "|@0.|", "|...|");
    expect(step(level, initialState(level), "u").event).toEqual({ type: "blocked", reason: "wall" });
    const corner = sketch("|-..|", "|@0.|", "|...|");
    expect(step(corner, initialState(corner), "u").event).toEqual({ type: "blocked", reason: "squeeze" });
  });

  it("allows a diagonal step past a single boulder", () => {
    const level = sketch("|@0.|", "|...|");
    expect(step(level, initialState(level), "n").event).toEqual({ type: "moved" });
  });

  it("fills a hole and solves the level when it was the last one", () => {
    const level = sketch("|@0^.|");
    const result = step(level, initialState(level), "l");
    expect(result.event).toMatchObject({ type: "pushed", filled: "hole" });
    expect(result.state.boulders.size).toBe(0);
    expect(isSolved(result.state)).toBe(true);
    expect(step(level, result.state, "l").event).toEqual({ type: "moved" });
  });

  it("remembers where the last pushed boulder started, through later walking", () => {
    const level = sketch("|@0..|", "|....|");
    const pushed = step(level, initialState(level), "l").state;
    expect(pushed.lastPushFrom).toBe(cellIndex(level, 2, 0));
    expect(pushed.lastPushTo).toBe(cellIndex(level, 3, 0));
    expect(step(level, pushed, "j").state.lastPushFrom).toBe(cellIndex(level, 2, 0));
  });

  it("keeps the hero out of an open pit", () => {
    const level = sketch("|@:.|");
    expect(step(level, initialState(level), "l").event).toEqual({ type: "blocked", reason: "trap", trap: "pit" });
  });
});

describe("rolling-boulder traps", () => {
  it("roll a pushed boulder into the first open hole", () => {
    const level = sketch("|@0*..^^.|");
    const result = step(level, initialState(level), "l");
    expect(result.event).toMatchObject({ type: "pushed", rolled: true, filled: "hole" });
    const rollSquares = result.event.type === "pushed" ? result.event.rollPath : [];
    expect(rollSquares.map((cell) => cell % level.rows[0].length)).toEqual([3, 4, 5, 6]);
    expect(result.state.lastPushTo).toBe(cellIndex(level, 6, 0));
    expect(result.state.player).toBe(cellIndex(level, 2, 0));
    expect([...result.state.traps.values()]).toEqual(["rolling", "hole"]);
  });

  it("roll over filled holes to the next open one", () => {
    const level = sketch("|@0*^^|", "|.0...|", "|.....|");
    const state = play(level, ["l", "b", "j", "l", "k", "y", "l"]);
    expect(state.traps.size).toBe(1);
    expect(isSolved(state)).toBe(true);
  });

  it("stop a boulder next to the wall when no hole is left", () => {
    const level = sketch("|@0*...|");
    const state = step(level, initialState(level), "l").state;
    expect(bouldersAt(level, state)).toEqual(["6,0x1"]);
  });

  it("leave a boulder on the trap when the wall is right behind it", () => {
    const level = sketch("|@0*|");
    const state = step(level, initialState(level), "l").state;
    expect(bouldersAt(level, state)).toEqual(["3,0x1"]);
  });

  it("pass the roll on to a boulder in the way", () => {
    const level = sketch("|@0*.0..|");
    const state = step(level, initialState(level), "l").state;
    expect(bouldersAt(level, state)).toEqual(["5,0x1", "7,0x1"]);
  });

  it("pile two boulders on one square when the hit boulder is against the wall", () => {
    const level = sketch("|@0*..0|");
    const piled = step(level, initialState(level), "l").state;
    expect(bouldersAt(level, piled)).toEqual(["6,0x2"]);
  });
});

describe("travelPath", () => {
  it("walks around boulders without pushing them", () => {
    const level = sketch("|@0.|", "|...|");
    const path = travelPath(level, initialState(level), cellIndex(level, 3, 0));
    expect(path).toEqual(["n", "u"]);
  });

  it("finds no path through a squeeze", () => {
    const level = sketch("|@0.|", "|0..|");
    expect(travelPath(level, initialState(level), cellIndex(level, 3, 1))).toBeNull();
  });
});

describe("orientation", () => {
  it("mirrors screen directions into level directions", () => {
    expect(levelDirection({ horizontal: true, vertical: false }, "h")).toBe("l");
    expect(levelDirection({ horizontal: false, vertical: true }, "y")).toBe("b");
    expect(levelDirection({ horizontal: true, vertical: true }, "u")).toBe("b");
  });

  it("reads and writes the level and flips in the URL hash", () => {
    const route = parseRoute("#2a-hv");
    expect(route.level.id).toBe("2a");
    expect(route.flip).toEqual({ horizontal: true, vertical: true });
    expect(routeHash(route)).toBe("#2a-hv");
    expect(parseRoute("#nonsense").level.id).toBe("1a");
  });
});

describe("doors", () => {
  it("open when the hero walks into them, leaving the hero in place", () => {
    const level = sketch("|@+.|");
    const opened = step(level, initialState(level), "l");
    expect(opened.event).toEqual({ type: "openedDoor" });
    expect(opened.state.player).toBe(cellIndex(level, 1, 0));
    expect(step(level, opened.state, "l").state.player).toBe(cellIndex(level, 2, 0));
  });

  it("refuse diagonal steps into or out of the doorway", () => {
    const level = sketch("|@.|", "--+-", "|..|");
    const open = play(level, ["l", "j"]);
    expect(open.player).toBe(cellIndex(level, 2, 0));
    const through = step(level, open, "j").state;
    const besideDoorway = step(level, open, "h").state;
    expect(step(level, besideDoorway, "n").event).toEqual({ type: "blocked", reason: "diagonalIntoDoorway" });
    expect(step(level, through, "b").event).toEqual({ type: "blocked", reason: "diagonalOutOfDoorway" });
  });

  it("let a boulder be pushed straight through an open door", () => {
    const level = sketch("|@0+.|");
    const state = play(level, ["l", "j"]);
    expect(state.boulders.size).toBe(1);
  });
});
