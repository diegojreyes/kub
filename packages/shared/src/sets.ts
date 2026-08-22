/**
 * Meld classification: is this ordered list of tiles a legal run or group?
 *
 * A Meld's tiles are ordered left-to-right, and that order IS the run's
 * order — it's what makes joker placement a plain arithmetic check
 * (position i must resolve to start + i) and it matches what the player
 * sees on screen. The client re-sorts a meld on drop, so nobody is ever
 * rejected for arranging `9 7 8`.
 */

import { type Color, type TileId, faceOf, value } from "./tiles.js";

export type MeldKind = "run" | "group";

export type ResolvedTile = { id: TileId; color: Color; num: number };

export type MeldClassification =
  | { ok: true; kind: MeldKind; resolved: ResolvedTile[] }
  | { ok: false; reason: string };

const MIN_MELD_SIZE = 3;
const MAX_GROUP_SIZE = 4;
const MIN_NUM = 1;
const MAX_NUM = 13;

function tryRun(tiles: TileId[]): MeldClassification | null {
  const concrete = tiles
    .map((id, i) => ({ i, id, face: faceOf(id) }))
    .filter((t): t is { i: number; id: TileId; face: { kind: "num"; color: Color; num: number } } =>
      t.face.kind === "num",
    );
  if (concrete.length === 0) return null;

  const colors = new Set(concrete.map((t) => t.face.color));
  if (colors.size !== 1) return null; // not a run candidate (mixed colors)
  const color = concrete[0]!.face.color;

  const starts = new Set(concrete.map((t) => t.face.num - t.i));
  if (starts.size !== 1) {
    return { ok: false, reason: "RUN_NOT_CONSECUTIVE" };
  }
  const start = [...starts][0]!;
  const end = start + tiles.length - 1;
  if (start < MIN_NUM || end > MAX_NUM) {
    return { ok: false, reason: "RUN_OUT_OF_RANGE" };
  }

  const resolved: ResolvedTile[] = tiles.map((id, i) => ({ id, color, num: start + i }));
  return { ok: true, kind: "run", resolved };
}

function tryGroup(tiles: TileId[]): MeldClassification | null {
  if (tiles.length > MAX_GROUP_SIZE) return null;

  const concrete = tiles
    .map((id) => ({ id, face: faceOf(id) }))
    .filter((t): t is { id: TileId; face: { kind: "num"; color: Color; num: number } } => t.face.kind === "num");
  if (concrete.length === 0) return null;

  const nums = new Set(concrete.map((t) => t.face.num));
  if (nums.size !== 1) return null; // not a group candidate (mixed numbers)
  const num = [...nums][0]!;

  const usedColors = concrete.map((t) => t.face.color);
  if (new Set(usedColors).size !== usedColors.length) {
    return { ok: false, reason: "GROUP_DUPLICATE_COLOR" };
  }

  const remaining = COLORS_ORDER.filter((c) => !usedColors.includes(c));
  let cursor = 0;
  const resolved: ResolvedTile[] = tiles.map((id) => {
    const face = faceOf(id);
    if (face.kind === "num") return { id, color: face.color, num };
    const color = remaining[cursor++]!;
    return { id, color, num };
  });
  return { ok: true, kind: "group", resolved };
}

const COLORS_ORDER: Color[] = ["black", "red", "blue", "orange"];

/** Classify a single ordered meld. Size < 3 is always invalid. */
export function classifyMeld(tiles: TileId[]): MeldClassification {
  if (tiles.length < MIN_MELD_SIZE) {
    return { ok: false, reason: "MELD_TOO_SHORT" };
  }
  const run = tryRun(tiles);
  if (run) return run;
  const group = tryGroup(tiles);
  if (group) return group;
  return { ok: false, reason: "MELD_NOT_A_VALID_SET" };
}

export function isValidMeld(tiles: TileId[]): boolean {
  return classifyMeld(tiles).ok;
}

/**
 * Sum of a meld's values as played on the table — a joker counts as the
 * tile it stands in for, NOT 30. (The 30 is a joker's penalty value when
 * it's still on your rack at the end of the game; see score.ts.) This is
 * the number the 30-point initial meld threshold is measured against.
 * An invalid meld is worth nothing.
 */
export function meldValue(tiles: TileId[]): number {
  const c = classifyMeld(tiles);
  if (!c.ok) return 0;
  return c.resolved.reduce((sum, t) => sum + t.num, 0);
}
