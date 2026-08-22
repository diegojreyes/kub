import type { ClientState } from "@rumi/shared";

export function ScoreScreen({
  state,
  nickOf,
  onStart,
}: {
  state: ClientState;
  nickOf: (seat: string) => string;
  onStart: () => void;
}) {
  const scores = state.finalScores ?? {};
  const rows = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const isHost = state.seats[0]?.id === state.you;

  return (
    <div className="score">
      <h2>{state.winner === state.you ? "You called Rummikub! 🎉" : `${nickOf(state.winner ?? "")} won this round`}</h2>
      <div className="score__rows">
        {rows.map(([seat, total]) => (
          <div key={seat} className={"score__row" + (seat === state.winner ? " score__row--winner" : "")}>
            <span>{nickOf(seat)}</span>
            <span>{total > 0 ? `+${total}` : total}</span>
          </div>
        ))}
      </div>
      {isHost ? (
        <button type="button" className="primary" onClick={onStart}>
          Play again
        </button>
      ) : (
        <p>Waiting for the host to start a new game.</p>
      )}
    </div>
  );
}
