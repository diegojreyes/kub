/**
 * A minimal external store (no state library needed) — plain object +
 * subscriber set, read via React's useSyncExternalStore. One instance per
 * room connection lifetime.
 */
import type { ClientState, Table } from "@rumi/shared";

export type LogEntry = { id: number; kind: "event" | "chat" | "reject"; text: string; ts: number };

export type ConnStatus = "connecting" | "open" | "closed";

export type NetState = {
  status: ConnStatus;
  you: string | null;
  token: string | null;
  state: ClientState | null;
  opponentDraft: Record<string, Table>; // seatId -> ghost melds
  log: LogEntry[];
  lastReject: { code: string; message: string } | null;
};

export function createStore() {
  let state: NetState = {
    status: "connecting",
    you: null,
    token: null,
    state: null,
    opponentDraft: {},
    log: [],
    lastReject: null,
  };
  const listeners = new Set<() => void>();
  let logId = 0;

  function emit() {
    for (const l of listeners) l();
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(patch: Partial<NetState>) {
      state = { ...state, ...patch };
      emit();
    },
    pushLog(kind: LogEntry["kind"], text: string) {
      logId += 1;
      state = { ...state, log: [...state.log.slice(-99), { id: logId, kind, text, ts: Date.now() }] };
      emit();
    },
  };
}

export type Store = ReturnType<typeof createStore>;
