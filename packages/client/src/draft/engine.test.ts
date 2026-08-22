/**
 * Integration: the path a real drag takes through the client.
 * Board.tsx resolves a drop with resolveSnap() and hands the result to
 * DraftEngine.moveTile(); the resulting table then has to satisfy the
 * same validateCommit() the server will run. These tests walk that whole
 * path so a regression in any one link shows up here.
 */
import { describe, expect, it } from "vitest";
import { FACES, type Color } from "@rumi/shared";
import { meldWidth, resolveSnap, TILE_W } from "../board/geometry.js";
import { DraftEngine, type DropTarget } from "./engine.js";

function tid(face: { color: Color; num: number } | "joker", copy: 0 | 1 = 0): number {
  const ids =
    face === "joker"
      ? FACES.map((f, i) => (f.kind === "joker" ? i : -1))
      : FACES.map((f, i) => (f.kind === "num" && f.color === face.color && f.num === face.num ? i : -1));
  return ids.filter((i) => i >= 0)[copy]!;
}

/** Mirrors Board.tsx's resolveDrop for a drop onto the table. */
function dropAt(engine: DraftEngine, id: number, x: number, y: number, scale = 1): void {
  const from = engine.meldIndexOf(id);
  const snap = resolveSnap(engine.getDraft(), x, y, scale, from);
  const dest: DropTarget =
    snap.kind === "join"
      ? { type: "join", meldIndex: snap.meldIndex, insertAt: snap.insertAt }
      : { type: "place", x: snap.x, y: snap.y };
  engine.moveTile(id, dest);
}

const blue9 = tid({ color: "blue", num: 9 });
const blue10 = tid({ color: "blue", num: 10 });
const joker = tid("joker");
const red5 = tid({ color: "red", num: 5 });

describe("dragging tiles onto a free-placement table", () => {
  it("builds a valid 30-point initial meld out of three separate drops", () => {
    const engine = new DraftEngine([], [blue9, blue10, joker, red5], false, 30);

    // First tile lands on open felt as a set of its own.
    dropAt(engine, blue9, 400, 300);
    expect(engine.getDraft()).toHaveLength(1);
    expect(engine.getDraft()[0]).toMatchObject({ tiles: [blue9], x: 400, y: 300 });

    // The next two land close enough to be captured by it.
    dropAt(engine, blue10, 400 + meldWidth(1) + 6, 302);
    dropAt(engine, joker, 400 + meldWidth(2) + 6, 301);

    const draft = engine.getDraft();
    expect(draft).toHaveLength(1);
    expect(draft[0]!.tiles).toEqual([blue9, blue10, joker]); // 9 + 10 + 11 = 30

    const result = engine.validate();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.played.sort()).toEqual([blue9, blue10, joker].sort());
  });

  it("keeps a tile dropped far away as its own separate set", () => {
    const engine = new DraftEngine([], [blue9, blue10, red5], true, 30);
    dropAt(engine, blue9, 200, 200);
    dropAt(engine, red5, 1000, 500); // nowhere near

    const draft = engine.getDraft();
    expect(draft).toHaveLength(2);
    expect(draft[1]).toMatchObject({ tiles: [red5], x: 1000, y: 500 });
  });

  it("extends a set leftwards when a tile is dropped off its left edge", () => {
    const engine = new DraftEngine([], [blue9, blue10], true, 30);
    dropAt(engine, blue10, 500, 300);
    // drop the 9 just left of the 10
    dropAt(engine, blue9, 500 - TILE_W - 6, 300);

    const meld = engine.getDraft()[0]!;
    expect(meld.tiles).toEqual([blue9, blue10]);
    // the set grew to the left rather than shoving the 10 sideways
    expect(meld.x).toBeLessThan(500);
  });

  it("moving a whole set doesn't change its membership or validity", () => {
    const table = [{ tiles: [blue9, blue10, joker], x: 100, y: 100 }];
    const engine = new DraftEngine(table, [red5], true, 30);
    engine.moveMeld(0, 700, 500);

    const meld = engine.getDraft()[0]!;
    expect(meld.tiles).toEqual([blue9, blue10, joker]);
    expect(meld).toMatchObject({ x: 700, y: 500 });
    // Repositioning alone is not a turn — nothing was played.
    const result = engine.validate();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("NOTHING_PLAYED");
  });

  it("pulling a tile back to the rack removes it from the table", () => {
    const engine = new DraftEngine([], [blue9, blue10], true, 30);
    dropAt(engine, blue9, 400, 300);
    expect(engine.visibleRack()).not.toContain(blue9);

    engine.moveTile(blue9, { type: "rack", index: 0 });
    expect(engine.getDraft()).toHaveLength(0);
    expect(engine.visibleRack()).toContain(blue9);
  });

  it("undo walks back one drop at a time", () => {
    const engine = new DraftEngine([], [blue9, blue10], true, 30);
    dropAt(engine, blue9, 400, 300);
    dropAt(engine, blue10, 400 + meldWidth(1) + 6, 300);
    expect(engine.getDraft()[0]!.tiles).toHaveLength(2);

    engine.undo();
    expect(engine.getDraft()[0]!.tiles).toEqual([blue9]);
    engine.undo();
    expect(engine.getDraft()).toHaveLength(0);
    expect(engine.isDirty()).toBe(false);
  });
});
