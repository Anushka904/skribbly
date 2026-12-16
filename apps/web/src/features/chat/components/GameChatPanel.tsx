import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { getMotionTransition } from "@/lib/motion";
import { PlayerAvatar } from "@/components/ui/PlayerAvatar";
import { WindowPanel } from "@/components/ui/WindowPanel";
import { sendGameChat, requestGameChatHistory } from "@/services/socket/socket";
import { useGameStore } from "@/stores/gameStore";

interface GameChatPanelProps {
  gameId: string;
  stateVersion: number;
  disabled: boolean;
}

export function GameChatPanel({ gameId, stateVersion, disabled }: GameChatPanelProps) {
  const messages = useGameStore((state) => state.chatMessages);
  const feedback = useGameStore((state) => state.guessFeedback);
  const setFeedback = useGameStore((state) => state.setGuessFeedback);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const reduceMotion = Boolean(useReducedMotion());
  const listRef = useRef<HTMLDivElement>(null);
  const shouldStickToBottom = useRef(true);

  useEffect(() => {
    void requestGameChatHistory(gameId).catch(() => setError("Chat history could not be restored."));
  }, [gameId]);

  useEffect(() => {
    const list = listRef.current;
    if (list && shouldStickToBottom.current) list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  function handleScroll() {
    const list = listRef.current;
    if (!list) return;
    shouldStickToBottom.current = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const value = draft.trim();
    if (!value || disabled || sending) return;
    setSending(true);
    setError(null);
    try {
      const result = await sendGameChat(gameId, stateVersion, value);
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setDraft("");
      if (result.kind === "close") {
        setFeedback({ gameId, stateVersion, message: "You're very close!" });
      }
    } catch {
      setError("Message could not be sent. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  }

  return (
    <WindowPanel
      as="section"
      tone="pink"
      title="chat and guesses"
      aria-label="Game chat"
      className="game-chat-panel"
      bodyClassName="game-chat-panel__body"
      actions={<span className="game-chat-panel__count">{messages.length} / 50</span>}
    >
      <div className="game-chat-panel__messages" ref={listRef} onScroll={handleScroll} role="log" aria-label="Game chat messages" aria-live="polite" aria-relevant="additions">
        {messages.length === 0 ? (
          <div className="game-chat-panel__empty">
            <span aria-hidden="true">✎</span>
            <strong>Break the ice!</strong>
            <small>Say hello, or take a guess when the drawing starts.</small>
          </div>
        ) : messages.map((message) => {
          return (
          <article
            className={"game-chat-message" + (message.kind === "correct_guess" ? " is-correct" : "") + (message.kind === "system" ? " is-system" : "")}
            key={message.messageId}
          >
            {message.kind === "system" ? (
              <span className="game-chat-message__avatar" aria-hidden="true">✳</span>
            ) : (
              <PlayerAvatar avatarId={message.avatarId} size={32} className="game-chat-message__avatar" />
            )}
            <div className="game-chat-message__body">
              <div className="game-chat-message__meta">
                <strong>{message.kind === "correct_guess" ? "★ " : ""}{message.nickname}</strong>
                <time dateTime={new Date(message.createdAt).toISOString()}>
                  {new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </time>
              </div>
              <p>{message.text}</p>
              {message.kind === "correct_guess" && message.points !== undefined
                ? <small className="game-chat-message__points">+{message.points} points</small>
                : null}
            </div>
          </article>
          );
        })}
      </div>
      <AnimatePresence initial={false}>
        {feedback ? (
          <motion.div
            key={feedback.gameId + ":" + feedback.stateVersion + ":" + feedback.message}
            className="game-chat-feedback"
            role="status"
            initial={reduceMotion ? false : { opacity: 0, y: 3 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 1 } : { opacity: 0, y: -2 }}
            transition={getMotionTransition(reduceMotion, "fast")}
          >
            <span aria-hidden="true">✳</span>{feedback.message}
            <button type="button" aria-label="Dismiss feedback" onClick={() => setFeedback(null)}>×</button>
          </motion.div>
        ) : null}
      </AnimatePresence>
      {error ? <p className="game-chat-error" role="alert">{error}</p> : null}
      <form className="game-chat-panel__form" onSubmit={(event) => void submit(event)}>
        <textarea
          aria-label="Chat or guess"
          placeholder={disabled ? "Chat unavailable right now" : "Type a message or guess…"}
          value={draft}
          maxLength={200}
          rows={1}
          disabled={disabled || sending}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={onKeyDown}
        />
        <button type="submit" aria-label="Send message" disabled={disabled || sending || !draft.trim()}>
          {sending ? "…" : "➤"}
        </button>
      </form>
      <p className="game-chat-hint">Enter sends. Shift + Enter adds a new line.</p>
    </WindowPanel>
  );
}
