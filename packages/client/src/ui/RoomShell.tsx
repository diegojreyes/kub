import { useState } from "react";
import { useRoom } from "../net/useRoom.js";
import { Board } from "../board/Board.js";
import { Lobby } from "./Lobby.js";
import { Hud } from "./Hud.js";
import { ScoreScreen } from "./ScoreScreen.js";

// sessionStorage, not localStorage — see the comment in useRoom.ts. Each
// tab is its own player, including for its remembered display name.
function loadNick(): string {
  const saved = sessionStorage.getItem("rumi:nick");
  if (saved) return saved;
  const generated = `Player${Math.floor(Math.random() * 900 + 100)}`;
  sessionStorage.setItem("rumi:nick", generated);
  return generated;
}

export function RoomShell({ code, onLeave }: { code: string; onLeave: () => void }) {
  const [nick] = useState(loadNick);
  const { status, state, log, actions, nickOf } = useRoom(code, nick);

  const shareUrl = `${location.origin}/r/${code}`;
  // Only the live board wants the full viewport; lobby and score screens
  // read better as ordinary centred documents.
  const isPlaying = state?.phase === "playing";

  return (
    <div className={"room" + (isPlaying ? "" : " room--doc")}>
      <div className="room__topbar">
        <div>
          <button type="button" onClick={onLeave}>
            ← Leave
          </button>{" "}
          <span className="room__code">{code}</span>{" "}
          <span className={"room__status-pill" + (status === "open" ? " room__status-pill--open" : status === "closed" ? " room__status-pill--closed" : "")}>
            {status === "open" ? "Connected" : status === "connecting" ? "Connecting…" : "Reconnecting…"}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(shareUrl).catch(() => {});
          }}
        >
          Copy invite link
        </button>
      </div>

      {!state ? (
        <p>Joining table…</p>
      ) : (
        <div className="room__layout">
          <main>
            {state.phase === "lobby" && (
              <Lobby state={state} onSit={actions.sit} onStand={actions.stand} onReady={actions.ready} onStart={actions.start} />
            )}
            {state.phase === "playing" && (
              <Board state={state} onCommit={actions.commit} onDraw={actions.draw} onDraft={actions.draft} />
            )}
            {state.phase === "over" && <ScoreScreen state={state} nickOf={nickOf} onStart={actions.start} />}
          </main>
          <Hud state={state} log={log} nickOf={nickOf} onChat={actions.chat} />
        </div>
      )}
    </div>
  );
}
