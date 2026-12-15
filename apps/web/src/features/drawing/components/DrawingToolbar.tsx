import { useDrawingStore } from "../store/drawingStore";

interface DrawingToolbarProps {
  undo: () => Promise<void>;
  clear: () => Promise<void>;
  disabled: boolean;
}

const colors = [
  { label: "Black", value: "#34332F" },
  { label: "White", value: "#FFFFFF" },
  { label: "Red", value: "#E4574F" },
  { label: "Orange", value: "#F29A38" },
  { label: "Yellow", value: "#F4D36B" },
  { label: "Green", value: "#4E9B69" },
  { label: "Blue", value: "#3C86C6" },
  { label: "Purple", value: "#8967B2" },
  { label: "Pink", value: "#E77FA5" },
  { label: "Brown", value: "#986B4C" },
  { label: "Light gray", value: "#D6D2CA" },
  { label: "Gray", value: "#8D8A82" },
];

const sizes = [
  { label: "Small", value: 0.004, preview: 4 },
  { label: "Medium", value: 0.008, preview: 7 },
  { label: "Large", value: 0.015, preview: 11 },
  { label: "Extra large", value: 0.025, preview: 16 },
];

export function DrawingToolbar({ undo, clear, disabled }: DrawingToolbarProps) {
  const tool = useDrawingStore((state) => state.tool);
  const setTool = useDrawingStore((state) => state.setTool);
  const color = useDrawingStore((state) => state.color);
  const setColor = useDrawingStore((state) => state.setColor);
  const width = useDrawingStore((state) => state.width);
  const setWidth = useDrawingStore((state) => state.setWidth);
  const strokes = useDrawingStore((state) => state.strokes);
  const inputActive = useDrawingStore((state) => state.inputActive);
  const commandPending = useDrawingStore((state) => state.commandPending);
  const error = useDrawingStore((state) => state.error);
  const undoDisabled = disabled || inputActive || commandPending || strokes.length === 0;
  const clearDisabled = disabled || commandPending || (strokes.length === 0 && !inputActive);

  return (
    <div className="drawing-toolbar" aria-label="Drawing tools">
      <div className="drawing-toolbar__tools" role="group" aria-label="Drawing tool">
        <button
          className={"drawing-tool-button" + (tool === "brush" ? " is-active" : "")}
          type="button"
          title="Brush"
          aria-label="Brush"
          aria-pressed={tool === "brush"}
          disabled={disabled}
          onClick={() => setTool("brush")}
        >
          <span aria-hidden="true">✎</span><span>Brush</span>
        </button>
        <button
          className={"drawing-tool-button" + (tool === "eraser" ? " is-active" : "")}
          type="button"
          title="Eraser"
          aria-label="Eraser"
          aria-pressed={tool === "eraser"}
          disabled={disabled}
          onClick={() => setTool("eraser")}
        >
          <span aria-hidden="true">▱</span><span>Eraser</span>
        </button>
      </div>

      <div className="drawing-toolbar__divider" aria-hidden="true" />

      <div className="drawing-colors" role="group" aria-label="Brush color">
        {colors.map((entry) => (
          <button
            key={entry.value}
            type="button"
            className={"drawing-color-swatch" + (color.toUpperCase() === entry.value ? " is-selected" : "")}
            style={{ backgroundColor: entry.value }}
            title={entry.label}
            aria-label={entry.label}
            aria-pressed={color.toUpperCase() === entry.value}
            disabled={disabled || tool === "eraser"}
            onPointerDown={() => setColor(entry.value)}
            onClick={() => setColor(entry.value)}
          />
        ))}
        <label className={"drawing-custom-color" + (tool === "eraser" ? " is-disabled" : "")} title="Choose a custom color">
          <span aria-hidden="true">＋</span>
          <input
            type="color"
            aria-label="Custom color"
            value={color}
            disabled={disabled || tool === "eraser"}
            onChange={(event) => setColor(event.currentTarget.value.toUpperCase())}
          />
        </label>
      </div>

      <div className="drawing-toolbar__divider" aria-hidden="true" />

      <div className="drawing-brush-sizes" role="group" aria-label="Brush size">
        {sizes.map((size) => (
          <button
            key={size.value}
            type="button"
            className={"drawing-size-button" + (width === size.value ? " is-selected" : "")}
            title={size.label + " brush"}
            aria-label={size.label + " brush size"}
            aria-pressed={width === size.value}
            disabled={disabled}
            onClick={() => setWidth(size.value)}
          >
            <span style={{ width: size.preview, height: size.preview }} />
          </button>
        ))}
      </div>

      <div className="drawing-toolbar__divider" aria-hidden="true" />

      <div className="drawing-history-tools">
        <button type="button" title="Undo last stroke" aria-label="Undo" disabled={undoDisabled} onClick={() => void undo()}>
          ↶ <span>Undo</span>
        </button>
        <button type="button" title="Clear the board" aria-label="Clear canvas" disabled={clearDisabled} onClick={() => void clear()}>
          ⌫ <span>Clear</span>
        </button>
      </div>
      {error ? <p className="drawing-toolbar__error" role="status">{error}</p> : null}
    </div>
  );
}
