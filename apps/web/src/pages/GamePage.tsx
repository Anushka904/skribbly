import { useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { getMotionTransition } from "@/lib/motion";
import { Button } from "@/components/ui/Button";
import { ConnectionStatus } from "@/components/ui/ConnectionStatus";
import { DrawingCanvas } from "@/features/drawing/components/DrawingCanvas";
import { canPlayerDraw } from "@/features/drawing/services/drawingPermission";
import { GameChatPanel } from "@/features/chat/components/GameChatPanel";
import { GameLeaderboard } from "@/features/chat/components/GameLeaderboard";
import { Brand } from "@/components/ui/Brand";
import { PlayerAvatar } from "@/components/ui/PlayerAvatar";
import { WindowPanel } from "@/components/ui/WindowPanel";
import { World } from "@/components/ui/World";
import { GameOverScreen } from "@/features/results/GameOverScreen";
import { chooseGameWord, leaveRoom, resetGame } from "@/services/socket/socket";
import { navigate } from "@/services/router";
import { useGameStore } from "@/stores/gameStore";
import { useRoomStore } from "@/stores/roomStore";

function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;
  return String(minutes).padStart(2, "0") + ":" + String(remaining).padStart(2, "0");
}

export default function GamePage() {
  const snapshot = useGameStore((state) => state.snapshot);
  const wordChoices = useGameStore((state) => state.wordChoices);
  const privateWord = useGameStore((state) => state.privateWord);
  const serverOffsetMs = useGameStore((state) => state.serverOffsetMs);
  const submitting = useGameStore((state) => state.isSubmitting);
  const gameError = useGameStore((state) => state.error);
  const notice = useGameStore((state) => state.notice);
  const roundSummary = useGameStore((state) => state.roundSummary);
  const setNotice = useGameStore((state) => state.setNotice);
  const selfPlayerId = useRoomStore((state) => state.selfPlayerId);
  const room = useRoomStore((state) => state.snapshot);
  const [clockTick, setClockTick] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const roomSubmitting = useRoomStore((state) => state.isSubmitting);
  const reduceMotion = Boolean(useReducedMotion());

  useEffect(() => {
    const updateClock = () => setClockTick(Date.now());
    updateClock();
    const interval = window.setInterval(updateClock, 200);
    return () => window.clearInterval(interval);
  }, []);

  const phaseEndsAt = snapshot?.phaseEndsAt ?? null;
  const secondsRemaining = useMemo(() => {
    if (phaseEndsAt === null) return null;
    return Math.max(0, Math.ceil((phaseEndsAt - (clockTick + serverOffsetMs)) / 1_000));
  }, [phaseEndsAt, clockTick, serverOffsetMs]);

  if (!snapshot) {
    return (
      <main className="game-loading">
        <World />
        <span className="loading-doodle">✳</span>
        <h1>Rejoining your game...</h1>
        <ConnectionStatus />
      </main>
    );
  }

  const activeGame = snapshot;
  const isDrawer = activeGame.drawerPlayerId === selfPlayerId;
  const drawer = room?.players.find((player) => player.playerId === activeGame.drawerPlayerId);
  const canChoose = isDrawer && activeGame.phase === "WORD_SELECTION" && wordChoices.length > 0;
  const canDraw = canPlayerDraw(isDrawer, activeGame.phase, secondsRemaining);
  const players = activeGame.playerOrder.map((playerId) => room?.players.find((player) => player.playerId === playerId))
    .filter((player) => player !== undefined);

  async function handleChooseWord(word: string) {
    await chooseGameWord(activeGame.gameId, word, activeGame.stateVersion);
  }

  async function handleLeave() {
    if (leaving || roomSubmitting || resetting) return;
    setLeaving(true);
    const result = await leaveRoom();
    if (result.ok) {
      navigate("/");
    } else {
      setLeaving(false);
    }
  }

  async function handleReset(mode: "lobby" | "rematch") {
    if (resetting || leaving || roomSubmitting) return;
    setResetting(true);
    const result = await resetGame(activeGame.gameId, mode);
    if (!result.ok || result.mode === "rematch") setResetting(false);
  }

  const turnLabel = "Turn " + activeGame.turnNumber + " of " + activeGame.playerOrder.length;

  return (
    <main className="game-shell page-shell">
      <World />
      <header className="game-header">
        <Brand />
        <div className="game-header__meta">
          <span className="game-round-pill">ROUND {activeGame.roundNumber} / {activeGame.totalRounds}</span>
          <div className="game-drawer-badge">
            <span aria-hidden="true" className="game-drawer-badge__icon">✎</span>
            <div>
              <small>{activeGame.phase === "GAME_OVER" ? "Match complete" : turnLabel}</small>
              <strong data-testid="current-drawer">
                {drawer?.nickname ?? (activeGame.phase === "GAME_OVER" ? "Match complete" : "Turn complete")}
              </strong>
            </div>
          </div>
          <ConnectionStatus />
          <span className={"game-timer" + (secondsRemaining !== null && secondsRemaining <= 5 && activeGame.phase !== "GAME_OVER" ? " is-urgent" : "")}>
            <span aria-hidden="true" className="game-timer__icon">◷</span>
            <motion.span
              key={secondsRemaining ?? "no-timer"}
              initial={reduceMotion ? false : { opacity: 0, y: 2 }}
              animate={{ opacity: 1, y: 0 }}
              transition={getMotionTransition(reduceMotion, "fast")}
            >
              {secondsRemaining === null || activeGame.phase === "GAME_OVER" ? "--:--" : formatTime(secondsRemaining)}
            </motion.span>
          </span>
        </div>
      </header>
      <h1 className="sr-only">
        {activeGame.phase === "GAME_OVER"
          ? "Game over"
          : "Round " + activeGame.roundNumber + " of " + activeGame.totalRounds + ". " + (drawer ? drawer.nickname + " has the pen." : "Your crew is taking turns.")}
      </h1>

      {notice ? (
        <div className="game-notice" role="status">
          <span aria-hidden="true">✳</span>{notice}
          <button aria-label="Dismiss notification" onClick={() => setNotice(null)} type="button">×</button>
        </div>
      ) : null}
      {gameError ? <p className="game-error" role="alert">{gameError}</p> : null}

      <section
        aria-live="polite"
        className={"game-stage" + (activeGame.phase === "DRAWING" ? " game-stage--drawing" : "")}
        data-phase={activeGame.phase}
        data-game-id={activeGame.gameId}
        data-state-version={activeGame.stateVersion}
        data-testid="game-stage"
      >
        <motion.div
          key={activeGame.phase}
          className="game-stage__phase"
          initial={reduceMotion || activeGame.phase === "DRAWING" ? false : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={getMotionTransition(reduceMotion, "standard")}
          style={{ width: "100%" }}
        >
        {activeGame.phase === "WORD_SELECTION" ? (
          <div className="game-phase-layout">
            <div className="game-phase-content paper-card">
              <span aria-hidden="true" className="phase-sticker phase-sticker--butter">✎</span>
              <h2>{isDrawer ? "Pick your secret word." : "The drawer is choosing a word."}</h2>
              <p>
                {isDrawer
                  ? "Choose one of the words below. The others won't see your choice."
                  : "Hang tight. The selected word stays private to the drawer."}
              </p>
              {canChoose ? (
                <div className="game-word-options" data-testid="word-options">
                  {wordChoices.map((word, index) => (
                    <motion.div
                      key={word}
                      initial={reduceMotion ? false : { opacity: 0, y: 6, rotate: index % 2 === 0 ? -3 : 3 }}
                      animate={{ opacity: 1, y: 0, rotate: 0 }}
                      transition={{
                        ...getMotionTransition(reduceMotion, "fast"),
                        delay: reduceMotion ? 0 : index * 0.05,
                      }}
                    >
                      <Button
                        disabled={submitting}
                        onClick={() => void handleChooseWord(word)}
                        variant="secondary"
                      >
                        {word}
                      </Button>
                    </motion.div>
                  ))}
                </div>
              ) : isDrawer ? (
                <div className="game-waiting-chip">Getting your word choices ready…</div>
              ) : (
                <div className="game-waiting-chip">✎ {drawer?.nickname ?? "The drawer"} is picking…</div>
              )}
            </div>
            <div className="game-phase-social">
              <GameChatPanel gameId={activeGame.gameId} stateVersion={activeGame.stateVersion} disabled={false} />
              <GameLeaderboard players={players} drawerPlayerId={activeGame.drawerPlayerId} />
            </div>
          </div>
        ) : null}

        {activeGame.phase === "DRAWING" ? (
          <div className={"drawing-game-layout" + (isDrawer ? " drawing-game-layout--drawer" : " drawing-game-layout--guesser")}>
            <div className="drawing-game-main">
              <div className="drawing-word-panel">
                <div className="drawing-word-panel__text">
                  <span className="word-label">{isDrawer ? "Your secret word" : "Guess the drawing"}</span>
                  <strong data-testid={isDrawer ? "private-word" : "masked-word"}>
                    <span
                      key={isDrawer ? privateWord ?? "private-word-loading" : activeGame.maskedWord ?? "masked-word-loading"}
                      className="drawing-word-reveal"
                    >
                      {isDrawer ? privateWord ?? "Loading your word…" : activeGame.maskedWord ?? "＿ ＿ ＿"}
                    </span>
                  </strong>
                </div>
                <div className="drawing-word-panel__meta">
                  {!isDrawer && activeGame.wordLength ? (
                    <span className="word-length-chip">{activeGame.wordLength} letters</span>
                  ) : null}
                  <span className={"drawing-role-pill" + (isDrawer ? " is-drawer" : "")}>
                    {isDrawer ? "✎ You’re drawing" : "👀 You’re guessing"}
                  </span>
                </div>
              </div>
              <DrawingCanvas
                gameId={activeGame.gameId}
                stateVersion={activeGame.stateVersion}
                canDraw={canDraw}
              />
            </div>
            <aside className="game-side-panel" aria-label="Game chat and scores">
              <GameChatPanel
                gameId={activeGame.gameId}
                stateVersion={activeGame.stateVersion}
                disabled={isDrawer}
              />
              <GameLeaderboard players={players} drawerPlayerId={activeGame.drawerPlayerId} />
              <WindowPanel
                as="div"
                tone="meadow"
                title={"players " + players.length}
                aria-label="Players in this game"
                className="drawing-player-panel"
              >
                <div className="drawing-player-list" data-testid="drawing-player-list">
                  {players.map((player) => {
                    const active = player.playerId === activeGame.drawerPlayerId;
                    const self = player.playerId === selfPlayerId;
                    return (
                      <div className={"drawing-player" + (active ? " is-drawer" : "")} key={player.playerId}>
                        <PlayerAvatar avatarId={player.avatarId} size={34} />
                        <span className="drawing-player__name">
                          <strong>{player.nickname}{self ? " (you)" : ""}</strong>
                          <small>{active ? "Has the pen" : player.connectionStatus === "connected" ? "In the room" : "Reconnecting"}</small>
                        </span>
                        {active ? <span className="drawing-player__pen" aria-label="Current drawer">✎</span> : null}
                      </div>
                    );
                  })}
                </div>
                <p className="drawing-player-panel__tip">
                  {isDrawer ? "Keep the word secret. Let the lines do the talking." : "Watch the strokes closely. Every update is live."}
                </p>
              </WindowPanel>
            </aside>
          </div>
        ) : null}

        {activeGame.phase === "ROUND_RESULTS" ? (
          <div className="game-phase-layout">
            <div className="game-phase-content paper-card">
              <span aria-hidden="true" className="phase-sticker phase-sticker--mint">✓</span>
              <h2>This turn is complete.</h2>
              {roundSummary?.correctWord ? (
                <p>The word was <strong className="round-summary__word">{roundSummary.correctWord}</strong></p>
              ) : (
                <p>No word was selected this turn.</p>
              )}
              <p>{
                roundSummary?.completionReason === "everyone_guessed" ? "Everyone guessed correctly!"
                  : roundSummary?.completionReason === "drawer_disconnected" ? "The drawer disconnected, so this turn ended."
                    : roundSummary?.completionReason === "player_removed" ? "The drawer left, so this turn ended."
                      : roundSummary?.completionReason === "skipped" ? "This turn was skipped."
                        : "Time is up. Nice drawing!"
              }</p>
              {roundSummary ? (
                <div className="round-summary__scores">
                  {Object.entries(roundSummary.scoreDeltas).filter(([, points]) => points > 0).map(([playerId, points]) => {
                    const player = room?.players.find((entry) => entry.playerId === playerId);
                    return <div key={playerId}><strong>{player?.nickname ?? "Player"}</strong><span>+{points} points</span></div>;
                  })}
                </div>
              ) : <p>Calculating the round summary…</p>}
            </div>
            <div className="game-phase-social">
              <GameChatPanel gameId={activeGame.gameId} stateVersion={activeGame.stateVersion} disabled={false} />
              <GameLeaderboard players={players} drawerPlayerId={activeGame.drawerPlayerId} />
            </div>
          </div>
        ) : null}

        {activeGame.phase === "GAME_OVER" ? (
          <GameOverScreen
            totalRounds={activeGame.totalRounds}
            finalStandings={activeGame.finalStandings ?? []}
            selfPlayerId={selfPlayerId}
            isHost={room?.ownerPlayerId === selfPlayerId}
            leaving={leaving || roomSubmitting}
            resetting={resetting}
            onLeave={() => void handleLeave()}
            onPlayAgain={() => void handleReset("rematch")}
            onReturnToLobby={() => void handleReset("lobby")}
          />
        ) : null}
        </motion.div>
      </section>

      <footer className="game-footer">
        <span>Have fun. Be kind to the drawer.</span>
        {activeGame.phase !== "GAME_OVER" ? (
          <Button disabled={leaving || roomSubmitting || resetting} onClick={() => void handleLeave()} variant="quiet">{leaving ? "Leaving..." : "Leave game"}</Button>
        ) : null}
      </footer>
    </main>
  );
}
