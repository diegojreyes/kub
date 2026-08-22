import { describe, expect, it } from "vitest";
import { classifyMeld } from "./sets.js";
import { FACES, type Color } from "./tiles.js";

// Find the tile id for a given face, preferring the first copy.
function id(face: { color: Color; num: number } | "joker"): number {
  if (face === "joker") return FACES.findIndex((f) => f.kind === "joker");
  return FACES.findIndex((f) => f.kind === "num" && f.color === face.color && f.num === face.num);
}
function id2(face: { color: Color; num: number }): number {
  const first = id(face);
  return FACES.findIndex(
    (f, i) => i !== first && f.kind === "num" && f.color === face.color && f.num === face.num,
  );
}
const jokerA = id("joker");
const jokerB = FACES.findIndex((f, i) => f.kind === "joker" && i !== jokerA);

describe("classifyMeld — runs", () => {
  it("accepts a simple ascending run", () => {
    const r = classifyMeld([id({ color: "blue", num: 7 }), id({ color: "blue", num: 8 }), id({ color: "blue", num: 9 })]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.kind).toBe("run");
  });

  it("rejects mismatched colors", () => {
    const r = classifyMeld([id({ color: "blue", num: 7 }), id({ color: "red", num: 8 }), id({ color: "blue", num: 9 })]);
    expect(r.ok).toBe(false);
  });

  it("rejects non-consecutive numbers", () => {
    const r = classifyMeld([id({ color: "blue", num: 7 }), id({ color: "blue", num: 9 }), id({ color: "blue", num: 10 })]);
    expect(r.ok).toBe(false);
  });

  it("rejects wraparound (12, 13, 1)", () => {
    const r = classifyMeld([id({ color: "blue", num: 12 }), id({ color: "blue", num: 13 }), id({ color: "blue", num: 1 })]);
    expect(r.ok).toBe(false);
  });

  it("fills a joker in the middle of a run", () => {
    const r = classifyMeld([id({ color: "red", num: 5 }), jokerA, id({ color: "red", num: 7 })]);
    expect(r.ok).toBe(true);
  });

  it("fills a joker extending a run past 13 is rejected", () => {
    const r = classifyMeld([id({ color: "red", num: 12 }), id({ color: "red", num: 13 }), jokerA]);
    // start=11? no: positions 0,1,2 map to concrete nums 12(pos0),13(pos1) -> start=12,11 mismatch actually consistent start=12
    // tile0 num=12 at i=0 => start=12; tile1 num=13 at i=1 => start=12. end = 12+2=14 > 13 => rejected
    expect(r.ok).toBe(false);
  });

  it("two jokers can fill both ends of a run", () => {
    const r = classifyMeld([jokerA, id({ color: "orange", num: 6 }), jokerB]);
    expect(r.ok).toBe(true);
  });
});

describe("classifyMeld — groups", () => {
  it("accepts a group of 3 distinct colors", () => {
    const r = classifyMeld([id({ color: "black", num: 11 }), id({ color: "red", num: 11 }), id({ color: "blue", num: 11 })]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.kind).toBe("group");
  });

  it("accepts a group of all 4 colors", () => {
    const r = classifyMeld([
      id({ color: "black", num: 4 }),
      id({ color: "red", num: 4 }),
      id({ color: "blue", num: 4 }),
      id({ color: "orange", num: 4 }),
    ]);
    expect(r.ok).toBe(true);
  });

  it("rejects a duplicate color in a group", () => {
    const r = classifyMeld([id({ color: "black", num: 11 }), id2({ color: "black", num: 11 }), id({ color: "blue", num: 11 })]);
    expect(r.ok).toBe(false);
  });

  it("rejects a group of 5", () => {
    const r = classifyMeld([
      id({ color: "black", num: 4 }),
      id({ color: "red", num: 4 }),
      id({ color: "blue", num: 4 }),
      id({ color: "orange", num: 4 }),
      jokerA,
    ]);
    expect(r.ok).toBe(false);
  });

  it("fills a joker as the missing color", () => {
    const r = classifyMeld([id({ color: "black", num: 9 }), id({ color: "red", num: 9 }), jokerA]);
    expect(r.ok).toBe(true);
  });
});

describe("classifyMeld — size", () => {
  it("rejects a pair", () => {
    const r = classifyMeld([id({ color: "blue", num: 7 }), id({ color: "blue", num: 8 })]);
    expect(r.ok).toBe(false);
  });
});
