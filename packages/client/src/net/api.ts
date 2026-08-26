/**
 * Server origin for the API + WebSocket. Uses VITE_API_URL when provided
 * (production split deploy: client on Vercel, server on Koyeb) and
 * falls back to same-origin, which matches the Vite dev proxy.
 */
const configured = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, "");

export const API_ORIGIN = configured;

export function apiUrl(uri: string): string {
  return API_ORIGIN ? `${API_ORIGIN}${uri}` : uri;
}

export function wsUrl(path: string): string {
  const origin = API_ORIGIN ?? `${location.protocol}//${location.host}`;
  return `${origin.replace(/^http/, "ws")}${path}`;
}