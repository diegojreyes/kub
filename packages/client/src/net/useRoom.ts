import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { ClientMessage, Table } from "@rumi/shared";
import { RumiSocket } from "./socket.js";
import { createStore } from "./store.js";

function tokenKey(code: string) {
  return `rumi:token:${code.toUpperCase()}`;
}

// sessionStorage, not localStorage: it's scoped to this one tab. Every tab
// of the same browser shares localStorage, so two tabs open on the same
// room would otherwise both present the same saved seat token — the
// second join reads as "the first tab reconnecting" and silently steals
// its live socket, leaving the first tab stuck on stale state.

function eventText(kind: string, seat: string, nick: string, detail?: string): string {
  switch (kind) {
    case "joined":
      return `${nick} joined the table`;
    case "left":
      return `${nick} left the table`;
    case "melded":
      return `${nick} played a set`;
    case "drew":
      return `${nick} drew a tile`;
    case "penalized":
      return `${nick} ${detail ?? "was penalized"}`;
    case "reconnected":
      return `${nick} reconnected`;
    case "disconnected":
      return `${nick} disconnected`;
    case "rummikub":
      return `${nick} called Rummikub!`;
    default:
      return `${nick}: ${kind}`;
  }
}

/** Connects to a room, keeps the store in sync, and returns send actions. */
export function useRoom(code: string, nick: string) {
  const store = useMemo(() => createStore(), [code]);
  const socketRef = useRef<RumiSocket | null>(null);
  const nickBySeat = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    const socket = new RumiSocket();
    socketRef.current = socket;
    socket.onStatus((status) => store.set({ status }));

    socket.onMessage((msg) => {
      switch (msg.t) {
        case "welcome": {
          store.set({ you: msg.you, token: msg.token, state: msg.state });
          sessionStorage.setItem(tokenKey(code), msg.token);
          for (const s of msg.state.seats) nickBySeat.current.set(s.id, s.nick);
          break;
        }
        case "state": {
          store.set({ state: msg.state });
          for (const s of msg.state.seats) nickBySeat.current.set(s.id, s.nick);
          break;
        }
        case "draft": {
          const prev = store.getState().opponentDraft;
          store.set({ opponentDraft: { ...prev, [msg.seat]: msg.melds } });
          break;
        }
        case "event": {
          // A "joined" event is broadcast before the seat list that names
          // the newcomer, so fall back to our own nick when the event is
          // about us rather than logging a nameless "Someone".
          const known = nickBySeat.current.get(msg.seat);
          const isMe = msg.seat === store.getState().you;
          store.pushLog("event", eventText(msg.kind, msg.seat, known ?? (isMe ? nick : "Someone"), msg.detail));
          break;
        }
        case "rejected": {
          store.set({ lastReject: { code: msg.code, message: msg.message } });
          store.pushLog("reject", msg.message);
          break;
        }
        case "chat": {
          store.pushLog("chat", `${msg.nick}: ${msg.text}`);
          break;
        }
        case "over": {
          // Final state (with scores) arrives via the next "state" broadcast;
          // this just logs the moment it happened.
          store.pushLog("event", `Game over — winner: ${nickBySeat.current.get(msg.winner) ?? msg.winner}`);
          break;
        }
      }
    });

    socket.connect();
    // Wait for the socket to actually be open before sending join.
    const unsub = socket.onStatus((status) => {
      if (status === "open") {
        // Read the token at send time, NOT when this effect set up. This
        // handler also runs for every automatic reconnect, and on a first
        // join there is no token yet — capturing it in the closure would
        // mean every later reconnect re-joined as a brand-new player,
        // orphaning the seat and the rack behind it.
        const token = sessionStorage.getItem(tokenKey(code)) ?? undefined;
        socket.send({ t: "join", code, nick, token });
      }
    });

    return () => {
      unsub();
      socket.close();
    };
  }, [code, nick, store]);

  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);

  const actions = useMemo(
    () => ({
      sit: () => socketRef.current?.send({ t: "sit" }),
      stand: () => socketRef.current?.send({ t: "stand" }),
      ready: (value: boolean) => socketRef.current?.send({ t: "ready", value }),
      start: () => socketRef.current?.send({ t: "start" }),
      commit: (baseVersion: number, melds: Table) => socketRef.current?.send({ t: "commit", baseVersion, melds }),
      draw: () => socketRef.current?.send({ t: "draw" }),
      draft: (melds: Table) => socketRef.current?.send({ t: "draft", melds }),
      chat: (text: string) => socketRef.current?.send({ t: "chat", text }),
    }),
    [],
  );

  return { ...state, actions, nickOf: (seat: string) => nickBySeat.current.get(seat) ?? seat.slice(0, 4) };
}

export type UseRoom = ReturnType<typeof useRoom>;
export type { ClientMessage };
