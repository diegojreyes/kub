/**
 * The 106-tile deck and tile identity.
 *
 * There are two physical copies of every numbered tile, so a tile's face
 * (its color + number) is NOT its identity. Every tile gets a stable
 * TileId for its whole life — that id is what moves across the wire, what
 * drag code carries, and what makes "did the player invent a tile?" a
 * plain set-equality check instead of a puzzle.
 *
 * Layout of the 106 ids:
 *   0..103  = 2 copies x 4 colors x 13 numbers
 *   104,105 = the two jokers
 */

export type Color = "black" | "red" | "blue" | "orange";

export type Face =
  | { kind: "num"; color: Color; num: number } // num is 1..13
  | { kind: "joker" };

export type TileId = number;

export const COLORS: readonly Color[] = ["black", "red", "blue", "orange"];

export const JOKER_VALUE = 30;

function buildDeck(): Face[] {
  const faces: Face[] = [];
  for (let copy = 0; copy < 2; copy++) {
    for (let colorIdx = 0; colorIdx < COLORS.length; colorIdx++) {
      for (let num = 1; num <= 13; num++) {
        faces.push({ kind: "num", color: COLORS[colorIdx]!, num });
      }
    }
  }
  faces.push({ kind: "joker" }, { kind: "joker" });
  return faces;
}

/** Index i -> the permanent face of tile i. Never mutated. */
export const FACES: readonly Face[] = Object.freeze(buildDeck());

export const DECK_SIZE = FACES.length; // 106

export function faceOf(id: TileId): Face {
  const face = FACES[id];
  if (!face) throw new RangeError(`invalid TileId: ${id}`);
  return face;
}

export function isJoker(id: TileId): boolean {
  return faceOf(id).kind === "joker";
}

/** Face value used for scoring and the initial-meld threshold. Joker = 30. */
export function value(id: TileId): number {
  const face = faceOf(id);
  return face.kind === "joker" ? JOKER_VALUE : face.num;
}

export function freshDeckIds(): TileId[] {
  return Array.from({ length: DECK_SIZE }, (_, i) => i);
}

/** Fisher-Yates. Pass a seeded RNG in tests for determinism. */
export function shuffle<T>(items: T[], rng: () => number = Math.random): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
