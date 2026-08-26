/**
 * Rumi game server on Deno Deploy — entrypoint.
 *
 * HTTP routes mirror packages/server/src/main.ts:
 *   GET  /health  → liveness
 *   POST /rooms   → create a room, { code }
 *   GET  /ws      → WebSocket upgrade (the whole game protocol)
 * Everything else → 404. CORS is open because the client lives on its own
 * origin (Netlify) and talks to us cross-origin, exactly like the
 * @fastify/cors `{ origin: true }` setup in the Node server.
 */
import { handleCreateRoom, handleMessage, registerConn } from "./hub.ts";

const PORT = Number(Deno.env.get("PORT") ?? 8080);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

export async function handler(req: Request): Promise<Response> {  const url = new URL(req.url);

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  if (url.pathname === "/health" && req.method === "GET") {
    return json({ ok: true });
  }

  if (url.pathname === "/rooms" && req.method === "POST") {
    const code = await handleCreateRoom();
    return json({ code }, 201);
  }

  if (url.pathname === "/ws") {
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "expected websocket upgrade" }, 426);
    }
    const { socket, response } = Deno.upgradeWebSocket(req);
    const conn = await registerConn(socket);
    socket.onmessage = (ev) => {
      if (typeof ev.data !== "string") return;
      void handleMessage(conn, ev.data).catch((err) => console.error("[msg]", err));
    };
    return response;
  }

  return json({ error: "not found" }, 404);
}

if (import.meta.main) {
  Deno.serve({ port: PORT }, (req) => {
    return handler(req).catch((err) => {
      console.error("[http]", err);
      return json({ error: "internal error" }, 500);
    });
  });
}
