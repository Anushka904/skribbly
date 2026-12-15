import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { copyText } from "@/lib/clipboard";

interface RoomCodeProps {
  roomCode: string;
}

export function RoomCode({ roomCode }: RoomCodeProps) {
  const [copied, setCopied] = useState(false);
  const [manualValue, setManualValue] = useState<string | null>(null);

  async function copyCode() {
    const didCopy = await copyText(roomCode);
    if (didCopy) {
      setCopied(true);
      setManualValue(null);
      window.setTimeout(() => setCopied(false), 1_800);
    } else {
      setCopied(false);
      setManualValue(roomCode);
    }
  }

  return (
    <div className="room-code">
      <div>
        <span className="room-code__label">ROOM CODE</span>
        <strong aria-label={"Room code " + roomCode} className="room-code__value" data-testid="room-code">
          {roomCode}
        </strong>
      </div>
      <Button className="button-compact" onClick={() => void copyCode()} variant="secondary">
        {copied ? "Copied!" : "Copy code"}
      </Button>
      {manualValue ? (
        <div className="copy-manual copy-manual--code">
          <label htmlFor="manual-room-code">Copy code manually</label>
          <input
            id="manual-room-code"
            aria-label="Room code to copy"
            readOnly
            type="text"
            value={manualValue}
            onFocus={(event) => event.currentTarget.select()}
            onClick={(event) => event.currentTarget.select()}
          />
          <small>Tap the code to select it, then use your browser's Copy option.</small>
        </div>
      ) : null}
    </div>
  );
}
