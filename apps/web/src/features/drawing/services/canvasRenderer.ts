import type { DrawingOperation, DrawingPoint, DrawingStroke } from "@skribbly/contracts";
import { normalizedWidthToPixels } from "./coordinateTransform";

function copyStroke(stroke: DrawingStroke): DrawingStroke {
  return { ...stroke, points: stroke.points.map((point) => ({ ...point })) };
}

export function replayDrawingOperations(operations: readonly DrawingOperation[]): DrawingStroke[] {
  const visible: DrawingStroke[] = [];
  let expectedSequence = 1;

  for (const operation of operations) {
    if (operation.sequence !== expectedSequence) {
      throw new Error("Drawing history contains a sequence gap or duplicate.");
    }
    expectedSequence += 1;

    switch (operation.type) {
      case "stroke:start":
        if (visible.some((stroke) => stroke.id === operation.stroke.id)) {
          throw new Error("Drawing history contains a duplicate stroke ID.");
        }
        visible.push(copyStroke(operation.stroke));
        break;
      case "stroke:points": {
        const stroke = visible.find((entry) => entry.id === operation.strokeId);
        if (!stroke || stroke.ended) throw new Error("Point batch refers to an unavailable stroke.");
        stroke.points.push(...operation.points.map((point) => ({ ...point })));
        break;
      }
      case "stroke:end": {
        const stroke = visible.find((entry) => entry.id === operation.strokeId);
        if (!stroke || stroke.ended) throw new Error("Stroke end refers to an unavailable stroke.");
        stroke.ended = true;
        break;
      }
      case "stroke:cancel": {
        const index = visible.findIndex((entry) => entry.id === operation.strokeId);
        if (index < 0 || visible[index]?.ended) throw new Error("Stroke cancellation is invalid.");
        visible.splice(index, 1);
        break;
      }
      case "undo": {
        const index = visible.findIndex((entry) => entry.id === operation.targetStrokeId);
        if (index < 0 || !visible[index]?.ended) throw new Error("Undo refers to an unavailable stroke.");
        visible.splice(index, 1);
        break;
      }
      case "clear":
        visible.length = 0;
        break;
    }
  }

  return visible.sort((left, right) => left.sequence - right.sequence);
}

function pressureOf(point: DrawingPoint): number {
  return 0.35 + 0.65 * (point.pressure ?? 0.5);
}

export function drawStroke(
  context: CanvasRenderingContext2D,
  stroke: DrawingStroke,
  canvasWidth: number,
  canvasHeight: number,
): void {
  if (stroke.points.length === 0) return;

  const baseWidth = normalizedWidthToPixels(stroke.width, canvasWidth, canvasHeight);
  const points = stroke.points;
  context.save();
  context.globalCompositeOperation = stroke.tool === "eraser" ? "destination-out" : "source-over";
  context.strokeStyle = stroke.color;
  context.fillStyle = stroke.color;
  context.lineCap = "round";
  context.lineJoin = "round";

  if (points.length === 1) {
    const point = points[0]!;
    const radius = Math.max(0.75, baseWidth * pressureOf(point) / 2);
    context.beginPath();
    context.arc(point.x * canvasWidth, point.y * canvasHeight, radius, 0, Math.PI * 2);
    context.fill();
    context.restore();
    return;
  }

  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]!;
    const current = points[index]!;
    const previousX = previous.x * canvasWidth;
    const previousY = previous.y * canvasHeight;
    const currentX = current.x * canvasWidth;
    const currentY = current.y * canvasHeight;
    context.lineWidth = Math.max(0.75, baseWidth * (pressureOf(previous) + pressureOf(current)) / 2);
    context.beginPath();
    context.moveTo(previousX, previousY);
    if (index < points.length - 1) {
      const next = points[index + 1]!;
      const midpointX = (currentX + next.x * canvasWidth) / 2;
      const midpointY = (currentY + next.y * canvasHeight) / 2;
      context.quadraticCurveTo(currentX, currentY, midpointX, midpointY);
    } else {
      context.lineTo(currentX, currentY);
    }
    context.stroke();
  }
  context.restore();
}

export function resizeHiDpiCanvas(
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio = window.devicePixelRatio || 1,
): CanvasRenderingContext2D | null {
  const ratio = Math.max(1, Math.min(3, devicePixelRatio));
  canvas.width = Math.max(1, Math.round(cssWidth * ratio));
  canvas.height = Math.max(1, Math.round(cssHeight * ratio));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, cssWidth, cssHeight);
  return context;
}

export function renderStrokes(
  context: CanvasRenderingContext2D,
  strokes: readonly DrawingStroke[],
  canvasWidth: number,
  canvasHeight: number,
  excludedStrokeId?: string | null,
): void {
  context.clearRect(0, 0, canvasWidth, canvasHeight);
  for (const stroke of strokes) {
    if (stroke.id !== excludedStrokeId) drawStroke(context, stroke, canvasWidth, canvasHeight);
  }
}

export function drawPreviewSegment(
  context: CanvasRenderingContext2D,
  previous: DrawingPoint | null,
  current: DrawingPoint,
  width: number,
  color: string,
  tool: "brush" | "eraser",
  canvasWidth: number,
  canvasHeight: number,
): void {
  const pixelWidth = normalizedWidthToPixels(width, canvasWidth, canvasHeight);
  context.save();
  context.globalCompositeOperation = tool === "eraser" ? "destination-out" : "source-over";
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineCap = "round";
  context.lineJoin = "round";
  const pressure = pressureOf(current);

  if (!previous) {
    context.beginPath();
    context.arc(current.x * canvasWidth, current.y * canvasHeight, Math.max(0.75, pixelWidth * pressure / 2), 0, Math.PI * 2);
    context.fill();
  } else {
    context.lineWidth = Math.max(0.75, pixelWidth * (pressureOf(previous) + pressure) / 2);
    context.beginPath();
    context.moveTo(previous.x * canvasWidth, previous.y * canvasHeight);
    context.lineTo(current.x * canvasWidth, current.y * canvasHeight);
    context.stroke();
  }
  context.restore();
}

export function drawPreviewPath(
  context: CanvasRenderingContext2D,
  points: readonly DrawingPoint[],
  width: number,
  color: string,
  tool: "brush" | "eraser",
  canvasWidth: number,
  canvasHeight: number,
): void {
  context.clearRect(0, 0, canvasWidth, canvasHeight);
  let previous: DrawingPoint | null = null;
  for (const point of points) {
    drawPreviewSegment(context, previous, point, width, color, tool, canvasWidth, canvasHeight);
    previous = point;
  }
}
