import type { ClientState } from "@rumi/shared";

export function Lobby({
  state,
  onSit,
  onStand,
  onReady,
  onStart,
}: {
  state: ClientState;
  onSit: () => void;
  onStand: () => void;
  onReady: (value: boolean) => void;
  onStart: () => void;
}) {
  const mySeat = state.seats.find((s) => s.id === state.you);
  const isSeated = Boolean(mySeat);
  const isReady = state.you ? state.readySeats.includes(state.you) : false;
  const isHost = state.seats[0]?.id === state.you;
  const allReady = state.seats.length > 0 && state.seats.every((s) => state.readySeats.includes(s.id));

  return (
    <div className="lobby">
      <div className="seats">
        {state.seats.map((seat) => (
          <div key={seat.id} className={"seat" + (state.readySeats.includes(seat.id) ? " seat--ready" : "")}>
            <span className="seat__nick">{seat.nick}</span>
            <span className="seat__badges">
              {seat.id === state.seats[0]?.id && <span className="badge badge--host">Host</span>}
              {state.readySeats.includes(seat.id) ? (
                <span className="badge badge--ready">Ready</span>
              ) : (
                <span className="badge">Not ready</span>
              )}
              {!seat.connected && <span className="badge badge--off">Offline</span>}
            </span>
          </div>
        ))}
        {state.seats.length === 0 && <p>Nobody's seated yet — be the first.</p>}
      </div>

      <div className="lobby__actions">
        {!isSeated && state.seats.length < 4 && (
          <button type="button" className="primary" onClick={onSit}>
            Take a seat
          </button>
        )}
        {isSeated && (
          <>
            <button type="button" onClick={onStand}>
              Stand up
            </button>
            <button type="button" className={isReady ? "" : "primary"} onClick={() => onReady(!isReady)}>
              {isReady ? "Not ready" : "I'm ready"}
            </button>
          </>
        )}
        {isHost && (
          <button type="button" className="primary" disabled={!allReady || state.seats.length < 2} onClick={onStart}>
            Start game
          </button>
        )}
      </div>
      {state.seats.length === 1 && <p>Waiting for at least one more friend to join with this room's link.</p>}
    </div>
  );
}
