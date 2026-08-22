/**
 * Room — one authoritative game. Everything here is trusted; every input
 * that reaches these methods has already been schema-validated by the
 * caller, but is still treated as an untrusted proposal (see commit()).
 */
import { nanoid } from "nanoid";
import type { WebSocket } from "ws";
import {
  DEFAULT_ROOM_CONFIG,
  createInitialState,
  freshDeckIds,
  projectState,
  scoreGame,
  shuffle,
  validateCommit,
  type ClientState,
  type EventMessage,
  type GameState,
  type RoomConfig,
  type SeatId,
  type ServerMessage,
  type Table,
} from "@rumi/shared";

/** The virtual table's bounds, mirrored from the client's geometry module.
 *  Positions are presentational, but they're still client-supplied, so
 *  they get clamped rather than trusted. */
const TABLE_W = 1400;
const TABLE_H = 620;

function clampMelds(melds: Table): Table {
  return melds.map((meld) => ({
    tiles: meld.tiles,
    x: Math.min(Math.max(meld.x, 0), TABLE_W),
    y: Math.min(Math.max(meld.y, 0), TABLE_H),
  }));
}

export type Connection = { id: SeatId; ws: WebSocket | null; nick: string };

const RECONNECT_GRACE_MS = 10 * 60 * 1000; // 10 minutes, per plan

export class Room {
  readonly code: string;
  state: GameState;
  connections = new Map<SeatId, Connection>();
  lastActivity = Date.now();
  private turnTimer: NodeJS.Timeout | null = null;
  private disconnectTimers = new Map<SeatId, NodeJS.Timeout>();
  private onPersist: (room: Room) => void;
  private onEmpty: (room: Room) => void;

  constructor(code: string, config: RoomConfig, onPersist: (room: Room) => void, onEmpty: (room: Room) => void) {
    this.code = code;
    this.state = createInitialState(code, config);
    this.onPersist = onPersist;
    this.onEmpty = onEmpty;
  }

  static fromSnapshot(state: GameState, onPersist: (room: Room) => void, onEmpty: (room: Room) => void): Room {
    const room = new Room(state.roomCode, state.config, onPersist, onEmpty);
    room.state = state;
    // Everyone reconnects fresh after a restart.
    for (const seat of room.state.seats) seat.connected = false;
    return room;
  }

  private touch() {
    this.lastActivity = Date.now();
  }

  private persist() {
    this.onPersist(this);
  }

  // ---------------------------------------------------------------- seats

  seatOf(connId: SeatId) {
    return this.state.seats.find((s) => s.id === connId) ?? null;
  }

  isHost(connId: SeatId) {
    return this.state.seats[0]?.id === connId;
  }

  /** Register a connection. Returns whether this is a brand-new identity. */
  connect(connId: SeatId, nick: string, ws: WebSocket): boolean {
    this.touch();
    const existingTimer = this.disconnectTimers.get(connId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.disconnectTimers.delete(connId);
    }
    const isNew = !this.connections.has(connId);
    this.connections.set(connId, { id: connId, ws, nick });
    const seat = this.seatOf(connId);
    if (seat) {
      seat.connected = true;
      seat.nick = nick;
    }
    return isNew;
  }

  disconnect(connId: SeatId) {
    const conn = this.connections.get(connId);
    if (conn) conn.ws = null;
    const seat = this.seatOf(connId);
    if (seat) {
      seat.connected = false;
      this.broadcastEvent("disconnected", connId);
      // If it was their turn, keep the game moving rather than stalling forever.
      const timer = setTimeout(() => this.autoDrawIfStillTheirTurn(connId), RECONNECT_GRACE_MS);
      this.disconnectTimers.set(connId, timer);
    }
    this.persist();
  }

  sit(connId: SeatId): { ok: true } | { ok: false; message: string } {
    if (this.state.phase !== "lobby") return { ok: false, message: "The game has already started." };
    if (this.seatOf(connId)) return { ok: true };
    if (this.state.seats.length >= 4) return { ok: false, message: "This table is full (max 4 players)." };
    const conn = this.connections.get(connId);
    this.state.seats.push({
      id: connId,
      nick: conn?.nick ?? "Player",
      connected: true,
      melded: false,
      rackCount: 0,
      isHost: this.state.seats.length === 0,
    });
    this.bumpAndBroadcast();
    return { ok: true };
  }

  stand(connId: SeatId) {
    if (this.state.phase !== "lobby") return;
    this.state.seats = this.state.seats.filter((s) => s.id !== connId);
    this.state.readySeats = this.state.readySeats.filter((id) => id !== connId);
    if (this.state.seats.length > 0) this.state.seats[0]!.isHost = true;
    this.bumpAndBroadcast();
  }

  ready(connId: SeatId, value: boolean) {
    if (this.state.phase !== "lobby" || !this.seatOf(connId)) return;
    const set = new Set(this.state.readySeats);
    if (value) set.add(connId);
    else set.delete(connId);
    this.state.readySeats = [...set];
    this.bumpAndBroadcast();
  }

  // ----------------------------------------------------------------- game

  start(connId: SeatId): { ok: true } | { ok: false; message: string } {
    if (!this.isHost(connId)) return { ok: false, message: "Only the host can start the game." };
    if (this.state.phase === "playing") return { ok: false, message: "The game has already started." };
    if (this.state.seats.length < 2) return { ok: false, message: "Need at least 2 players." };
    const allReady = this.state.seats.every((s) => this.state.readySeats.includes(s.id));
    if (!allReady) return { ok: false, message: "Not everyone is ready yet." };

    const deck = shuffle(freshDeckIds());
    let cursor = 0;
    const racks: GameState["racks"] = {};
    for (const seat of this.state.seats) {
      racks[seat.id] = deck.slice(cursor, cursor + this.state.config.tilesDealt);
      cursor += this.state.config.tilesDealt;
      seat.rackCount = this.state.config.tilesDealt;
      seat.melded = false;
    }
    this.state.pool = deck.slice(cursor);
    this.state.racks = racks;
    this.state.table = [];
    this.state.phase = "playing";
    this.state.winner = null;
    this.state.finalScores = null;
    this.state.turn = this.state.seats[0]!.id;
    this.armTurnTimer();
    this.bumpAndBroadcast();
    return { ok: true };
  }

  commit(connId: SeatId, baseVersion: number, melds: Table): { ok: true } | { ok: false; code: string; message: string } {
    if (this.state.phase !== "playing") return { ok: false, code: "NOT_PLAYING", message: "The game isn't running." };
    if (this.state.turn !== connId) return { ok: false, code: "NOT_YOUR_TURN", message: "It isn't your turn." };
    if (baseVersion !== this.state.version) {
      return { ok: false, code: "STALE_VERSION", message: "The table changed — your move no longer applies. Try again." };
    }
    const seat = this.seatOf(connId);
    const rack = this.state.racks[connId] ?? [];
    if (!seat) return { ok: false, code: "NOT_SEATED", message: "You're not seated at this table." };

    const next = clampMelds(melds);
    const result = validateCommit({
      prev: this.state.table,
      next,
      rack,
      melded: seat.melded,
      initialMeldThreshold: this.state.config.initialMeldThreshold,
    });
    if (!result.ok) {
      return { ok: false, code: result.code, message: describeRejection(result.code) };
    }

    const played = new Set(result.played);
    this.state.table = next;
    this.state.racks[connId] = rack.filter((id) => !played.has(id));
    seat.melded = true;
    seat.rackCount = this.state.racks[connId]!.length;
    this.state.version++;

    if (seat.rackCount === 0) {
      this.endGame(connId);
    } else {
      this.broadcastEvent("melded", connId);
      this.advanceTurn();
    }
    this.persist();
    this.broadcastState();
    return { ok: true };
  }

  draw(connId: SeatId): { ok: true } | { ok: false; code: string; message: string } {
    if (this.state.phase !== "playing") return { ok: false, code: "NOT_PLAYING", message: "The game isn't running." };
    if (this.state.turn !== connId) return { ok: false, code: "NOT_YOUR_TURN", message: "It isn't your turn." };
    this.performDraw(connId);
    this.persist();
    this.broadcastState();
    return { ok: true };
  }

  private performDraw(connId: SeatId) {
    if (this.state.pool.length > 0) {
      const tile = this.state.pool.pop()!;
      this.state.racks[connId] = [...(this.state.racks[connId] ?? []), tile];
      const seat = this.seatOf(connId);
      if (seat) seat.rackCount = this.state.racks[connId]!.length;
      this.broadcastEvent("drew", connId);
    }
    this.state.version++;
    this.advanceTurn();
  }

  private autoDrawIfStillTheirTurn(connId: SeatId) {
    this.disconnectTimers.delete(connId);
    if (this.state.phase === "playing" && this.state.turn === connId) {
      this.performDraw(connId);
      this.broadcastEvent("penalized", connId, "auto-drew after 10 minutes offline");
      this.persist();
      this.broadcastState();
    }
  }

  private advanceTurn() {
    const seats = this.state.seats;
    if (seats.length === 0) return;
    const idx = seats.findIndex((s) => s.id === this.state.turn);
    const next = seats[(idx + 1) % seats.length]!;
    this.state.turn = next.id;
    this.armTurnTimer();
  }

  private armTurnTimer() {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    const seconds = this.state.config.turnTimerSeconds;
    if (!seconds) {
      this.state.turnEndsAt = null;
      return;
    }
    this.state.turnEndsAt = Date.now() + seconds * 1000;
    const turnSeat = this.state.turn;
    const versionAtArm = this.state.version;
    this.turnTimer = setTimeout(() => {
      if (this.state.turn === turnSeat && this.state.version === versionAtArm && this.state.phase === "playing") {
        this.performDraw(turnSeat!);
        this.broadcastEvent("penalized", turnSeat!, "turn timer expired");
        this.persist();
        this.broadcastState();
      }
    }, seconds * 1000);
  }

  private endGame(winnerId: SeatId) {
    const { winner, scores } = scoreGame(this.state.racks);
    this.state.phase = "over";
    this.state.winner = winner;
    this.state.finalScores = scores;
    this.state.turn = null;
    this.state.turnEndsAt = null;
    if (this.turnTimer) clearTimeout(this.turnTimer);
    this.broadcastEvent("rummikub", winnerId);
    this.sendAll({ t: "over", scores, winner });
  }

  // ------------------------------------------------------------------ i/o

  relayDraft(connId: SeatId, melds: Table) {
    if (!this.state.config.showDraftPreviews) return;
    if (this.state.turn !== connId) return;
    this.sendAllExcept(connId, { t: "draft", seat: connId, melds: clampMelds(melds) });
  }

  chat(connId: SeatId, text: string) {
    const conn = this.connections.get(connId);
    this.sendAll({ t: "chat", seat: connId, nick: conn?.nick ?? "?", text });
  }

  broadcastEvent(kind: EventMessage["kind"], seat: SeatId, detail?: string) {
    this.sendAll({ t: "event", kind, seat, detail });
  }

  private bumpAndBroadcast() {
    this.state.version++;
    this.persist();
    this.broadcastState();
  }

  broadcastState() {
    for (const [connId, conn] of this.connections) {
      if (!conn.ws) continue;
      const seated = this.seatOf(connId);
      const projected: ClientState = projectState(this.state, seated ? connId : null);
      this.send(conn.ws, { t: "state", state: projected });
    }
  }

  private sendAll(msg: ServerMessage) {
    for (const conn of this.connections.values()) if (conn.ws) this.send(conn.ws, msg);
  }

  private sendAllExcept(exceptId: SeatId, msg: ServerMessage) {
    for (const [id, conn] of this.connections) if (id !== exceptId && conn.ws) this.send(conn.ws, msg);
  }

  private send(ws: WebSocket, msg: ServerMessage) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // socket already closing; ignore
    }
  }

  isEmpty(): boolean {
    return [...this.connections.values()].every((c) => !c.ws) && this.state.seats.every((s) => !s.connected);
  }
}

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

export function generateRoomCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
  let code = "";
  for (let i = 0; i < 4; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return code;
}

export function newConnId(): SeatId {
  return nanoid(12);
}
