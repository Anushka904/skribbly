import { create } from "zustand";
import type {
  GameSnapshot,
  GameWordOptionsEvent,
  GamePrivateWordEvent,
  GameChatMessage,
  GameGuessCloseEvent,
  GameLeaderboardEntry,
  GameRoundSummaryEvent,
} from "@skribbly/contracts";

interface GameStore {
  snapshot: GameSnapshot | null;
  wordChoices: string[];
  privateWord: string | null;
  serverOffsetMs: number;
  isSubmitting: boolean;
  error: string | null;
  notice: string | null;
  chatMessages: GameChatMessage[];
  guessFeedback: GameGuessCloseEvent | null;
  leaderboard: GameLeaderboardEntry[];
  roundSummary: GameRoundSummaryEvent | null;
  setChatMessage: (message: GameChatMessage) => void;
  setChatHistory: (gameId: string, messages: GameChatMessage[]) => void;
  setGuessFeedback: (feedback: GameGuessCloseEvent | null) => void;
  setLeaderboard: (gameId: string, entries: GameLeaderboardEntry[]) => void;
  setRoundSummary: (summary: GameRoundSummaryEvent) => void;
  setSnapshot: (snapshot: GameSnapshot) => void;
  setWordOptions: (payload: GameWordOptionsEvent) => void;
  setPrivateWord: (payload: GamePrivateWordEvent) => void;
  setServerTime: (serverTime: number) => void;
  setSubmitting: (value: boolean) => void;
  setError: (error: string | null) => void;
  setNotice: (notice: string | null) => void;
  clearGame: () => void;
}

export const useGameStore = create<GameStore>((set, get) => ({
  snapshot: null,
  wordChoices: [],
  privateWord: null,
  serverOffsetMs: 0,
  isSubmitting: false,
  error: null,
  notice: null,
  chatMessages: [],
  guessFeedback: null,
  leaderboard: [],
  roundSummary: null,
  setChatMessage: (message) => set((state) => {
    if (state.snapshot?.gameId !== message.gameId || state.chatMessages.some((entry) => entry.messageId === message.messageId)) return state;
    return { chatMessages: [...state.chatMessages, message].slice(-50) };
  }),
  setChatHistory: (gameId, messages) => set((state) => {
    if (state.snapshot?.gameId !== gameId) return state;
    const merged = new Map<string, GameChatMessage>();
    for (const message of messages) merged.set(message.messageId, message);
    // Keep any live messages that arrived while the history acknowledgement was in flight.
    for (const message of state.chatMessages) merged.set(message.messageId, message);
    return {
      chatMessages: [...merged.values()]
        .sort((left, right) => left.createdAt - right.createdAt)
        .slice(-50),
    };
  }),
  setGuessFeedback: (guessFeedback) => set({ guessFeedback }),
  setLeaderboard: (gameId, leaderboard) => set((state) =>
    state.snapshot?.gameId === gameId ? { leaderboard: [...leaderboard] } : state,
  ),
  setRoundSummary: (roundSummary) => set((state) =>
    state.snapshot?.gameId === roundSummary.gameId
      && state.snapshot.roundNumber === roundSummary.roundNumber
      && state.snapshot.turnNumber === roundSummary.turnNumber
      && (state.snapshot.phase === "ROUND_RESULTS" || state.snapshot.phase === "GAME_OVER")
      ? { roundSummary }
      : state,
  ),
  setSnapshot: (snapshot) => set((state) => {
    const sameGame = state.snapshot?.gameId === snapshot.gameId;
    const sameTurn = sameGame
      && state.snapshot?.roundNumber === snapshot.roundNumber
      && state.snapshot?.turnNumber === snapshot.turnNumber;
    return {
      snapshot,
      wordChoices: sameGame && state.snapshot?.stateVersion === snapshot.stateVersion ? state.wordChoices : [],
      privateWord: snapshot.phase === "DRAWING" && sameTurn ? state.privateWord : null,
      chatMessages: sameGame ? state.chatMessages : [],
      leaderboard: sameGame ? state.leaderboard : [],
      roundSummary: sameTurn ? state.roundSummary : null,
      guessFeedback: sameTurn ? state.guessFeedback : null,
      error: null,
    };
  }),
  setWordOptions: (payload) => {
    const snapshot = get().snapshot;
    if (
      snapshot?.gameId !== payload.gameId
      || snapshot.phase !== "WORD_SELECTION"
      || snapshot.stateVersion !== payload.stateVersion
    ) return;
    set({ wordChoices: [...payload.choices], privateWord: null });
  },
  setPrivateWord: (payload) => {
    const snapshot = get().snapshot;
    if (
      snapshot?.gameId !== payload.gameId
      || snapshot.phase !== "DRAWING"
      || snapshot.stateVersion !== payload.stateVersion
    ) return;
    set({ privateWord: payload.word, wordChoices: [] });
  },
  setServerTime: (serverTime) => set({ serverOffsetMs: serverTime - Date.now() }),
  setSubmitting: (isSubmitting) => set({ isSubmitting }),
  setError: (error) => set({ error }),
  setNotice: (notice) => set({ notice }),
  clearGame: () => set({
    snapshot: null,
    wordChoices: [],
    privateWord: null,
    isSubmitting: false,
    error: null,
    notice: null,
    chatMessages: [],
    guessFeedback: null,
    leaderboard: [],
    roundSummary: null,
  }),
}));
