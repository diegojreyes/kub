/**
 * Persistence + concurrency for room state on Deno Deploy — replaces
 * packages/server/src/store.ts (per-room JSON files) with one Deno KV
 * document per room. KV is the single source of truth: any isolate can
 * serve any player, so every mutation is a compare-and-set write and
 * every watcher learns about it via kv.watch().
 */
import type { GameState, RoomConfig, ServerMessage } from "../../shared/src/index.ts";
import { DEFAULT_ROOM_CONFIG, createInitialState } from "../../shared/src/index.ts";

export type RoomEvent = ServerMessage & { seq: number };

/** Everything a room needs, in one serializable document. `events` is a
 *  rolling tail (last MAX_EVENTS) that watchers replay per-connection by
 *  seq; `grace` holds disconnect auto-draw deadlines; `lastSeen` heals
 *  zombie seats when an isolate dies without firing close events. */
export type RoomDoc = {
  state: GameState;
  events: RoomEvent[];
  lastSeq: number;
  grace: Record<string, number>;
  lastSeen: Record<string, number>;
  updatedAt: number;
};

const MAX_EVENTS = 100;

const kv = await Deno.openKv(Deno.env.get("RUMI_KV_PATH") || undefined);

/** Watch streams live in hub.ts but need the same KV instance. */
export function getKv(): Deno.Kv {
  return kv;
}

function keyFor(code: string): Deno.KvKey {
  return ["room", code];
}

export function newDoc(code: string, config?: Partial<RoomConfig>): RoomDoc {
  return {
    state: createInitialState(code, { ...DEFAULT_ROOM_CONFIG, ...config }),
    events: [],
    lastSeq: 0,
    grace: {},
    lastSeen: {},
    updatedAt: Date.now(),
  };
}

export function appendEvent(doc: RoomDoc, msg: ServerMessage): void {
  doc.lastSeq += 1;
  doc.events.push({ ...msg, seq: doc.lastSeq });
  if (doc.events.length > MAX_EVENTS) doc.events.splice(0, doc.events.length - MAX_EVENTS);
}

export function touch(doc: RoomDoc): void {
  doc.updatedAt = Date.now();
}

type Loaded = { doc: RoomDoc; versionstamp: string } | null;

export async function getDoc(code: string): Promise<Loaded> {
  const entry = await kv.get<RoomDoc>(keyFor(code));
  if (!entry.value || !entry.versionstamp) return null;
  return { doc: entry.value, versionstamp: entry.versionstamp };
}

async function casSet(code: string, doc: RoomDoc, versionstamp: string): Promise<boolean> {
  const res = await kv.atomic()
    .check({ key: keyFor(code), versionstamp })
    .set(keyFor(code), doc)
    .commit();
  return res.ok;
}

/**
 * Read-modify-write against the live document. `fn` may mutate the doc and
 * returns whether the change should be written at all. CAS conflicts retry
 * from a fresh read; engine-level rejections abort without writing.
 */
export async function mutateRoom<T>(
  code: string,
  fn: (doc: RoomDoc) => { ok: true; write?: boolean } | { ok: false; code?: string; message: string },
): Promise<{ ok: true; doc: RoomDoc } | { ok: false; code?: string; message: string }> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const loaded = await getDoc(code);
    if (!loaded) return { ok: false, code: "ROOM_NOT_FOUND", message: "That room code doesn't exist." };
    const result = fn(loaded.doc);
    if (!result.ok) return result;
    if (result.write === false) return { ok: true, doc: loaded.doc };
    if (await casSet(code, loaded.doc, loaded.versionstamp)) return { ok: true, doc: loaded.doc };
    // Lost a race with another isolate — reload and try again.
  }
  return { ok: false, code: "TABLE_BUSY", message: "The table is busy — try again." };
}

export async function createRoom(config?: Partial<RoomConfig>): Promise<string> {
  for (;;) {
    const code = generateRoomCode();
    const res = await kv.atomic()
      .check({ key: keyFor(code), versionstamp: null }) // assert not exists
      .set(keyFor(code), newDoc(code, config))
      .commit();
    if (res.ok) return code;
  }
}

export async function deleteRoom(code: string): Promise<void> {
  await kv.delete(keyFor(code));
}

/** Best-effort janitor: drops long-dead rooms so the keyspace doesn't grow
 *  forever. Only called opportunistically (room creation, sweeps). */
export async function pruneStaleRooms(): Promise<void> {
  const now = Date.now();
  const DAY = 24 * 60 * 60 * 1000;
  const entries = kv.list<RoomDoc>({ prefix: ["room"] }, { limit: 200 });
  for await (const entry of entries) {
    const doc = entry.value;
    if (!doc?.state) continue;
    const lobbyEmpty = doc.state.phase === "lobby" &&
      doc.state.seats.every((s) => !s.connected);
    if (lobbyEmpty && now - doc.updatedAt > 30 * 60 * 1000) {
      await kv.atomic().check({ key: entry.key, versionstamp: entry.versionstamp }).delete(entry.key).commit();
    } else if (now - doc.updatedAt > 7 * DAY) {
      await kv.atomic().check({ key: entry.key, versionstamp: entry.versionstamp }).delete(entry.key).commit();
    }
  }
}

// -- engine support --------------------------------------------------------

function generateRoomCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
  let code = "";
  for (let i = 0; i < 4; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return code;
}
