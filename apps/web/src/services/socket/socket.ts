import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@skribbly/contracts";
import { useAppStore } from "@/stores/appStore";

type SkribblySocket = Socket<ServerToClientEvents, ClientToServerEvents>;
let socket: SkribblySocket | null = null;

function getServerUrl(): string {
  return import.meta.env.VITE_SERVER_URL || "http://localhost:3001";
}

export function connectSocket(): SkribblySocket {
  if (socket) {
    if (!socket.connected && !socket.active) socket.connect();
    return socket;
  }

  const store = useAppStore.getState();
  store.setConnectionStatus("connecting");
  store.setConnectionError(null);

  const instance = io<ServerToClientEvents, ClientToServerEvents>(getServerUrl(), {
    autoConnect: false,
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 500,
    reconnectionDelayMax: 5_000,
    timeout: 10_000,
    transports: ["websocket", "polling"],
  });

  const handleConnect = () => {
    const connectedAt = Date.now();
    const currentStore = useAppStore.getState();
    currentStore.setConnectionStatus("connected");
    currentStore.setConnectionError(null);
    currentStore.setLastConnectedAt(connectedAt);

    instance.emit("ping", {
      clientSentAt: connectedAt,
      nonce: globalThis.crypto.randomUUID(),
    });
  };

  const handleDisconnect = (reason: string) => {
    useAppStore.getState().setConnectionStatus(
      reason === "io client disconnect" ? "disconnected" : "reconnecting",
    );
  };

  const handleConnectError = (error: Error) => {
    const currentStore = useAppStore.getState();
    currentStore.setConnectionStatus("error");
    currentStore.setConnectionError(error.message);
  };

  const handlePong = (payload: { clientSentAt: number; nonce: string; serverTime: number }) => {
    const currentStore = useAppStore.getState();
    currentStore.setConnectionLatency(Math.max(0, Date.now() - payload.clientSentAt));
    currentStore.setConnectionError(null);
  };

  const handleServerError = (payload: { code: string; message: string }) => {
    useAppStore.getState().setConnectionError(payload.message);
  };

  const handleReconnectAttempt = () => {
    useAppStore.getState().setConnectionStatus("reconnecting");
  };

  const handleReconnectFailed = () => {
    useAppStore.getState().setConnectionStatus("disconnected");
  };

  instance.on("connect", handleConnect);
  instance.on("disconnect", handleDisconnect);
  instance.on("connect_error", handleConnectError);
  instance.on("pong", handlePong);
  instance.on("server:error", handleServerError);
  instance.io.on("reconnect_attempt", handleReconnectAttempt);
  instance.io.on("reconnect_failed", handleReconnectFailed);

  socket = instance;
  instance.connect();
  return instance;
}

export function disconnectSocket(): void {
  if (!socket) return;

  socket.off("connect");
  socket.off("disconnect");
  socket.off("connect_error");
  socket.off("pong");
  socket.off("server:error");
  socket.io.off("reconnect_attempt");
  socket.io.off("reconnect_failed");
  socket.disconnect();
  socket = null;
  useAppStore.getState().setConnectionStatus("disconnected");
}

export function getSocket(): SkribblySocket | null {
  return socket;
}
