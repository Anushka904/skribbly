import { useState } from "react";
import { Button } from "@/components/ui/Button";

interface RoomCodeProps {
  roomCode: string;
}

export function RoomCode({ roomCode }: RoomCodeProps) {
  const [copied, setCopied] = useState(false);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_800);
    } catch {
      setCopied(false);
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
      <Button className="button-compact" onClick={copyCode} variant="secondary">
        {copied ? "Copied!" : "Copy code"}
      </Button>
    </div>
  );
}
