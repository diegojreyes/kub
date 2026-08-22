/**
 * The local sandbox a player rearranges freely before committing. Forks
 * the table on turn start, mutates only the fork, and validates against
 * the exact same function the server will run — see the plan's "turn
 * lifecycle" section for why this shape exists.
 */
import {
  classifyMeld,
  faceOf,
  isJoker,
  validateCommit,
  type Meld,
  type Table,
  type TileId,
  type ValidateCommitResult,
} from "@rumi/shared";
import { clampX, clampY, TILE_PITCH } from "../board/geometry.js";
import { arrangeMeld } from "./arrange.js";

export type DropTarget =
  /** Free placement: the tile becomes its own set exactly where dropped. */
  | { type: "place"; x: number; y: number }
  /** Proximity snap: the tile joins an existing set at a given slot. */
  | { type: "join"; meldIndex: number; insertAt: number }
  | { type: "rack"; index?: number };

export type DraftListener = () => void;

export class DraftEngine {
  private draft: Table;
  private history: Table[] = [];
  private serverTable: Table;
  private rack: TileId[];
  /** Client-local cosmetic ordering of the player's rack — independent of
   *  server order, so "sort by run/group" and drag-to-reorder feel real. */
  private rackOrder: TileId[];
  private melded: boolean;
  private threshold: number;
  private listeners = new Set<DraftListener>();

  constructor(serverTable: Table, rack: TileId[], melded: boolean, threshold: number) {
    this.serverTable = serverTable;
    this.draft = cloneTable(serverTable);
    this.rack = rack;
    this.rackOrder = [...rack];
    this.melded = melded;
    this.threshold = threshold;
  }

  /** Called whenever a fresh server state arrives. Only resets the draft
   *  if the authoritative table actually changed — otherwise an
   *  in-progress rearrangement would be clobbered by an unrelated
   *  broadcast (someone's rack count changing, a chat message, etc). */
  sync(serverTable: Table, rack: TileId[], melded: boolean, threshold: number) {
    const unchanged = sameTable(this.serverTable, serverTable);
    this.serverTable = serverTable;
    this.rack = rack;
    this.melded = melded;
    this.threshold = threshold;

    const rackSet = new Set(rack);
    this.rackOrder = this.rackOrder.filter((id) => rackSet.has(id));
    for (const id of rack) if (!this.rackOrder.includes(id)) this.rackOrder.push(id);

    if (unchanged) {
      this.emit();
      return;
    }
    this.draft = cloneTable(serverTable);
    this.history = [];
    this.emit();
  }

  onChange(listener: DraftListener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    this.listeners.forEach((l) => l());
  }

  getDraft(): Table {
    return this.draft;
  }

  /** Rack tiles not currently placed somewhere on the draft table, in the
   *  player's own cosmetic order. */
  visibleRack(): TileId[] {
    const used = new Set(this.draft.flatMap((m) => m.tiles));
    return this.rackOrder.filter((id) => !used.has(id));
  }

  meldIndexOf(id: TileId): number | null {
    const idx = this.draft.findIndex((m) => m.tiles.includes(id));
    return idx < 0 ? null : idx;
  }

  sortRackByRun() {
    const order: Record<string, number> = { black: 0, red: 1, blue: 2, orange: 3 };
    this.rackOrder.sort((a, b) => {
      if (isJoker(a) || isJoker(b)) return (isJoker(a) ? 1 : 0) - (isJoker(b) ? 1 : 0);
      const fa = faceOf(a) as { color: string; num: number };
      const fb = faceOf(b) as { color: string; num: number };
      return order[fa.color]! - order[fb.color]! || fa.num - fb.num;
    });
    this.emit();
  }

  sortRackByGroup() {
    const order: Record<string, number> = { black: 0, red: 1, blue: 2, orange: 3 };
    this.rackOrder.sort((a, b) => {
      if (isJoker(a) || isJoker(b)) return (isJoker(a) ? 1 : 0) - (isJoker(b) ? 1 : 0);
      const fa = faceOf(a) as { color: string; num: number };
      const fb = faceOf(b) as { color: string; num: number };
      return fa.num - fb.num || order[fa.color]! - order[fb.color]!;
    });
    this.emit();
  }

  canUndo(): boolean {
    return this.history.length > 0;
  }

  isDirty(): boolean {
    return !sameTable(this.draft, this.serverTable);
  }

  undo() {
    const prev = this.history.pop();
    if (prev) {
      this.draft = prev;
      this.emit();
    }
  }

  reset() {
    if (!this.isDirty()) return;
    this.history.push(this.draft);
    this.draft = cloneTable(this.serverTable);
    this.emit();
  }

  private snapshot() {
    this.history = [...this.history.slice(-49), cloneTable(this.draft)];
  }

  /** Move a whole set to a new position on the table. Purely cosmetic, but
   *  shared: positions travel with the commit. */
  moveMeld(meldIndex: number, x: number, y: number) {
    const meld = this.draft[meldIndex];
    if (!meld) return;
    this.snapshot();
    this.draft = this.draft.map((m, i) =>
      i === meldIndex ? { ...m, x: clampX(x, m.tiles.length), y: clampY(y) } : m,
    );
    this.emit();
  }

  moveTile(id: TileId, dest: DropTarget) {
    this.snapshot();

    // Pull the tile out of wherever it currently sits.
    let next: Table = this.draft.map((m) => ({ ...m, tiles: m.tiles.filter((t) => t !== id) }));

    if (dest.type === "join") {
      const target = next[dest.meldIndex];
      if (target) {
        const withTile = [...target.tiles];
        withTile.splice(Math.min(dest.insertAt, withTile.length), 0, id);
        // Growing leftwards should visually extend to the left rather than
        // shoving the whole set sideways.
        const prependShift = dest.insertAt === 0 && target.tiles.length > 0 ? TILE_PITCH : 0;
        next = next.map((m, i) =>
          i === dest.meldIndex
            ? { tiles: arrangeMeld(withTile), x: clampX(m.x - prependShift, withTile.length), y: m.y }
            : m,
        );
      }
    } else if (dest.type === "place") {
      next = [...next, { tiles: [id], x: clampX(dest.x, 1), y: clampY(dest.y) }];
    } else if (dest.type === "rack") {
      this.rackOrder = this.rackOrder.filter((t) => t !== id);
      const idx = Math.max(0, Math.min(dest.index ?? this.rackOrder.length, this.rackOrder.length));
      this.rackOrder.splice(idx, 0, id);
    }

    this.draft = next.filter((m) => m.tiles.length > 0);
    this.emit();
  }

  /** Per-meld validity, for red-outlining an in-progress arrangement. */
  meldValidity(): boolean[] {
    return this.draft.map((m) => classifyMeld(m.tiles).ok);
  }

  validate(): ValidateCommitResult {
    return validateCommit({
      prev: this.serverTable,
      next: this.draft,
      rack: this.rack,
      melded: this.melded,
      initialMeldThreshold: this.threshold,
    });
  }
}

function cloneTable(table: Table): Table {
  return table.map((m) => ({ tiles: [...m.tiles], x: m.x, y: m.y }));
}

function normalize(table: Table) {
  return table
    .map((m: Meld) => ({ tiles: [...m.tiles].sort((a, b) => a - b), x: Math.round(m.x), y: Math.round(m.y) }))
    .sort((a, b) => (a.tiles[0] ?? -1) - (b.tiles[0] ?? -1));
}

function sameTable(a: Table, b: Table): boolean {
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}
