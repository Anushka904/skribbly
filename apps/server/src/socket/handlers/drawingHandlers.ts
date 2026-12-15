import type { Socket } from "socket.io";
import type {
  ClientToServerEvents,
  DrawingActionAcknowledgement,
  DrawingActionResult,
  ServerToClientEvents,
} from "@skribbly/contracts";
import {
  drawingClearRequestSchema,
  drawingHistoryRequestSchema,
  drawingStrokeEndRequestSchema,
  drawingStrokePointsRequestSchema,
  drawingStrokeStartRequestSchema,
  drawingUndoRequestSchema,
} from "@skribbly/contracts";
import type { DrawingSessionManager } from "../../modules/game/DrawingSessionManager.js";

type DrawingSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

function invalidPayload(): DrawingActionResult {
  return {
    ok: false,
    error: {
      code: "DRAWING_INVALID_PAYLOAD",
      message: "The drawing request payload is invalid.",
    },
  };
}

function sendResult(
  socket: DrawingSocket,
  acknowledgement: DrawingActionAcknowledgement,
  result: DrawingActionResult,
): void {
  if (!result.ok) socket.emit("drawing:error", result.error);
  acknowledgement(result);
}

export function registerDrawingSocketHandlers(
  socket: DrawingSocket,
  drawings: DrawingSessionManager,
): void {
  socket.on("drawing:stroke:start", (payload, acknowledgement) => {
    if (typeof acknowledgement !== "function") return;
    const parsed = drawingStrokeStartRequestSchema.safeParse(payload);
    if (!parsed.success) {
      sendResult(socket, acknowledgement, invalidPayload());
      return;
    }
    sendResult(socket, acknowledgement, drawings.startStroke(socket.id, parsed.data));
  });

  socket.on("drawing:stroke:points", (payload, acknowledgement) => {
    if (typeof acknowledgement !== "function") return;
    const parsed = drawingStrokePointsRequestSchema.safeParse(payload);
    if (!parsed.success) {
      sendResult(socket, acknowledgement, invalidPayload());
      return;
    }
    sendResult(socket, acknowledgement, drawings.appendStrokePoints(socket.id, parsed.data));
  });

  socket.on("drawing:stroke:end", (payload, acknowledgement) => {
    if (typeof acknowledgement !== "function") return;
    const parsed = drawingStrokeEndRequestSchema.safeParse(payload);
    if (!parsed.success) {
      sendResult(socket, acknowledgement, invalidPayload());
      return;
    }
    sendResult(socket, acknowledgement, drawings.endStroke(socket.id, parsed.data));
  });

  socket.on("drawing:undo", (payload, acknowledgement) => {
    if (typeof acknowledgement !== "function") return;
    const parsed = drawingUndoRequestSchema.safeParse(payload);
    if (!parsed.success) {
      sendResult(socket, acknowledgement, invalidPayload());
      return;
    }
    sendResult(socket, acknowledgement, drawings.undo(socket.id, parsed.data));
  });

  socket.on("drawing:clear", (payload, acknowledgement) => {
    if (typeof acknowledgement !== "function") return;
    const parsed = drawingClearRequestSchema.safeParse(payload);
    if (!parsed.success) {
      sendResult(socket, acknowledgement, invalidPayload());
      return;
    }
    sendResult(socket, acknowledgement, drawings.clear(socket.id, parsed.data));
  });

  socket.on("drawing:history:request", (payload, acknowledgement) => {
    if (typeof acknowledgement !== "function") return;
    const parsed = drawingHistoryRequestSchema.safeParse(payload);
    if (!parsed.success) {
      sendResult(socket, acknowledgement, invalidPayload());
      return;
    }
    sendResult(socket, acknowledgement, drawings.requestHistory(socket.id, parsed.data.gameId));
  });
}
