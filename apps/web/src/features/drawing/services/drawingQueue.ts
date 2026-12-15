import type { DrawingPoint } from "@skribbly/contracts";

export class DrawingQueue {
  private tail: Promise<void> = Promise.resolve();

  enqueue(task: () => Promise<void>): Promise<void> {
    const current = this.tail.then(task);
    this.tail = current.catch(() => undefined);
    return current;
  }

  drain(): Promise<void> {
    return this.tail;
  }
}

export function batchPoints(points: readonly DrawingPoint[], batchSize = 16): DrawingPoint[][] {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 32) {
    throw new RangeError("Drawing point batches must contain between 1 and 32 points.");
  }

  const batches: DrawingPoint[][] = [];
  for (let index = 0; index < points.length; index += batchSize) {
    batches.push(points.slice(index, index + batchSize).map((point) => ({ ...point })));
  }
  return batches;
}
