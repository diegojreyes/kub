/**
 * Auto-sort heuristic applied to a meld right after a tile is dropped into
 * it. The player drags roughly onto a group; this decides where the tile
 * actually lands so runs stay in ascending order and jokers fall into the
 * gap that makes the meld valid whenever one exists. Purely cosmetic —
 * validateCommit doesn't care about order except insofar as order IS the
 * run's meaning, which is exactly why this exists.
 */
import { faceOf, isJoker, type TileId } from "@rumi/shared";

function byNumAscending(a: TileId, b: TileId) {
  const fa = faceOf(a);
  const fb = faceOf(b);
  const na = fa.kind === "num" ? fa.num : 0;
  const nb = fb.kind === "num" ? fb.num : 0;
  return na - nb;
}

export function arrangeMeld(tiles: TileId[]): TileId[] {
  const concrete = tiles.filter((id) => !isJoker(id));
  const jokers = tiles.filter((id) => isJoker(id));
  if (concrete.length === 0) return tiles; // nothing to go on, leave as-is

  const faces = concrete.map((id) => faceOf(id));
  const nums = new Set(faces.map((f) => (f.kind === "num" ? f.num : -1)));
  const colors = new Set(faces.map((f) => (f.kind === "num" ? f.color : "")));

  // Looks like a group candidate: same number, distinct-ish colors.
  if (nums.size === 1 && colors.size === concrete.length) {
    return [...concrete, ...jokers];
  }

  // Otherwise treat it as a run candidate: same color, sort by number,
  // and slot jokers into internal gaps first, then extend either end.
  const sorted = [...concrete].sort(byNumAscending);
  const sortedNums = sorted.map((id) => (faceOf(id) as { num: number }).num);
  for (let i = 1; i < sortedNums.length; i++) {
    if (sortedNums[i] === sortedNums[i - 1]) return [...sorted, ...jokers]; // duplicate num: not a run, give up gracefully
  }

  const first = sortedNums[0]!;
  const last = sortedNums[sortedNums.length - 1]!;
  const span = last - first + 1;
  const internalGaps = span - sorted.length;

  // Not enough jokers to bridge the internal gaps — hand back a best-effort
  // ordering; validateCommit will reject it and the UI will show why.
  if (internalGaps > jokers.length) return [...sorted, ...jokers];

  // Which side of the run did the player drop each joker on? A joker can
  // legally stand for the tile below the run OR above it, and since it
  // counts toward the 30-point initial meld at the value it represents,
  // that choice is the player's to make — so honour where they dropped it
  // rather than silently picking a side for them.
  const firstConcreteIdx = tiles.findIndex((id) => !isJoker(id));
  const lastConcreteIdx = tiles.length - 1 - [...tiles].reverse().findIndex((id) => !isJoker(id));
  let below = 0;
  let above = 0;
  let middle = 0;
  tiles.forEach((id, i) => {
    if (!isJoker(id)) return;
    if (i < firstConcreteIdx) below++;
    else if (i > lastConcreteIdx) above++;
    else middle++;
  });

  // Internal gaps are filled from the middle jokers first, then borrowed
  // from whichever end has spares.
  let needed = internalGaps;
  const takeMiddle = Math.min(middle, needed);
  middle -= takeMiddle;
  needed -= takeMiddle;
  const takeAbove = Math.min(above, needed);
  above -= takeAbove;
  needed -= takeAbove;
  below -= needed;
  // Middle jokers with no gap left to fill spill to the high end.
  above += middle;

  let start = first - below;
  let end = last + above;
  if (start < 1) {
    end += 1 - start;
    start = 1;
  }
  if (end > 13) {
    start -= end - 13;
    end = 13;
  }
  if (start < 1) return [...sorted, ...jokers]; // can't fit inside 1..13

  const bucket: (TileId | null)[] = new Array(end - start + 1).fill(null);
  for (const id of sorted) {
    const num = (faceOf(id) as { num: number }).num;
    bucket[num - start] = id;
  }
  // Jokers keep their left-to-right order, so one dropped on the left
  // lands in a left-hand slot.
  const pool = [...jokers];
  return bucket.map((slot) => slot ?? pool.shift()!);
}
