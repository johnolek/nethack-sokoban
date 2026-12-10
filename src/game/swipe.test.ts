import { describe, expect, it } from "vitest";
import { swipeAlong, swipeDirection, type Point } from "./swipe";

/** An arc from 3 o'clock, counterclockwise on screen for positive turns */
function arc(radius: number, turns: number): Point[] {
  const steps = 48;
  const points: Point[] = [];
  for (let step = 0; step <= steps; step++) {
    const angle = (2 * Math.PI * turns * step) / steps;
    points.push({ x: radius * Math.cos(angle), y: -radius * Math.sin(angle) });
  }
  return points;
}

describe("swipeDirection", () => {
  it("is null for a drag shorter than a swipe", () => {
    expect(swipeDirection(23, 0)).toBeNull();
    expect(swipeDirection(16, 16)).toBeNull();
  });

  it("is a straight direction along one axis", () => {
    expect(swipeDirection(24, 0)).toBe("l");
    expect(swipeDirection(-30, 5)).toBe("h");
    expect(swipeDirection(5, 30)).toBe("j");
    expect(swipeDirection(-5, -30)).toBe("k");
  });

  it("is a diagonal when both axes are long", () => {
    expect(swipeDirection(20, 20)).toBe("n");
    expect(swipeDirection(20, -20)).toBe("u");
    expect(swipeDirection(-20, 20)).toBe("b");
    expect(swipeDirection(-20, -20)).toBe("y");
  });

  it("turns diagonal 22.5 degrees off an axis", () => {
    expect(swipeDirection(30, 12)).toBe("l");
    expect(swipeDirection(30, 13)).toBe("n");
  });
});

describe("swipeAlong", () => {
  it("is the direction from where the finger went down to where it is", () => {
    const path = [
      { x: 10, y: 10 },
      { x: 30, y: 40 },
      { x: 50, y: 11 },
    ];
    expect(swipeAlong(path)).toBe("l");
  });

  it("is nothing once the finger is back where it went down", () => {
    const path = [
      { x: 0, y: 0 },
      { x: 120, y: 0 },
      { x: 3, y: 2 },
    ];
    expect(swipeAlong(path)).toBeNull();
  });

  it("is a circle for one counterclockwise turn", () => {
    expect(swipeAlong(arc(40, 1))).toBe("circle");
  });

  it("is nothing for a clockwise turn", () => {
    expect(swipeAlong(arc(40, -1))).toBeNull();
  });

  it("is nothing for a loop the size of a wobble", () => {
    expect(swipeAlong(arc(10, 1))).toBeNull();
  });

  it("is a direction for an arc that stops three quarters of the way round", () => {
    expect(swipeAlong(arc(40, 0.75))).toBe("b");
  });

  it("is nothing for a thin counterclockwise loop out and back", () => {
    const path = [
      { x: 0, y: 0 },
      { x: 150, y: 0 },
      { x: 150, y: -20 },
      { x: 0, y: -20 },
      { x: 0, y: -2 },
    ];
    expect(swipeAlong(path)).toBeNull();
  });
});
