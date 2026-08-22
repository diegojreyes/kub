/**
 * Pure geometry for the free-placement table.
 *
 * Melds live at absolute (x, y) positions in TABLE UNITS — a virtual
 * coordinate space shared by every client, so a set dropped bottom-left
 * on a laptop appears bottom-left on a phone. Each client picks its own
 * `scale` to map table units onto its canvas.
 *
 * No canvas access, no DOM: this is what makes hit-testing, snapping and
 * rendering all read the exact same numbers, and what makes it testable.
 */
import type { Meld, TileId } from "@rumi/shared";

/**
 * The virtual table. Mirrored server-side for clamping (see room.ts).
 *
 * Deliberately landscape (roughly 9:4): the play area is a wide, short
 * strip once the toolbar and rack take their share of the viewport, and
 * "fit the whole table" scales by whichever axis is tighter. A squarer
 * table would be limited by height on every normal screen and render the
 * tiles far smaller than they need to be. This still holds ~50 sets,
 * which is well beyond any real game.
 */
export const TABLE_W = 1400;
export const TABLE_H = 620;

export const TILE_W = 44;
export const TILE_H = 60;
export const IN_MELD_GAP = 3;
export const TILE_PITCH = TILE_W + IN_MELD_GAP;

/**
 * How close (in SCREEN pixels) a dragged tile must come to an existing set
 * before it sticks to it. Converted to table units with the live scale, so
 * the "magnetism" feels identical whether you're zoomed out on a 4K
 * monitor or zoomed in on a phone — which is what makes it resolution
 * independent rather than merely resolution dependent.
 */
export const SNAP_PX = 34;

export const MIN_SCALE = 0.2;
export const MAX_SCALE = 2.2;

/**
 * Size (in SCREEN pixels, like SNAP_PX) of the grab handle at a set's
 * top-left corner — the affordance for picking up the whole set instead
 * of a single tile. Kept as a corner rather than "anywhere on the set" so
 * it never competes with grabbing an individual tile out of the middle.
 */
export const MELD_HANDLE_PX = 20;

export type TileRect = { id: TileId; x: number; y: number; w: number; h: number; meldIndex: number };
export type MeldBox = { meldIndex: number; x: number; y: number; w: number; h: number };

export type TableLayout = { tiles: TileRect[]; boxes: MeldBox[] };

export function meldWidth(size: number): number {
  return size <= 0 ? TILE_W : size * TILE_W + (size - 1) * IN_MELD_GAP;
}

/** Absolute layout: each meld runs left-to-right from its own origin. */
export function computeTableLayout(melds: Meld[]): TableLayout {
  const tiles: TileRect[] = [];
  const boxes: MeldBox[] = [];

  melds.forEach((meld, meldIndex) => {
    boxes.push({
      meldIndex,
      x: meld.x - 5,
      y: meld.y - 5,
      w: meldWidth(meld.tiles.length) + 10,
      h: TILE_H + 10,
    });
    meld.tiles.forEach((id, i) => {
      tiles.push({ id, x: meld.x + i * TILE_PITCH, y: meld.y, w: TILE_W, h: TILE_H, meldIndex });
    });
  });

  return { tiles, boxes };
}

export function hitTestTiles(rects: TileRect[], px: number, py: number): TileRect | null {
  for (let i = rects.length - 1; i >= 0; i--) {
    const r = rects[i]!;
    if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return r;
  }
  return null;
}

/**
 * Is (px, py) within the drag handle at a set's top-left corner? Checked
 * BEFORE individual-tile hit-testing, since the handle deliberately
 * overlaps the first tile's corner — a small, precise target beats a
 * modifier key for discoverability.
 */
export function hitTestMeldHandle(boxes: MeldBox[], px: number, py: number, scale: number): number | null {
  const size = MELD_HANDLE_PX / scale;
  for (let i = boxes.length - 1; i >= 0; i--) {
    const b = boxes[i]!;
    if (px >= b.x && px <= b.x + size && py >= b.y && py <= b.y + size) return b.meldIndex;
  }
  return null;
}

export type SnapResult =
  | { kind: "join"; meldIndex: number; insertAt: number }
  | { kind: "new"; x: number; y: number };

/**
 * Decide what happens when a tile is released with its top-left at
 * (dropX, dropY) in table units.
 *
 * A set "captures" the tile only when the dragged tile's rectangle comes
 * within `snapDist` of that set's rectangle on both axes. Otherwise the
 * tile stays exactly where it was dropped, as a new set of its own —
 * which is what makes the table free-form rather than a grid.
 *
 * `excludeMeld` is the meld the tile is currently being dragged out of, so
 * that pulling a tile a short way off its own set doesn't immediately
 * re-snap it back.
 */
export function resolveSnap(
  melds: Meld[],
  dropX: number,
  dropY: number,
  scale: number,
  excludeMeld: number | null,
): SnapResult {
  const snapDist = SNAP_PX / scale;
  const tileL = dropX;
  const tileR = dropX + TILE_W;
  const tileCX = dropX + TILE_W / 2;
  const tileCY = dropY + TILE_H / 2;

  let bestIndex = -1;
  let bestDist = Infinity;

  for (let meldIndex = 0; meldIndex < melds.length; meldIndex++) {
    const meld = melds[meldIndex]!;
    if (meld.tiles.length === 0) continue;
    if (meldIndex === excludeMeld && meld.tiles.length === 1) continue; // its own solo set

    const meldL = meld.x;
    const meldR = meld.x + meldWidth(meld.tiles.length);
    const meldCY = meld.y + TILE_H / 2;

    const dy = Math.abs(tileCY - meldCY);
    if (dy > TILE_H / 2 + snapDist) continue;

    // Horizontal gap between the two rectangles; 0 when they overlap.
    const dx = tileL > meldR ? tileL - meldR : meldL > tileR ? meldL - tileR : 0;
    if (dx > snapDist) continue;

    const dist = Math.hypot(dx, dy);
    if (dist < bestDist) {
      bestDist = dist;
      bestIndex = meldIndex;
    }
  }

  if (bestIndex < 0) {
    return { kind: "new", x: clampX(dropX, 1), y: clampY(dropY) };
  }

  const target = melds[bestIndex]!;
  return { kind: "join", meldIndex: bestIndex, insertAt: insertionIndex(target, tileCX) };
}

/** Which slot in a meld a tile centred at `centerX` belongs in. */
export function insertionIndex(meld: Meld, centerX: number): number {
  for (let i = 0; i < meld.tiles.length; i++) {
    const slotCenter = meld.x + i * TILE_PITCH + TILE_W / 2;
    if (centerX < slotCenter) return i;
  }
  return meld.tiles.length;
}

export function clampX(x: number, tileCount: number): number {
  return Math.min(Math.max(x, 0), Math.max(0, TABLE_W - meldWidth(tileCount)));
}

export function clampY(y: number): number {
  return Math.min(Math.max(y, 0), Math.max(0, TABLE_H - TILE_H));
}

// ------------------------------------------------------------------ rack

export type RackLayout = { tiles: TileRect[]; scale: number; insertAt(px: number): number };

/**
 * The rack stays a simple left-to-right strip — it's the surface you
 * shuffle while thinking, so predictable ordering beats free placement.
 * It scales down to keep a full 14-tile rack on one row on narrow screens.
 */
export function computeRackLayout(rack: TileId[], containerWidth: number, containerHeight: number): RackLayout {
  const count = Math.max(rack.length, 1);
  const padding = 10;
  const fitScale = (containerWidth - padding * 2) / (count * TILE_PITCH);
  const heightScale = (containerHeight - padding * 2) / TILE_H;
  const scale = Math.max(0.42, Math.min(1, fitScale, heightScale));

  const pitch = TILE_PITCH * scale;
  const w = TILE_W * scale;
  const h = TILE_H * scale;
  const y = (containerHeight - h) / 2;

  const tiles: TileRect[] = rack.map((id, i) => ({
    id,
    x: padding + i * pitch,
    y,
    w,
    h,
    meldIndex: -1,
  }));

  return {
    tiles,
    scale,
    insertAt(px: number) {
      for (let i = 0; i < rack.length; i++) {
        if (px < padding + i * pitch + w / 2) return i;
      }
      return rack.length;
    },
  };
}
