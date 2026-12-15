import { describe, expect, it } from "vitest";
import { pushArrow } from "./push-arrow";

function rounded(points: { x: number; y: number }[]): number[][] {
  return points.map((point) => [Math.round(point.x * 10) / 10, Math.round(point.y * 10) / 10]);
}

describe("pushArrow", () => {
  it("runs from the boulder's edge to a head centered on the last square", () => {
    const arrow = pushArrow([{ x: 5, y: 5 }, { x: 15, y: 5 }, { x: 25, y: 5 }], 10, 10)!;
    expect(rounded(arrow.line)).toEqual([[10, 5], [22.5, 5]]);
    expect(rounded(arrow.head)).toEqual([[27.5, 5], [22.5, 8], [22.5, 2]]);
  });

  it("draws a trip back along the same row beside the first trip", () => {
    const centers = [50, 40, 30, 40, 50, 60].map((x) => ({ x, y: 5 }));
    centers.push({ x: 60, y: -5 });
    const arrow = pushArrow(centers, 10, 10)!;
    expect(rounded(arrow.line)).toEqual([[45, 3.2], [30, 3.2], [30, 6.8], [60, 6.8], [60, -2.5]]);
  });
});
