import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export type ConnectionStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "error";

export type GameLanguage = "en" | "hi" | "fr" | "es";

interface AppProfile {
  nickname: string;
  avatarId: string;
  language: GameLanguage;
}

interface AppPreferences {
  soundEnabled: boolean;
  reducedMotion: boolean;
}

interface ConnectionState {
  status: ConnectionStatus;
  error: string | null;
  latencyMs: number | null;
  lastConnectedAt: number | null;
}

interface AppStore {
  profile: AppProfile;
  preferences: AppPreferences;
  connection: ConnectionState;
  isBootstrapping: boolean;
  appError: string | null;
  updateNickname: (nickname: string) => void;
  selectAvatar: (avatarId: string) => void;
  setLanguage: (language: GameLanguage) => void;
  updatePreference: <K extends keyof AppPreferences>(key: K, value: AppPreferences[K]) => void;
  setConnectionStatus: (status: ConnectionStatus) => void;
  setConnectionError: (error: string | null) => void;
  setConnectionLatency: (latencyMs: number | null) => void;
  setLastConnectedAt: (timestamp: number) => void;
  setBootstrapping: (value: boolean) => void;
  setAppError: (error: string | null) => void;
}

export const useAppStore = create<AppStore>()(
  persist(
    (set) => ({
      profile: { nickname: "", avatarId: "sunny", language: "en" },
      preferences: { soundEnabled: true, reducedMotion: false },
      connection: { status: "idle", error: null, latencyMs: null, lastConnectedAt: null },
      isBootstrapping: false,
      appError: null,
      updateNickname: (nickname) =>
        set((state) => ({ profile: { ...state.profile, nickname: nickname.slice(0, 18) } })),
      selectAvatar: (avatarId) =>
        set((state) => ({ profile: { ...state.profile, avatarId } })),
      setLanguage: (language) =>
        set((state) => ({ profile: { ...state.profile, language } })),
      updatePreference: (key, value) =>
        set((state) => ({ preferences: { ...state.preferences, [key]: value } })),
      setConnectionStatus: (status) =>
        set((state) => ({ connection: { ...state.connection, status } })),
      setConnectionError: (error) =>
        set((state) => ({ connection: { ...state.connection, error } })),
      setConnectionLatency: (latencyMs) =>
        set((state) => ({ connection: { ...state.connection, latencyMs } })),
      setLastConnectedAt: (lastConnectedAt) =>
        set((state) => ({ connection: { ...state.connection, lastConnectedAt } })),
      setBootstrapping: (isBootstrapping) => set({ isBootstrapping }),
      setAppError: (appError) => set({ appError }),
    }),
    {
      name: "skribbly-app-preferences",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ profile: state.profile, preferences: state.preferences }),
    },
  ),
);
