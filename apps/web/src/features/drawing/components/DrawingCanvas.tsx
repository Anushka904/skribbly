import { useEffect, useRef, useState } from "react";
import type { DrawingOperation } from "@skribbly/contracts";
import { resizeHiDpiCanvas, renderStrokes, drawStroke, drawPreviewSegment } from "../services/canvasRenderer";
import { useDrawingStore } from "../store/drawingStore";
import { useDrawingInput } from "../hooks/useDrawingInput";
import { useDrawingSocket } from "../hooks/useDrawingSocket";
import { DrawingToolbar } from "./DrawingToolbar";

interface DrawingCanvasProps {
  gameId: string;
  stateVersion: number;
  canDraw: boolean;
}

export function DrawingCanvas({ gameId, stateVersion, canDraw }: DrawingCanvasProps) {
  const boardRef = useRef<HTMLDivElement>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const renderedRef = useRef<{ sequence: number; operations: DrawingOperation[] }>({
    sequence: -1,
    operations: [],
  });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const strokes = useDrawingStore((state) => state.strokes);
  const operations = useDrawingStore((state) => state.operations);
  const sequence = useDrawingStore((state) => state.sequence);
  const syncStatus = useDrawingStore((state) => state.syncStatus);
  const drawingError = useDrawingStore((state) => state.error);
  const sessionGameId = useDrawingStore((state) => state.gameId);
  const sessionStateVersion = useDrawingStore((state) => state.stateVersion);
  const historyReady = useDrawingStore((state) => state.historyReady);
  const commandPending = useDrawingStore((state) => state.commandPending);
  const tool = useDrawingStore((state) => state.tool);
  const sessionMatches = sessionGameId === gameId && sessionStateVersion === stateVersion;
  // Keep the UI's enabled state aligned with the pointer handler: in-flight
  // undo/clear acknowledgements temporarily lock new drawing input.
  const inputEnabled = canDraw && historyReady && sessionMatches && syncStatus === "synced" && !commandPending;
  const syncRecoveryNeeded = canDraw && (!historyReady || !sessionMatches || syncStatus !== "synced");
  const inputStatus = !canDraw
    ? "Waiting for your drawing turn"
    : inputEnabled
      ? "Ready to draw"
      : commandPending
        ? "Finishing drawing update"
        : syncStatus === "error"
          ? "Drawing board could not sync"
          : !sessionMatches || !historyReady
            ? "Restoring drawing board"
            : "Catching up with the room";
  const { undo, clear, requestHistory } = useDrawingSocket(gameId, stateVersion);

  useEffect(() => {
    useDrawingStore.getState().setCanDraw(canDraw);
  }, [canDraw]);

  useEffect(() => {
    const board = boardRef.current;
    const base = baseCanvasRef.current;
    const preview = previewCanvasRef.current;
    if (!board || !base || !preview) return;

    const resize = () => {
      const bounds = board.getBoundingClientRect();
      const width = Math.max(1, bounds.width);
      const height = Math.max(1, bounds.height);
      const baseContext = resizeHiDpiCanvas(base, width, height);
      resizeHiDpiCanvas(preview, width, height);
      setViewport({ width, height });
      if (baseContext) {
        renderStrokes(baseContext, useDrawingStore.getState().strokes, width, height);
        const current = useDrawingStore.getState();
        renderedRef.current = { sequence: current.sequence, operations: current.operations };
      }
    };

    const observer = new ResizeObserver(resize);
    observer.observe(board);
    resize();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = baseCanvasRef.current;
    if (!canvas || viewport.width === 0 || viewport.height === 0) return;
    const context = canvas.getContext("2d");
    if (!context) return;

    const frame = window.requestAnimationFrame(() => {
      const previous = renderedRef.current;
      const appended = operations.length === previous.operations.length + 1
        && sequence === previous.sequence + 1
        && previous.operations.every((operation, index) => operations[index] === operation);

      if (appended) {
        const operation = operations[operations.length - 1]!;
        if (operation.type === "stroke:start") {
          drawStroke(context, operation.stroke, viewport.width, viewport.height);
        } else if (operation.type === "stroke:points") {
          const stroke = strokes.find((entry) => entry.id === operation.strokeId);
          if (!stroke) {
            renderStrokes(context, strokes, viewport.width, viewport.height);
          } else {
            const firstNewPoint = Math.max(0, stroke.points.length - operation.points.length);
            let previousPoint = firstNewPoint > 0 ? stroke.points[firstNewPoint - 1]! : null;
            for (const point of operation.points) {
              drawPreviewSegment(
                context,
                previousPoint,
                point,
                stroke.width,
                stroke.color,
                stroke.tool,
                viewport.width,
                viewport.height,
              );
              previousPoint = point;
            }
          }
        } else if (operation.type === "clear") {
          context.clearRect(0, 0, viewport.width, viewport.height);
        } else if (operation.type === "undo" || operation.type === "stroke:cancel") {
          renderStrokes(context, strokes, viewport.width, viewport.height);
        }
        // stroke:end changes metadata only; the final accepted points are already painted.
      } else {
        // A snapshot, resize, or recovery replaces the complete canonical drawing.
        renderStrokes(context, strokes, viewport.width, viewport.height);
      }

      renderedRef.current = { sequence, operations };
    });

    return () => window.cancelAnimationFrame(frame);
  }, [operations, sequence, strokes, viewport]);

  const input = useDrawingInput({
    canvasRef: previewCanvasRef,
    inputTargetRef: boardRef,
    gameId,
    stateVersion,
    canDraw: inputEnabled,
    requestHistory,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
  });

  const clearBoard = async () => {
    await input.cancelActive();
    await clear();
  };

  return (
    <section className="drawing-play-area" aria-label="Multiplayer drawing board">
      <div className="drawing-board-topline">
        <span className="drawing-board-label"><span aria-hidden="true">✳</span> THE SKETCH PAD</span>
        <span className={"drawing-sync-status is-" + syncStatus} role="status">
          <span aria-hidden="true" />{syncStatus === "synced" ? "In sync" : syncStatus === "syncing" ? "Restoring board" : syncStatus === "recovering" ? "Catching up" : syncStatus === "error" ? "Sync issue" : "Connecting"}
        </span>
      </div>
      <div
        className={"drawing-board" + (inputEnabled ? " is-drawable" : "")}
        data-testid="drawing-canvas-area"
        onPointerDown={input.onPointerDown}
        onPointerMove={input.onPointerMove}
        onPointerUp={input.onPointerUp}
        onPointerCancel={input.onPointerCancel}
        onLostPointerCapture={input.onLostPointerCapture}
        data-pointer-input="primary-mouse-pen-touch"
        data-can-draw={canDraw ? "true" : "false"}
        data-input-enabled={inputEnabled ? "true" : "false"}
        data-history-ready={historyReady ? "true" : "false"}
        data-session-matches={sessionMatches ? "true" : "false"}
        data-sync-status={syncStatus}
        data-command-pending={commandPending ? "true" : "false"}
        ref={boardRef}
      >
        <canvas ref={baseCanvasRef} className="drawing-board__ink" aria-hidden="true" />
        <canvas
          ref={previewCanvasRef}
          className={"drawing-board__input is-" + tool}
          data-testid="drawing-canvas"
          aria-label={inputEnabled ? "Drawing canvas. Use pointer or touch to draw." : "Live drawing canvas, view only."}
          aria-disabled={!inputEnabled}
          data-input-enabled={inputEnabled ? "true" : "false"}
        />
        {!inputEnabled ? <div className="drawing-board__view-only"><span aria-hidden="true">✎</span>{canDraw ? commandPending ? "Finishing the drawing update…" : "Restoring the shared board…" : "Watch the drawing come to life"}</div> : null}
      </div>
      <div className="drawing-board-caption">
        <span>{canDraw ? "Your turn — make it a good one." : "Every stroke is shared live with the room."}</span>
        <span data-testid="drawing-sequence">SYNC #{sequence}</span>
      </div>
      {syncRecoveryNeeded ? (
        <div
          className="drawing-sync-recovery"
          data-testid="drawing-input-status"
          role={syncStatus === "error" ? "alert" : "status"}
        >
          <span>{drawingError ?? inputStatus}</span>
          {syncStatus === "error" ? (
            <button type="button" onClick={() => void requestHistory()}>
              Retry board sync
            </button>
          ) : null}
        </div>
      ) : null}
      {canDraw ? (
        <DrawingToolbar undo={undo} clear={clearBoard} disabled={!inputEnabled} />
      ) : (
        <div className="drawing-guessing-note"><span aria-hidden="true">👀</span> The pen is with the drawer. Your turn to observe.</div>
      )}
    </section>
  );
}
