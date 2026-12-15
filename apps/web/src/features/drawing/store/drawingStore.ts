import { create } from "zustand";
import {
  drawingHistorySnapshotSchema,
  type DrawingHistorySnapshot,
  type DrawingOperation,
  type DrawingStroke,
} from "@skribbly/contracts";
import { replayDrawingOperations } from "../services/canvasRenderer";

export type DrawingTool = "brush" | "eraser";
export type DrawingSyncStatus = "idle" | "syncing" | "synced" | "recovering" | "error";

interface DrawingState {
  gameId: string | null;
  stateVersion: number;
  sequence: number;
  strokes: DrawingStroke[];
  operations: DrawingOperation[];
  historyReady: boolean;
  tool: DrawingTool;
  color: string;
  width: number;
  canDraw: boolean;
  inputActive: boolean;
  commandPending: boolean;
  syncStatus: DrawingSyncStatus;
  error: string | null;
  beginSession: (gameId: string, stateVersion: number) => void;
  applySnapshot: (snapshot: DrawingHistorySnapshot) => boolean;
  applyOperation: (
    operation: DrawingOperation,
    expectedGameId?: string,
    expectedStateVersion?: number,
  ) => boolean;
  setTool: (tool: DrawingTool) => void;
  setColor: (color: string) => void;
  setWidth: (width: number) => void;
  setCanDraw: (value: boolean) => void;
  setInputActive: (value: boolean) => void;
  setCommandPending: (value: boolean) => void;
  setSyncStatus: (status: DrawingSyncStatus) => void;
  setError: (error: string | null) => void;
}

const initialTools = {
  tool: "brush" as DrawingTool,
  color: "#34332F",
  width: 0.008,
};

export const useDrawingStore = create<DrawingState>((set, get) => ({
  gameId: null,
  stateVersion: 0,
  sequence: 0,
  strokes: [],
  operations: [],
  historyReady: false,
  ...initialTools,
  canDraw: false,
  inputActive: false,
  commandPending: false,
  syncStatus: "idle",
  error: null,

  beginSession: (gameId, stateVersion) => {
    const current = get();
    if (current.gameId === gameId && current.stateVersion === stateVersion) return;
    set({
      gameId,
      stateVersion,
      sequence: 0,
      strokes: [],
      operations: [],
      historyReady: false,
      ...initialTools,
      canDraw: false,
      inputActive: false,
      commandPending: false,
      syncStatus: "syncing",
      error: null,
    });
  },

  applySnapshot: (snapshot) => {
    const current = get();
    if (snapshot.gameId !== current.gameId || snapshot.stateVersion !== current.stateVersion) return false;
    const parsed = drawingHistorySnapshotSchema.safeParse(snapshot);
    if (!parsed.success) {
      set({ syncStatus: "error", error: "The drawing history snapshot was invalid." });
      return false;
    }

    try {
      const strokes = replayDrawingOperations(parsed.data.operations);
      if (JSON.stringify(strokes) !== JSON.stringify(parsed.data.strokes)) {
        set({ syncStatus: "error", error: "Drawing history could not be reconciled with the server snapshot." });
        return false;
      }
      set({
        sequence: parsed.data.sequence,
        strokes,
        operations: parsed.data.operations,
        historyReady: true,
        syncStatus: "synced",
        error: null,
      });
      return true;
    } catch {
      set({ syncStatus: "error", error: "Drawing history could not be replayed." });
      return false;
    }
  },

  applyOperation: (operation, expectedGameId, expectedStateVersion) => {
    const current = get();
    // Late acknowledgements from a previous turn must never enter the next
    // turn's store, even when both turns happen to use sequence number one.
    if (
      expectedGameId !== undefined
      && (current.gameId !== expectedGameId || current.stateVersion !== expectedStateVersion)
    ) return true;
    if (operation.sequence <= current.sequence) return true;
    if (operation.sequence !== current.sequence + 1 || !current.historyReady) {
      set({ syncStatus: "recovering" });
      return false;
    }
    const operations = [...current.operations, operation];
    try {
      const strokes = replayDrawingOperations(operations);
      set({
        operations,
        strokes,
        sequence: operation.sequence,
        syncStatus: "synced",
        error: null,
      });
      return true;
    } catch {
      set({ syncStatus: "recovering" });
      return false;
    }
  },

  setTool: (tool) => set({ tool }),
  setColor: (color) => set({ color }),
  setWidth: (width) => set({ width }),
  setCanDraw: (canDraw) => set({ canDraw }),
  setInputActive: (inputActive) => set({ inputActive }),
  setCommandPending: (commandPending) => set({ commandPending }),
  setSyncStatus: (syncStatus) => set({ syncStatus }),
  setError: (error) => set({ error }),
}));
