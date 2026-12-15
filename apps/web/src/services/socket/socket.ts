import { io, type Socket } from "socket.io-client";
import type {
  ClientToServerEvents,
  CreateRoomRequest,
  ErrorPayload,
  GuestProfile,
  JoinRoomRequest,
  KickPlayerRequest,
  ReadyRequest,
  RoomActionResult,
  RoomSettingsPatch,
  ServerToClientEvents,
  UpdateRoomSettingsRequest,
} from "@skribbly/contracts";
import { useAppStore } from "@/stores/appStore";
import { useRoomStore } from "@/stores/roomStore";

type SkribblySocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const ROOM_SESSION_KEY = "skribbly-room-session";
const ROOM_PLAYER_KEY = "skribbly-room-player";
let socket: SkribblySocket | null = null;

function getServerUrl(): string {
  return import.meta.env.VITE_SERVER_URL || "http://localhost:3001";
}

export function getRoomSessionToken(): string | null {
  return window.localStorage.getItem(ROOM_SESSION_KEY);
}

export function getRoomPlayerId(): string | null {
  return window.localStorage.getItem(ROOM_PLAYER_KEY);
}

function saveRoomSession(token: string, playerId?: string): void {
  window.localStorage.setItem(ROOM_SESSION_KEY, token);
  if (playerId) {
    window.localStorage.setItem(ROOM_PLAYER_KEY, playerId);
    useRoomStore.getState().setSelfPlayerId(playerId);
  }
}

function clearRoomSession(): void {
  window.localStorage.removeItem(ROOM_SESSION_KEY);
  window.localStorage.removeItem(ROOM_PLAYER_KEY);
}

export function connectSocket(): SkribblySocket {
  if (socket) {
    if (!socket.connected && !socket.active) socket.connect();
    return socket;
  }

  const token = getRoomSessionToken();
  useRoomStore.getState().setSelfPlayerId(getRoomPlayerId());
  useRoomStore.getState().setRestoring(Boolean(token));
  const store = useAppStore.getState();
  store.setConnectionStatus("connecting");
  store.setConnectionError(null);

  const instance = io(getServerUrl(), {
    autoConnect: false,
    auth: (callback) => callback({
      sessionToken: getRoomSessionToken() ?? undefined,
    }),
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 500,
    reconnectionDelayMax: 5_000,
    timeout: 10_000,
    transports: ["websocket", "polling"],
  }) as SkribblySocket;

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

    if (getRoomSessionToken()) useRoomStore.getState().setRestoring(true);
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
    if (!getRoomSessionToken()) useRoomStore.getState().setRestoring(false);
  };

  const handlePong = (payload: { clientSentAt: number }) => {
    const currentStore = useAppStore.getState();
    currentStore.setConnectionLatency(Math.max(0, Date.now() - payload.clientSentAt));
    currentStore.setConnectionError(null);
  };

  const handleServerError = (payload: ErrorPayload) => {
    useAppStore.getState().setConnectionError(payload.message);
  };

  const handleReconnectAttempt = () => {
    useAppStore.getState().setConnectionStatus("reconnecting");
  };

  const handleReconnectFailed = () => {
    useAppStore.getState().setConnectionStatus("disconnected");
    useRoomStore.getState().setRestoring(false);
  };

  instance.on("connect", handleConnect);
  instance.on("disconnect", handleDisconnect);
  instance.on("connect_error", handleConnectError);
  instance.on("pong", handlePong);
  instance.on("server:error", handleServerError);
  instance.on("room:snapshot", (snapshot) => {
    useRoomStore.getState().setSnapshot(snapshot);
  });
  instance.on("room:error", (payload) => {
    useRoomStore.getState().setError(payload.message);
    if (payload.code === "KICKED") {
      clearRoomSession();
      useRoomStore.getState().clearRoom();
      useRoomStore.getState().setNotice(payload.message);
    }
  });
  instance.on("room:closed", (payload) => {
    clearRoomSession();
    useRoomStore.getState().clearRoom();
    useRoomStore.getState().setNotice(payload.reason);
  });
  instance.on("room:session:expired", (payload) => {
    clearRoomSession();
    useRoomStore.getState().clearRoom();
    useRoomStore.getState().setNotice(payload.reason);
  });
  instance.on("room:player:joined", (payload) => {
    useRoomStore.getState().setNotice(payload.nickname + " joined the room.");
  });
  instance.on("room:player:left", (payload) => {
    useRoomStore.getState().setNotice(payload.nickname + " left the room.");
  });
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
  socket.off("room:snapshot");
  socket.off("room:error");
  socket.off("room:closed");
  socket.off("room:session:expired");
  socket.off("room:player:joined");
  socket.off("room:player:left");
  socket.io.off("reconnect_attempt");
  socket.io.off("reconnect_failed");
  socket.disconnect();
  socket = null;
  useAppStore.getState().setConnectionStatus("disconnected");
}

export function getSocket(): SkribblySocket | null {
  return socket;
}

function requireConnectedSocket(): SkribblySocket {
  if (!socket?.connected) {
    throw new Error("The game server is disconnected. Reconnect before trying again.");
  }
  return socket;
}

async function handleAction(action: () => Promise<RoomActionResult>): Promise<RoomActionResult> {
  useRoomStore.getState().setSubmitting(true);
  useRoomStore.getState().setError(null);

  try {
    const result = await action();
    if (!result.ok) {
      useRoomStore.getState().setError(result.error.message);
    } else {
      if (result.sessionToken) saveRoomSession(result.sessionToken, result.playerId);
      if (result.room) useRoomStore.getState().setSnapshot(result.room);
    }
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : "The room request failed.";
    useRoomStore.getState().setError(message);
    return { ok: false, error: { code: "REQUEST_TIMEOUT", message } };
  } finally {
    useRoomStore.getState().setSubmitting(false);
  }
}

export function createRoom(profile: GuestProfile): Promise<RoomActionResult> {
  const payload: CreateRoomRequest = { profile };
  return handleAction(() => requireConnectedSocket().timeout(8_000).emitWithAck("room:create", payload));
}

export function joinRoom(roomCode: string, profile: GuestProfile): Promise<RoomActionResult> {
  const payload: JoinRoomRequest = { roomCode, profile };
  return handleAction(() => requireConnectedSocket().timeout(8_000).emitWithAck("room:join", payload));
}

export async function leaveRoom(): Promise<RoomActionResult> {
  const result = await handleAction(() => requireConnectedSocket().timeout(8_000).emitWithAck("room:leave"));
  if (result.ok) {
    clearRoomSession();
    useRoomStore.getState().clearRoom();
  }
  return result;
}

export function setRoomReady(ready: boolean): Promise<RoomActionResult> {
  const payload: ReadyRequest = { ready };
  return handleAction(() => requireConnectedSocket().timeout(8_000).emitWithAck("room:ready:set", payload));
}

export function updateRoomSettings(settings: RoomSettingsPatch): Promise<RoomActionResult> {
  const payload: UpdateRoomSettingsRequest = { settings };
  return handleAction(() => requireConnectedSocket().timeout(8_000).emitWithAck("room:settings:update", payload));
}

export function kickRoomPlayer(targetPlayerId: string): Promise<RoomActionResult> {
  const payload: KickPlayerRequest = { targetPlayerId };
  return handleAction(() => requireConnectedSocket().timeout(8_000).emitWithAck("room:player:kick", payload));
}
