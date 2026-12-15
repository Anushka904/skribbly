import { describe, expect, it } from "vitest";
import {
  drawingHistorySnapshotSchema,
  drawingPointSchema,
  drawingStrokePointsRequestSchema,
  drawingStrokeStartRequestSchema,
} from "./index.js";

const gameId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const strokeId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("drawing contracts", () => {
  it("accepts normalized coordinates and optional pressure boundaries", () => {
    expect(drawingPointSchema.safeParse({ x: 0, y: 1, pressure: 0 }).success).toBe(true);
    expect(drawingPointSchema.safeParse({ x: 0.5, y: 0.5 }).success).toBe(true);
    expect(drawingPointSchema.safeParse({ x: -0.001, y: 0.5 }).success).toBe(false);
    expect(drawingPointSchema.safeParse({ x: 0.5, y: 1.001 }).success).toBe(false);
    expect(drawingPointSchema.safeParse({ x: 0.5, y: 0.5, pressure: 1.1 }).success).toBe(false);
    expect(drawingPointSchema.safeParse({ x: Number.NaN, y: 0.5 }).success).toBe(false);
  });

  it("validates stroke metadata, UUID identity, color and normalized width", () => {
    const valid = {
      gameId,
      stateVersion: 4,
      strokeId,
      tool: "brush",
      color: "#E2534D",
      width: 0.01,
      point: { x: 0.2, y: 0.7, pressure: 0.5 },
    };
    expect(drawingStrokeStartRequestSchema.safeParse(valid).success).toBe(true);
    expect(drawingStrokeStartRequestSchema.safeParse({
      ...valid,
      color: "red",
    }).success).toBe(false);
    expect(drawingStrokeStartRequestSchema.safeParse({
      ...valid,
      width: 0.2,
    }).success).toBe(false);
    expect(drawingStrokeStartRequestSchema.safeParse({
      ...valid,
      strokeId: "not-a-uuid",
    }).success).toBe(false);
    expect(drawingStrokeStartRequestSchema.safeParse({
      ...valid,
      unexpected: true,
    }).success).toBe(false);
  });

  it("limits point batches to 32 normalized points", () => {
    const base = {
      gameId,
      stateVersion: 4,
      strokeId,
      batchIndex: 0,
    };
    expect(drawingStrokePointsRequestSchema.safeParse({
      ...base,
      points: Array.from({ length: 32 }, (_, index) => ({ x: index / 31, y: 0.5 })),
    }).success).toBe(true);
    expect(drawingStrokePointsRequestSchema.safeParse({
      ...base,
      points: Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5 })),
    }).success).toBe(false);
  });

  it("requires ordered snapshot operations and a matching sequence boundary", () => {
    const startOperation = {
      sequence: 1,
      type: "stroke:start" as const,
      stroke: {
        id: strokeId,
        gameId,
        tool: "brush" as const,
        color: "#34332F",
        width: 0.01,
        points: [{ x: 0.2, y: 0.3 }],
        sequence: 1,
        ended: false,
      },
    };
    const valid = {
      gameId,
      stateVersion: 4,
      turnNumber: 2,
      sequence: 1,
      activeStrokeId: strokeId,
      strokes: [startOperation.stroke],
      operations: [startOperation],
    };
    expect(drawingHistorySnapshotSchema.safeParse(valid).success).toBe(true);
    expect(drawingHistorySnapshotSchema.safeParse({
      ...valid,
      sequence: 2,
    }).success).toBe(false);
    expect(drawingHistorySnapshotSchema.safeParse({
      ...valid,
      operations: [
        startOperation,
        { sequence: 1, type: "clear" as const },
      ],
    }).success).toBe(false);
    expect(drawingHistorySnapshotSchema.safeParse({
      ...valid,
      activeStrokeId: null,
    }).success).toBe(false);
  });
});
