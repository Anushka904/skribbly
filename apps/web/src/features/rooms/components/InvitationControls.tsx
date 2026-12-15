import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { copyText } from "@/lib/clipboard";

interface InvitationControlsProps {
  roomCode: string;
}

export function InvitationControls({ roomCode }: InvitationControlsProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [manualValue, setManualValue] = useState<string | null>(null);
  const feedbackTimeout = useRef<number | null>(null);
  const invitationUrl = new URL("/room/" + roomCode, window.location.origin).toString();

  useEffect(() => () => {
    if (feedbackTimeout.current !== null) {
      window.clearTimeout(feedbackTimeout.current);
    }
  }, []);

  function showFeedback(message: string) {
    setFeedback(message);
    if (feedbackTimeout.current !== null) {
      window.clearTimeout(feedbackTimeout.current);
    }
    feedbackTimeout.current = window.setTimeout(() => {
      setFeedback(null);
      feedbackTimeout.current = null;
    }, 2_000);
  }

  async function copy(value: string, label: string) {
    const copied = await copyText(value);
    if (copied) {
      setManualValue(null);
      showFeedback(label + " copied");
    } else {
      setManualValue(value);
      showFeedback("Tap and hold the link below to copy it.");
    }
  }

  async function shareInvitation() {
    if (window.isSecureContext && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: "Join my Skribbly room",
          text: "Come draw and guess with me!",
          url: invitationUrl,
        });
        setManualValue(null);
        showFeedback("Invitation shared");
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
        await copy(invitationUrl, "Invitation link");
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
      {manualValue ? (
        <div className="copy-manual">
          <label htmlFor="manual-invitation-link">Copy link manually</label>
          <input
            id="manual-invitation-link"
            aria-label="Invitation link to copy"
            readOnly
            type="text"
            value={manualValue}
            onFocus={(event) => event.currentTarget.select()}
            onClick={(event) => event.currentTarget.select()}
          />
          <small>Tap the link to select it, then use your browser's Copy option.</small>
        </div>
      ) : null}
    </div>
  );
}
