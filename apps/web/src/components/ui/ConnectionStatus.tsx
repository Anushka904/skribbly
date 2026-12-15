import { useAppStore } from "@/stores/appStore";

const STATUS_LABELS = {
  idle: "Starting connection",
  connecting: "Connecting to game server",
  connected: "Connected to game server",
  reconnecting: "Reconnecting",
  disconnected: "Disconnected",
  error: "Connection issue",
} as const;

export function ConnectionStatus() {
  const status = useAppStore((state) => state.connection.status);
  const latencyMs = useAppStore((state) => state.connection.latencyMs);
  const error = useAppStore((state) => state.connection.error);

  return (
    <div
      aria-live="polite"
      className={"connection-status connection-status--" + status}
      title={error ?? STATUS_LABELS[status]}
    >
      <span aria-hidden="true" className="connection-status__dot" />
      <span>{STATUS_LABELS[status]}</span>
      {status === "connected" && latencyMs !== null ? (
        <span className="connection-status__latency">{latencyMs} ms</span>
      ) : null}
    </div>
  );
}
