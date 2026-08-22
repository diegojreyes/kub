import type { Meld } from "./commit.js";
import { FACES, type Color, type TileId } from "./tiles.js";

/** Build a positioned meld for tests. Position rarely matters to the
 *  rules engine, so it defaults to somewhere sensible on the table. */
export function m(tiles: TileId[], x = 0, y = 0): Meld {
  return { tiles, x, y };
}

/** Find a tile id for a face, picking whichever physical copy hasn't been used yet. */
export function tid(face: { color: Color; num: number } | "joker", copy: 0 | 1 = 0): number {
  if (face === "joker") {
    const ids = FACES.map((f, i) => (f.kind === "joker" ? i : -1)).filter((i) => i >= 0);
    return ids[copy]!;
  }
  const ids = FACES.map((f, i) => (f.kind === "num" && f.color === face.color && f.num === face.num ? i : -1)).filter(
    (i) => i >= 0,
  );
  return ids[copy]!;
}
