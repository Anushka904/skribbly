import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { copyText } from "@/lib/clipboard";

interface InvitationControlsProps {
  roomCode: string;
}

export function InvitationControls({ roomCode }: InvitationControlsProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [manualValue, setManualValue] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const feedbackTimeout = useRef<number | null>(null);
  const invitationUrl = new URL("/room/" + roomCode, window.location.origin).toString();
  const invitationText = "Come draw and guess with me on Skribbly!";
  const message = invitationText + " " + invitationUrl;
  const encodedMessage = encodeURIComponent(message);
  const encodedUrl = encodeURIComponent(invitationUrl);
  const encodedText = encodeURIComponent(invitationText);
  const canUseNativeShare = window.isSecureContext && typeof navigator.share === "function";

  useEffect(() => () => {
    if (feedbackTimeout.current !== null) {
      window.clearTimeout(feedbackTimeout.current);
    }
  }, []);

  function showFeedback(messageText: string) {
    setFeedback(messageText);
    if (feedbackTimeout.current !== null) {
      window.clearTimeout(feedbackTimeout.current);
    }
    feedbackTimeout.current = window.setTimeout(() => {
      setFeedback(null);
      feedbackTimeout.current = null;
    }, 3_000);
  }

  async function copy(value: string, label: string) {
    const copied = await copyText(value);
    if (copied) {
      setManualValue(null);
      showFeedback(label + " copied");
      return true;
    }

    setManualValue(value);
    showFeedback("Select the field below and use your browser's Copy option.");
    return false;
  }

  async function shareWithApps() {
    if (!canUseNativeShare) {
      showFeedback("Your browser's app share sheet requires a secure HTTPS page. Choose an app below.");
      return;
    }

    try {
      await navigator.share({
        title: "Join my Skribbly room",
        text: invitationText,
        url: invitationUrl,
      });
      setShareOpen(false);
      setManualValue(null);
      showFeedback("Invitation shared");
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      showFeedback("Couldn't open the app share sheet. Choose an app below.");
    }
  }

  function prepareInstagram() {
    // Instagram does not provide a supported web URL that pre-fills an
    // invitation in a DM or Story. Copy the link and open its inbox instead.
    void copy(invitationUrl, "Invitation link");
  }

  return (
    <div className="invitation-controls">
      <Button onClick={() => void copy(invitationUrl, "Invitation link")} variant="secondary">
        Copy invite link
      </Button>
      <Button onClick={() => setShareOpen(true)} variant="primary">
        Share invite
      </Button>
      {feedback ? <span aria-live="polite" className="copy-feedback">{feedback}</span> : null}

      <Modal open={shareOpen} title="Share your room" onClose={() => setShareOpen(false)}>
        <div className="share-dialog">
          <p className="share-dialog__intro">Invite your friends to join the room and start doodling.</p>

          {canUseNativeShare ? (
            <button className="share-platform-button share-platform-button--featured" type="button" onClick={() => void shareWithApps()}>
              <span className="share-platform-button__title">More apps…</span>
              <span className="share-platform-button__hint">Open your device's share sheet, including installed apps</span>
            </button>
          ) : (
            <p className="share-dialog__note">Choose an app below. The device share sheet is available when Skribbly is served over HTTPS.</p>
          )}

          <div className="share-platform-grid" aria-label="Sharing platforms">
            <a className="share-platform-link" href={"https://wa.me/?text=" + encodedMessage} target="_blank" rel="noopener noreferrer">
              <span className="share-platform-link__title">WhatsApp</span>
              <span className="share-platform-link__hint">Send to a chat or group</span>
            </a>
            <a className="share-platform-link" href={"https://t.me/share/url?url=" + encodedUrl + "&text=" + encodedText} target="_blank" rel="noopener noreferrer">
              <span className="share-platform-link__title">Telegram</span>
              <span className="share-platform-link__hint">Share with a contact or group</span>
            </a>
            <a className="share-platform-link" href={"mailto:?subject=" + encodeURIComponent("Join my Skribbly room") + "&body=" + encodedMessage}>
              <span className="share-platform-link__title">Email</span>
              <span className="share-platform-link__hint">Create an invitation email</span>
            </a>
            <a
              className="share-platform-link"
              href="https://www.instagram.com/direct/inbox/"
              target="_blank"
              rel="noopener noreferrer"
              onClick={prepareInstagram}
            >
              <span className="share-platform-link__title">Instagram</span>
              <span className="share-platform-link__hint">Copy the link, then paste it in a DM or Story</span>
            </a>
            <button className="share-platform-button" type="button" onClick={() => void copy(invitationUrl, "Invitation link")}>
              <span className="share-platform-button__title">Copy link</span>
              <span className="share-platform-button__hint">Paste it anywhere</span>
            </button>
          </div>

          {manualValue ? (
            <div className="copy-manual">
              <label htmlFor="manual-invitation-link">Invitation link — select to copy</label>
              <input
                id="manual-invitation-link"
                aria-label="Invitation link to copy"
                readOnly
                type="text"
                value={manualValue}
                onFocus={(event) => event.currentTarget.select()}
                onClick={(event) => event.currentTarget.select()}
              />
              <small>Tap the field, select the link, then use your browser's Copy option.</small>
            </div>
          ) : null}
          {feedback ? <p aria-live="polite" className="share-dialog__feedback">{feedback}</p> : null}
        </div>
      </Modal>
    </div>
  );
}
