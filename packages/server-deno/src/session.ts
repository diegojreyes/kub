/**
 * Signed, stateless seat tokens — Deno port of packages/server/src/session.ts.
 * Same compact spec (HMAC-SHA256 over base64url JSON), but built on Web
 * Crypto because node:crypto doesn't exist on Deno Deploy. The signing key
 * is imported once at module load; issue/verify are async as a result.
 */
const SECRET = Deno.env.get("RUMI_SESSION_SECRET") ?? "dev-secret-change-me";

export type SeatToken = { roomCode: string; seatId: string; nick: string; iat: number };

const encoder = new TextEncoder();
const hmacKey = await crypto.subtle.importKey(
  "raw",
  encoder.encode(SECRET),
  { name: "HMAC", hash: "SHA-256" },
  false,
  ["sign"],
);

function b64urlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function sign(payload: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", hmacKey, encoder.encode(payload));
  return b64urlEncode(new Uint8Array(sig));
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export async function issueToken(data: Omit<SeatToken, "iat">): Promise<string> {
  const payload: SeatToken = { ...data, iat: Date.now() };
  const body = b64urlEncode(encoder.encode(JSON.stringify(payload)));
  return `${body}.${await sign(body)}`;
}

export async function verifyToken(token: string): Promise<SeatToken | null> {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  let expected: Uint8Array;
  try {
    expected = b64urlDecode(await sign(body));
  } catch {
    return null;
  }
  let given: Uint8Array;
  try {
    given = b64urlDecode(sig);
  } catch {
    return null;
  }
  if (!timingSafeEqual(given, expected)) return null;
  try {
    return JSON.parse(new TextDecoder().decode(b64urlDecode(body))) as SeatToken;
  } catch {
    return null;
  }
}
