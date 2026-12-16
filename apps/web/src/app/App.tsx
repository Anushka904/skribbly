import { lazy, Suspense, useEffect } from "react";
import { ConnectionStatus } from "@/components/ui/ConnectionStatus";
import { navigate, usePathname } from "@/services/router";
import { connectSocket, disconnectSocket } from "@/services/socket/socket";
import { useGameStore } from "@/stores/gameStore";
import { useRoomStore } from "@/stores/roomStore";

const GamePage = lazy(() => import("@/pages/GamePage"));
const HomePage = lazy(() => import("@/pages/HomePage"));
const LobbyPage = lazy(() => import("@/pages/LobbyPage"));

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
    return <Suspense fallback={<RestoringRoomPage />}><GamePage /></Suspense>;
  }

  if (snapshot && (!invitationCode || invitationCode === snapshot.roomCode)) {
    return <Suspense fallback={<RestoringRoomPage />}><LobbyPage /></Suspense>;
  }

  if (invitationCode && isRestoring && !snapshot) {
    return <RestoringRoomPage />;
  }

  return <Suspense fallback={<RestoringRoomPage />}><HomePage initialRoomCode={invitationCode} /></Suspense>;
}
