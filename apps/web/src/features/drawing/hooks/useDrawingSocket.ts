import { useCallback, useEffect, useRef } from "react";
import type {
  DrawingActionResult,
  DrawingClearEvent,
  DrawingHistorySnapshot,
  DrawingOperation,
  DrawingStrokeCancelEvent,
  DrawingStrokeEndEvent,
  DrawingStrokeEvent,
  DrawingStrokePointsEvent,
  DrawingUndoEvent,
} from "@skribbly/contracts";
import { getSocket } from "@/services/socket/socket";
import { useDrawingStore } from "../store/drawingStore";

function isSuccess(result: DrawingActionResult): result is Extract<DrawingActionResult, { ok: true }> {
  return result.ok;
}

function isCurrentDrawingSession(gameId: string, stateVersion: number): boolean {
  const current = useDrawingStore.getState();
  return current.gameId === gameId && current.stateVersion === stateVersion;
}

export function useDrawingSocket(gameId: string, stateVersion: number) {
  const pendingRef = useRef(new Map<number, DrawingOperation>());
  const requestRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    useDrawingStore.getState().beginSession(gameId, stateVersion);
    pendingRef.current.clear();

    const socket = getSocket();
    if (!socket) {
      useDrawingStore.getState().setSyncStatus("error");
      useDrawingStore.getState().setError("The game connection is not available.");
      return;
    }

    let disposed = false;
    let requestInFlight = false;
    const isCurrentSession = () => isCurrentDrawingSession(gameId, stateVersion);

    const drain = () => {
      const current = useDrawingStore.getState();
      const nextSequence = current.sequence + 1;
      const operation = pendingRef.current.get(nextSequence);
      if (operation) {
        pendingRef.current.delete(nextSequence);
        if (!current.applyOperation(operation)) {
          pendingRef.current.set(operation.sequence, operation);
          void requestHistory();
          return;
        }
        drain();
        return;
      }

      if (pendingRef.current.size > 0) {
        const smallest = Math.min(...pendingRef.current.keys());
        if (smallest > current.sequence + 1) void requestHistory();
      }
    };

    const acceptSnapshot = (snapshot: DrawingHistorySnapshot) => {
      if (disposed || snapshot.gameId !== gameId || snapshot.stateVersion !== stateVersion) return;
      if (useDrawingStore.getState().applySnapshot(snapshot)) {
        for (const sequence of pendingRef.current.keys()) {
          if (sequence <= snapshot.sequence) pendingRef.current.delete(sequence);
        }
        drain();
      }
    };

    const requestHistory = async () => {
      if (disposed || requestInFlight || !socket.connected) return;
      requestInFlight = true;
      useDrawingStore.getState().setSyncStatus("syncing");
      try {
        const result = await socket.timeout(8_000).emitWithAck("drawing:history:request", { gameId });
        if (!isCurrentDrawingSession(gameId, stateVersion)) return;
        if (!result.ok) {
          useDrawingStore.getState().setSyncStatus("error");
          useDrawingStore.getState().setError(result.error.message);
        } else if (result.history) {
          acceptSnapshot(result.history);
        } else {
          useDrawingStore.getState().setSyncStatus("error");
          useDrawingStore.getState().setError("The server did not return drawing history. Retry board sync.");
        }
      } catch {
        if (isCurrentSession()) {
          useDrawingStore.getState().setSyncStatus("error");
          useDrawingStore.getState().setError("Could not restore the drawing. Reconnecting will retry.");
        }
      } finally {
        requestInFlight = false;
        if (!disposed && pendingRef.current.size > 0) drain();
      }
    };

    requestRef.current = requestHistory;

    const receive = (operation: DrawingOperation, eventGameId: string, eventVersion: number) => {
      if (disposed || eventGameId !== gameId || eventVersion !== stateVersion) return;
      const current = useDrawingStore.getState();
      if (operation.sequence <= current.sequence) return;
      pendingRef.current.set(operation.sequence, operation);
      drain();
    };

    const onStroke = (event: DrawingStrokeEvent) => receive({
      sequence: event.sequence,
      type: "stroke:start",
      stroke: event.stroke,
    }, event.gameId, event.stateVersion);

    const onPoints = (event: DrawingStrokePointsEvent) => receive({
      sequence: event.sequence,
      type: "stroke:points",
      strokeId: event.strokeId,
      batchIndex: event.batchIndex,
      points: event.points,
    }, event.gameId, event.stateVersion);

    const onEnd = (event: DrawingStrokeEndEvent) =>
      receive({ sequence: event.sequence, type: "stroke:end", strokeId: event.strokeId }, event.gameId, event.stateVersion);

    const onCancel = (event: DrawingStrokeCancelEvent) => receive({
      sequence: event.sequence,
      type: "stroke:cancel",
      strokeId: event.strokeId,
      reason: event.reason,
    }, event.gameId, event.stateVersion);

    const onUndo = (event: DrawingUndoEvent) => receive({
      sequence: event.sequence,
      type: "undo",
      targetStrokeId: event.targetStrokeId,
    }, event.gameId, event.stateVersion);

    const onClear = (event: DrawingClearEvent) =>
      receive({ sequence: event.sequence, type: "clear" }, event.gameId, event.stateVersion);

    const onSnapshot = (snapshot: DrawingHistorySnapshot) => acceptSnapshot(snapshot);
    const onError = (event: { message: string }) => useDrawingStore.getState().setError(event.message);
    const onConnect = () => void requestHistory();
    const onDisconnect = () => useDrawingStore.getState().setSyncStatus("syncing");

    socket.on("drawing:stroke", onStroke);
    socket.on("drawing:stroke:points", onPoints);
    socket.on("drawing:stroke:end", onEnd);
    socket.on("drawing:stroke:cancel", onCancel);
    socket.on("drawing:undo", onUndo);
    socket.on("drawing:clear", onClear);
    socket.on("drawing:history:snapshot", onSnapshot);
    socket.on("drawing:error", onError);
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);

    if (socket.connected) void requestHistory();

    return () => {
      disposed = true;
      requestRef.current = null;
      socket.off("drawing:stroke", onStroke);
      socket.off("drawing:stroke:points", onPoints);
      socket.off("drawing:stroke:end", onEnd);
      socket.off("drawing:stroke:cancel", onCancel);
      socket.off("drawing:undo", onUndo);
      socket.off("drawing:clear", onClear);
      socket.off("drawing:history:snapshot", onSnapshot);
      socket.off("drawing:error", onError);
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
    };
  }, [gameId, stateVersion]);

  const requestHistory = useCallback(async () => {
    await requestRef.current?.();
  }, []);

  const undo = useCallback(async () => {
    const state = useDrawingStore.getState();
    if (!state.canDraw || state.inputActive || state.commandPending || state.strokes.length === 0) return;
    const socket = getSocket();
    if (!socket?.connected) {
      state.setError("You are disconnected. Reconnect before undoing.");
      return;
    }
    state.setCommandPending(true);
    state.setError(null);
    try {
      const result = await socket.timeout(8_000).emitWithAck("drawing:undo", { gameId, stateVersion });
      if (!isCurrentDrawingSession(gameId, stateVersion)) return;
      if (!isSuccess(result)) {
        useDrawingStore.getState().setError(result.error.message);
        return;
      }
      if (!result.targetStrokeId || !useDrawingStore.getState().applyOperation({
        sequence: result.sequence,
        type: "undo",
        targetStrokeId: result.targetStrokeId,
      }, gameId, stateVersion)) await requestHistory();
    } catch {
      if (isCurrentDrawingSession(gameId, stateVersion)) {
        useDrawingStore.getState().setError("Undo could not be confirmed. Restoring the board…");
        await requestHistory();
      }
    } finally {
      if (isCurrentDrawingSession(gameId, stateVersion)) {
        useDrawingStore.getState().setCommandPending(false);
      }
    }
  }, [gameId, stateVersion, requestHistory]);

  const clear = useCallback(async () => {
    const state = useDrawingStore.getState();
    if (!state.canDraw || state.commandPending || state.strokes.length === 0) return;
    const socket = getSocket();
    if (!socket?.connected) {
      state.setError("You are disconnected. Reconnect before clearing.");
      return;
    }
    state.setCommandPending(true);
    state.setError(null);
    try {
      const result = await socket.timeout(8_000).emitWithAck("drawing:clear", { gameId, stateVersion });
      if (useDrawingStore.getState().gameId !== gameId || useDrawingStore.getState().stateVersion !== stateVersion) return;
      if (!isSuccess(result)) {
        useDrawingStore.getState().setError(result.error.message);
        return;
      }
      if (!useDrawingStore.getState().applyOperation({
        sequence: result.sequence,
        type: "clear",
      }, gameId, stateVersion)) {
        await requestHistory();
      }
    } catch {
      if (isCurrentDrawingSession(gameId, stateVersion)) {
        useDrawingStore.getState().setError("Clear could not be confirmed. Restoring the board…");
        await requestHistory();
      }
    } finally {
      if (isCurrentDrawingSession(gameId, stateVersion)) {
        useDrawingStore.getState().setCommandPending(false);
      }
    }
  }, [gameId, stateVersion, requestHistory]);

  return { undo, clear, requestHistory };
}
