import type { DrawingOperation, DrawingStroke } from "@skribbly/contracts";

function copyStroke(stroke: DrawingStroke): DrawingStroke {
  return {
    ...stroke,
    points: stroke.points.map((point) => ({ ...point })),
  };
}

/**
 * Replays the authoritative append-only operation log into the visible canvas.
 * A clear operation empties the visible stack permanently; later undo operations
 * can only target strokes introduced after that clear.
 */
export function replayDrawingOperations(
  operations: readonly DrawingOperation[],
): DrawingStroke[] {
  const visible: DrawingStroke[] = [];
  let expectedSequence = 1;

  for (const operation of operations) {
    if (operation.sequence !== expectedSequence) {
      throw new Error("Drawing history contains a sequence gap or duplicate.");
    }
    expectedSequence += 1;

    switch (operation.type) {
      case "stroke:start": {
        if (visible.some((stroke) => stroke.id === operation.stroke.id)) {
          throw new Error("Drawing history contains a duplicate stroke ID.");
        }
        visible.push(copyStroke(operation.stroke));
        break;
      }
      case "stroke:points": {
        const stroke = visible.find((entry) => entry.id === operation.strokeId);
        if (!stroke || stroke.ended) {
          throw new Error("Point operation refers to a missing or completed stroke.");
        }
        stroke.points.push(...operation.points.map((point) => ({ ...point })));
        break;
      }
      case "stroke:end": {
        const stroke = visible.find((entry) => entry.id === operation.strokeId);
        if (!stroke || stroke.ended) {
          throw new Error("Stroke-end operation refers to a missing or completed stroke.");
        }
        stroke.ended = true;
        break;
      }
      case "stroke:cancel": {
        const index = visible.findIndex((entry) => entry.id === operation.strokeId);
        if (index < 0 || visible[index]?.ended) {
          throw new Error("Stroke-cancel operation refers to a missing or completed stroke.");
        }
        visible.splice(index, 1);
        break;
      }
      case "undo": {
        const index = visible.findIndex((entry) => entry.id === operation.targetStrokeId);
        if (index < 0 || !visible[index]?.ended) {
          throw new Error("Undo operation refers to a missing or unfinished stroke.");
        }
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
