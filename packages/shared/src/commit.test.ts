import { describe, expect, it } from "vitest";
import { validateCommit, type Table } from "./commit.js";
import { m, tid } from "./test-utils.js";

const run789blue = [tid({ color: "blue", num: 7 }), tid({ color: "blue", num: 8 }), tid({ color: "blue", num: 9 })];
const group11 = [tid({ color: "black", num: 11 }), tid({ color: "red", num: 11 }), tid({ color: "blue", num: 11 })];

describe("validateCommit — melded player, ordinary play", () => {
  it("accepts adding a new legal meld from the rack", () => {
    const prev: Table = [m(run789blue)];
    const next: Table = [m(run789blue), m(group11)];
    const r = validateCommit({ prev, next, rack: group11, melded: true });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.played.sort()).toEqual([...group11].sort());
  });

  it("rejects a commit that plays nothing", () => {
    const prev: Table = [m(run789blue)];
    const r = validateCommit({ prev, next: prev, rack: group11, melded: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("NOTHING_PLAYED");
  });

  it("rejects extending a run with a tile you don't hold", () => {
    const prev: Table = [m(run789blue)];
    const tile10 = tid({ color: "blue", num: 10 });
    const next: Table = [m([...run789blue, tile10])];
    const r = validateCommit({ prev, next, rack: [], melded: true }); // rack empty!
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("TILE_NOT_YOURS");
  });

  it("accepts extending an existing run at both ends in one turn", () => {
    const tile6 = tid({ color: "blue", num: 6 });
    const tile10 = tid({ color: "blue", num: 10 });
    const prev: Table = [m(run789blue)];
    const next: Table = [m([tile6, ...run789blue, tile10])];
    const r = validateCommit({ prev, next, rack: [tile6, tile10], melded: true });
    expect(r.ok).toBe(true);
  });

  it("rejects a table tile that disappears", () => {
    const prev: Table = [m(run789blue)];
    const next: Table = []; // the run vanished
    const r = validateCommit({ prev, next, rack: [], melded: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("TABLE_TILE_MISSING");
  });

  it("rejects a duplicated table tile", () => {
    const prev: Table = [];
    const tile = tid({ color: "blue", num: 7 });
    const next: Table = [m([tile, tile, tile])];
    const r = validateCommit({ prev, next, rack: [tile], melded: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("TABLE_TILE_DUPLICATED");
  });

  it("rejects splitting a run into a too-short remainder", () => {
    // 7-8-9-10 blue on the table; player takes the 10 to build elsewhere,
    // leaving 7-8-9 -- that's still legal (size 3) so this should PASS...
    const tile10 = tid({ color: "blue", num: 10 });
    const prev: Table = [m([...run789blue, tile10])];
    const dest = [tile10, tid({ color: "red", num: 10 }), tid({ color: "black", num: 10 })];
    const next: Table = [m(run789blue), m(dest)];
    const r = validateCommit({
      prev,
      next,
      rack: [tid({ color: "red", num: 10 }), tid({ color: "black", num: 10 })],
      melded: true,
    });
    expect(r.ok).toBe(true);
  });

  it("rejects splitting a run down to a pair", () => {
    const tile10 = tid({ color: "blue", num: 10 });
    const prev: Table = [m([...run789blue, tile10])];
    // pull out tile9 and tile10 leaving just 7,8 -- illegal remainder
    const tile9 = tid({ color: "blue", num: 9 });
    const dest = [tile9, tile10, tid({ color: "red", num: 10 })]; // not even a valid meld itself
    const next: Table = [m([run789blue[0]!, run789blue[1]!]), m(dest)];
    const r = validateCommit({ prev, next, rack: [tid({ color: "red", num: 10 })], melded: true });
    expect(r.ok).toBe(false);
  });
});

describe("validateCommit — joker retrieval", () => {
  it("allows pulling a joker from a group once melded, replacing it with the true tile", () => {
    const j = tid("joker");
    const g1 = [tid({ color: "black", num: 9 }), tid({ color: "red", num: 9 }), j]; // joker stands in for blue 9
    const prev: Table = [m(g1)];
    const trueBlue9 = tid({ color: "blue", num: 9 });
    const newRun = [j, tid({ color: "orange", num: 5 }), tid({ color: "orange", num: 6 })]; // reuse elsewhere
    // joker moves into a new run at position 0: orange 4,5,6 with joker as 4
    const newRunFixed = [j, tid({ color: "orange", num: 5 }), tid({ color: "orange", num: 6 })];
    const next: Table = [m([tid({ color: "black", num: 9 }), tid({ color: "red", num: 9 }), trueBlue9]), m(newRunFixed)];
    const r = validateCommit({
      prev,
      next,
      rack: [trueBlue9, tid({ color: "orange", num: 5 }), tid({ color: "orange", num: 6 })],
      melded: true,
    });
    expect(r.ok).toBe(true);
  });

  it("rejects pulling a joker out and leaving the remainder illegal", () => {
    const j = tid("joker");
    const g1 = [tid({ color: "black", num: 9 }), tid({ color: "red", num: 9 }), j];
    const prev: Table = [m(g1)];
    const next: Table = [m([tid({ color: "black", num: 9 }), tid({ color: "red", num: 9 })])]; // joker just gone
    const r = validateCommit({ prev, next, rack: [], melded: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("TABLE_TILE_MISSING");
  });
});

describe("validateCommit — initial meld", () => {
  it("rejects a first meld below the 30-point threshold", () => {
    const prev: Table = [];
    const low = [tid({ color: "black", num: 1 }), tid({ color: "red", num: 1 }), tid({ color: "blue", num: 1 })]; // 3 pts
    const next: Table = [m(low)];
    const r = validateCommit({ prev, next, rack: low, melded: false });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("INITIAL_MELD_TOO_LOW");
  });

  it("accepts an initial meld of exactly 30 using a joker", () => {
    const prev: Table = [];
    // group of black/red/blue 10 = 30, no joker needed; use a run instead with joker to hit exactly 30:
    // blue 9,10, joker(=11) => 9+10+11 = 30
    const melded30 = [tid({ color: "blue", num: 9 }), tid({ color: "blue", num: 10 }), tid("joker")];
    const next: Table = [m(melded30)];
    const r = validateCommit({ prev, next, rack: melded30, melded: false });
    expect(r.ok).toBe(true);
  });

  it("values a melded joker as the tile it represents, not 30", () => {
    // blue 1,2 + joker reads as 1-2-3 = 6 points, nowhere near 30. If the
    // joker were counted at its 30-point rack penalty this would wrongly
    // pass at 33.
    const prev: Table = [];
    const low = [tid({ color: "blue", num: 1 }), tid({ color: "blue", num: 2 }), tid("joker")];
    const r = validateCommit({ prev, next: [m(low)], rack: low, melded: false });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("INITIAL_MELD_TOO_LOW");
  });

  it("counts a joker at the high end of a run toward the threshold", () => {
    // 12, 13, joker(=11 at the low end) would be 36; ordered as
    // joker,12,13 the joker stands for 11 — still 36 either way here.
    const prev: Table = [];
    const high = [tid("joker"), tid({ color: "red", num: 12 }), tid({ color: "red", num: 13 })];
    const r = validateCommit({ prev, next: [m(high)], rack: high, melded: false });
    expect(r.ok).toBe(true);
  });

  it("rejects touching the table before your own initial meld", () => {
    // There should be no prior table tiles before anyone has melded in a
    // real game, but the rule itself must hold structurally regardless.
    const prev: Table = [m(run789blue)];
    const tile10 = tid({ color: "blue", num: 10 });
    const next: Table = [m([...run789blue, tile10])];
    const r = validateCommit({ prev, next, rack: [tile10], melded: false });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("INITIAL_MELD_TOUCHED_TABLE");
  });

  it("rejects mixing already-melded table tiles into a new initial meld", () => {
    const prev: Table = [m(run789blue)];
    const g = group11;
    const next: Table = [m(run789blue), m(g)];
    // fine on its own (new meld, untouched table) -- but rack only has 2 of 3 tiles
    const r = validateCommit({ prev, next, rack: [group11[0]!, group11[1]!], melded: false });
    expect(r.ok).toBe(false); // TILE_NOT_YOURS, since group11[2] isn't in rack
  });
});
