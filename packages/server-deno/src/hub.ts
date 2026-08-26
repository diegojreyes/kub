/**
 * Connection hub — the per-isolate half of the Deno port. Owns local
 * WebSocket connections, one kv.watch() stream per room with local
 * viewers, a cross-isolate BroadcastChannel for ephemeral relays
 * (drafts/chat), and the periodic lazy-timer sweep.
 *
 * Fan-out model: game mutations are written to KV by whoever received
 * them; every isolate watching that room gets the new doc and projects
 * per-seat views for its own sockets. Nothing game-critical ever rides
 * on in-memory state.
 */
import {
  ClientMessage,
  projectState,
  type ServerMessage,
  type SeatId,
} from "../../shared/src/index.ts";
import * as engine from "./engine.ts";
import { clampMelds } from "./engine.ts";
import {
  createRoom,
  deleteRoom,
  getDoc,
  getKv,
  mutateRoom,
  pruneStaleRooms,
  type RoomDoc,
} from "./doc.ts";
import { issueToken, verifyToken } from "./session.ts";

const INSTANCE_ID = crypto.randomUUID();
const SWEEP_INTERVAL_MS = 20_000;
const PRESENCE_WRITE_INTERVAL_MS = 60_000;

type Conn = {
  socket: WebSocket;
  roomCode: string | null;
  seatId: SeatId | null;
  nick: string;
  lastSeq: number; // last event seq this socket has been shown
  /** Fan-out floor: never deliver docs older than the one welcome showed. */
  minSeq: number;
  lastPresenceWrite: number;
};

const connsByRoom = new Map<string, Set<Conn>>();
const watcherTasks = new Map<string, Promise<void>>();

// ----------------------------------------------------------- transports

function isOpen(socket: WebSocket): boolean {
  return socket.readyState === WebSocket.OPEN;
}

function send(conn: Conn, msg: ServerMessage): void {
  try {
    if (isOpen(conn.socket)) conn.socket.send(JSON.stringify(msg));
  } catch {
    // socket already closing; ignore
  }
}

/** Ephemeral cross-isolate relay (draft previews + chat). Never persisted,
 *  exactly matching the original server's durability for these. */
const relay = new BroadcastChannel("rumi-relay");
type RelayFrame = {
  i: string;
  roomCode: string;
  from: SeatId;
  payload: ServerMessage;
};

relay.onmessage = (e: MessageEvent) => {
  const frame = e.data as RelayFrame;
  if (!frame || frame.i === INSTANCE_ID) return;
  deliverLocal(frame.roomCode, frame.from, frame.payload);
};

function deliverLocal(roomCode: string, fromSeat: SeatId | null, msg: ServerMessage): void {
  const conns = connsByRoom.get(roomCode);
  if (!conns) return;
  for (const conn of conns) {
    if (fromSeat !== null && conn.seatId === fromSeat) continue;
    send(conn, msg);
  }
}

function relayEphemeral(roomCode: string, fromSeat: SeatId, msg: ServerMessage): void {
  deliverLocal(roomCode, fromSeat, msg);
  relay.postMessage({ i: INSTANCE_ID, roomCode, from: fromSeat, payload: msg } satisfies RelayFrame);
}

// -------------------------------------------------------------- watchers

export function ensureWatcher(roomCode: string): void {
  if (watcherTasks.has(roomCode)) return;
  const task = watchLoop(roomCode).finally(() => watcherTasks.delete(roomCode));
  watcherTasks.set(roomCode, task);
}

async function watchLoop(roomCode: string): Promise<void> {
  const startedAt = Date.now();
  try {
    const stream = getKv().watch([["room", roomCode]]);
    for await (const entries of stream) {
      // Nobody left watching locally — but allow a grace window so a
      // watcher started just before its first join doesn't die instantly.
      if (!connsByRoom.has(roomCode) && Date.now() - startedAt > 10_000) break;
      let doc: RoomDoc | null = null;
      for (const entry of entries) {
        if (entry.key[1] === roomCode) doc = entry.value as RoomDoc | null;
      }
      if (!doc) continue;

      // Opportunistically enforce deadlines before showing anyone. A
      // failed CAS means another writer got there first; their write
      // will re-trigger this stream anyway.
      if (engine.sweep(doc)) {
        void mutateRoom(roomCode, (d) => (engine.sweep(d) ? { ok: true } : { ok: true, write: false }))
          .catch((err) => console.error("[sweep]", err));
        continue; // the resulting write re-delivers through the stream
      }
      deliverDoc(roomCode, doc);
    }
  } catch (err) {
    console.error(`[watch ${roomCode}]`, err);
  }
}

function deliverToConn(conn: Conn, doc: RoomDoc): void {
  // kv.watch emits the current value on subscribe; drop anything that
  // predates what this socket already saw so stale frames never land
  // after (or instead of) the welcome snapshot.
  if (doc.lastSeq < conn.minSeq) return;
  const seat = conn.seatId ? doc.state.seats.find((s) => s.id === conn.seatId) : undefined;
  send(conn, { t: "state", state: projectState(doc.state, seat ? conn.seatId : null) });
  if (conn.lastSeq < doc.lastSeq) {
    for (const ev of doc.events) {
      if (ev.seq <= conn.lastSeq) continue;
      const { seq: _seq, ...msg } = ev;
      send(conn, msg as ServerMessage);
    }
    conn.lastSeq = doc.lastSeq;
  }
}

function deliverDoc(roomCode: string, doc: RoomDoc): void {
  const conns = connsByRoom.get(roomCode);
  if (!conns) return;
  for (const conn of conns) deliverToConn(conn, doc);
}

// ------------------------------------------------------------ lifecycle

export async function registerConn(socket: WebSocket): Promise<Conn> {
  const conn: Conn = {
    socket,
    roomCode: null,
    seatId: null,
    nick: "",
    lastSeq: 0,
    minSeq: 0,
    lastPresenceWrite: 0,
  };
  socket.addEventListener("close", () => void handleDisconnect(conn));
  return conn;
}

async function handleDisconnect(conn: Conn): Promise<void> {
  const { roomCode, seatId } = conn;
  if (!roomCode || !seatId) return;
  dropLocalConn(roomCode, conn);
  // Best-effort: mark the seat offline and start its grace window.
  void mutateRoom(roomCode, (doc) => {
    if (!engine.applyDisconnect(doc, seatId)) return { ok: true, write: false };
    return { ok: true };
  }).catch((err) => console.error("[disconnect]", err));
}

function dropLocalConn(roomCode: string, conn: Conn): void {
  const conns = connsByRoom.get(roomCode);
  if (!conns) return;
  conns.delete(conn);
  if (conns.size === 0) connsByRoom.delete(roomCode); // watcher loop self-terminates
}

function addLocalConn(roomCode: string, conn: Conn): void {
  let conns = connsByRoom.get(roomCode);
  if (!conns) {
    conns = new Set();
    connsByRoom.set(roomCode, conns);
  }
  conns.add(conn);
}

// ---------------------------------------------------------------- rooms

export async function handleCreateRoom(): Promise<string> {
  if (Math.random() < 0.1) void pruneStaleRooms().catch(() => {});
  return await createRoom();
}

// ------------------------------------------------------------ dispatch

export async function handleMessage(conn: Conn, raw: string): Promise<void> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return;
  }
  const result = ClientMessage.safeParse(parsed);
  if (!result.success) return;
  const msg = result.data;

  if (msg.t === "ping") {
    send(conn, { t: "pong" });
    return;
  }

  if (msg.t === "join") {
    await handleJoin(conn, msg.code.toUpperCase(), msg.nick, msg.token);
    return;
  }

  // Every other message requires an established connection.
  if (!conn.roomCode || !conn.seatId) return;
  const roomCode = conn.roomCode;
  const id = conn.seatId;
  maybeWritePresence(conn, roomCode);

  switch (msg.t) {
    case "sit": {
      const r = await mutateRoom(roomCode, (doc) => engine.sit(doc, id, conn.nick));
      if (!r.ok) {
        send(conn, {
          t: "rejected",
          code: r.code === "ROOM_NOT_FOUND" ? "ROOM_NOT_FOUND" : "CANNOT_SIT",
          message: r.message,
        });
      }
      break;
    }
    case "stand":
      await mutateRoom(roomCode, (doc) => {
        engine.stand(doc, id);
        return { ok: true };
      });
      break;
    case "ready":
      await mutateRoom(roomCode, (doc) => {
        engine.ready(doc, id, msg.value);
        return { ok: true };
      });
      break;
    case "start": {
      const r = await mutateRoom(roomCode, (doc) => engine.start(doc, id));
      if (!r.ok) send(conn, { t: "rejected", code: "CANNOT_START", message: r.message });
      break;
    }
    case "commit": {
      const r = await mutateRoom(roomCode, (doc) => engine.commit(doc, id, msg.baseVersion, msg.melds));
      if (!r.ok) send(conn, { t: "rejected", code: r.code ?? "ILLEGAL", message: r.message });
      break;
    }
    case "draw": {
      const r = await mutateRoom(roomCode, (doc) => engine.draw(doc, id));
      if (!r.ok) send(conn, { t: "rejected", code: r.code ?? "ILLEGAL", message: r.message });
      break;
    }
    case "draft": {
      const loaded = await getDoc(roomCode);
      if (loaded && engine.relayAllowed(loaded.doc, id)) {
        relayEphemeral(roomCode, id, { t: "draft", seat: id, melds: clampMelds(msg.melds) });
      }
      break;
    }
    case "chat":
      relayEphemeral(roomCode, id, { t: "chat", seat: id, nick: conn.nick, text: msg.text });
      break;
  }
}

async function maybeWritePresence(conn: Conn, roomCode: string): Promise<void> {
  const now = Date.now();
  if (now - conn.lastPresenceWrite < PRESENCE_WRITE_INTERVAL_MS || !conn.seatId) return;
  conn.lastPresenceWrite = now;
  void mutateRoom(roomCode, (doc) => {
    engine.applyHeartbeat(doc, conn.seatId!);
    return { ok: true };
  }).catch(() => {});
}

async function handleJoin(conn: Conn, code: string, nick: string, token?: string): Promise<void> {
  conn.nick = nick;
  const existing = await getDoc(code);
  if (!existing) {
    send(conn, { t: "rejected", code: "ROOM_NOT_FOUND", message: "That room code doesn't exist." });
    return;
  }

  ensureWatcher(code);

  // Reclaim identity via seat token when it belongs to this room.
  let seatId: SeatId;
  const claims = token ? await verifyToken(token) : null;
  if (claims && claims.roomCode === code) seatId = claims.seatId;
  else seatId = newSeatId();

  const joined = await mutateRoom(code, (doc) => {
    engine.applyJoin(doc, seatId, nick);
    return { ok: true };
  });
  if (!joined.ok) {
    send(conn, { t: "rejected", code: joined.code ?? "ROOM_NOT_FOUND", message: joined.message });
    return;
  }

  conn.roomCode = code;
  conn.seatId = seatId;

  const issuedToken = await issueToken({ roomCode: code, seatId, nick });
  const seated = joined.doc.state.seats.some((s) => s.id === seatId);
  // Welcome goes first, synchronously, exactly like the Node server.
  // Membership in the fan-out set is granted only after it's queued, so
  // no watcher frame (stale initial value included) can jump ahead of it;
  // minSeq additionally drops any snapshot older than what we just showed.
  conn.minSeq = joined.doc.lastSeq;
  conn.lastSeq = joined.doc.lastSeq;
  send(conn, {
    t: "welcome",
    you: seatId,
    token: issuedToken,
    state: projectState(joined.doc.state, seated ? seatId : null),
  });
  addLocalConn(code, conn);

  // Close the subscribe race: the join write may have fanned out before
  // this socket became a member, so hand it the current doc directly.
  const current = await getDoc(code);
  if (current) deliverToConn(conn, current.doc);
}

function newSeatId(): SeatId {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

// ---------------------------------------------------------------- sweep

setInterval(() => {
  void (async () => {
    const now = Date.now();
    for (const roomCode of [...connsByRoom.keys()]) {
      await mutateRoom(roomCode, (doc) => {
        const changed = engine.sweep(doc, now);
        return changed ? { ok: true } : { ok: true, write: false };
      }).catch((err) => console.error("[sweep]", err));
    }
  })();
}, SWEEP_INTERVAL_MS);

// re-exported for main.ts / tests
export { deleteRoom, getDoc };
