import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { ConnectionStatus } from "@/components/ui/ConnectionStatus";
import { HostControls } from "@/features/rooms/components/HostControls";
import { InvitationControls } from "@/features/rooms/components/InvitationControls";
import { PlayerList } from "@/features/rooms/components/PlayerList";
import { Brand } from "@/components/ui/Brand";
import { World } from "@/components/ui/World";
import { WindowPanel } from "@/components/ui/WindowPanel";
import { Pencil } from "@/components/doodles/Doodles";
import { RoomCode } from "@/features/rooms/components/RoomCode";
import { RoomSettingsPanel } from "@/features/rooms/components/RoomSettings";
import { useRoomStore } from "@/stores/roomStore";
import { kickRoomPlayer, leaveRoom, setRoomReady, startGame, updateRoomSettings } from "@/services/socket/socket";
import { navigate } from "@/services/router";

export default function LobbyPage() {
  const snapshot = useRoomStore((state) => state.snapshot);
  const selfPlayerId = useRoomStore((state) => state.selfPlayerId);
  const notice = useRoomStore((state) => state.notice);
  const error = useRoomStore((state) => state.error);
  const submitting = useRoomStore((state) => state.isSubmitting);
  const setNotice = useRoomStore((state) => state.setNotice);
  const isHost = Boolean(snapshot && selfPlayerId && snapshot.ownerPlayerId === selfPlayerId);
  const self = snapshot?.players.find((player) => player.playerId === selfPlayerId);
  const [leaving, setLeaving] = useState(false);
  const connectedPlayers = snapshot?.players.filter((player) => player.connectionStatus === "connected") ?? [];
  const canStartGame = isHost
    && connectedPlayers.length >= 2
    && connectedPlayers.every((player) => player.ready)
    && !submitting;

  if (!snapshot) {
    return (
      <main className="room-loading">
        <span className="loading-doodle">✳</span>
        <h1>Finding your doodle room...</h1>
        <p>Restoring the room connection.</p>
        <ConnectionStatus />
      </main>
    );
  }

  async function handleLeave() {
    if (submitting) return;
    const result = await leaveRoom();
    if (result.ok) navigate("/");
  }

  async function handleKick(playerId: string) {
    if (submitting) return;
    const target = snapshot?.players.find((player) => player.playerId === playerId);
    if (!target || !window.confirm("Remove " + target.nickname + " from this room?")) return;
    await kickRoomPlayer(playerId);
  }

  async function handleReady() {
    if (!self || submitting) return;
    await setRoomReady(!self.ready);
  }

  async function handleStartGame() {
    if (!canStartGame) return;
    await startGame();
  }

  const seatsOpen = snapshot.settings.maximumPlayers - snapshot.playerCount;

  return (
    <main className="lobby-shell page-shell">
      <World />
      <header className="top-bar">
        <Brand />
        <div className="top-bar__right">
          <span className="waiting-pill"><span /> Waiting room</span>
          <ConnectionStatus />
          <Button onClick={() => setLeaving(true)} variant="quiet">Leave room</Button>
        </div>
      </header>

      {notice ? (
        <div className="lobby-notice" role="status">
          <span aria-hidden="true">✳</span>{notice}
          <button aria-label="Dismiss notification" onClick={() => setNotice(null)} type="button">×</button>
        </div>
      ) : null}
      {error ? <p className="lobby-error" role="alert">{error}</p> : null}

      <section className="lobby-hero paper-card" aria-labelledby="lobby-heading">
        <div className="lobby-hero__copy">
          <h1 id="lobby-heading" className="lobby-hero__title">Gather your doodle crew.</h1>
          <p>Send the code or the link, tune the game, then everyone taps ready.</p>
          <InvitationControls roomCode={snapshot.roomCode} />
        </div>
        <RoomCode roomCode={snapshot.roomCode} />
        <Pencil className="lobby-hero__pencil" />
      </section>

      <div className="lobby-content-grid">
        <WindowPanel
          as="section"
          title="players"
          tone="sky"
          className="lobby-players-panel"
          aria-label="Players in this room"
          actions={<span className="player-count">{snapshot.playerCount}/{snapshot.settings.maximumPlayers}</span>}
        >
          <h2 className="sr-only" id="players-heading">Players {snapshot.playerCount}/{snapshot.settings.maximumPlayers}</h2>
          <PlayerList
            canKick={isHost}
            onKick={(playerId) => void handleKick(playerId)}
            players={snapshot.players}
            selfPlayerId={selfPlayerId}
            seatsOpen={seatsOpen}
          />
          {snapshot.playerCount < 2 ? (
            <div className="lobby-empty-state">
              <strong>It's a little quiet in here.</strong>
              <p>Copy the invite link and bring your friends in.</p>
            </div>
          ) : (
            <div className="lobby-waiting-note">
              {snapshot.playerCount === snapshot.settings.maximumPlayers
                ? "Room full. Your doodle crew is assembled."
                : "Room for " + seatsOpen + " more. Late arrivals welcome until the game starts."}
            </div>
          )}
        </WindowPanel>

        <div className="lobby-settings-column">
          <div className="lobby-host-card">
            <HostControls isHost={isHost} />
          </div>
          <div className="paper-card lobby-settings-card">
            <RoomSettingsPanel
              isHost={isHost}
              onUpdate={(patch) => void updateRoomSettings(patch)}
              pending={submitting}
              settings={snapshot.settings}
            />
          </div>
        </div>
      </div>

      <footer className="lobby-footer">
        <div className="lobby-footer-copy">
          <strong>{self?.ready ? "You're all set." : "Ready when you are."}</strong>
          <p>
            {isHost
              ? canStartGame
                ? "Everyone is ready. Start whenever you like."
                : connectedPlayers.length < 2
                  ? "Invite at least one more player to start."
                  : "Waiting for everyone to tap ready."
              : self?.ready
                ? "Waiting for the host to start the game."
                : "Tap ready so the host knows you're in."}
          </p>
        </div>
        <div className="lobby-footer-actions">
          <Button
            className="ready-button"
            disabled={!self || self.connectionStatus !== "connected" || submitting}
            onClick={() => void handleReady()}
            variant={self?.ready ? "secondary" : "primary"}
          >
            {self?.ready ? "✓ I'm ready" : "I'm ready!"}
          </Button>
          {isHost ? (
            <Button
              className="start-game-button"
              data-testid="start-game"
              disabled={!canStartGame}
              onClick={() => void handleStartGame()}
              variant="primary"
            >
              Start game
            </Button>
          ) : null}
        </div>
      </footer>

      {leaving ? (
        <Modal open title="Leaving the room?" onClose={() => setLeaving(false)}>
          <p className="room-modal-copy">You'll leave this doodle crew. The room can keep going without you.</p>
          <div className="room-modal-actions">
            <Button disabled={submitting} onClick={() => setLeaving(false)} variant="quiet">Stay here</Button>
            <Button disabled={submitting} onClick={() => void handleLeave()} variant="primary">
              {submitting ? "Leaving..." : "Leave room"}
            </Button>
          </div>
        </Modal>
      ) : null}
    </main>
  );
}
