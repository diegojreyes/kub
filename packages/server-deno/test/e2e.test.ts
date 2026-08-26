/**
 * End-to-end test for the Deno port: drives real WebSocket clients
 * through lobby → game flow against an in-memory KV instance. The wire
 * protocol is unchanged from the Node server, so this doubles as an
 * integration spec both servers should satisfy.
 */
import { assertEquals } from "jsr:@std/assert@1";
import type { ServerMessage } from "../../shared/src/index.ts";

Deno.env.set("RUMI_KV_PATH", ":memory:");
Deno.env.set("RUMI_SESSION_SECRET", "test-secret");

const { handler } = await import("../src/main.ts");

const server = Deno.serve({ port: 0 }, (req) =>
  handler(req).catch((err) => {
    console.error("[http]", err);
    return new Response("err", { status: 500 });
  }));
const base = `http://127.0.0.1:${server.addr.port}`;
const wsBase = `ws://127.0.0.1:${server.addr.port}/ws`;

class TestClient {
  ws: WebSocket;
  you = "";
  token = "";
  inbox: ServerMessage[] = [];
  private waiters: {
    pred: (m: ServerMessage) => boolean;
    resolve: (m: any) => void;
    timer: ReturnType<typeof setTimeout>;
  }[] = [];

  constructor() {
    this.ws = new WebSocket(wsBase);
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data as string) as ServerMessage;
      if (msg.t === "welcome") {
        this.you = msg.you;
        this.token = msg.token;
      }
      this.inbox.push(msg);
      this.pump();
    };
  }

  open(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.ws.onopen = () => resolve();
      this.ws.onerror = () => reject(new Error("ws error"));
    });
  }

  private pump() {
    for (const w of [...this.waiters]) {
      const idx = this.inbox.findIndex(w.pred);
      if (idx >= 0) {
        clearTimeout(w.timer);
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.resolve(this.inbox.splice(idx, 1)[0]!);
      }
    }
  }

  send(msg: Record<string, unknown>): void {
    this.ws.send(JSON.stringify(msg));
  }

  /** Next message matching pred — scans backlog first, then waits.
   *  Returns `any`: tests narrow manually, unions here get noisy. */
  next(pred: (m: ServerMessage) => boolean, timeoutMs = 8000): Promise<any> {
    const idx = this.inbox.findIndex(pred);
    if (idx >= 0) return Promise.resolve(this.inbox.splice(idx, 1)[0]!);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        reject(new Error(`timeout waiting for ${String(pred).slice(0, 60)}`));
      }, timeoutMs);
      const waiter = { pred, resolve, timer };
      this.waiters.push(waiter);
    });
  }

  latestState(): { t: "state"; state: any } {
    for (let i = this.inbox.length - 1; i >= 0; i--) {
      if (this.inbox[i]!.t === "state") return this.inbox[i] as { t: "state"; state: any };
    }
    throw new Error("no state received");
  }

  close() {
    this.ws.close();
  }
}

Deno.test("health", async () => {
  const res = await fetch(`${base}/health`);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { ok: true });
});

Deno.test("full lobby + game flow over real websockets", async () => {
  const createRes = await fetch(`${base}/rooms`, { method: "POST" });
  assertEquals(createRes.status, 201);
  const { code } = await createRes.json();
  console.error("[t] room", code);

  // NOTE: constructed+opened one at a time — Deno's test-env WS client
  // deadlocks when two handshakes race; real players connect like this.
  const a = new TestClient();
  await a.open();
  const b = new TestClient();
  await b.open();

  // joins
  a.send({ t: "join", code, nick: "Ana" });
  const wa = await a.next((m) => m.t === "welcome");
  assertEquals(wa.t, "welcome");
  b.send({ t: "join", code, nick: "Bo" });
  await b.next((m) => m.t === "welcome");

  // joining a room that doesn't exist
  const ghost = new TestClient();
  await ghost.open();
  ghost.send({ t: "join", code: "ZZZZ", nick: "Ghost" });
  const rej = await ghost.next((m) => m.t === "rejected");
  assertEquals(rej.code, "ROOM_NOT_FOUND");
  ghost.close();

  // lobby: sit both, ready both
  a.send({ t: "sit" });
  await a.next((m) => m.t === "state" && (m.state.seats as unknown[]).length >= 1);
  b.send({ t: "sit" });
  await b.next((m) => m.t === "state" && (m.state.seats as unknown[]).length >= 2);
  a.send({ t: "ready", value: true });
  b.send({ t: "ready", value: true });
  await b.next((m) => m.t === "state" && (m.state.readySeats as string[]).length === 2);

  // non-host cannot start
  b.send({ t: "start" });
  const cantStart = await b.next((m) => m.t === "rejected");
  assertEquals(cantStart.code, "CANNOT_START");

  // host starts
  a.send({ t: "start" });
  const sa = await a.next((m) => m.t === "state" && m.state.phase === "playing");
  const sb = await b.next((m) => m.t === "state" && m.state.phase === "playing");
  assertEquals(sa.state.turn, a.you);
  assertEquals((sa.state.rack as number[]).length, 14);

  // chat relays to the other player
  a.send({ t: "chat", text: "gl hf" });
  const chat = await b.next((m) => m.t === "chat");
  assertEquals(chat.text, "gl hf");

  // draft preview relays when it's the sender's turn
  a.send({ t: "draft", melds: [{ tiles: [0, 1, 2], x: 10, y: 20 }] });
  await b.next((m) => m.t === "draft");

  // wrong-turn commit rejected
  b.send({ t: "commit", baseVersion: sb.state.version as number, melds: [] });
  const notYours = await b.next((m) => m.t === "rejected");
  assertEquals(notYours.code, "NOT_YOUR_TURN");

  // stale version rejected
  a.send({ t: "commit", baseVersion: (sb.state.version as number) - 5, melds: [] });
  const stale = await a.next((m) => m.t === "rejected");
  assertEquals(stale.code, "STALE_VERSION");

  // draw advances the turn and refills the rack
  a.send({ t: "draw" });
  const afterDrawA = await a.next((m) =>
    m.t === "state" && m.state.turn !== undefined && m.state.version > (sb.state.version as number)
  );
  assertEquals(afterDrawA.state.turn, b.you);
  assertEquals((afterDrawA.state.rack as number[]).length, 15);
  await b.next((m) => m.t === "state" && m.state.turn === b.you);

  // reconnecting with the seat token reclaims identity + rack
  const a2 = new TestClient();
  await a2.open();
  a2.send({ t: "join", code, nick: "Ana", token: a.token });
  await a2.next((m) => m.t === "welcome" && m.you === a.you);
  await new Promise((r) => setTimeout(r, 200)); // let the post-welcome state frame land
  const a2State = a2.latestState();
  assertEquals((a2State.state.rack as number[]).length, 15);

  // closing the old socket flips presence via kv.watch fan-out
  a.close();
  const sawDisconnect = await b.next(
    (m) => m.t === "event" && m.kind === "disconnected" && m.seat === a.you,
    8000,
  ).then(() => true).catch(() => false);
  assertEquals(sawDisconnect, true);

  a2.close();
  b.close();
  await new Promise((r) => setTimeout(r, 100)); // let close handlers settle
});
