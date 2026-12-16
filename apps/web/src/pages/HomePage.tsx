import { useState } from "react";
import type { GuestProfile } from "@skribbly/contracts";
import { Button } from "@/components/ui/Button";
import { Brand } from "@/components/ui/Brand";
import { Sparkle, SleepyStar } from "@/components/doodles/Doodles";
import { ConnectionStatus } from "@/components/ui/ConnectionStatus";
import { Input } from "@/components/ui/Input";
import { PlayerAvatar } from "@/components/ui/PlayerAvatar";
import { World } from "@/components/ui/World";
import { AvatarSelector } from "@/features/home/AvatarSelector";
import { JoinRoomModal } from "@/features/rooms/components/JoinRoomModal";
import { navigate } from "@/services/router";
import { createRoom, reconnectSocket } from "@/services/socket/socket";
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

export default function HomePage({ initialRoomCode = "" }: HomePageProps) {
  const nickname = useAppStore((state) => state.profile.nickname);
  const avatarId = useAppStore((state) => state.profile.avatarId);
  const language = useAppStore((state) => state.profile.language);
  const appError = useAppStore((state) => state.appError);
  const connectionStatus = useAppStore((state) => state.connection.status);
  const connectionError = useAppStore((state) => state.connection.error);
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
    <main className="home-shell page-shell">
      <World />
      <header className="top-bar">
        <Brand />
        <ConnectionStatus />
      </header>

      <section className="shop" aria-labelledby="home-heading">
        <SleepyStar className="shop__deco shop__deco--star" />
        <Sparkle className="shop__deco shop__deco--spark" />
        <div className="shop__tag" aria-hidden="true"><span>private rooms</span></div>
        <div className="shop__awning" aria-hidden="true">
          {Array.from({ length: 10 }, (_, index) => <i key={index} className={index % 2 === 0 ? "is-lime" : "is-white"} />)}
        </div>
        <div className="shop__body">
          <h1 className="shop__sign" id="home-heading">Make a mess.<br />Guess the rest.</h1>
          <p className="shop__lede">
            Draw it, guess it, laugh about it. Start a private room and send the code to your people.
          </p>

          {initialRoomCode ? (
            <div className="invite-banner">
              <span aria-hidden="true">✉</span>
              <span>You've been invited to room <strong>{initialRoomCode}</strong>. Choose your nickname, then join the crew.</span>
            </div>
          ) : null}

          <div className="shop__grid">
            <div className="shop__tile shop__tile--preview">
              <span className="speech-bubble" aria-hidden="true">Hi!</span>
              <PlayerAvatar avatarId={selectedAvatar?.id ?? "sunny"} size={132} className="avatar-preview__face" />
              <span className="avatar-preview__name" data-testid="avatar-preview-name">{nickname.trim() || "you"}</span>
              <span className="hand-note avatar-preview__note">good drawings optional</span>
            </div>

            <div className="shop__tile shop__tile--profile profile-fields">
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
              </div>
            </div>

            <div className="shop__tile shop__tile--avatars avatar-field">
              <div className="field__label">Choose your avatar</div>
              <AvatarSelector onSelect={selectAvatar} selectedAvatarId={avatarId} />
            </div>

            <div className="shop__tile shop__tile--actions">
              {connectionStatus !== "connected" ? (
                <div
                  className="connection-warning"
                  role={connectionStatus === "error" || connectionStatus === "disconnected" ? "alert" : "status"}
                >
                  <div className="connection-warning__copy">
                    <strong>
                      {connectionStatus === "connecting" || connectionStatus === "reconnecting"
                        ? "Connecting to the game server..."
                        : "The game server is not connected."}
                    </strong>
                    <p>
                      {connectionError
                        ?? "Room creation and joining will be available as soon as the server connection is restored."}
                    </p>
                  </div>
                  <Button onClick={reconnectSocket} variant="secondary">
                    Retry connection
                  </Button>
                </div>
              ) : null}
              {appError ? <p className="inline-error" role="alert">{appError}</p> : null}
              {roomError ? <p className="inline-error" role="alert">{roomError}</p> : null}
              {roomNotice ? <p className="room-home-notice" role="status">{roomNotice}</p> : null}
              <div className="home-room-actions">
                <Button
                  className="create-room-button"
                  disabled={submitting || connectionStatus !== "connected"}
                  onClick={() => void handleCreateRoom()}
                >
                  {submitting ? "Making your room..." : "＋ Create a room"}
                </Button>
                <Button onClick={() => setJoinOpen(true)} variant="secondary">
                  Join with a code
                </Button>
              </div>
              <p className="room-action-caption">
                No account needed. Your nickname and avatar are saved on this device.
              </p>
            </div>
          </div>
        </div>
      </section>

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
