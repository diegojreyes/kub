import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import fastifyWebsocket from "@fastify/websocket";
import { ClientMessage, projectState, type SeatId } from "@rumi/shared";
import Fastify from "fastify";
import type { WebSocket } from "ws";
import { RoomRegistry } from "./registry.js";
import { newConnId } from "./room.js";
import { issueToken, verifyToken } from "./session.js";

const PORT = Number(process.env.PORT ?? 8080);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST = path.resolve(__dirname, "../../client/dist");
const SERVES_CLIENT = existsSync(path.join(CLIENT_DIST, "index.html"));

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" } });
const registry = new RoomRegistry();
await registry.boot();

await app.register(cors, { origin: true });
await app.register(fastifyWebsocket, { options: { maxPayload: 1024 * 1024 } });
if (SERVES_CLIENT) {
  await app.register(fastifyStatic, { root: CLIENT_DIST, wildcard: false });
}

app.get("/health", async () => ({ ok: true }));

app.post("/rooms", async (req, reply) => {
  const room = registry.create();
  reply.code(201);
  return { code: room.code };
});

app.register(async (fastify) => {
  fastify.get("/ws", { websocket: true }, (socket: WebSocket, req) => {
    let roomCode: string | null = null;
    let connId: SeatId | null = null;

    const heartbeat = setInterval(() => {
      if (socket.readyState === socket.OPEN) socket.ping();
    }, 20_000);

    socket.on("close", () => {
      clearInterval(heartbeat);
      if (roomCode && connId) {
        const room = registry.get(roomCode);
        room?.disconnect(connId);
      }
    });

    socket.on("message", (raw) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString());
      } catch {
        return;
      }
      const result = ClientMessage.safeParse(parsed);
      if (!result.success) return;
      const msg = result.data;

      if (msg.t === "join") {
        const room = registry.get(msg.code);
        if (!room) {
          socket.send(JSON.stringify({ t: "rejected", code: "ROOM_NOT_FOUND", message: "That room code doesn't exist." }));
          return;
        }
        let id: SeatId;
        if (msg.token) {
          const claims = verifyToken(msg.token);
          if (claims && claims.roomCode === room.code) {
            id = claims.seatId;
          } else {
            id = newConnId();
          }
        } else {
          id = newConnId();
        }
        roomCode = room.code;
        connId = id;
        room.connect(id, msg.nick, socket);
        const token = issueToken({ roomCode: room.code, seatId: id, nick: msg.nick });
        const seated = room.seatOf(id) !== null;
        const state = projectState(room.state, seated ? id : null);
        socket.send(JSON.stringify({ t: "welcome", you: id, token, state }));
        room.broadcastEvent("joined", id);
        room.broadcastState();
        return;
      }

      // Every other message requires an established connection.
      if (!roomCode || !connId) return;
      const room = registry.get(roomCode);
      if (!room) return;
      const id = connId;

      switch (msg.t) {
        case "sit": {
          const r = room.sit(id);
          if (!r.ok) socket.send(JSON.stringify({ t: "rejected", code: "CANNOT_SIT", message: r.message }));
          break;
        }
        case "stand":
          room.stand(id);
          break;
        case "ready":
          room.ready(id, msg.value);
          break;
        case "start": {
          const r = room.start(id);
          if (!r.ok) socket.send(JSON.stringify({ t: "rejected", code: "CANNOT_START", message: r.message }));
          break;
        }
        case "commit": {
          const r = room.commit(id, msg.baseVersion, msg.melds);
          if (!r.ok) socket.send(JSON.stringify({ t: "rejected", code: r.code, message: r.message }));
          break;
        }
        case "draw": {
          const r = room.draw(id);
          if (!r.ok) socket.send(JSON.stringify({ t: "rejected", code: r.code, message: r.message }));
          break;
        }
        case "draft":
          room.relayDraft(id, msg.melds);
          break;
        case "chat":
          room.chat(id, msg.text);
          break;
        case "ping":
          socket.send(JSON.stringify({ t: "pong" }));
          break;
      }
    });
  });
});

// SPA fallback for client-side routing (e.g. /r/KUBZ) — only when this
// process also serves the built client (i.e. local/full-stack mode).
app.setNotFoundHandler((req, reply) => {
  if (SERVES_CLIENT && req.raw.method === "GET" && !req.url.startsWith("/ws")) {
    reply.type("text/html").sendFile("index.html");
  } else {
    reply.code(404).send({ error: "not found" });
  }
});

app
  .listen({ port: PORT, host: "0.0.0.0" })
  .then(() => app.log.info(`rumi server listening on :${PORT}`))
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
