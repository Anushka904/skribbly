import { useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import type { GuestProfile } from "@skribbly/contracts";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConnectionStatus } from "@/components/ui/ConnectionStatus";
import { Input } from "@/components/ui/Input";
import { AvatarSelector } from "@/features/home/AvatarSelector";
import { JoinRoomModal } from "@/features/rooms/components/JoinRoomModal";
import { navigate } from "@/services/router";
import { createRoom } from "@/services/socket/socket";
import { useAppStore, type GameLanguage } from "@/stores/appStore";
import { useRoomStore } from "@/stores/roomStore";
import { AVATARS } from "@/types/avatar";

interface HomePageProps {
  initialRoomCode?: string;
}

const LANGUAGES: { value: GameLanguage; label: string }[] = [
  { value: "en", label: "English" },
  { value: "hi", label: "हिन्दी" },
  { value: "fr", label: "Français" },
  { value: "es", label: "Español" },
];

function DoodleIllustration() {
  return (
    <div aria-hidden="true" className="hero-art">
      <img
        alt=""
        className="hero-art__image"
        src="/assets/illustrations/moonlit-landscape.jpg"
      />
    </div>
  );
}

export default function HomePage({ initialRoomCode = "" }: HomePageProps) {
  const reduceMotion = useReducedMotion();
  const nickname = useAppStore((state) => state.profile.nickname);
  const avatarId = useAppStore((state) => state.profile.avatarId);
  const language = useAppStore((state) => state.profile.language);
  const appError = useAppStore((state) => state.appError);
  const connectionStatus = useAppStore((state) => state.connection.status);
  const updateNickname = useAppStore((state) => state.updateNickname);
  const selectAvatar = useAppStore((state) => state.selectAvatar);
  const setLanguage = useAppStore((state) => state.setLanguage);
  const setAppError = useAppStore((state) => state.setAppError);
  const roomError = useRoomStore((state) => state.error);
  const roomNotice = useRoomStore((state) => state.notice);
  const submitting = useRoomStore((state) => state.isSubmitting);
  const [joinOpen, setJoinOpen] = useState(false);
  const selectedAvatar = AVATARS.find((avatar) => avatar.id === avatarId) ?? AVATARS[0];

  const profile: GuestProfile = {
    nickname,
    avatarId,
    language,
  };

  async function handleCreateRoom() {
    setAppError(null);
    if (!nickname.trim()) {
      setAppError("Add a nickname before creating your room.");
      return;
    }
    if (connectionStatus !== "connected") {
      setAppError("Wait until the game server is connected, then try again.");
      return;
    }

    const result = await createRoom(profile);
    if (result.ok && result.room) {
      navigate("/room/" + result.room.roomCode);
    }
  }

  function handleJoinClose() {
    setJoinOpen(false);
    if (initialRoomCode) navigate("/");
  }

  return (
    <main className="home-shell">
      <div aria-hidden="true" className="paper-grain" />
      <header className="site-header">
        <a aria-label="Skribbly home" className="brand" href="/">
          <span className="brand__mark">
            <svg viewBox="0 0 44 44" fill="none">
              <path d="M8 27C8 15 17 7 27 10C35 12 39 21 34 29C29 37 18 38 12 31C8 27 11 20 17 19C23 18 27 23 24 28" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
              <path d="M28 8L35 7M34 7L35 14" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
            </svg>
          </span>
          <span className="brand__word">skribbly<span>.</span></span>
        </a>
        <div className="header-tagline">A little room for big doodles</div>
        <ConnectionStatus />
      </header>

      <section className="home-hero">
        <motion.div
          className="hero-copy"
          transition={{ duration: 0.55, ease: "easeOut" }}
          {...(reduceMotion ? {} : {
            initial: { opacity: 0, y: 14 },
            animate: { opacity: 1, y: 0 },
          })}
        >
          <div className="eyebrow"><span className="eyebrow__star">✳</span> THE DOODLE CLUB IS OPEN</div>
          <h1>Make a mess.<br /><span>Guess the rest.</span></h1>
          <p className="hero-copy__body">
            Big ideas, questionable drawings, and the joy of finally guessing what that
            potato-shaped thing was supposed to be.
          </p>
          <div className="hero-copy__scribble">
            <span className="scribble-line" />
            <span>Good drawings are optional. Good guesses aren’t.</span>
          </div>
        </motion.div>
        <DoodleIllustration />
      </section>

      <section className="setup-section" aria-labelledby="setup-heading">
        <Card className="setup-card">
          <div className="setup-card__top">
            <div>
              <div className="section-kicker">FIRST THINGS FIRST</div>
              <h2 id="setup-heading">Who’s doodling today?</h2>
              <p>Pick your little corner of the doodle universe.</p>
            </div>
            <div aria-hidden="true" className="setup-card__sticker">
              <img src="/assets/illustrations/skribbly-mascot.jpg" alt="" />
            </div>
          </div>

          <div className="setup-grid">
            <div className="profile-fields">
              <Input
                autoComplete="nickname"
                label="Your nickname"
                maxLength={18}
                onChange={(event) => updateNickname(event.target.value)}
                placeholder="What should we call you?"
                value={nickname}
              />
              <div className="field">
                <label className="field__label" htmlFor="language-select">Preferred language</label>
                <div className="select-wrap">
                  <select
                    className="text-input select-input"
                    id="language-select"
                    onChange={(event) => setLanguage(event.target.value as GameLanguage)}
                    value={language}
                  >
                    {LANGUAGES.map((item) => (
                      <option key={item.value} value={item.value}>{item.label}</option>
                    ))}
                  </select>
                  <span aria-hidden="true" className="select-caret">⌄</span>
                </div>
                <p className="field__hint">You can change this later.</p>
              </div>
              {appError ? <p className="inline-error" role="alert">{appError}</p> : null}
              {roomError ? <p className="inline-error" role="alert">{roomError}</p> : null}
              {roomNotice ? <p className="room-home-notice" role="status">{roomNotice}</p> : null}
              <div className="save-note"><span>✓</span> Your details are saved on this device.</div>
            </div>

            <div className="avatar-field">
              <div className="field__label">Choose your avatar</div>
              <AvatarSelector onSelect={selectAvatar} selectedAvatarId={avatarId} />
              <div className="avatar-preview">
                <span className="avatar-preview__face">{selectedAvatar?.emoji ?? "😎"}</span>
                <span>That’s you. Looking good!</span>
              </div>
            </div>
          </div>

          {initialRoomCode ? (
            <div className="invite-banner">
              <span aria-hidden="true">✉</span>
              <span>You've been invited to room <strong>{initialRoomCode}</strong>. Choose your nickname, then join the crew.</span>
            </div>
          ) : null}
          <div className="home-room-actions">
            <Button
              className="create-room-button"
              disabled={submitting || connectionStatus !== "connected"}
              onClick={() => void handleCreateRoom()}
            >
              {submitting ? "Making your room..." : "＋ Create a room"}
            </Button>
            <Button
              onClick={() => setJoinOpen(true)}
              variant="secondary"
            >
              Join with a code
            </Button>
          </div>
          <p className="room-action-caption">Private rooms, shared with your people. No account needed.</p>
        </Card>
      </section>

      <footer className="home-footer">
        <span>Made for friends, doodlers, and brave guessers.</span>
        <span className="footer-doodle">✳ &nbsp; scribble responsibly &nbsp; ✳</span>
      </footer>

      <JoinRoomModal
        initialRoomCode={initialRoomCode}
        onClose={handleJoinClose}
        onJoined={(roomCode) => navigate("/room/" + roomCode)}
        open={joinOpen}
        profile={profile}
      />
    </main>
  );
}
