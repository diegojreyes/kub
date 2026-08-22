/**
 * validateCommit — the one function every proposed turn must pass.
 *
 * The client runs this locally for instant feedback while a player drags
 * tiles around; the server runs the exact same function on the exact same
 * inputs before ever touching authoritative state. Untrusted input, always.
 *
 * Checks, in order:
 *   1. Conservation   — nothing vanished from the table; anything new came
 *                        from the player's own rack.
 *   2. Meld legality  — every meld on the resulting table is a valid run
 *                        or group of size >= 3.
 *   3. Played > 0     — rearranging the table without contributing a tile
 *                        from your rack is not a turn.
 *   4. Initial meld   — before a player's first meld, every existing table
 *                        meld must survive untouched, all played tiles must
 *                        form entirely new melds, and those new melds must
 *                        sum to >= the room's initial-meld threshold.
 *
 * A note on joker retrieval: the rules allow taking a joker out of an
 * existing meld once you've made your initial meld, as long as you replace
 * it with the real tile it stood in for. There's no separate check for
 * that here — it falls out of checks 1 and 2 for free. If a joker leaves a
 * meld, conservation still requires every other tile from that meld to be
 * present in `next`, and meld-legality still requires wherever they end up
 * to form a valid run/group of size >= 3. The only way to satisfy both is
 * to either keep the joker's slot filled with a matching tile, or fold the
 * remainder into another legal meld — which is exactly the rule in
 * practice. Check 4 separately forbids this before the initial meld, since
 * it requires prior melds to stay untouched.
 */

import { classifyMeld, meldValue } from "./sets.js";
import type { TileId } from "./tiles.js";

/**
 * A meld sitting at a position on the shared table. `x`/`y` are the
 * top-left corner in TABLE UNITS — a resolution-independent virtual
 * coordinate space (see TABLE_W/TABLE_H in the client's geometry module)
 * so that every client agrees on the arrangement regardless of its own
 * window size or zoom level. Positions are presentational: the rules
 * engine below reads only `tiles`.
 */
export type Meld = { tiles: TileId[]; x: number; y: number };

export type Table = Meld[];

export type RejectCode =
  | "MELD_TOO_SHORT"
  | "MELD_NOT_A_VALID_SET"
  | "RUN_NOT_CONSECUTIVE"
  | "RUN_OUT_OF_RANGE"
  | "GROUP_DUPLICATE_COLOR"
  | "TILE_NOT_YOURS"
  | "TABLE_TILE_MISSING"
  | "TABLE_TILE_DUPLICATED"
  | "NOTHING_PLAYED"
  | "INITIAL_MELD_TOUCHED_TABLE"
  | "INITIAL_MELD_NOT_NEW"
  | "INITIAL_MELD_TOO_LOW";

export type ValidateCommitArgs = {
  prev: Table;
  next: Table;
  rack: TileId[];
  melded: boolean;
  initialMeldThreshold?: number; // default 30
};

export type ValidateCommitResult =
  | { ok: true; played: TileId[] }
  | { ok: false; code: RejectCode };

function tileSetKey(tiles: TileId[]): string {
  return [...tiles].sort((a, b) => a - b).join(",");
}

export function validateCommit(args: ValidateCommitArgs): ValidateCommitResult {
  const { prev, next, rack, melded } = args;
  const threshold = args.initialMeldThreshold ?? 30;

  const prevTiles = new Set(prev.flatMap((m) => m.tiles));
  const nextTiles = new Set(next.flatMap((m) => m.tiles));
  const rackSet = new Set(rack);

  // Every table tile must appear exactly once across next's melds.
  const seen = new Set<TileId>();
  for (const meld of next) {
    for (const id of meld.tiles) {
      if (seen.has(id)) return { ok: false, code: "TABLE_TILE_DUPLICATED" };
      seen.add(id);
    }
  }

  // 1a. Nothing vanishes from the table.
  for (const id of prevTiles) {
    if (!nextTiles.has(id)) return { ok: false, code: "TABLE_TILE_MISSING" };
  }

  // 1b. Anything new on the table must come from the player's own rack.
  const played: TileId[] = [];
  for (const id of nextTiles) {
    if (!prevTiles.has(id)) {
      if (!rackSet.has(id)) return { ok: false, code: "TILE_NOT_YOURS" };
      played.push(id);
    }
  }

  // 3. Something was played.
  if (played.length === 0) return { ok: false, code: "NOTHING_PLAYED" };

  // 2. Every meld in `next` is legal.
  for (const meld of next) {
    const c = classifyMeld(meld.tiles);
    if (!c.ok) return { ok: false, code: c.reason as RejectCode };
  }

  // 4. Initial meld restrictions.
  if (!melded) {
    const nextKeys = new Set(next.map((m) => tileSetKey(m.tiles)));
    for (const meld of prev) {
      if (!nextKeys.has(tileSetKey(meld.tiles))) {
        return { ok: false, code: "INITIAL_MELD_TOUCHED_TABLE" };
      }
    }
    const prevKeys = new Set(prev.map((m) => tileSetKey(m.tiles)));
    const newMelds = next.filter((meld) => !prevKeys.has(tileSetKey(meld.tiles)));
    const newMeldTiles = new Set(newMelds.flatMap((m) => m.tiles));
    for (const id of played) {
      if (!newMeldTiles.has(id)) return { ok: false, code: "INITIAL_MELD_NOT_NEW" };
    }
    const sum = newMelds.reduce((s, m) => s + meldValue(m.tiles), 0);
    if (sum < threshold) return { ok: false, code: "INITIAL_MELD_TOO_LOW" };
  }

  return { ok: true, played };
}
