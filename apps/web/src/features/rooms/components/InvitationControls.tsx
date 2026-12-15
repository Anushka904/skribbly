import { useState } from "react";
import { Button } from "@/components/ui/Button";

interface InvitationControlsProps {
  roomCode: string;
}

export function InvitationControls({ roomCode }: InvitationControlsProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const invitationUrl = new URL("/room/" + roomCode, window.location.origin).toString();

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(label + " copied");
    } catch {
      setFeedback("Clipboard access was blocked by your browser.");
    }
    window.setTimeout(() => setFeedback(null), 2_000);
  }

  async function shareInvitation() {
    if (navigator.share) {
      try {
        await navigator.share({
          title: "Join my Skribbly room",
          text: "Come draw and guess with me!",
          url: invitationUrl,
        });
        setFeedback("Invitation shared");
      } catch (error) {
        if (error instanceof Error && error.name !== "AbortError") {
          await copy(invitationUrl, "Invitation link");
        }
      }
      return;
    }
    await copy(invitationUrl, "Invitation link");
  }

  return (
    <div className="invitation-controls">
      <Button onClick={() => void copy(invitationUrl, "Invitation link")} variant="secondary">
        Copy invite link
      </Button>
      <Button onClick={() => void shareInvitation()} variant="primary">
        Share invite
      </Button>
      {feedback ? <span aria-live="polite" className="copy-feedback">{feedback}</span> : null}
    </div>
  );
}
