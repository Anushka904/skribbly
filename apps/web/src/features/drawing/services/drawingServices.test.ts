import { describe, expect, it } from "vitest";
import type { DrawingOperation, DrawingStroke } from "@skribbly/contracts";
import { normalizePointerPoint, normalizedWidthToPixels } from "./coordinateTransform";
import { createDrawingStrokeId } from "./strokeId";
import { batchPoints, DrawingQueue } from "./drawingQueue";
import { drawStroke, renderStrokes, resizeHiDpiCanvas, replayDrawingOperations } from "./canvasRenderer";
import { useDrawingStore } from "../store/drawingStore";
import { canPlayerDraw } from "./drawingPermission";
import { resolveSocketServerUrl } from "../../../services/socket/resolveSocketServerUrl";

const gameId = "11111111-1111-4111-8111-111111111111";
const strokeId = "22222222-2222-4222-8222-222222222222";

function makeStroke(overrides: Partial<DrawingStroke> = {}): DrawingStroke {
  return {
    id: strokeId,
    gameId,
    tool: "brush",
    color: "#E4574F",
    width: 0.008,
    points: [{ x: 0.1, y: 0.2, pressure: 0.5 }],
    sequence: 1,
    ended: false,
    ...overrides,
  };
}

function mockContext() {
  const calls: string[] = [];
  const context = {
    calls,
    globalCompositeOperation: "source-over",
    strokeStyle: "",
    fillStyle: "",
    lineCap: "butt",
    lineJoin: "miter",
    lineWidth: 1,
    save: () => calls.push("save"),
    restore: () => calls.push("restore"),
    beginPath: () => calls.push("beginPath"),
    arc: () => calls.push("arc"),
    fill: () => calls.push("fill"),
    moveTo: () => calls.push("moveTo"),
    lineTo: () => calls.push("lineTo"),
    quadraticCurveTo: () => calls.push("quadraticCurveTo"),
    stroke: () => calls.push("stroke"),
    clearRect: () => calls.push("clearRect"),
    setTransform: () => calls.push("setTransform"),
  };
  return context as unknown as CanvasRenderingContext2D & { calls: string[] };
}

describe("drawing stroke IDs", () => {
  it("uses randomUUID when the browser exposes it", () => {
    const expected = "123e4567-e89b-42d3-a456-426614174000";
    const cryptoApi = {
      randomUUID: () => expected,
      getRandomValues: (values: Uint8Array) => values,
    } as unknown as Crypto;
    expect(createDrawingStrokeId(cryptoApi)).toBe(expected);
  });

  it("creates a valid v4 UUID from getRandomValues when randomUUID is unavailable", () => {
    const cryptoApi = {
      getRandomValues: (values: Uint8Array) => {
        values.set(Uint8Array.from({ length: 16 }, (_, index) => index));
        return values;
      },
    } as unknown as Crypto;
    expect(createDrawingStrokeId(cryptoApi)).toBe("00010203-0405-4607-8809-0a0b0c0d0e0f");
  });

  it("falls back to getRandomValues when randomUUID is present but unavailable at runtime", () => {
    const cryptoApi = {
      randomUUID: () => { throw new Error("randomUUID requires a secure context"); },
      getRandomValues: (values: Uint8Array) => {
        values.fill(0xab);
        return values;
      },
    } as unknown as Crypto;
    expect(createDrawingStrokeId(cryptoApi)).toBe("abababab-abab-4bab-abab-abababababab");
  });
});

describe("drawing permission", () => {
  it("lets the assigned drawer draw during DRAWING without waiting for private-word delivery", () => {
    expect(canPlayerDraw(true, "DRAWING", 45)).toBe(true);
    expect(canPlayerDraw(true, "DRAWING", null)).toBe(true);
  });

  it("keeps drawing enabled through local clock drift while the server phase remains DRAWING", () => {
    expect(canPlayerDraw(false, "DRAWING", 45)).toBe(false);
    expect(canPlayerDraw(true, "WORD_SELECTION", 45)).toBe(false);
    expect(canPlayerDraw(true, "ROUND_RESULTS", 45)).toBe(false);
    expect(canPlayerDraw(true, "DRAWING", 0)).toBe(true);
  });
});

describe("socket server address resolution", () => {
  it("uses the page host for a loopback server URL opened from a private LAN IP", () => {
    expect(resolveSocketServerUrl(
      "http://localhost:3001",
      "10.252.161.219",
      "http://10.252.161.219:5173",
    )).toBe("http://10.252.161.219:3001");
  });

  it("keeps loopback URLs for local laptop development", () => {
    expect(resolveSocketServerUrl(
      "http://localhost:3001",
      "localhost",
      "http://localhost:5173",
    )).toBe("http://localhost:3001");
  });

  it("does not rewrite an explicitly configured remote API host", () => {
    expect(resolveSocketServerUrl(
      "https://api.skribbly.example",
      "10.252.161.219",
      "http://10.252.161.219:5173",
    )).toBe("https://api.skribbly.example");
  });
});

describe("drawing coordinate and queue services", () => {
  it("normalizes pointer coordinates and clamps edges and pressure", () => {
    expect(normalizePointerPoint(150, 75, { left: 50, top: 25, width: 200, height: 100 }, 0.8))
      .toEqual({ x: 0.5, y: 0.5, pressure: 0.8 });
    expect(normalizePointerPoint(-10, 500, { left: 0, top: 0, width: 100, height: 100 }, 2))
      .toEqual({ x: 0, y: 1, pressure: 1 });
  });

  it("uses the shorter canvas dimension for normalized brush width", () => {
    expect(normalizedWidthToPixels(0.01, 1200, 600)).toBe(6);
  });

  it("splits point batches below the protocol hard limit", () => {
    const points = Array.from({ length: 35 }, (_, index) => ({ x: index / 35, y: 0.5 }));
    const batches = batchPoints(points, 16);
    expect(batches.map((batch) => batch.length)).toEqual([16, 16, 3]);
    expect(() => batchPoints(points, 33)).toThrow(RangeError);
  });

  it("serializes queued socket work and allows a final flush after earlier work", async () => {
    const queue = new DrawingQueue();
    const order: string[] = [];
    const first = queue.enqueue(async () => {
      await Promise.resolve();
      order.push("start");
    });
    const second = queue.enqueue(async () => { order.push("points"); });
    const third = queue.enqueue(async () => { order.push("end"); });
    await Promise.all([first, second, third]);
    expect(order).toEqual(["start", "points", "end"]);
    await queue.drain();
  });
});

describe("drawing replay and canvas renderer", () => {
  it("replays strokes, eraser, undo, cancel and clear in sequence order", () => {
    const operations: DrawingOperation[] = [
      { sequence: 1, type: "stroke:start", stroke: makeStroke() },
      { sequence: 2, type: "stroke:points", strokeId, batchIndex: 0, points: [{ x: 0.2, y: 0.3 }] },
      { sequence: 3, type: "stroke:end", strokeId },
      { sequence: 4, type: "undo", targetStrokeId: strokeId },
      { sequence: 5, type: "stroke:start", stroke: makeStroke({ id: "33333333-3333-4333-8333-333333333333", sequence: 5, tool: "eraser" }) },
      { sequence: 6, type: "stroke:cancel", strokeId: "33333333-3333-4333-8333-333333333333", reason: "stroke-interrupted" },
      { sequence: 7, type: "clear" },
    ];
    expect(replayDrawingOperations(operations)).toEqual([]);
  });

  it("rejects gaps and duplicate operation sequence numbers", () => {
    const operations: DrawingOperation[] = [
      { sequence: 1, type: "stroke:start", stroke: makeStroke() },
      { sequence: 3, type: "stroke:end", strokeId },
    ];
    expect(() => replayDrawingOperations(operations)).toThrow(/sequence gap or duplicate/);
  });

  it("draws brush and eraser strokes with the correct compositing mode", () => {
    const context = mockContext();
    drawStroke(context, makeStroke(), 800, 500);
    expect(context.calls).toContain("arc");
    expect(context.globalCompositeOperation).toBe("source-over");

    const eraser = mockContext();
    drawStroke(eraser, makeStroke({ tool: "eraser" }), 800, 500);
    expect(eraser.globalCompositeOperation).toBe("destination-out");
    expect(eraser.calls).toContain("restore");
  });

  it("clears the visible canvas before replaying canonical strokes", () => {
    const context = mockContext();
    renderStrokes(context, [makeStroke()], 800, 500);
    expect(context.calls[0]).toBe("clearRect");
    expect(context.calls).toContain("arc");
  });

  it("sets a bounded high-DPI backing store while keeping CSS-coordinate transforms", () => {
    const context = mockContext();
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => context,
    } as unknown as HTMLCanvasElement;
    const result = resizeHiDpiCanvas(canvas, 400, 250, 2);
    expect(result).toBe(context);
    expect(canvas.width).toBe(800);
    expect(canvas.height).toBe(500);
    expect(context.calls).toContain("setTransform");
  });
});

describe("drawing Zustand store", () => {
  it("reconstructs a validated snapshot and requests recovery on a sequence gap", () => {
    const initialStroke = makeStroke({ ended: false });
    const visibleStroke = makeStroke({ ended: true });
    const operations: DrawingOperation[] = [
      { sequence: 1, type: "stroke:start", stroke: initialStroke },
      { sequence: 2, type: "stroke:end", strokeId },
    ];
    const snapshot = {
      gameId,
      stateVersion: 4,
      turnNumber: 1,
      sequence: 2,
      activeStrokeId: null,
      strokes: [visibleStroke],
      operations,
    };
    const store = useDrawingStore.getState();
    store.beginSession(gameId, 4);
    expect(useDrawingStore.getState().applySnapshot(snapshot)).toBe(true);
    expect(useDrawingStore.getState().strokes).toHaveLength(1);
    expect(useDrawingStore.getState().sequence).toBe(2);

    const applied = useDrawingStore.getState().applyOperation({ sequence: 4, type: "clear" });
    expect(applied).toBe(false);
    expect(useDrawingStore.getState().syncStatus).toBe("recovering");
  });
});
