import { useState } from "react";
import type { ClientState } from "@rumi/shared";
import type { LogEntry } from "../net/store.js";

export function Hud({
  state,
  log,
  nickOf,
  onChat,
}: {
  state: ClientState;
  log: LogEntry[];
  nickOf: (seat: string) => string;
  onChat: (text: string) => void;
}) {
  const [chatText, setChatText] = useState("");

  return (
    <aside className="hud">
      <section className="hud__section">
        <span className="hud__title">Players</span>
        <div className="hud__players">
          {state.seats.map((seat) => (
            <div
              key={seat.id}
              className={
                "hud__player" +
                (seat.id === state.turn ? " hud__player--turn" : "") +
                (seat.id === state.you ? " hud__player--you" : "")
              }
            >
              <span>
                {seat.nick}
                {!seat.connected ? " · offline" : ""}
              </span>
              <span>{seat.rackCount}</span>
            </div>
          ))}
        </div>
        <div className="hud__pool">{state.poolCount} tiles left in the pool</div>
      </section>

      <section className="hud__section">
        <span className="hud__title">Table talk</span>
        <div className="hud__log">
          {log.length === 0 && <span className="hud__log-item">Nothing yet.</span>}
          {log.map((entry) => (
            <div key={entry.id} className={"hud__log-item" + (entry.kind === "reject" ? " hud__log-item--reject" : "")}>
              {entry.text}
            </div>
          ))}
        </div>
        <form
          className="hud__chat-row"
          onSubmit={(e) => {
            e.preventDefault();
            const text = chatText.trim();
            if (!text) return;
            onChat(text);
            setChatText("");
          }}
        >
          <input
            type="text"
            value={chatText}
            maxLength={500}
            placeholder="Say something…"
            onChange={(e) => setChatText(e.target.value)}
          />
          <button type="submit">Send</button>
        </form>
      </section>
    </aside>
  );
}
