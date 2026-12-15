import { useEffect } from "react";
import { ConnectionStatus } from "@/components/ui/ConnectionStatus";
import GamePage from "@/pages/GamePage";
import HomePage from "@/pages/HomePage";
import LobbyPage from "@/pages/LobbyPage";
import { navigate, usePathname } from "@/services/router";
import { connectSocket, disconnectSocket } from "@/services/socket/socket";
import { useGameStore } from "@/stores/gameStore";
import { useRoomStore } from "@/stores/roomStore";

function RestoringRoomPage() {
  return (
    <main className="room-loading">
      <span className="loading-doodle">✳</span>
      <h1>Finding your doodle room...</h1>
      <p>Checking your saved room session and reconnecting your seat.</p>
      <ConnectionStatus />
    </main>
  );
}

export default function App() {
  const pathname = usePathname();
  const snapshot = useRoomStore((state) => state.snapshot);
  const isRestoring = useRoomStore((state) => state.isRestoring);
  const gameSnapshot = useGameStore((state) => state.snapshot);
  const invitationMatch = pathname.match(/^\/room\/([A-HJ-NP-Z2-9]{6})\/?$/i);
  const invitationCode = invitationMatch?.[1]?.toUpperCase() ?? "";

  useEffect(() => {
    connectSocket();
    return () => disconnectSocket();
  }, []);

  useEffect(() => {
    if (snapshot && !pathname.startsWith("/room/" + snapshot.roomCode)) {
      navigate("/room/" + snapshot.roomCode);
    }
  }, [snapshot, pathname]);

  if (gameSnapshot && snapshot && gameSnapshot.roomId === snapshot.roomId && gameSnapshot.phase !== "WAITING") {
    return <GamePage />;
  }

  if (snapshot && (!invitationCode || invitationCode === snapshot.roomCode)) {
    return <LobbyPage />;
  }

  if (invitationCode && isRestoring && !snapshot) {
    return <RestoringRoomPage />;
  }

  return <HomePage initialRoomCode={invitationCode} />;
}
