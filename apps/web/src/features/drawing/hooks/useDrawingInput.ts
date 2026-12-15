import { useCallback, useEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import type {
  DrawingActionResult,
  DrawingPoint,
  DrawingStrokeStartRequest,
} from "@skribbly/contracts";
import { getSocket } from "@/services/socket/socket";
import { useDrawingStore } from "../store/drawingStore";
import { normalizePointerPoint } from "../services/coordinateTransform";
import { DrawingQueue } from "../services/drawingQueue";
import { drawPreviewPath, drawPreviewSegment } from "../services/canvasRenderer";

interface ActiveInput {
  pointerId: number;
  strokeId: string;
  points: DrawingPoint[];
  pendingPoints: DrawingPoint[];
  batchIndex: number;
  queue: DrawingQueue;
  failed: boolean;
  tool: "brush" | "eraser";
  color: string;
  width: number;
}

interface UseDrawingInputOptions {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  inputTargetRef: RefObject<HTMLDivElement | null>;
  gameId: string;
  stateVersion: number;
  canDraw: boolean;
  requestHistory: () => Promise<void>;
  viewportWidth: number;
  viewportHeight: number;
}

function messageFromResult(result: DrawingActionResult): string | null {
  return result.ok ? null : result.error.message;
}

export function useDrawingInput({
  canvasRef,
  inputTargetRef,
  gameId,
  stateVersion,
  canDraw,
  requestHistory,
  viewportWidth,
  viewportHeight,
}: UseDrawingInputOptions) {
  const activeRef = useRef<ActiveInput | null>(null);
  const finishingRef = useRef(false);

  const failStroke = useCallback(async (active: ActiveInput, message: string) => {
    active.failed = true;
    if (activeRef.current === active) activeRef.current = null;
    finishingRef.current = false;
    inputTargetRef.current?.setAttribute("data-last-drawing-error", message);
    const current = useDrawingStore.getState();
    if (current.gameId !== gameId || current.stateVersion !== stateVersion) return;
    current.setInputActive(false);
    current.setError(message);
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (canvas && context) context.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);

    // The protocol has no client-authored cancel request. If the connection is
    // still alive, seal any accepted prefix so the server cannot retain a
    // partial active stroke while the client rolls back to canonical history.
    const socket = getSocket();
    if (socket?.connected) {
      try {
        await socket.timeout(4_000).emitWithAck("drawing:stroke:end", {
          gameId,
          stateVersion,
          strokeId: active.strokeId,
        });
      } catch {
        // A disconnect cancels the active stroke on the server.
      }
    }
    await requestHistory();
  }, [canvasRef, gameId, requestHistory, stateVersion]);

  const sendStart = useCallback((active: ActiveInput, point: DrawingPoint) => {
    const socket = getSocket();
    const payload: DrawingStrokeStartRequest = {
      gameId,
      stateVersion,
      strokeId: active.strokeId,
      tool: active.tool,
      color: active.color,
      width: active.width,
      point,
    };
    return active.queue.enqueue(async () => {
      if (active.failed) return;
      if (!socket?.connected) throw new Error("The game server disconnected before the stroke began.");
      const result = await socket.timeout(8_000).emitWithAck("drawing:stroke:start", payload);
      const error = messageFromResult(result);
      if (error) throw new Error(error);
      if (!result.ok || !result.stroke) throw new Error("The server did not confirm the stroke.");
      inputTargetRef.current?.setAttribute("data-last-stroke-start-ack", String(result.sequence));
      const applied = useDrawingStore.getState().applyOperation({
        sequence: result.sequence,
        type: "stroke:start",
        stroke: result.stroke,
      }, gameId, stateVersion);
      if (!applied) await requestHistory();
    });
  }, [gameId, stateVersion, requestHistory]);

  const flushPoints = useCallback((active: ActiveInput) => {
    if (active.pendingPoints.length === 0) return;
    const points = active.pendingPoints.splice(0, 16);
    const batchIndex = active.batchIndex;
    active.batchIndex += 1;
    const socket = getSocket();
    void active.queue.enqueue(async () => {
      if (active.failed) return;
      if (!socket?.connected) throw new Error("The game server disconnected while sending a stroke.");
      const result = await socket.timeout(8_000).emitWithAck("drawing:stroke:points", {
        gameId,
        stateVersion,
        strokeId: active.strokeId,
        batchIndex,
        points,
      });
      const error = messageFromResult(result);
      if (error) throw new Error(error);
      if (!result.ok || !useDrawingStore.getState().applyOperation({
        sequence: result.sequence,
        type: "stroke:points",
        strokeId: active.strokeId,
        batchIndex,
        points,
      }, gameId, stateVersion)) {
        await requestHistory();
      }
      inputTargetRef.current?.setAttribute("data-last-stroke-points-ack", String(result.sequence));
    }).catch((error: unknown) => {
      failStroke(active, error instanceof Error ? error.message : "A drawing update was rejected.");
    });
  }, [gameId, stateVersion, failStroke, requestHistory]);

  const addPoint = useCallback((active: ActiveInput, point: DrawingPoint) => {
    if (active.points.length >= 1_200) return;
    const previous = active.points[active.points.length - 1] ?? null;
    active.points.push(point);
    active.pendingPoints.push(point);
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (canvas && context) {
      // The preview canvas is transparent above the accepted layer. Preview
      // eraser strokes therefore paint paper over it; the accepted operation
      // later uses destination-out to reveal the patterned board underneath.
      drawPreviewSegment(
        context,
        previous,
        point,
        active.width,
        active.tool === "eraser" ? "#FFFEFA" : active.color,
        active.tool === "eraser" ? "brush" : active.tool,
        canvas.clientWidth,
        canvas.clientHeight,
      );
    }
    if (active.pendingPoints.length >= 16) flushPoints(active);
  }, [canvasRef, flushPoints]);

  const pointFromEvent = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect()
      ?? event.currentTarget.getBoundingClientRect();
    const pressure = event.pointerType === "mouse" || event.pressure <= 0 ? 0.5 : event.pressure;
    return normalizePointerPoint(event.clientX, event.clientY, rect, pressure);
  }, [canvasRef]);

  const finish = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const active = activeRef.current;
    if (!active || active.pointerId !== event.pointerId || finishingRef.current) return;
    event.preventDefault();
    addPoint(active, pointFromEvent(event));
    finishingRef.current = true;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Pointer capture may already have been released by the browser.
    }

    flushPoints(active);
    const socket = getSocket();
    void active.queue.enqueue(async () => {
      if (active.failed) return;
      if (!socket?.connected) throw new Error("The game server disconnected before the stroke ended.");
      const result = await socket.timeout(8_000).emitWithAck("drawing:stroke:end", {
        gameId,
        stateVersion,
        strokeId: active.strokeId,
      });
      const error = messageFromResult(result);
      if (error) throw new Error(error);
      if (!result.ok || !useDrawingStore.getState().applyOperation({
        sequence: result.sequence,
        type: "stroke:end",
        strokeId: active.strokeId,
      }, gameId, stateVersion)) {
        await requestHistory();
      }
      inputTargetRef.current?.setAttribute("data-last-stroke-end-ack", String(result.sequence));
    }).catch((error: unknown) => {
      failStroke(active, error instanceof Error ? error.message : "The stroke could not be completed.");
    }).finally(() => {
      finishingRef.current = false;
      const current = useDrawingStore.getState();
      if (current.gameId === gameId && current.stateVersion === stateVersion) {
        current.setInputActive(false);
      }
      if (activeRef.current === active) activeRef.current = null;
      const canvas = canvasRef.current;
      const context = canvas?.getContext("2d");
      if (canvas && context) context.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    });
  }, [addPoint, canvasRef, failStroke, flushPoints, gameId, pointFromEvent, requestHistory, stateVersion]);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const settings = useDrawingStore.getState();
    if (
      !canDraw
      || settings.inputActive
      || settings.commandPending
      || activeRef.current
      || finishingRef.current
      || (event.pointerType === "mouse" && event.button !== 0)
    ) return;
    event.preventDefault();
    const target = inputTargetRef.current;
    if (target) {
      target.setAttribute("data-last-pointer-down", [
        event.pointerType,
        event.pointerId,
        event.isPrimary,
        event.button,
      ].join(":"));
      target.setAttribute("data-last-drawing-error", "");
      target.setAttribute("data-last-stroke-start-ack", "");
      target.setAttribute("data-last-stroke-points-ack", "");
      target.setAttribute("data-last-stroke-end-ack", "");
    }
    const point = pointFromEvent(event);
    const active: ActiveInput = {
      pointerId: event.pointerId,
      strokeId: globalThis.crypto.randomUUID(),
      points: [point],
      pendingPoints: [],
      batchIndex: 0,
      queue: new DrawingQueue(),
      failed: false,
      tool: settings.tool,
      color: settings.color,
      width: settings.width,
    };
    activeRef.current = active;
    settings.setInputActive(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The browser may not permit capture for a synthetic pointer.
    }

    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (canvas && context) {
      drawPreviewSegment(
        context,
        null,
        point,
        active.width,
        active.tool === "eraser" ? "#FFFEFA" : active.color,
        active.tool === "eraser" ? "brush" : active.tool,
        canvas.clientWidth,
        canvas.clientHeight,
      );
    }
    void sendStart(active, point).catch((error: unknown) => {
      failStroke(active, error instanceof Error ? error.message : "The stroke could not be started.");
    });
  }, [canDraw, canvasRef, failStroke, pointFromEvent, sendStart]);

  const onPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const active = activeRef.current;
    if (!active || active.pointerId !== event.pointerId || finishingRef.current) return;
    event.preventDefault();
    const target = inputTargetRef.current;
    if (target) {
      const moves = Number(target.getAttribute("data-pointer-move-count") ?? "0");
      target.setAttribute("data-pointer-move-count", String(moves + 1));
    }
    addPoint(active, pointFromEvent(event));
  }, [addPoint, inputTargetRef, pointFromEvent]);

  const onPointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>) => finish(event), [finish]);
  const onPointerCancel = useCallback((event: ReactPointerEvent<HTMLDivElement>) => finish(event), [finish]);
  const onLostPointerCapture = useCallback((event: ReactPointerEvent<HTMLDivElement>) => finish(event), [finish]);

  useEffect(() => {
    const active = activeRef.current;
    const canvas = canvasRef.current;
    if (!active || !canvas) return;
    const context = canvas.getContext("2d");
    if (context) {
      drawPreviewPath(
        context,
        active.points,
        active.width,
        active.tool === "eraser" ? "#FFFEFA" : active.color,
        active.tool === "eraser" ? "brush" : active.tool,
        canvas.clientWidth || viewportWidth,
        canvas.clientHeight || viewportHeight,
      );
    }
  }, [canvasRef, viewportHeight, viewportWidth]);

  useEffect(() => {
    if (!canDraw && activeRef.current) {
      const active = activeRef.current;
      activeRef.current = null;
      active.failed = true;
      finishingRef.current = false;
      useDrawingStore.getState().setInputActive(false);
      const canvas = canvasRef.current;
      const context = canvas?.getContext("2d");
      if (canvas && context) context.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
      void requestHistory();
    }
  }, [canDraw, canvasRef, requestHistory]);

  const cancelActive = useCallback(async () => {
    const active = activeRef.current;
    if (!active) return;

    // Keep the canvas locked until every already-sent request settles. The
    // authoritative clear that follows will cancel any accepted partial stroke.
    active.failed = true;
    activeRef.current = null;
    finishingRef.current = true;
    const current = useDrawingStore.getState();
    if (current.gameId === gameId && current.stateVersion === stateVersion) {
      current.setInputActive(false);
    }

    const canvas = canvasRef.current;
    const inputTarget = inputTargetRef.current;
    const context = canvas?.getContext("2d");
    if (canvas && context) {
      try {
        if (inputTarget?.hasPointerCapture(active.pointerId)) inputTarget.releasePointerCapture(active.pointerId);
      } catch {
        // The pointer may already have been released by the browser.
      }
      context.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    }

    await active.queue.drain();
    finishingRef.current = false;
  }, [canvasRef, inputTargetRef, gameId, stateVersion]);

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
    cancelActive,
  };
}
