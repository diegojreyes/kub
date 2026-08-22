import type { TileId } from "./tiles.js";
import type { Table } from "./commit.js";
import type { RoomConfig } from "./room-config.js";

export type SeatId = string;

export type Seat = {
  id: SeatId;
  nick: string;
  connected: boolean;
  melded: boolean;
  rackCount: number;
  isHost: boolean;
};

export type Phase = "lobby" | "playing" | "over";

/** Authoritative game state. `pool` and `racks` never leave the server. */
export type GameState = {
  roomCode: string;
  version: number; // bumped on every accepted mutation
  phase: Phase;
  config: RoomConfig;
  seats: Seat[];
  readySeats: SeatId[];
  table: Table;
  turn: SeatId | null;
  turnEndsAt: number | null;
  pool: TileId[];
  racks: Record<SeatId, TileId[]>;
  winner: SeatId | null;
  finalScores: Record<SeatId, number> | null;
};

/** What actually goes over the wire — computed per recipient. */
export type ClientState = Omit<GameState, "pool" | "racks"> & {
  poolCount: number;
  rack: TileId[]; // yours, and only yours
  you: SeatId | null;
};

export function projectState(state: GameState, forSeat: SeatId | null): ClientState {
  const { pool, racks, ...rest } = state;
  return {
    ...rest,
    poolCount: pool.length,
    rack: (forSeat && racks[forSeat]) || [],
    you: forSeat,
  };
}

export function createInitialState(roomCode: string, config: RoomConfig): GameState {
  return {
    roomCode,
    version: 0,
    phase: "lobby",
    config,
    seats: [],
    readySeats: [],
    table: [],
    turn: null,
    turnEndsAt: null,
    pool: [],
    racks: {},
    winner: null,
    finalScores: null,
  };
}
