/**
 * Direct canvas drawing. At ~106 tiles a full repaint every frame is cheap
 * enough that there's no need for dirty-rect tricks or a pre-rendered
 * atlas — this just draws.
 */
import { faceOf, isJoker, type Color, type TileId } from "@rumi/shared";
import { MELD_HANDLE_PX, type MeldBox, type TileRect } from "./geometry.js";

const INK: Record<Color, string> = {
  black: "#1B1D21",
  red: "#C0392E",
  blue: "#1D5FA6",
  orange: "#CF6C15",
};

const TILE_FACE = "#F1ECE0";
const TILE_FACE_DRAGGING = "#FFFDF6";
const TILE_EDGE = "#C9BFA9";
const TILE_SHADE = "#CFC6B1";

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export type TileStyle = { lifted?: boolean; ghost?: boolean; dim?: boolean };

export function drawTile(ctx: CanvasRenderingContext2D, rect: TileRect, style: TileStyle = {}) {
  const { x, y, w, h } = rect;
  const face = faceOf(rect.id);
  const joker = isJoker(rect.id);

  ctx.save();
  if (style.ghost) ctx.globalAlpha = 0.55;
  if (style.dim) ctx.globalAlpha = 0.35;

  if (style.lifted) {
    // A held tile floats above the table.
    ctx.shadowColor = "rgba(0,0,0,0.35)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 5;
  }

  roundRect(ctx, x, y, w, h, 5);
  ctx.fillStyle = style.lifted ? TILE_FACE_DRAGGING : TILE_FACE;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.lineWidth = 1;
  ctx.strokeStyle = TILE_EDGE;
  ctx.stroke();

  // bottom bevel
  roundRect(ctx, x, y + h - 5, w, 5, 3);
  ctx.fillStyle = TILE_SHADE;
  ctx.fill();

  if (style.lifted) {
    ctx.save();
    roundRect(ctx, x - 1.5, y - 1.5, w + 3, h + 3, 6);
    ctx.strokeStyle = "#1D5FA6";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  const color = face.kind === "num" ? INK[face.color] : INK.red;
  ctx.fillStyle = color;
  ctx.font = `700 ${Math.round(h * 0.4)}px Archivo, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const label = joker ? "J" : String((face as { num: number }).num);
  ctx.fillText(label, x + w / 2, y + h * 0.42);

  if (!joker) {
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h * 0.72, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.globalAlpha = (style.ghost ? 0.55 : 1) * 0.55;
    ctx.fill();
  }

  ctx.restore();
}

export function drawMeldOutline(ctx: CanvasRenderingContext2D, box: MeldBox, valid: boolean, highlighted: boolean) {
  ctx.save();
  roundRect(ctx, box.x, box.y, box.w, box.h, 8);
  if (highlighted) {
    ctx.fillStyle = "rgba(29,95,166,0.10)";
    ctx.fill();
  }
  ctx.lineWidth = valid ? 1 : 2;
  ctx.strokeStyle = valid ? "rgba(120,110,90,0.35)" : "#C0392E";
  if (!valid) ctx.setLineDash([4, 3]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

/**
 * The grab handle for moving a whole set, at its top-left corner. Drawn
 * at MELD_HANDLE_PX / scale so — like the snap radius — it reads as the
 * same physical size on screen at any zoom level.
 */
export function drawMeldHandle(ctx: CanvasRenderingContext2D, box: MeldBox, scale: number, active: boolean) {
  const size = MELD_HANDLE_PX / scale;
  ctx.save();
  roundRect(ctx, box.x - 1, box.y - 1, size, size, 6);
  ctx.fillStyle = active ? "#1D5FA6" : "rgba(30,30,28,0.5)";
  ctx.fill();

  // A 2x2 grip-dot pattern, the universal "drag me" affordance.
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  const pad = size * 0.28;
  const dot = size * 0.1;
  [pad, size - pad - 1].forEach((dx) => {
    [pad, size - pad - 1].forEach((dy) => {
      ctx.beginPath();
      ctx.arc(box.x - 1 + dx, box.y - 1 + dy, dot, 0, Math.PI * 2);
      ctx.fill();
    });
  });
  ctx.restore();
}

/** Outline showing where a free-placed tile will land as its own new set. */
export function drawSnapHint(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, joining: boolean) {
  ctx.save();
  roundRect(ctx, x - 3, y - 3, w + 6, h + 6, 7);
  ctx.strokeStyle = joining ? "#1D5FA6" : "rgba(90,80,60,0.5)";
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

/** The felt playing surface, with a subtle border so its edges read. */
export function drawTable(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.save();
  roundRect(ctx, 0, 0, w, h, 12);
  ctx.fillStyle = "#E7E0CE";
  ctx.fill();
  ctx.strokeStyle = "rgba(120,105,75,0.45)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

export function clear(ctx: CanvasRenderingContext2D, w: number, h: number, bg?: string) {
  if (bg) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
  } else {
    ctx.clearRect(0, 0, w, h);
  }
}

export function setupHiDPI(canvas: HTMLCanvasElement, cssW: number, cssH: number) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(cssW * dpr));
  canvas.height = Math.max(1, Math.round(cssH * dpr));
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

export { INK, TILE_FACE };
export type { TileId };
