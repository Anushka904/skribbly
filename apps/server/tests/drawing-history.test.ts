import { describe, expect, it } from "vitest";
import type { DrawingOperation, DrawingStroke } from "@skribbly/contracts";
import { replayDrawingOperations } from "../src/modules/game/drawingHistory.js";

const gameId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function stroke(id: string, sequence: number): DrawingStroke {
  return {
    id,
    gameId,
    tool: "brush",
    color: "#34332F",
    width: 0.01,
    points: [{ x: 0.1, y: 0.2 }],
    sequence,
    ended: false,
  };
}

describe("drawing operation replay", () => {
  it("reconstructs ordered strokes, point batches and completion", () => {
    const first = stroke("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", 1);
    const second = stroke("cccccccc-cccc-4ccc-8ccc-cccccccccccc", 4);
    const operations: DrawingOperation[] = [
      { sequence: 1, type: "stroke:start", stroke: first },
      { sequence: 2, type: "stroke:points", strokeId: first.id, batchIndex: 0, points: [{ x: 0.3, y: 0.4 }] },
      { sequence: 3, type: "stroke:end", strokeId: first.id },
      { sequence: 4, type: "stroke:start", stroke: second },
      { sequence: 5, type: "stroke:end", strokeId: second.id },
    ];

    const result = replayDrawingOperations(operations);
    expect(result).toHaveLength(2);
    expect(result[0]?.points).toHaveLength(2);
    expect(result[0]?.ended).toBe(true);
    expect(result[1]?.sequence).toBe(4);
  });

  it("makes clear a permanent undo barrier and supports cancellation", () => {
    const beforeClear = stroke("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", 1);
    const afterClear = stroke("cccccccc-cccc-4ccc-8ccc-cccccccccccc", 4);
    const cancelled = stroke("dddddddd-dddd-4ddd-8ddd-dddddddddddd", 8);
    const operations: DrawingOperation[] = [
      { sequence: 1, type: "stroke:start", stroke: beforeClear },
      { sequence: 2, type: "stroke:end", strokeId: beforeClear.id },
      { sequence: 3, type: "clear" },
      { sequence: 4, type: "stroke:start", stroke: afterClear },
      { sequence: 5, type: "stroke:end", strokeId: afterClear.id },
      { sequence: 6, type: "undo", targetStrokeId: afterClear.id },
      { sequence: 7, type: "stroke:start", stroke: cancelled },
      { sequence: 8, type: "stroke:cancel", strokeId: cancelled.id, reason: "drawer-disconnected" },
    ];

    expect(replayDrawingOperations(operations)).toEqual([]);
  });

  it("rejects sequence gaps and references to missing strokes", () => {
    const first = stroke("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", 1);
    expect(() => replayDrawingOperations([
      { sequence: 1, type: "stroke:start", stroke: first },
      { sequence: 3, type: "clear" },
    ])).toThrow(/sequence gap or duplicate/);

    expect(() => replayDrawingOperations([
      { sequence: 1, type: "undo", targetStrokeId: first.id },
    ])).toThrow(/missing or unfinished stroke/);
  });
});
