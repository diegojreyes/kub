/**
 * Game transitions — a faithful port of packages/server/src/room.ts with
 * two structural changes for Deno Deploy:
 *
 *  1. No timers and no sockets. The original armed setTimeouts (turn timer,
 *     disconnect grace) and pushed directly to ws connections. Here every
 *     deadline is data on the doc (`state.turnEndsAt`, `grace`, `lastSeen`)
 *     and sweep() enforces them lazily — any isolate can do it, whenever
 *     it's next in contact with the room.
 *
 *  2. Broadcasts are event-tail appends instead of direct sends. Callers
 *     persist via mutateRoom(); kv.watch() fans the new doc out to every
 *     connected isolate, which projects per-seat views locally.
 *
 * The rules themselves (validateCommit + helpers) come from @rumi/shared
 * untouched, exactly as in the Node server.
 */
import {
  DEFAULT_ROOM_CONFIG,
  freshDeckIds,
  scoreGame,
  shuffle,
  validateCommit,
  type GameState,
  type SeatId,
  type ServerMessage,
  type Table,
} from "../../shared/src/index.ts";
import { appendEvent, touch, type RoomDoc } from "./doc.ts";

/** The virtual table's bounds, mirrored from the client's geometry module.
 *  Positions are presentational, but they're still client-supplied, so
 *  they get clamped rather than trusted. */
const TABLE_W = 1400;
const TABLE_H = 620;

export const RECONNECT_GRACE_MS = 10 * 60 * 1000; // 10 minutes, per plan
export const STALE_CONN_MS = 3 * 60 * 1000; // zombie-seat healing

export function clampMelds(melds: Table): Table {
  return melds.map((meld) => ({
    tiles: meld.tiles,
    x: Math.min(Math.max(meld.x, 0), TABLE_W),
    y: Math.min(Math.max(meld.y, 0), TABLE_H),
  }));
}

type Ok = { ok: true };
type Fail = { ok: false; code?: string; message: string };

function seatOf(doc: RoomDoc, connId: SeatId) {
  return doc.state.seats.find((s) => s.id === connId) ?? null;
}

// ---------------------------------------------------------------- seats

/** A connection announced itself (fresh join or reconnect). */
export function applyJoin(doc: RoomDoc, seatId: SeatId, nick: string): void {
  const now = Date.now();
  touch(doc);
  delete doc.grace[seatId];
  doc.lastSeen[seatId] = now;
  const seat = seatOf(doc, seatId);
  if (seat) {
    seat.connected = true;
    seat.nick = nick;
    appendEvent(doc, { t: "event", kind: "joined", seat: seatId });
  }
}

/** Presence ping — cheap, called at most ~once/min per player by the hub. */
export function applyHeartbeat(doc: RoomDoc, seatId: SeatId): void {
  doc.lastSeen[seatId] = Date.now();
}

/** Connection dropped. Returns false when the identity was never seated. */
export function applyDisconnect(doc: RoomDoc, seatId: SeatId): boolean {
  const seat = seatOf(doc, seatId);
  if (!seat) return false;
  touch(doc);
  seat.connected = false;
  doc.lastSeen[seatId] = Date.now();
  doc.grace[seatId] = Date.now() + RECONNECT_GRACE_MS;
  appendEvent(doc, { t: "event", kind: "disconnected", seat: seatId });
  return true;
}

export function sit(doc: RoomDoc, connId: SeatId, nick: string): Ok | Fail {
  if (doc.state.phase !== "lobby") return { ok: false, message: "The game has already started." };
  const existing = seatOf(doc, connId);
  if (existing) {
    existing.nick = nick; // re-sitting updates the nickname
    return { ok: true };
  }
  if (doc.state.seats.length >= 4) return { ok: false, message: "This table is full (max 4 players)." };
  touch(doc);
  doc.lastSeen[connId] = Date.now();
  doc.state.seats.push({
    id: connId,
    nick,
    connected: true,
    melded: false,
    rackCount: 0,
    isHost: doc.state.seats.length === 0,
  });
  doc.state.version++;
  return { ok: true };
}

export function stand(doc: RoomDoc, connId: SeatId): void {
  if (doc.state.phase !== "lobby") return;
  touch(doc);
  doc.state.seats = doc.state.seats.filter((s) => s.id !== connId);
  doc.state.readySeats = doc.state.readySeats.filter((id) => id !== connId);
  if (doc.state.seats.length > 0) doc.state.seats[0]!.isHost = true;
  doc.state.version++;
}

export function ready(doc: RoomDoc, connId: SeatId, value: boolean): void {
  if (doc.state.phase !== "lobby" || !seatOf(doc, connId)) return;
  touch(doc);
  const set = new Set(doc.state.readySeats);
  if (value) set.add(connId);
  else set.delete(connId);
  doc.state.readySeats = [...set];
  doc.state.version++;
}

// ----------------------------------------------------------------- game

export function start(doc: RoomDoc, connId: SeatId): Ok | Fail {
  if (doc.state.seats[0]?.id !== connId) return { ok: false, message: "Only the host can start the game." };
  if (doc.state.phase === "playing") return { ok: false, message: "The game has already started." };
  if (doc.state.seats.length < 2) return { ok: false, message: "Need at least 2 players." };
  const allReady = doc.state.seats.every((s) => doc.state.readySeats.includes(s.id));
  if (!allReady) return { ok: false, message: "Not everyone is ready yet." };

  touch(doc);
  const deck = shuffle(freshDeckIds());
  let cursor = 0;
  const racks: GameState["racks"] = {};
  for (const seat of doc.state.seats) {
    racks[seat.id] = deck.slice(cursor, cursor + doc.state.config.tilesDealt);
    cursor += doc.state.config.tilesDealt;
    seat.rackCount = doc.state.config.tilesDealt;
    seat.melded = false;
  }
  doc.state.pool = deck.slice(cursor);
  doc.state.racks = racks;
  doc.state.table = [];
  doc.state.phase = "playing";
  doc.state.winner = null;
  doc.state.finalScores = null;
  doc.state.turn = doc.state.seats[0]!.id;
  armTurnDeadline(doc);
  doc.state.version++;
  return { ok: true };
}

export function commit(
  doc: RoomDoc,
  connId: SeatId,
  baseVersion: number,
  melds: Table,
): Ok | Fail {
  if (doc.state.phase !== "playing") return { ok: false, code: "NOT_PLAYING", message: "The game isn't running." };
  if (doc.state.turn !== connId) return { ok: false, code: "NOT_YOUR_TURN", message: "It isn't your turn." };
  if (baseVersion !== doc.state.version) {
    return { ok: false, code: "STALE_VERSION", message: "The table changed — your move no longer applies. Try again." };
  }
  const seat = seatOf(doc, connId);
  const rack = doc.state.racks[connId] ?? [];
  if (!seat) return { ok: false, code: "NOT_SEATED", message: "You're not seated at this table." };

  const next = clampMelds(melds);
  const result = validateCommit({
    prev: doc.state.table,
    next,
    rack,
    melded: seat.melded,
    initialMeldThreshold: doc.state.config.initialMeldThreshold,
  });
  if (!result.ok) {
    return { ok: false, code: result.code, message: describeRejection(result.code) };
  }

  touch(doc);
  doc.lastSeen[connId] = Date.now();
  const played = new Set(result.played);
  doc.state.table = next;
  doc.state.racks[connId] = rack.filter((id) => !played.has(id));
  seat.melded = true;
  seat.rackCount = doc.state.racks[connId]!.length;
  doc.state.version++;

  if (seat.rackCount === 0) {
    endGame(doc, connId);
  } else {
    appendEvent(doc, { t: "event", kind: "melded", seat: connId });
    advanceTurn(doc);
  }
  return { ok: true };
}

export function draw(doc: RoomDoc, connId: SeatId): Ok | Fail {
  if (doc.state.phase !== "playing") return { ok: false, code: "NOT_PLAYING", message: "The game isn't running." };
  if (doc.state.turn !== connId) return { ok: false, code: "NOT_YOUR_TURN", message: "It isn't your turn." };
  touch(doc);
  doc.lastSeen[connId] = Date.now();
  performDraw(doc, connId);
  return { ok: true };
}

/** Draft relays are allowed only for the active player when previews are on. */
export function relayAllowed(doc: RoomDoc, connId: SeatId): boolean {
  return doc.state.config.showDraftPreviews && doc.state.turn === connId;
}

// ------------------------------------------------------- lazy timers

/**
 * Lazy timer enforcement — replaces every setTimeout the Node server used.
 * Returns whether anything changed (and is therefore worth persisting).
 */
export function sweep(doc: RoomDoc, now = Date.now()): boolean {
  let changed = healStaleSeats(doc, now);
  if (doc.state.phase !== "playing") {
    if (changed) touch(doc);
    return changed;
  }

  for (const [seatId, deadline] of Object.entries(doc.grace)) {
    if (now < deadline) continue;
    delete doc.grace[seatId];
    changed = true;
    // If it was their turn, keep the game moving rather than stalling.
    autoDrawIfStillTheirTurn(doc, seatId as SeatId, "auto-drew after going offline");
  }

  const turnEndsAt = doc.state.turnEndsAt;
  if (turnEndsAt && now >= turnEndsAt && doc.state.turn) {
    const turnSeat = doc.state.turn;
    performDraw(doc, turnSeat);
    appendEvent(doc, { t: "event", kind: "penalized", seat: turnSeat, detail: "turn timer expired" });
    changed = true;
  }

  if (changed) touch(doc);
  return changed;
}

/** Zombie healing: an isolate that died never fired close events, so its
 *  seats still read connected. If nobody has heard from them in a while,
 *  flip them offline and start their grace window. */
function healStaleSeats(doc: RoomDoc, now: number): boolean {
  let changed = false;
  for (const seat of doc.state.seats) {
    if (!seat.connected) continue;
    if (now - (doc.lastSeen[seat.id] ?? 0) <= STALE_CONN_MS) continue;
    seat.connected = false;
    doc.grace[seat.id] = now + RECONNECT_GRACE_MS;
    appendEvent(doc, { t: "event", kind: "disconnected", seat: seat.id });
    changed = true;
  }
  return changed;
}

function autoDrawIfStillTheirTurn(doc: RoomDoc, seatId: SeatId, detail: string): void {
  if (doc.state.phase === "playing" && doc.state.turn === seatId) {
    performDraw(doc, seatId);
    appendEvent(doc, { t: "event", kind: "penalized", seat: seatId, detail });
  }
}

// ------------------------------------------------------------- internals

function performDraw(doc: RoomDoc, connId: SeatId): void {
  if (doc.state.pool.length > 0) {
    const tile = doc.state.pool.pop()!;
    doc.state.racks[connId] = [...(doc.state.racks[connId] ?? []), tile];
    const seat = seatOf(doc, connId);
    if (seat) seat.rackCount = doc.state.racks[connId]!.length;
    appendEvent(doc, { t: "event", kind: "drew", seat: connId });
  }
  doc.state.version++;
  advanceTurn(doc);
}

function advanceTurn(doc: RoomDoc): void {
  const seats = doc.state.seats;
  if (seats.length === 0) return;
  const idx = seats.findIndex((s) => s.id === doc.state.turn);
  const next = seats[(idx + 1) % seats.length]!;
  doc.state.turn = next.id;
  armTurnDeadline(doc);
}

/** Turn deadlines are pure data — no setTimeout anywhere. */
function armTurnDeadline(doc: RoomDoc): void {
  const seconds = doc.state.config.turnTimerSeconds;
  doc.state.turnEndsAt = seconds ? Date.now() + seconds * 1000 : null;
}

function endGame(doc: RoomDoc, winnerId: SeatId): void {
  const { winner, scores } = scoreGame(doc.state.racks);
  doc.state.phase = "over";
  doc.state.winner = winner;
  doc.state.finalScores = scores;
  doc.state.turn = null;
  doc.state.turnEndsAt = null;
  doc.grace = {};
  appendEvent(doc, { t: "event", kind: "rummikub", seat: winnerId });
  const over: ServerMessage = { t: "over", scores, winner };
  appendEvent(doc, over);
}

// ------------------------------------------------------------------ misc

export function describeRejection(code: string): string {
  switch (code) {
    case "MELD_TOO_SHORT":
      return "A set needs at least 3 tiles.";
    case "MELD_NOT_A_VALID_SET":
      return "That isn't a valid run or group.";
    case "RUN_NOT_CONSECUTIVE":
      return "A run must be consecutive numbers in one color.";
    case "RUN_OUT_OF_RANGE":
      return "A run can't go below 1 or above 13.";
    case "GROUP_DUPLICATE_COLOR":
      return "A group can't repeat a color.";
    case "TILE_NOT_YOURS":
      return "You played a tile that isn't on your rack.";
    case "TABLE_TILE_MISSING":
      return "A tile disappeared from the table.";
    case "TABLE_TILE_DUPLICATED":
      return "The same tile can't be in two places at once.";
    case "NOTHING_PLAYED":
      return "Play at least one tile from your rack to end your turn.";
    case "INITIAL_MELD_TOUCHED_TABLE":
      return "You can't rearrange the table before your own initial meld.";
    case "INITIAL_MELD_NOT_NEW":
      return "Your initial meld must be made of brand-new sets.";
    case "INITIAL_MELD_TOO_LOW":
      return `Your first meld must total at least ${DEFAULT_ROOM_CONFIG.initialMeldThreshold} points.`;
    default:
      return "That move isn't legal.";
  }
}
