import { useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { getMotionTransition } from "@/lib/motion";
import { Button } from "@/components/ui/Button";
import { ConnectionStatus } from "@/components/ui/ConnectionStatus";
import { DrawingCanvas } from "@/features/drawing/components/DrawingCanvas";
import { canPlayerDraw } from "@/features/drawing/services/drawingPermission";
import { GameChatPanel } from "@/features/chat/components/GameChatPanel";
import { GameLeaderboard } from "@/features/chat/components/GameLeaderboard";
import { AVATARS } from "@/types/avatar";
import { chooseGameWord, leaveRoom } from "@/services/socket/socket";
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
    if (leaving || roomSubmitting) return;
    setLeaving(true);
    const result = await leaveRoom();
    if (result.ok) {
      navigate("/");
    } else {
      setLeaving(false);
    }
  }

  return (
    <main className="game-shell">
      <div aria-hidden="true" className="paper-grain" />
      <header className="game-header">
        <a aria-label="Skribbly home" className="brand" href="/">
          <span className="brand__mark">
            <svg viewBox="0 0 44 44" fill="none">
              <path d="M8 27C8 15 17 7 27 10C35 12 39 21 34 29C29 37 18 38 12 31C8 27 11 20 17 19C23 18 27 23 24 28" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
              <path d="M28 8L35 7M34 7L35 14" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
            </svg>
          </span>
          <span className="brand__word">skribbly<span>.</span></span>
        </a>
        <div className="game-header__meta">
          <span className="game-round-pill">ROUND {activeGame.roundNumber} / {activeGame.totalRounds}</span>
          <ConnectionStatus />
          <span className={"game-timer" + (secondsRemaining !== null && secondsRemaining <= 5 ? " is-urgent" : "")}>
            <span aria-hidden="true">◷</span>
            <motion.span
            key={secondsRemaining ?? "no-timer"}
            initial={reduceMotion ? false : { opacity: 0, y: 2 }}
            animate={{ opacity: 1, y: 0 }}
            transition={getMotionTransition(reduceMotion, "fast")}
          >
            {secondsRemaining === null ? "—:—" : formatTime(secondsRemaining)}
          </motion.span>
          </span>
        </div>
      </header>

      <section className="game-heading">
        <div>
          <span className="eyebrow"><span className="eyebrow__star">✳</span> THE GAME IS ON</span>
          <h1>{activeGame.phase === "GAME_OVER" ? "That’s a wrap!" : activeGame.phase === "DRAWING" ? "Make a little masterpiece." : "Let the doodling begin."}</h1>
          <p>
            {drawer ? <><strong>{drawer.nickname}</strong> has the pen this turn.</> : "Your crew is taking turns."}
            {" "}Turn {activeGame.turnNumber} of {activeGame.playerOrder.length}.
          </p>
        </div>
        <div className="game-drawer-badge">
          <span aria-hidden="true">✎</span>
          <div>
            <small>CURRENT DRAWER</small>
            <strong data-testid="current-drawer">{drawer?.nickname ?? "Turn complete"}</strong>
          </div>
        </div>
      </section>

      {notice ? (
        <div className="game-notice" role="status">
          <span>✳</span>{notice}
          <button aria-label="Dismiss notification" onClick={() => setNotice(null)} type="button">×</button>
        </div>
      ) : null}
      {gameError ? <p className="game-error" role="alert">{gameError}</p> : null}

      <section
        aria-live="polite"
        className={"game-stage paper-card" + (activeGame.phase === "DRAWING" ? " game-stage--drawing" : "")}
        data-phase={activeGame.phase}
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
          <>
          <div className="game-phase-content">
            <span aria-hidden="true" className="phase-sticker phase-sticker--butter">✳</span>
            <span className="section-kicker">WORD SELECTION</span>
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
                    initial={reduceMotion ? false : { opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      ...getMotionTransition(reduceMotion, "fast"),
                      delay: reduceMotion ? 0 : index * 0.035,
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
          </>
        ) : null}

        {activeGame.phase === "DRAWING" ? (
          <div className="drawing-game-layout">
            <div className="drawing-game-main">
              <div className="drawing-word-panel">
                <div>
                  <span className="section-kicker">{isDrawer ? "YOUR SECRET WORD" : "GUESS THE DRAWING"}</span>
                  <strong data-testid={isDrawer ? "private-word" : "masked-word"}>
                    <span
                      key={isDrawer ? privateWord ?? "private-word-loading" : activeGame.maskedWord ?? "masked-word-loading"}
                      className="drawing-word-reveal"
                    >
                      {isDrawer ? privateWord ?? "Loading your word…" : activeGame.maskedWord ?? "＿ ＿ ＿"}
                    </span>
                  </strong>
                </div>
                <span className={"drawing-role-pill" + (isDrawer ? " is-drawer" : "")}>
                  {isDrawer ? "✎ You’re drawing" : "👀 You’re guessing"}
                </span>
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
              <div className="drawing-player-panel" aria-label="Players in this game">
              <div className="drawing-player-panel__heading">
                <span className="section-kicker">YOUR CREW</span>
                <strong>{players.length} players</strong>
              </div>
              <div className="drawing-player-list" data-testid="drawing-player-list">
                {players.map((player) => {
                  const avatar = AVATARS.find((entry) => entry.id === player.avatarId) ?? AVATARS[0];
                  const active = player.playerId === activeGame.drawerPlayerId;
                  const self = player.playerId === selfPlayerId;
                  return (
                    <div className={"drawing-player" + (active ? " is-drawer" : "")} key={player.playerId}>
                      <span className="drawing-player__avatar" aria-label={avatar?.label ?? "Player avatar"}>{avatar?.emoji ?? "☺"}</span>
                      <span className="drawing-player__name">
                        <strong>{player.nickname}{self ? " (you)" : ""}</strong>
                        <small>{active ? "Has the pen" : player.connectionStatus === "connected" ? "In the room" : "Reconnecting"}</small>
                      </span>
                      {active ? <span className="drawing-player__pen" aria-label="Current drawer">✎</span> : null}
                    </div>
                  );
                })}
              </div>
              <div className="drawing-player-panel__tip">
                <span aria-hidden="true">✳</span>
                {isDrawer ? "Keep the word secret. Let the lines do the talking." : "Watch the strokes closely. Every update is live."}
              </div>
            </div>
            </aside>
          </div>
        ) : null}

        {activeGame.phase === "ROUND_RESULTS" ? (
          <>
          <div className="game-phase-content">
            <span aria-hidden="true" className="phase-sticker phase-sticker--mint">✓</span>
            <span className="section-kicker">TURN COMPLETE</span>
            <h2>This turn is complete.</h2>
            {roundSummary?.correctWord ? (
              <p>The word was <strong className="round-summary__word">{roundSummary.correctWord}</strong>.</p>
            ) : (
              <p>No word was selected this turn.</p>
            )}
            <p>{
              roundSummary?.completionReason === "everyone_guessed" ? "Everyone guessed correctly!"
                : roundSummary?.completionReason === "drawer_disconnected" ? "The drawer disconnected, so this turn ended."
                  : roundSummary?.completionReason === "player_removed" ? "The drawer left, so this turn ended."
                    : roundSummary?.completionReason === "skipped" ? "This turn was skipped."
                      : "Time is up—nice drawing!"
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
          </>
        ) : null}

        {activeGame.phase === "GAME_OVER" ? (
          <div className="game-phase-content game-finished-content">
            <span aria-hidden="true" className="phase-sticker phase-sticker--coral">★</span>
            <span className="section-kicker">ALL ROUNDS COMPLETE</span>
            <h2>That’s a wrap, doodlers!</h2>
            <p>Your crew completed {activeGame.totalRounds} rounds. Here are the final scores.</p>
            <div className="game-final-roster" data-testid="game-final-roster">
              {[...activeGame.playerOrder].sort((left, right) => (activeGame.scores[right] ?? 0) - (activeGame.scores[left] ?? 0)).map((playerId, index) => {
                const player = room?.players.find((entry) => entry.playerId === playerId);
                return (
                  <div className="game-final-player" key={playerId}>
                    <span>{index + 1}</span>
                    <strong>{player?.nickname ?? "Player"}</strong>
                    <small>{activeGame.scores[playerId] ?? 0} points</small>
                  </div>
                );
              })}
            </div>
            <Button disabled={leaving || roomSubmitting} onClick={() => void handleLeave()} variant="primary">{leaving ? "Leaving..." : "Back to home"}</Button>
          </div>
        ) : null}
        </motion.div>
      </section>

      <footer className="game-footer">
        <span>✳ &nbsp; Have fun. Be kind to the drawer.</span>
        {activeGame.phase !== "GAME_OVER" ? (
          <Button disabled={leaving || roomSubmitting} onClick={() => void handleLeave()} variant="quiet">{leaving ? "Leaving..." : "Leave game"}</Button>
        ) : null}
      </footer>
    </main>
  );
}
