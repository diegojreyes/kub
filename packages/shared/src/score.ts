/**
 * End-of-game scoring. The winner is whoever emptied their rack (or, if the
 * pool ran dry and everyone is stuck, whoever has the lowest rack total).
 * Every other player's rack total becomes their (negative) score; the
 * winner is credited the sum of everyone else's losses.
 */

import { value, type TileId } from "./tiles.js";
import type { SeatId } from "./state.js";

export function rackTotal(rack: TileId[]): number {
  return rack.reduce((sum, id) => sum + value(id), 0);
}

export type ScoreResult = {
  winner: SeatId;
  scores: Record<SeatId, number>;
};

export function scoreGame(racks: Record<SeatId, TileId[]>): ScoreResult {
  const totals: Record<SeatId, number> = {};
  let winner: SeatId | null = null;
  let lowest = Infinity;

  for (const [seatId, rack] of Object.entries(racks)) {
    const total = rackTotal(rack);
    totals[seatId] = total;
    if (total < lowest) {
      lowest = total;
      winner = seatId;
    }
  }
  if (winner === null) throw new Error("scoreGame: no seats");

  const scores: Record<SeatId, number> = {};
  let winnerGain = 0;
  for (const [seatId, total] of Object.entries(totals)) {
    if (seatId === winner) continue;
    scores[seatId] = -total;
    winnerGain += total;
  }
  scores[winner] = winnerGain;

  return { winner, scores };
}
