import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { useRoomStore } from "@/stores/roomStore";
import type { GuestProfile } from "@skribbly/contracts";
import { joinRoom } from "@/services/socket/socket";

interface JoinRoomModalProps {
  open: boolean;
  initialRoomCode?: string;
  profile: GuestProfile;
  onClose: () => void;
  onJoined: (roomCode: string) => void;
}

export function JoinRoomModal({
  open,
  initialRoomCode = "",
  profile,
  onClose,
  onJoined,
}: JoinRoomModalProps) {
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const submitting = useRoomStore((state) => state.isSubmitting);
  const error = useRoomStore((state) => state.error);
  const setError = useRoomStore((state) => state.setError);

  useEffect(() => {
    if (open) {
      setRoomCode(initialRoomCode.toUpperCase());
      setError(null);
    }
  }, [open, initialRoomCode, setError]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!profile.nickname.trim()) {
      setError("Choose a nickname before joining a room.");
      return;
    }

    const normalized = roomCode.trim().toUpperCase().replace(/[\s-]/g, "");
    if (!/^[A-HJ-NP-Z2-9]{6}$/.test(normalized)) {
      setError("Room codes contain six letters or numbers (excluding O, 0, I and 1).");
      return;
    }

    const result = await joinRoom(normalized, profile);
    if (result.ok && result.room) {
      onJoined(result.room.roomCode);
    }
  }

  return (
    <Modal open={open} title="Join a doodle room" onClose={onClose}>
      <form className="room-modal-form" onSubmit={handleSubmit}>
        <p className="room-modal-copy">Got an invite? Pop in the room code and meet your fellow doodlers.</p>
        <label className="field">
          <span className="field__label">Room code</span>
          <input
            autoComplete="off"
            autoFocus
            className="text-input room-code-input"
            maxLength={8}
            onChange={(event) => setRoomCode(event.target.value.toUpperCase())}
            placeholder="e.g. ABC234"
            value={roomCode}
          />
        </label>
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
        <div className="room-modal-actions">
          <Button onClick={onClose} type="button" variant="quiet">Not now</Button>
          <Button disabled={submitting || !roomCode.trim()} type="submit">
            {submitting ? "Joining..." : "Join room"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
