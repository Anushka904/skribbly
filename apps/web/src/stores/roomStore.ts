import { create } from "zustand";
import type { RoomSnapshot } from "@skribbly/contracts";

interface RoomStore {
  snapshot: RoomSnapshot | null;
  selfPlayerId: string | null;
  isRestoring: boolean;
  isSubmitting: boolean;
  error: string | null;
  notice: string | null;
  setSnapshot: (snapshot: RoomSnapshot | null) => void;
  setSelfPlayerId: (playerId: string | null) => void;
  setRestoring: (value: boolean) => void;
  setSubmitting: (value: boolean) => void;
  setError: (error: string | null) => void;
  setNotice: (notice: string | null) => void;
  clearRoom: () => void;
}

export const useRoomStore = create<RoomStore>((set) => ({
  snapshot: null,
  selfPlayerId: null,
  isRestoring: false,
  isSubmitting: false,
  error: null,
  notice: null,
  setSnapshot: (snapshot) => set({
    snapshot,
    isRestoring: false,
    error: null,
  }),
  setSelfPlayerId: (selfPlayerId) => set({ selfPlayerId }),
  setRestoring: (isRestoring) => set({ isRestoring }),
  setSubmitting: (isSubmitting) => set({ isSubmitting }),
  setError: (error) => set({ error }),
  setNotice: (notice) => set({ notice }),
  clearRoom: () => set({
    snapshot: null,
    selfPlayerId: null,
    isRestoring: false,
    isSubmitting: false,
    error: null,
  }),
}));
