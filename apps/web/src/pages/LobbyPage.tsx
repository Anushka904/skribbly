import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ConnectionStatus } from "@/components/ui/ConnectionStatus";
import { HostControls } from "@/features/rooms/components/HostControls";
import { InvitationControls } from "@/features/rooms/components/InvitationControls";
import { PlayerList } from "@/features/rooms/components/PlayerList";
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
    const result = await leaveRoom();
    if (result.ok) navigate("/");
  }

  async function handleKick(playerId: string) {
    const target = snapshot?.players.find((player) => player.playerId === playerId);
    if (!target || !window.confirm("Remove " + target.nickname + " from this room?")) return;
    await kickRoomPlayer(playerId);
  }

  async function handleReady() {
    if (!self) return;
    await setRoomReady(!self.ready);
  }

  async function handleStartGame() {
    await startGame();
  }

  return (
    <main className="lobby-shell">
      <div aria-hidden="true" className="paper-grain" />
      <header className="lobby-header">
        <a aria-label="Skribbly home" className="brand" href="/">
          <span className="brand__mark">
            <svg viewBox="0 0 44 44" fill="none">
              <path d="M8 27C8 15 17 7 27 10C35 12 39 21 34 29C29 37 18 38 12 31C8 27 11 20 17 19C23 18 27 23 24 28" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
              <path d="M28 8L35 7M34 7L35 14" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
            </svg>
          </span>
          <span className="brand__word">skribbly<span>.</span></span>
        </a>
        <div className="lobby-header__right">
          <span className="waiting-pill"><span /> Waiting room</span>
          <ConnectionStatus />
          <Button onClick={() => setLeaving(true)} variant="quiet">Leave room</Button>
        </div>
      </header>

      <section className="lobby-intro">
        <div>
          <span className="eyebrow"><span className="eyebrow__star">✳</span> THE ROOM IS OPEN</span>
          <h1>Gather your <span>doodle crew.</span></h1>
          <p>Invite your people, pick your game settings, and get ready for some questionable art.</p>
        </div>
        <div className="lobby-intro__doodle" aria-hidden="true">
          <img src="/assets/illustrations/skribbly-mascot.jpg" alt="" />
        </div>
      </section>

      {notice ? (
        <div className="lobby-notice" role="status">
          <span>✳</span>{notice}
          <button aria-label="Dismiss notification" onClick={() => setNotice(null)} type="button">×</button>
        </div>
      ) : null}
      {error ? <p className="lobby-error" role="alert">{error}</p> : null}

      <section className="lobby-room-bar">
        <RoomCode roomCode={snapshot.roomCode} />
        <div className="lobby-room-bar__divider" />
        <InvitationControls roomCode={snapshot.roomCode} />
      </section>

      <div className="lobby-content-grid">
        <section className="lobby-players-panel paper-card" aria-labelledby="players-heading">
          <div className="room-panel-heading">
            <div>
              <span className="section-kicker">THE GANG'S HERE</span>
              <h2 id="players-heading">Players <span className="player-count">{snapshot.playerCount}/{snapshot.settings.maximumPlayers}</span></h2>
            </div>
            <span className="player-sparkle" aria-hidden="true">✳</span>
          </div>
          <PlayerList canKick={isHost} onKick={(playerId) => void handleKick(playerId)} players={snapshot.players} />
          {snapshot.playerCount < 2 ? (
            <div className="lobby-empty-state">
              <img className="game-state-mascot" src="/assets/illustrations/skribbly-mascot.jpg" alt="" />
              <strong>It's a little quiet in here.</strong>
              <p>Copy the invitation link and bring your friends in.</p>
            </div>
          ) : (
            <div className="lobby-waiting-note">
              <span aria-hidden="true">✦</span>
              {snapshot.playerCount === snapshot.settings.maximumPlayers
                ? "Room full! Your doodle crew is assembled."
                : "Waiting for more doodlers to arrive."}
            </div>
          )}
        </section>

        <div className="lobby-settings-column">
          <div className="paper-card lobby-host-card">
            <HostControls isHost={isHost} />
          </div>
          <div className="paper-card lobby-settings-card">
            <RoomSettingsPanel
              isHost={isHost}
              onUpdate={(patch) => void updateRoomSettings(patch)}
              settings={snapshot.settings}
            />
          </div>
        </div>
      </div>

      <footer className="lobby-footer paper-card">
        <div className="lobby-footer-copy">
          <span className="lobby-footer-sticker" aria-hidden="true">☺</span>
          <div>
            <strong>{self?.ready ? "You're all set!" : "Ready when you are."}</strong>
            <p>{isHost
              ? "Get everyone comfortable and tune the settings for your crew."
              : "Let the host know when you're ready to play."}</p>
          </div>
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
              Start game →
            </Button>
          ) : null}
        </div>
      </footer>

      <div className="lobby-bottom-note">
        {isHost
          ? canStartGame
            ? "Everyone is ready. Your game is good to go!"
            : "Invite at least one more player and get everyone ready to start."
          : "Get ready when you are. The host will start the game."}
      </div>

      {leaving ? (
        <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setLeaving(false);
        }}>
          <section aria-labelledby="leave-room-title" aria-modal="true" className="modal" role="dialog">
            <div className="modal__header">
              <h2 id="leave-room-title">Leaving the room?</h2>
              <button aria-label="Close dialog" className="icon-button" onClick={() => setLeaving(false)} type="button">×</button>
            </div>
            <div className="modal__content">
              <p className="room-modal-copy">You'll leave this doodle crew. The room can keep going without you.</p>
              <div className="room-modal-actions">
                <Button onClick={() => setLeaving(false)} variant="quiet">Stay here</Button>
                <Button onClick={() => void handleLeave()} variant="primary">Leave room</Button>
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </main>
  );
}
