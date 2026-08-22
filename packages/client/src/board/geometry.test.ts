import { describe, expect, it } from "vitest";
import type { Meld } from "@rumi/shared";
import {
  computeTableLayout,
  hitTestMeldHandle,
  hitTestTiles,
  insertionIndex,
  MELD_HANDLE_PX,
  meldWidth,
  resolveSnap,
  SNAP_PX,
  TABLE_H,
  TABLE_W,
  TILE_H,
  TILE_PITCH,
  TILE_W,
} from "./geometry.js";

const meld = (tiles: number[], x: number, y: number): Meld => ({ tiles, x, y });

describe("computeTableLayout", () => {
  it("lays each meld out left-to-right from its own origin", () => {
    const { tiles } = computeTableLayout([meld([1, 2, 3], 100, 200)]);
    expect(tiles.map((t) => t.x)).toEqual([100, 100 + TILE_PITCH, 100 + 2 * TILE_PITCH]);
    expect(tiles.every((t) => t.y === 200)).toBe(true);
  });

  it("keeps melds independent — moving one doesn't reflow the others", () => {
    const a = computeTableLayout([meld([1, 2, 3], 0, 0), meld([4, 5, 6], 600, 400)]);
    const b = computeTableLayout([meld([1, 2, 3, 7], 0, 0), meld([4, 5, 6], 600, 400)]);
    const secondA = a.tiles.filter((t) => t.meldIndex === 1);
    const secondB = b.tiles.filter((t) => t.meldIndex === 1);
    expect(secondA).toEqual(secondB);
  });
});

describe("hitTestTiles", () => {
  it("finds the tile under a point, topmost first", () => {
    const { tiles } = computeTableLayout([meld([1, 2, 3], 100, 100)]);
    const hit = hitTestTiles(tiles, 100 + TILE_PITCH + TILE_W / 2, 100 + TILE_H / 2);
    expect(hit?.id).toBe(2);
  });

  it("returns null on empty felt", () => {
    const { tiles } = computeTableLayout([meld([1, 2, 3], 100, 100)]);
    expect(hitTestTiles(tiles, 800, 800)).toBeNull();
  });
});

describe("resolveSnap — free placement vs proximity", () => {
  const existing = [meld([1, 2, 3], 500, 200)];
  const meldRight = 500 + meldWidth(3);

  it("drops far from every set as a brand-new set at exactly that spot", () => {
    const r = resolveSnap(existing, 900, 500, 1, null);
    expect(r).toEqual({ kind: "new", x: 900, y: 500 });
  });

  it("joins a set when dropped just inside the snap distance", () => {
    const r = resolveSnap(existing, meldRight + SNAP_PX - 4, 200, 1, null);
    expect(r.kind).toBe("join");
    if (r.kind === "join") expect(r.meldIndex).toBe(0);
  });

  it("does NOT join when dropped just outside the snap distance", () => {
    const r = resolveSnap(existing, meldRight + SNAP_PX + 6, 200, 1, null);
    expect(r.kind).toBe("new");
  });

  it("does not join a set that is close horizontally but on another row", () => {
    const r = resolveSnap(existing, 500, 200 + TILE_H * 3, 1, null);
    expect(r.kind).toBe("new");
  });

  it("scales the snap radius with zoom so it feels the same at any resolution", () => {
    // At scale 0.5 the same screen-pixel radius covers twice the table units.
    const justOutsideAtScale1 = meldRight + SNAP_PX + 10;
    expect(resolveSnap(existing, justOutsideAtScale1, 200, 1, null).kind).toBe("new");
    expect(resolveSnap(existing, justOutsideAtScale1, 200, 0.5, null).kind).toBe("join");
  });

  it("appends when dropped past the right edge, prepends past the left", () => {
    const right = resolveSnap(existing, meldRight + 5, 200, 1, null);
    expect(right.kind === "join" && right.insertAt).toBe(3);
    const left = resolveSnap(existing, 500 - TILE_W - 5, 200, 1, null);
    expect(left.kind === "join" && left.insertAt).toBe(0);
  });

  it("won't re-snap a lone tile back into the set it was just pulled from", () => {
    const solo = [meld([9], 500, 200)];
    const r = resolveSnap(solo, 505, 202, 1, 0);
    expect(r.kind).toBe("new");
  });

  it("clamps a free placement to the table bounds", () => {
    const r = resolveSnap([], TABLE_W + 500, TABLE_H + 500, 1, null);
    expect(r.kind).toBe("new");
    if (r.kind === "new") {
      expect(r.x).toBeLessThanOrEqual(TABLE_W - TILE_W);
      expect(r.y).toBeLessThanOrEqual(TABLE_H - TILE_H);
    }
  });
});

describe("insertionIndex", () => {
  it("maps an x position to the slot it belongs in", () => {
    const target = meld([1, 2, 3], 100, 0);
    expect(insertionIndex(target, 90)).toBe(0);
    expect(insertionIndex(target, 100 + TILE_PITCH + 1)).toBe(1);
    expect(insertionIndex(target, 100 + 3 * TILE_PITCH)).toBe(3);
  });
});

describe("hitTestMeldHandle", () => {
  const { boxes } = computeTableLayout([meld([1, 2, 3], 500, 300), meld([4, 5], 900, 300)]);

  it("hits the handle right at a set's top-left corner", () => {
    const box = boxes[0]!;
    expect(hitTestMeldHandle(boxes, box.x + 2, box.y + 2, 1)).toBe(0);
  });

  it("misses once outside the handle's screen-pixel size", () => {
    const box = boxes[0]!;
    expect(hitTestMeldHandle(boxes, box.x + MELD_HANDLE_PX + 5, box.y, 1)).toBeNull();
  });

  it("misses the middle of the set — a handle is a corner, not the whole set", () => {
    const box = boxes[0]!;
    expect(hitTestMeldHandle(boxes, box.x + box.w / 2, box.y + box.h / 2, 1)).toBeNull();
  });

  it("scales the handle's hit area with zoom, like the snap radius", () => {
    const box = boxes[0]!;
    const justOutsideAtScale1 = box.x + MELD_HANDLE_PX + 5;
    expect(hitTestMeldHandle(boxes, justOutsideAtScale1, box.y, 1)).toBeNull();
    expect(hitTestMeldHandle(boxes, justOutsideAtScale1, box.y, 0.5)).toBe(0);
  });

  it("picks the right set when two handles are both nearby", () => {
    const box1 = boxes[1]!;
    expect(hitTestMeldHandle(boxes, box1.x + 2, box1.y + 2, 1)).toBe(1);
  });
});
