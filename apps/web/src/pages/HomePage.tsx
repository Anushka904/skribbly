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
      <svg className="hero-art__svg" viewBox="0 0 520 410" fill="none">
        <path d="M68 286C112 244 155 252 190 276C224 300 260 298 292 264C325 229 363 222 407 247" stroke="#34332F" strokeWidth="5" strokeLinecap="round" />
        <path d="M116 177C136 143 170 129 201 145C231 160 238 194 218 220C198 246 160 249 135 228C112 209 103 194 116 177Z" fill="#F4D36B" stroke="#34332F" strokeWidth="5" />
        <path d="M145 188L151 188M184 188L190 188M158 207C168 216 178 216 188 207" stroke="#34332F" strokeWidth="5" strokeLinecap="round" />
        <path d="M280 120C306 87 354 88 380 119C406 150 395 194 361 212C327 230 284 215 270 181C261 159 266 139 280 120Z" fill="#79C4E5" stroke="#34332F" strokeWidth="5" />
        <path d="M310 155C319 150 327 150 335 155M357 155C365 150 373 150 381 155M331 180C343 190 357 190 369 180" stroke="#34332F" strokeWidth="5" strokeLinecap="round" />
        <path d="M230 270L246 238L262 270M247 254L274 255" stroke="#34332F" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M432 96L441 116L463 119L447 134L451 156L432 145L413 156L417 134L401 119L423 116L432 96Z" fill="#F18473" stroke="#34332F" strokeWidth="4" strokeLinejoin="round" />
        <path d="M91 88C105 73 121 74 133 88M86 109C101 98 117 101 126 114" stroke="#34332F" strokeWidth="4" strokeLinecap="round" />
        <path d="M386 304C400 292 414 294 424 306C435 319 429 338 414 344C399 350 380 340 378 324C376 316 379 310 386 304Z" fill="#9ACDAF" stroke="#34332F" strokeWidth="4" />
        <path d="M398 318L405 318M416 318L423 318M404 331C409 335 415 335 420 331" stroke="#34332F" strokeWidth="3" strokeLinecap="round" />
        <path d="M63 335L72 352L91 355L77 368L80 387L63 377L46 387L49 368L35 355L54 352L63 335Z" fill="#F4D36B" stroke="#34332F" strokeWidth="3" strokeLinejoin="round" />
        <path d="M290 51C297 42 311 42 318 51C325 60 321 73 310 77C299 81 286 74 286 62C286 58 287 54 290 51Z" stroke="#34332F" strokeWidth="4" />
        <path d="M310 50L310 17M291 32L276 20M329 32L345 19" stroke="#34332F" strokeWidth="4" strokeLinecap="round" />
      </svg>
      <div className="hero-art__note hero-art__note--one">draw something!</div>
      <div className="hero-art__note hero-art__note--two">✳</div>
      <div className="hero-art__note hero-art__note--three">✎</div>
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
    if (submitting) return;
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
            <div aria-hidden="true" className="setup-card__sticker">☺</div>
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
