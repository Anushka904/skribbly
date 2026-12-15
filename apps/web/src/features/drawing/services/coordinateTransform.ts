import type { DrawingPoint } from "@skribbly/contracts";

export interface CanvasRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function normalizePointerPoint(
  clientX: number,
  clientY: number,
  rect: CanvasRect,
  pressure = 0.5,
): DrawingPoint {
  if (rect.width <= 0 || rect.height <= 0) {
    return { x: 0, y: 0, pressure: 0.5 };
  }

  return {
    x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    pressure: Math.max(0, Math.min(1, pressure > 0 ? pressure : 0.5)),
  };
}

export function normalizedWidthToPixels(width: number, canvasWidth: number, canvasHeight: number): number {
  return width * Math.min(canvasWidth, canvasHeight);
}
