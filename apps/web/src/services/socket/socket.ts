import { io, type Socket } from "socket.io-client";
import type {
  ClientToServerEvents,
  ChooseGameWordRequest,
  CreateRoomRequest,
  GameActionResult,
  GameChatActionResult,
  GameChatHistoryRequest,
  GameChatSendRequest,
  GameResetActionResult,
  GameResetMode,
  GameResetRequest,
  ErrorPayload,
  GuestProfile,
  JoinRoomRequest,
  KickPlayerRequest,
  ReadyRequest,
  RoomActionResult,
  RoomSettingsPatch,
  RequestGameState,
  ServerToClientEvents,
  UpdateRoomSettingsRequest,
} from "@skribbly/contracts";
import { useAppStore } from "@/stores/appStore";
import { useRoomStore } from "@/stores/roomStore";
import { useGameStore } from "@/stores/gameStore";
import { navigate } from "@/services/router";
import { resolveSocketServerUrl } from "./resolveSocketServerUrl";
import { createRestartReconnectScheduler } from "./restartReconnect";

type SkribblySocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const ROOM_SESSION_KEY = "skribbly-room-session";
const ROOM_PLAYER_KEY = "skribbly-room-player";
let socket: SkribblySocket | null = null;
let chatHistoryLoadedForGame: string | null = null;
const restartReconnectScheduler = createRestartReconnectScheduler();
const USE_VERCEL_SAME_ORIGIN = import.meta.env.VITE_SERVER_URL?.trim() === "same-origin";

function getServerUrl(): string {
  if (USE_VERCEL_SAME_ORIGIN) return window.location.origin;
  return resolveSocketServerUrl(
    import.meta.env.VITE_SERVER_URL,
    window.location.hostname,
    window.location.origin,
  );
}

function getSocketPath(): string {
  return USE_VERCEL_SAME_ORIGIN ? "/api/socket-io/socket.io" : "/socket.io";
}

function getHealthPath(): string {
  return USE_VERCEL_SAME_ORIGIN ? "/api/health" : "/health";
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

function createPingNonce(): string {
  const bytes = new Uint8Array(16);
  const cryptoApi = globalThis.crypto;
  if (cryptoApi?.getRandomValues) {
    cryptoApi.getRandomValues(bytes);
    return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  }
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
}

async function describeConnectionFailure(error: Error): Promise<string> {
  const serverOrigin = new URL(getServerUrl()).origin;
  const healthUrl = new URL(getHealthPath(), serverOrigin).toString();

  try {
    const response = await fetch(healthUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(3_500),
    });
    if (!response.ok) {
      return `The backend at ${serverOrigin} returned HTTP ${response.status} from /health. Socket.IO reported: ${error.message}.`;
    }

    const health = await response.json() as { status?: unknown; service?: unknown };
    if (health.status !== "ok" || health.service !== "skribbly-server") {
      return `The endpoint at ${serverOrigin} responded, but it is not a healthy Skribbly backend. Check the backend process and PORT setting.`;
    }

    return `The backend health check succeeded at ${serverOrigin}, but the Socket.IO handshake failed (${error.message}). Check the /socket.io/ endpoint, allowed origin and any proxy/firewall rules.`;
  } catch (probeError) {
    const detail = probeError instanceof Error ? probeError.message : "network request failed";
    return `Cannot verify the backend at ${serverOrigin}/health (network or CORS failure: ${detail}). Start both applications with "pnpm dev", or start the backend with "pnpm dev:server". Socket.IO reported: ${error.message}.`;
  }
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
    path: getSocketPath(),
    // Vercel Functions support Socket.IO on WebSocket transport only. Local
    // development keeps the polling-first upgrade path for LAN compatibility.
    transports: USE_VERCEL_SAME_ORIGIN ? ["websocket"] : ["polling", "websocket"],
    tryAllTransports: !USE_VERCEL_SAME_ORIGIN,
  }) as SkribblySocket;

  const handleConnect = () => {
    restartReconnectScheduler.cancel();
    const connectedAt = Date.now();
    const currentStore = useAppStore.getState();
    currentStore.setConnectionStatus("connected");
    currentStore.setConnectionError(null);
    currentStore.setLastConnectedAt(connectedAt);
    instance.emit("ping", {
      clientSentAt: connectedAt,
      nonce: createPingNonce(),
    });

    if (getRoomSessionToken()) useRoomStore.getState().setRestoring(true);
  };

  const handleDisconnect = (reason: string) => {
    chatHistoryLoadedForGame = null;
    useAppStore.getState().setConnectionStatus(
      reason === "io client disconnect" ? "disconnected" : "reconnecting",
    );
  };

  let connectionDiagnostic: Promise<string> | null = null;
  const handleConnectError = (error: Error) => {
    const currentStore = useAppStore.getState();
    currentStore.setConnectionStatus("error");
    currentStore.setConnectionError("Socket.IO connection failed: " + error.message + ". Checking the backend...");
    console.warn("[socket] Connection attempt failed", {
      serverOrigin: new URL(getServerUrl()).origin,
      errorName: error.name,
      errorMessage: error.message,
    });
    connectionDiagnostic ??= describeConnectionFailure(error);
    void connectionDiagnostic.then((diagnostic) => {
      // A probe from an older attempt must not overwrite a newer successful connection.
      if (socket !== instance || instance.connected) return;
      useAppStore.getState().setConnectionError(diagnostic);
    }).finally(() => {
      connectionDiagnostic = null;
    });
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
  instance.on("server:restarting", (payload) => {
    useAppStore.getState().setConnectionStatus("reconnecting");
    useAppStore.getState().setConnectionError("Skribbly is restarting for an update. Reconnecting automatically...");
    // Remove the old match view while the process is being replaced. The saved
    // token is kept until the new process confirms that its in-memory session expired.
    useGameStore.getState().clearGame();
    restartReconnectScheduler.schedule(
      payload.retryAfterMs,
      () => socket === instance && !instance.connected,
      () => instance.connect(),
    );
  });
  instance.on("room:snapshot", (snapshot) => {
    useRoomStore.getState().setSnapshot(snapshot);
  });
  instance.on("room:error", (payload) => {
    useRoomStore.getState().setError(payload.message);
    if (payload.code === "KICKED") {
      clearRoomSession();
      useRoomStore.getState().clearRoom();
      useGameStore.getState().clearGame();
      useRoomStore.getState().setNotice(payload.message);
    }
  });
  instance.on("room:closed", (payload) => {
    clearRoomSession();
    useRoomStore.getState().clearRoom();
    useGameStore.getState().clearGame();
    useRoomStore.getState().setNotice(payload.reason);
  });
  instance.on("room:session:expired", (payload) => {
    clearRoomSession();
    useRoomStore.getState().clearRoom();
    useGameStore.getState().clearGame();
    useRoomStore.getState().setNotice(payload.reason);
    navigate("/");
  });
  instance.on("room:player:joined", (payload) => {
    useRoomStore.getState().setNotice(payload.nickname + " joined the room.");
  });
  instance.on("room:player:left", (payload) => {
    useRoomStore.getState().setNotice(payload.nickname + " left the room.");
  });
  instance.on("game:lobby", (payload) => {
    const currentGameId = useGameStore.getState().snapshot?.gameId;
    if (payload.gameId !== null && currentGameId !== payload.gameId) return;
    useGameStore.getState().clearGame();
    useRoomStore.getState().setNotice("You're back in the lobby. Ready up when your crew is set.");
    navigate("/room/" + payload.roomCode);
  });
  instance.on("game:snapshot", (snapshot) => {
    useGameStore.getState().setSnapshot(snapshot);
    if (chatHistoryLoadedForGame !== snapshot.gameId && snapshot.phase !== "GAME_OVER") {
      chatHistoryLoadedForGame = snapshot.gameId;
      void instance.timeout(8_000).emitWithAck("game:chat:history:request", { gameId: snapshot.gameId })
        .catch(() => {
          chatHistoryLoadedForGame = null;
        });
    }
  });
  instance.on("game:round:started", (snapshot) => {
    useGameStore.getState().setSnapshot(snapshot);
    useGameStore.getState().setNotice("A new turn is ready. Get those drawing guesses ready!");
  });
  instance.on("game:round:ended", (snapshot) => {
    useGameStore.getState().setSnapshot(snapshot);
    useGameStore.getState().setNotice("The turn has ended. Get ready for the next drawer.");
  });
  instance.on("game:finished", (snapshot) => {
    useGameStore.getState().setSnapshot(snapshot);
    useGameStore.getState().setNotice("All rounds are complete. Thanks for playing!");
  });
  instance.on("game:word:options", (payload) => {
    useGameStore.getState().setWordOptions(payload);
  });
  instance.on("game:word:private", (payload) => {
    useGameStore.getState().setPrivateWord(payload);
  });
  instance.on("game:timer:update", (payload) => {
    useGameStore.getState().setServerTime(payload.serverTime);
  });
  instance.on("game:error", (payload) => {
    useGameStore.getState().setError(payload.message);
  });
  instance.on("game:chat:message", (message) => {
    useGameStore.getState().setChatMessage(message);
  });
  instance.on("game:chat:history", (payload) => {
    useGameStore.getState().setChatHistory(payload.gameId, payload.messages);
  });
  instance.on("game:guess:close", (payload) => {
    useGameStore.getState().setGuessFeedback(payload);
  });
  instance.on("game:guess:correct", (payload) => {
    const selfPlayerId = useRoomStore.getState().selfPlayerId;
    if (payload.playerId === selfPlayerId) {
      useGameStore.getState().setNotice("You guessed correctly! +" + payload.points + " points");
    } else if (payload.drawerPlayerId === selfPlayerId) {
      useGameStore.getState().setNotice(payload.nickname + " guessed correctly. +" + payload.drawerPoints + " drawer bonus!");
    } else {
      useGameStore.getState().setNotice(payload.nickname + " guessed correctly!");
    }
  });
  instance.on("game:leaderboard:update", (payload) => {
    useGameStore.getState().setLeaderboard(payload.gameId, payload.entries);
  });
  instance.on("game:round:summary", (payload) => {
    useGameStore.getState().setRoundSummary(payload);
  });
  instance.on("game:hint:revealed", (payload) => {
    const current = useGameStore.getState().snapshot;
    if (
      current?.gameId === payload.gameId
      && current.stateVersion === payload.stateVersion
      && current.phase === "DRAWING"
    ) {
      useGameStore.getState().setSnapshot({ ...current, maskedWord: payload.maskedWord });
    }
  });

  instance.io.on("reconnect_attempt", handleReconnectAttempt);
  instance.io.on("reconnect_failed", handleReconnectFailed);

  socket = instance;
  instance.connect();
  return instance;
}

export function disconnectSocket(): void {
  restartReconnectScheduler.cancel();
  if (!socket) return;

  socket.off("connect");
  socket.off("disconnect");
  socket.off("connect_error");
  socket.off("pong");
  socket.off("server:error");
  socket.off("server:restarting");
  socket.off("room:snapshot");
  socket.off("room:error");
  socket.off("room:closed");
  socket.off("room:session:expired");
  socket.off("room:player:joined");
  socket.off("room:player:left");
  socket.off("game:snapshot");
  socket.off("game:round:started");
  socket.off("game:round:ended");
  socket.off("game:finished");
  socket.off("game:word:options");
  socket.off("game:word:private");
  socket.off("game:timer:update");
  socket.off("game:error");
  socket.off("game:chat:message");
  socket.off("game:chat:history");
  socket.off("game:guess:close");
  socket.off("game:guess:correct");
  socket.off("game:leaderboard:update");
  socket.off("game:round:summary");
  socket.off("game:hint:revealed");
  socket.io.off("reconnect_attempt");
  socket.io.off("reconnect_failed");
  socket.disconnect();
  socket = null;
  chatHistoryLoadedForGame = null;
  useAppStore.getState().setConnectionStatus("disconnected");
}

export function getSocket(): SkribblySocket | null {
  return socket;
}

/** Force a fresh connection attempt, cancelling any stale auto-reconnect cycle. */
export function reconnectSocket(): void {
  restartReconnectScheduler.cancel();
  if (!socket) {
    connectSocket();
    return;
  }
  if (socket.connected) return;

  const current = socket;
  // Stop an outstanding Manager retry before starting a new handshake on the
  // same singleton. This preserves listeners and the latest session token.
  current.disconnect();
  const store = useAppStore.getState();
  store.setConnectionStatus("connecting");
  store.setConnectionError(null);
  store.setConnectionLatency(null);
  current.connect();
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
    useGameStore.getState().clearGame();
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


async function handleGameAction(action: () => Promise<GameActionResult>): Promise<GameActionResult> {
  useGameStore.getState().setSubmitting(true);
  useGameStore.getState().setError(null);

  try {
    const result = await action();
    if (!result.ok) {
      useGameStore.getState().setError(result.error.message);
    } else {
      useGameStore.getState().setSnapshot(result.snapshot);
    }
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : "The game request failed.";
    useGameStore.getState().setError(message);
    return { ok: false, error: { code: "INTERNAL_ERROR", message } };
  } finally {
    useGameStore.getState().setSubmitting(false);
  }
}

export function startGame(): Promise<GameActionResult> {
  return handleGameAction(() =>
    requireConnectedSocket().timeout(8_000).emitWithAck("game:start"),
  );
}

export async function resetGame(gameId: string, mode: GameResetMode): Promise<GameResetActionResult> {
  const payload: GameResetRequest = { gameId, mode };
  useGameStore.getState().setSubmitting(true);
  useGameStore.getState().setError(null);
  try {
    const result = await requireConnectedSocket().timeout(8_000).emitWithAck("game:reset", payload);
    if (!result.ok) {
      useGameStore.getState().setError(result.error.message);
      return result;
    }
    useRoomStore.getState().setSnapshot(result.room);
    if (result.mode === "lobby") {
      useGameStore.getState().clearGame();
    } else if (result.snapshot) {
      useGameStore.getState().setSnapshot(result.snapshot);
    }
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : "The game could not be reset.";
    useGameStore.getState().setError(message);
    return { ok: false, error: { code: "INTERNAL_ERROR", message } };
  } finally {
    useGameStore.getState().setSubmitting(false);
  }
}

export function chooseGameWord(
  gameId: string,
  word: string,
  expectedStateVersion: number,
): Promise<GameActionResult> {
  const payload: ChooseGameWordRequest = { gameId, word, expectedStateVersion };
  return handleGameAction(() =>
    requireConnectedSocket().timeout(8_000).emitWithAck("game:word:choose", payload),
  );
}

export function requestGameState(gameId: string): Promise<GameActionResult> {
  const payload: RequestGameState = { gameId };
  return handleGameAction(() =>
    requireConnectedSocket().timeout(8_000).emitWithAck("game:state:request", payload),
  );
}

export function sendGameChat(
  gameId: string,
  stateVersion: number,
  message: string,
): Promise<GameChatActionResult> {
  const payload: GameChatSendRequest = { gameId, stateVersion, message };
  return requireConnectedSocket().timeout(8_000).emitWithAck("game:chat:send", payload);
}

export function requestGameChatHistory(gameId: string): Promise<GameChatActionResult> {
  const payload: GameChatHistoryRequest = { gameId };
  return requireConnectedSocket().timeout(8_000).emitWithAck("game:chat:history:request", payload);
}
