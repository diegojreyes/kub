/**
 * Signed, stateless seat tokens. No accounts, so a player's identity is a
 * nickname plus this token, persisted client-side in localStorage.
 * Reconnecting with a valid token reclaims your seat and your rack.
 *
 * HMAC-SHA256 over a compact JSON payload, base64url-encoded. Not a JWT
 * library because we don't need one — this is the entire spec we use.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const SECRET = process.env.RUMI_SESSION_SECRET ?? "dev-secret-change-me";

export type SeatToken = { roomCode: string; seatId: string; nick: string; iat: number };

function b64url(input: Buffer): string {
  return input.toString("base64url");
}

function sign(payload: string): string {
  return b64url(createHmac("sha256", SECRET).update(payload).digest());
}

export function issueToken(data: Omit<SeatToken, "iat">): string {
  const payload: SeatToken = { ...data, iat: Date.now() };
  const json = JSON.stringify(payload);
  const body = b64url(Buffer.from(json, "utf8"));
  const sig = sign(body);
  return `${body}.${sig}`;
}

export function verifyToken(token: string): SeatToken | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts as [string, string];
  const expected = sign(body);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const json = Buffer.from(body, "base64url").toString("utf8");
    return JSON.parse(json) as SeatToken;
  } catch {
    return null;
  }
}
