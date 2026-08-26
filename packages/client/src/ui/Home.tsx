import { useState } from "react";
import { apiUrl } from "../net/api.js";

function loadNick(): string {
  const saved = sessionStorage.getItem("rumi:nick");
  if (saved) return saved;
  const generated = `Player${Math.floor(Math.random() * 900 + 100)}`;
  sessionStorage.setItem("rumi:nick", generated);
  return generated;
}

export function Home({ onEnterRoom }: { onEnterRoom: (code: string) => void }) {
  const [nick, setNick] = useState(loadNick);
  const [joinCode, setJoinCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  function saveNick(value: string) {
    setNick(value);
    if (value.trim()) sessionStorage.setItem("rumi:nick", value.trim());
  }

  async function createRoom() {
    setCreating(true);
    setError(null);
    try {
      const res = await fetch(apiUrl("/rooms"), { method: "POST" });
      if (!res.ok) throw new Error("Couldn't create a room.");
      const data = (await res.json()) as { code: string };
      onEnterRoom(data.code);
    } catch {
      setError("Couldn't reach the server. Try again in a moment.");
    } finally {
      setCreating(false);
    }
  }

  function joinRoom() {
    const code = joinCode.trim().toUpperCase();
    if (code.length < 4) {
      setError("Room codes are 4 letters — check what your friend sent you.");
      return;
    }
    setError(null);
    onEnterRoom(code);
  }

  return (
    <div className="home">
      <div>
        <h1>Rumi</h1>
        <p>Real-time Rummikub with friends. No account, no download — start a table and send the link.</p>
      </div>

      <div className="home__card">
        <label htmlFor="nick">Your name</label>
        <input id="nick" type="text" maxLength={24} value={nick} onChange={(e) => saveNick(e.target.value)} />
      </div>

      <div className="home__card">
        <label>New table</label>
        <button type="button" className="primary" onClick={createRoom} disabled={creating}>
          {creating ? "Creating…" : "Create a room"}
        </button>
      </div>

      <div className="home__card">
        <label htmlFor="join-code">Have a room code?</label>
        <div className="home__row">
          <input
            id="join-code"
            type="text"
            placeholder="e.g. KUBZ"
            maxLength={8}
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && joinRoom()}
          />
          <button type="button" onClick={joinRoom}>
            Join
          </button>
        </div>
      </div>

      {error && <p className="home__error">{error}</p>}
    </div>
  );
}
