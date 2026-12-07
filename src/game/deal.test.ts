import { describe, expect, it } from "vitest";
import { dealFloors } from "./deal";

function sequence(...values: number[]): () => number {
  let index = 0;
  return () => values[index++];
}

describe("dealFloors", () => {
  it("deals one variant per floor, climbing from floor 1", () => {
    const floors = dealFloors(sequence(0.1, 0.9, 0.9, 0.7, 0.2, 0.3, 0.4, 0.6, 0.6, 0.99, 0.0, 0.5));
    expect(floors).toEqual([
      { levelId: "1a", flip: { horizontal: false, vertical: false } },
      { levelId: "2b", flip: { horizontal: true, vertical: true } },
      { levelId: "3a", flip: { horizontal: false, vertical: false } },
      { levelId: "4b", flip: { horizontal: true, vertical: false } },
    ]);
  });
});
