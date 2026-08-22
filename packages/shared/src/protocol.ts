/**
 * The wire protocol. Every inbound message is parsed with these zod
 * schemas before it ever touches game code — untrusted input, always.
 * State is small (106 tiles, a handful of seats) so the server sends a
 * full personalized snapshot on every change rather than deltas.
 */
import { z } from "zod";

const tileId = z.number().int().min(0).max(105);
// Positions are presentational but shared, so they're sanity-checked
// rather than trusted: finite, and clamped to the virtual table's bounds
// on the server side.
const meld = z.object({
  tiles: z.array(tileId),
  x: z.number().finite(),
  y: z.number().finite(),
});

export const ClientMessage = z.discriminatedUnion("t", [
  z.object({ t: z.literal("join"), code: z.string().min(4).max(8), nick: z.string().min(1).max(24), token: z.string().optional() }),
  z.object({ t: z.literal("sit") }),
  z.object({ t: z.literal("stand") }),
  z.object({ t: z.literal("ready"), value: z.boolean() }),
  z.object({ t: z.literal("start") }),
  z.object({ t: z.literal("commit"), baseVersion: z.number().int(), melds: z.array(meld) }),
  z.object({ t: z.literal("draw") }),
  z.object({ t: z.literal("draft"), melds: z.array(meld) }),
  z.object({ t: z.literal("chat"), text: z.string().min(1).max(500) }),
  z.object({ t: z.literal("ping") }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

// Server -> client messages are not parsed by either side at runtime (the
// server is trusted by construction) but sharing the type keeps both ends
// honest at compile time.
export type RejectMessage = { t: "rejected"; code: string; message: string };
export type EventMessage = {
  t: "event";
  kind: "melded" | "drew" | "penalized" | "reconnected" | "disconnected" | "rummikub" | "joined" | "left";
  seat: string;
  detail?: string;
};

export type ServerMessage =
  | { t: "welcome"; you: string; token: string; state: import("./state.js").ClientState }
  | { t: "state"; state: import("./state.js").ClientState }
  | { t: "draft"; seat: string; melds: import("./commit.js").Table }
  | EventMessage
  | RejectMessage
  | { t: "over"; scores: Record<string, number>; winner: string }
  | { t: "chat"; seat: string; nick: string; text: string }
  | { t: "pong" };
