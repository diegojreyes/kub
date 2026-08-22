import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ClientState, Table } from "@rumi/shared";
import { DraftEngine, type DropTarget } from "../draft/engine.js";
import {
  computeRackLayout,
  computeTableLayout,
  hitTestMeldHandle,
  hitTestTiles,
  MAX_SCALE,
  meldWidth,
  MIN_SCALE,
  resolveSnap,
  TABLE_H,
  TABLE_W,
  TILE_H,
  TILE_W,
  type SnapResult,
} from "./geometry.js";
import { clear, drawMeldHandle, drawMeldOutline, drawSnapHint, drawTable, drawTile, setupHiDPI } from "./draw.js";

const RACK_HEIGHT = 96;

type View = { scale: number; panX: number; panY: number };

/** What the pointer is currently doing. */
type Gesture =
  | { kind: "none" }
  | { kind: "pan"; startX: number; startY: number; panX: number; panY: number }
  /** Dragging a single tile out of the rack or off the table. */
  | { kind: "tile"; id: number; fromMeld: number | null; grabDX: number; grabDY: number }
  /** Dragging a whole set around the free-placement table. */
  | { kind: "meld"; meldIndex: number; grabDX: number; grabDY: number };

export function Board({
  state,
  onCommit,
  onDraw,
  onDraft,
}: {
  state: ClientState;
  onCommit: (baseVersion: number, melds: Table) => void;
  onDraw: () => void;
  onDraft: (melds: Table) => void;
}) {
  const engineRef = useRef<DraftEngine | null>(null);
  if (!engineRef.current) {
    const seat = state.seats.find((s) => s.id === state.you);
    engineRef.current = new DraftEngine(state.table, state.rack, seat?.melded ?? false, state.config.initialMeldThreshold);
  }
  const engine = engineRef.current;

  const [, forceRender] = useState(0);
  const rerender = useCallback(() => forceRender((n) => n + 1), []);
  useEffect(() => engine.onChange(rerender), [engine, rerender]);

  useEffect(() => {
    const seat = state.seats.find((s) => s.id === state.you);
    engine.sync(state.table, state.rack, seat?.melded ?? false, state.config.initialMeldThreshold);
  }, [engine, state]);

  const isYourTurn = state.turn === state.you && state.phase === "playing";

  const tableWrapRef = useRef<HTMLDivElement>(null);
  const tableCanvasRef = useRef<HTMLCanvasElement>(null);
  const rackCanvasRef = useRef<HTMLCanvasElement>(null);

  const [size, setSize] = useState({ w: 900, h: 520 });
  const [view, setView] = useState<View>({ scale: 0.6, panX: 0, panY: 0 });
  const [gesture, setGesture] = useState<Gesture>({ kind: "none" });
  /** Live position of the dragged tile, in table units. */
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [snap, setSnap] = useState<SnapResult | null>(null);

  const draft = engine.getDraft();
  const visibleRack = engine.visibleRack();
  const validity = engine.meldValidity();

  const layout = useMemo(() => computeTableLayout(draft), [draft]);
  const rackLayout = useMemo(
    () => computeRackLayout(visibleRack, size.w, RACK_HEIGHT),
    [visibleRack, size.w],
  );

  const fitView = useCallback((w: number, h: number): View => {
    // Math.max (cover), not Math.min (contain): the felt should fill the
    // wrap edge-to-edge with no surround-color letterboxing, even if that
    // crops a sliver of the virtual table's far edge on the tighter axis.
    // The full table is still reachable by panning/zooming out.
    const scale = Math.max(w / TABLE_W, h / TABLE_H);
    const clamped = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
    return {
      scale: clamped,
      panX: (w - TABLE_W * clamped) / 2,
      panY: (h - TABLE_H * clamped) / 2,
    };
  }, []);

  // Size the board to whatever space the layout gives it, and fit on first
  // measure so the whole table is visible before the player zooms in.
  const didFit = useRef(false);
  useLayoutEffect(() => {
    const el = tableWrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r || r.width < 1 || r.height < 1) return;
      const w = Math.floor(r.width);
      const h = Math.floor(r.height);
      setSize({ w, h });
      if (!didFit.current) {
        didFit.current = true;
        setView(fitView(w, h));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitView]);

  const toTable = useCallback(
    (clientX: number, clientY: number) => {
      const rect = tableCanvasRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - view.panX) / view.scale,
        y: (clientY - rect.top - view.panY) / view.scale,
      };
    },
    [view],
  );

  // ---------------------------------------------------------------- draw

  useEffect(() => {
    const canvas = tableCanvasRef.current;
    if (!canvas) return;
    const ctx = setupHiDPI(canvas, size.w, size.h);
    clear(ctx, size.w, size.h);

    ctx.save();
    ctx.translate(view.panX, view.panY);
    ctx.scale(view.scale, view.scale);

    drawTable(ctx, TABLE_W, TABLE_H);

    // Opponents' in-progress arrangements, ghosted underneath.
    const draggingId = gesture.kind === "tile" ? gesture.id : null;

    layout.boxes.forEach((box) => {
      const highlighted = snap?.kind === "join" && snap.meldIndex === box.meldIndex;
      drawMeldOutline(ctx, box, validity[box.meldIndex] ?? true, highlighted);
    });

    if (isYourTurn) {
      layout.boxes.forEach((box) => {
        drawMeldHandle(ctx, box, view.scale, gesture.kind === "meld" && gesture.meldIndex === box.meldIndex);
      });
    }

    layout.tiles.forEach((rect) => {
      if (rect.id === draggingId) return; // drawn last, under the cursor
      drawTile(ctx, rect);
    });

    if (snap?.kind === "new" && dragPos) {
      drawSnapHint(ctx, snap.x, snap.y, TILE_W, TILE_H, false);
    }

    if (draggingId !== null && dragPos) {
      drawTile(ctx, { id: draggingId, x: dragPos.x, y: dragPos.y, w: TILE_W, h: TILE_H, meldIndex: -1 }, { lifted: true });
    }

    ctx.restore();
  }, [layout, validity, view, size, gesture, dragPos, snap, isYourTurn]);

  useEffect(() => {
    const canvas = rackCanvasRef.current;
    if (!canvas) return;
    const ctx = setupHiDPI(canvas, size.w, RACK_HEIGHT);
    clear(ctx, size.w, RACK_HEIGHT);
    const draggingId = gesture.kind === "tile" ? gesture.id : null;
    rackLayout.tiles.forEach((rect) => {
      if (rect.id === draggingId) return;
      drawTile(ctx, rect);
    });
  }, [rackLayout, size.w, gesture]);

  // ------------------------------------------------------------- gestures

  function overRack(clientY: number): boolean {
    const r = rackCanvasRef.current?.getBoundingClientRect();
    return Boolean(r && clientY >= r.top);
  }

  function onTablePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toTable(e.clientX, e.clientY);

    if (isYourTurn) {
      // The corner handle takes priority — it deliberately overlaps the
      // first tile's corner, so it must win the hit-test there.
      const handleHit = hitTestMeldHandle(layout.boxes, p.x, p.y, view.scale);
      if (handleHit !== null) {
        const meld = draft[handleHit]!;
        setGesture({ kind: "meld", meldIndex: handleHit, grabDX: p.x - meld.x, grabDY: p.y - meld.y });
        return;
      }
    }

    const hit = hitTestTiles(layout.tiles, p.x, p.y);
    if (hit && isYourTurn) {
      // Shift-drag is a power-user shortcut for the same whole-set move.
      if (e.shiftKey) {
        const meld = draft[hit.meldIndex]!;
        setGesture({ kind: "meld", meldIndex: hit.meldIndex, grabDX: p.x - meld.x, grabDY: p.y - meld.y });
        return;
      }
      setGesture({ kind: "tile", id: hit.id, fromMeld: hit.meldIndex, grabDX: p.x - hit.x, grabDY: p.y - hit.y });
      setDragPos({ x: hit.x, y: hit.y });
      return;
    }
    setGesture({ kind: "pan", startX: e.clientX, startY: e.clientY, panX: view.panX, panY: view.panY });
  }

  function onRackPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!isYourTurn) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const r = e.currentTarget.getBoundingClientRect();
    const hit = hitTestTiles(rackLayout.tiles, e.clientX - r.left, e.clientY - r.top);
    if (!hit) return;
    setGesture({ kind: "tile", id: hit.id, fromMeld: null, grabDX: TILE_W / 2, grabDY: TILE_H / 2 });
    const p = toTable(e.clientX, e.clientY);
    setDragPos({ x: p.x - TILE_W / 2, y: p.y - TILE_H / 2 });
  }

  function onPointerMove(e: React.PointerEvent) {
    if (gesture.kind === "pan") {
      setView((v) => ({
        ...v,
        panX: gesture.panX + (e.clientX - gesture.startX),
        panY: gesture.panY + (e.clientY - gesture.startY),
      }));
      return;
    }
    if (gesture.kind === "meld") {
      const p = toTable(e.clientX, e.clientY);
      engine.moveMeld(gesture.meldIndex, p.x - gesture.grabDX, p.y - gesture.grabDY);
      return;
    }
    if (gesture.kind === "tile") {
      const p = toTable(e.clientX, e.clientY);
      const pos = { x: p.x - gesture.grabDX, y: p.y - gesture.grabDY };
      setDragPos(pos);
      if (overRack(e.clientY)) {
        setSnap(null);
      } else {
        setSnap(resolveSnap(draft, pos.x, pos.y, view.scale, gesture.fromMeld));
      }
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    if (gesture.kind === "tile") {
      const dest = resolveDrop(e.clientX, e.clientY, gesture);
      if (dest) engine.moveTile(gesture.id, dest);
      onDraft(engine.getDraft());
    } else if (gesture.kind === "meld") {
      onDraft(engine.getDraft());
    }
    setGesture({ kind: "none" });
    setDragPos(null);
    setSnap(null);
  }

  function resolveDrop(clientX: number, clientY: number, g: Extract<Gesture, { kind: "tile" }>): DropTarget | null {
    if (overRack(clientY)) {
      const r = rackCanvasRef.current!.getBoundingClientRect();
      return { type: "rack", index: rackLayout.insertAt(clientX - r.left) };
    }
    const p = toTable(clientX, clientY);
    const pos = { x: p.x - g.grabDX, y: p.y - g.grabDY };
    const result = resolveSnap(draft, pos.x, pos.y, view.scale, g.fromMeld);
    return result.kind === "join"
      ? { type: "join", meldIndex: result.meldIndex, insertAt: result.insertAt }
      : { type: "place", x: result.x, y: result.y };
  }

  function onWheel(e: React.WheelEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    setView((v) => {
      const factor = Math.exp(-e.deltaY * 0.0015);
      const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, v.scale * factor));
      // keep the point under the cursor fixed
      return {
        scale,
        panX: mx - ((mx - v.panX) / v.scale) * scale,
        panY: my - ((my - v.panY) / v.scale) * scale,
      };
    });
  }

  function zoomBy(factor: number) {
    setView((v) => {
      const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, v.scale * factor));
      const cx = size.w / 2;
      const cy = size.h / 2;
      return {
        scale,
        panX: cx - ((cx - v.panX) / v.scale) * scale,
        panY: cy - ((cy - v.panY) / v.scale) * scale,
      };
    });
  }

  const validation = engine.validate();
  const canEndTurn = isYourTurn && validation.ok;
  const canDraw = isYourTurn && !engine.isDirty() && state.poolCount > 0;
  const blockedReason = isYourTurn && engine.isDirty() && !validation.ok ? describeClientReject(validation.code) : null;

  return (
    <div className="board">
      <div className="board__table-wrap" ref={tableWrapRef}>
        <canvas
          ref={tableCanvasRef}
          className="board__table"
          onPointerDown={onTablePointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={onWheel}
        />
        <div className="board__zoom">
          <button type="button" onClick={() => zoomBy(1.25)} aria-label="Zoom in">
            +
          </button>
          <button type="button" onClick={() => zoomBy(0.8)} aria-label="Zoom out">
            −
          </button>
          <button type="button" onClick={() => setView(fitView(size.w, size.h))}>
            Fit
          </button>
        </div>
      </div>

      <div className="board__toolbar">
        <div className="board__status">
          {isYourTurn ? (
            blockedReason ? (
              <span className="board__hint board__hint--blocked">{blockedReason}</span>
            ) : (
              <span className="board__hint board__hint--ready">
                Your turn — drag tiles out; drop one near a set to join it, anywhere else to start a new one. Drag a
                set's corner handle to move the whole thing.
              </span>
            )
          ) : (
            <span className="board__hint">Waiting for the other players…</span>
          )}
        </div>
        <div className="board__buttons">
          <button type="button" onClick={() => engine.sortRackByRun()}>
            Sort runs
          </button>
          <button type="button" onClick={() => engine.sortRackByGroup()}>
            Sort groups
          </button>
          <button type="button" disabled={!engine.canUndo()} onClick={() => engine.undo()}>
            Undo
          </button>
          <button type="button" disabled={!engine.isDirty()} onClick={() => engine.reset()}>
            Reset
          </button>
          <button type="button" disabled={!canDraw} onClick={onDraw}>
            Draw tile
          </button>
          <button
            type="button"
            className="board__end-turn"
            disabled={!canEndTurn}
            onClick={() => onCommit(state.version, engine.getDraft())}
          >
            End turn
          </button>
        </div>
      </div>

      <canvas
        ref={rackCanvasRef}
        className="board__rack"
        style={{ height: RACK_HEIGHT }}
        onPointerDown={onRackPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />
    </div>
  );
}

function describeClientReject(code: string): string {
  switch (code) {
    case "NOTHING_PLAYED":
      return "Play at least one tile from your rack to end your turn.";
    case "INITIAL_MELD_TOO_LOW":
      return "Your first meld needs to total at least 30 points.";
    case "INITIAL_MELD_TOUCHED_TABLE":
      return "You can't rearrange the table before your own first meld.";
    case "MELD_TOO_SHORT":
      return "Every set needs at least 3 tiles.";
    case "RUN_NOT_CONSECUTIVE":
      return "A run has to be consecutive numbers in one color.";
    case "GROUP_DUPLICATE_COLOR":
      return "A group can't repeat a color.";
    default:
      return "That arrangement isn't legal yet.";
  }
}
