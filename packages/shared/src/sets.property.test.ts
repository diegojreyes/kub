import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { classifyMeld } from "./sets.js";
import { COLORS, FACES, type Color } from "./tiles.js";

const idsOf = (color: Color, num: number) =>
  FACES.map((f, i) => (f.kind === "num" && f.color === color && f.num === num ? i : -1)).filter((i) => i >= 0);

const colorArb = fc.constantFrom(...COLORS);
const startArb = fc.integer({ min: 1, max: 13 });

describe("classifyMeld — properties", () => {
  it("any run of 3..13 consecutive numbers in one color validates", () => {
    fc.assert(
      fc.property(colorArb, startArb, fc.integer({ min: 3, max: 13 }), (color, start, len) => {
        fc.pre(start + len - 1 <= 13);
        const tiles = Array.from({ length: len }, (_, i) => idsOf(color, start + i)[0]!);
        expect(classifyMeld(tiles).ok).toBe(true);
      }),
    );
  });

  it("removing one tile from a valid 3-run makes it invalid", () => {
    fc.assert(
      fc.property(colorArb, fc.integer({ min: 1, max: 11 }), fc.integer({ min: 0, max: 2 }), (color, start, drop) => {
        const tiles = [idsOf(color, start)[0]!, idsOf(color, start + 1)[0]!, idsOf(color, start + 2)[0]!];
        const shortened = tiles.filter((_, i) => i !== drop);
        expect(classifyMeld(shortened).ok).toBe(false);
      }),
    );
  });

  it("a group of any 3 distinct colors at the same number validates", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(colorArb, { minLength: 3, maxLength: 3 }),
        fc.integer({ min: 1, max: 13 }),
        (colors, num) => {
          const tiles = colors.map((c) => idsOf(c, num)[0]!);
          expect(classifyMeld(tiles).ok).toBe(true);
        },
      ),
    );
  });

  it("a group with a repeated color is always invalid", () => {
    fc.assert(
      fc.property(colorArb, fc.integer({ min: 1, max: 13 }), (color, num) => {
        const tiles = [idsOf(color, num)[0]!, idsOf(color, num)[1]!, idsOf(COLORS.find((c) => c !== color)!, num)[0]!];
        expect(classifyMeld(tiles).ok).toBe(false);
      }),
    );
  });
});
