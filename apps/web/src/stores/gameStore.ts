import { create } from "zustand";
import type {
  GameSnapshot,
  GameWordOptionsEvent,
  GamePrivateWordEvent,
} from "@skribbly/contracts";

interface GameStore {
  snapshot: GameSnapshot | null;
  wordChoices: string[];
  privateWord: string | null;
  serverOffsetMs: number;
  isSubmitting: boolean;
  error: string | null;
  notice: string | null;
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
  setSnapshot: (snapshot) => set((state) => ({
    snapshot,
    wordChoices: state.snapshot?.gameId === snapshot.gameId
      && state.snapshot.stateVersion === snapshot.stateVersion
      ? state.wordChoices
      : [],
    privateWord: snapshot.phase === "DRAWING" && state.snapshot?.gameId === snapshot.gameId
      ? state.privateWord
      : null,
    error: null,
  })),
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
  }),
}));
