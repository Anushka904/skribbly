interface HostControlsProps {
  isHost: boolean;
}

export function HostControls({ isHost }: HostControlsProps) {
  return (
    <div className="host-controls">
      <span className="host-controls__icon" aria-hidden="true">{isHost ? "★" : "☼"}</span>
      <div>
        <strong>{isHost ? "You're the room host" : "Waiting for the host"}</strong>
        <p>
          {isHost
            ? "Your room, your rules. Tune the game while everyone joins."
            : "The host can adjust the game settings for everyone."}
        </p>
      </div>
    </div>
  );
}
