import { useEffect, useState } from "react";
import { Home } from "./ui/Home.js";
import { RoomShell } from "./ui/RoomShell.js";

function codeFromPath(): string | null {
  const m = location.pathname.match(/^\/r\/([A-Za-z0-9]{4,8})$/);
  return m ? m[1]!.toUpperCase() : null;
}

export function App() {
  const [code, setCode] = useState<string | null>(codeFromPath);

  useEffect(() => {
    const onPop = () => setCode(codeFromPath());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  function enterRoom(roomCode: string) {
    history.pushState(null, "", `/r/${roomCode}`);
    setCode(roomCode);
  }

  function leaveRoom() {
    history.pushState(null, "", "/");
    setCode(null);
  }

  return code ? <RoomShell code={code} onLeave={leaveRoom} /> : <Home onEnterRoom={enterRoom} />;
}
