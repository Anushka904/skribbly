import { z } from "zod";

export const pingRequestSchema = z.object({
  clientSentAt: z.number().int().nonnegative(),
  nonce: z.string().min(1).max(64),
}).strict();

export const pongResponseSchema = z.object({
  clientSentAt: z.number().int().nonnegative(),
  nonce: z.string().min(1).max(64),
  serverTime: z.number().int().nonnegative(),
}).strict();

export const errorPayloadSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
}).strict();

export type PingRequest = z.infer<typeof pingRequestSchema>;
export type PongResponse = z.infer<typeof pongResponseSchema>;
export type ErrorPayload = z.infer<typeof errorPayloadSchema>;

export interface ApiError {
  code: string;
  message: string;
}

export interface ApiResponse<TData> {
  data: TData;
  error: null;
}

export interface ApiErrorResponse {
  data: null;
  error: ApiError;
}

export const gameLanguageSchema = z.enum(["en", "hi", "fr", "es"]);
export const gameModeSchema = z.enum(["normal", "hidden", "combination"]);
export type GameLanguage = z.infer<typeof gameLanguageSchema>;
export type GameMode = z.infer<typeof gameModeSchema>;

export const guestProfileSchema = z.object({
  nickname: z.string().trim().min(1).max(18),
  avatarId: z.string().trim().min(1).max(32),
  language: gameLanguageSchema,
}).strict();

export type GuestProfile = z.infer<typeof guestProfileSchema>;

const roomSettingsFieldsSchema = z.object({
  maximumPlayers: z.number().int().min(2).max(12),
  rounds: z.number().int().min(2).max(10),
  drawingTime: z.number().int().min(30).max(180),
  language: gameLanguageSchema,
  wordChoices: z.number().int().min(2).max(4),
  hints: z.number().int().min(0).max(5),
  gameMode: gameModeSchema,
  customWords: z.array(z.string().trim().min(1).max(40)).max(50),
  customOnly: z.boolean(),
}).strict();

export const roomSettingsViewSchema = roomSettingsFieldsSchema;

export const roomSettingsSchema = roomSettingsFieldsSchema.superRefine((settings, context) => {
  if (settings.customOnly && settings.customWords.length < settings.wordChoices) {
    context.addIssue({
      code: "custom",
      path: ["customWords"],
      message: "Custom-only mode needs at least as many unique words as the configured word choices.",
    });
  }

  const normalized = settings.customWords.map((word) => word.toLocaleLowerCase());
  if (new Set(normalized).size !== normalized.length) {
    context.addIssue({
      code: "custom",
      path: ["customWords"],
      message: "Custom words must be unique.",
    });
  }
});

export type RoomSettings = z.infer<typeof roomSettingsSchema>;
export const roomSettingsPatchSchema = z.object({
  maximumPlayers: roomSettingsFieldsSchema.shape.maximumPlayers.optional(),
  rounds: roomSettingsFieldsSchema.shape.rounds.optional(),
  drawingTime: roomSettingsFieldsSchema.shape.drawingTime.optional(),
  language: roomSettingsFieldsSchema.shape.language.optional(),
  wordChoices: roomSettingsFieldsSchema.shape.wordChoices.optional(),
  hints: roomSettingsFieldsSchema.shape.hints.optional(),
  gameMode: roomSettingsFieldsSchema.shape.gameMode.optional(),
  customWords: roomSettingsFieldsSchema.shape.customWords.optional(),
  customOnly: roomSettingsFieldsSchema.shape.customOnly.optional(),
}).strict();

export type RoomSettingsPatch = z.infer<typeof roomSettingsPatchSchema>;

export const defaultRoomSettings: RoomSettings = {
  maximumPlayers: 8,
  rounds: 3,
  drawingTime: 80,
  language: "en",
  wordChoices: 3,
  hints: 2,
  gameMode: "normal",
  customWords: [],
  customOnly: false,
};

export const roomPlayerSchema = z.object({
  playerId: z.string().uuid(),
  nickname: z.string(),
  avatarId: z.string(),
  connectionStatus: z.enum(["connected", "disconnected"]),
  ready: z.boolean(),
  joinedAt: z.number().int().nonnegative(),
  isHost: z.boolean(),
}).strict();

export type RoomPlayer = z.infer<typeof roomPlayerSchema>;

export const roomSnapshotSchema = z.object({
  roomId: z.string().uuid(),
  roomCode: z.string().regex(/^[A-HJ-NP-Z2-9]{6}$/),
  createdAt: z.number().int().nonnegative(),
  status: z.literal("waiting"),
  ownerPlayerId: z.string().uuid(),
  settings: roomSettingsViewSchema,
  players: z.array(roomPlayerSchema),
  playerCount: z.number().int().nonnegative(),
}).strict();

export type RoomSnapshot = z.infer<typeof roomSnapshotSchema>;

export const createRoomRequestSchema = z.object({
  profile: guestProfileSchema,
}).strict();

export const joinRoomRequestSchema = z.object({
  roomCode: z.string().trim().min(1).max(12),
  profile: guestProfileSchema,
}).strict();

export const readyRequestSchema = z.object({
  ready: z.boolean(),
}).strict();

export const updateRoomSettingsRequestSchema = z.object({
  settings: roomSettingsPatchSchema,
}).strict();

export const kickPlayerRequestSchema = z.object({
  targetPlayerId: z.string().uuid(),
}).strict();

export type CreateRoomRequest = z.infer<typeof createRoomRequestSchema>;
export type JoinRoomRequest = z.infer<typeof joinRoomRequestSchema>;
export type ReadyRequest = z.infer<typeof readyRequestSchema>;
export type UpdateRoomSettingsRequest = z.infer<typeof updateRoomSettingsRequestSchema>;
export type KickPlayerRequest = z.infer<typeof kickPlayerRequestSchema>;

export type RoomErrorCode =
  | "INVALID_PAYLOAD"
  | "INVALID_PROFILE"
  | "INVALID_ROOM_CODE"
  | "ROOM_NOT_FOUND"
  | "ROOM_FULL"
  | "ROOM_UNAVAILABLE"
  | "ALREADY_MEMBER"
  | "ALREADY_IN_ROOM"
  | "NOT_IN_ROOM"
  | "NOT_HOST"
  | "PLAYER_NOT_FOUND"
  | "CANNOT_KICK_HOST"
  | "CAPACITY_BELOW_CURRENT"
  | "INVALID_SETTINGS"
  | "SESSION_EXPIRED"
  | "REQUEST_TIMEOUT"
  | "INTERNAL_ERROR";

export interface RoomActionSuccess {
  ok: true;
  room: RoomSnapshot | null;
  sessionToken?: string;
  playerId?: string;
}

export interface RoomActionFailure {
  ok: false;
  error: ApiError & { code: RoomErrorCode };
}

export type RoomActionResult = RoomActionSuccess | RoomActionFailure;
export type RoomActionAcknowledgement = (result: RoomActionResult) => void;

export interface RoomPlayerEvent {
  playerId: string;
  nickname: string;
}

export interface RoomReadyEvent {
  playerId: string;
  ready: boolean;
}

export interface RoomHostChangedEvent {
  ownerPlayerId: string;
}

export interface PresenceUpdateEvent {
  playerId: string;
  status: "connected" | "disconnected";
}

export interface RoomClosedEvent {
  roomCode: string;
  reason: string;
}

export interface RoomSessionExpiredEvent {
  reason: string;
}

export interface ClientToServerEvents {
  ping: (payload: PingRequest) => void;
  "room:create": (payload: CreateRoomRequest, acknowledgement: RoomActionAcknowledgement) => void;
  "room:join": (payload: JoinRoomRequest, acknowledgement: RoomActionAcknowledgement) => void;
  "room:leave": (acknowledgement: RoomActionAcknowledgement) => void;
  "room:ready:set": (payload: ReadyRequest, acknowledgement: RoomActionAcknowledgement) => void;
  "room:settings:update": (
    payload: UpdateRoomSettingsRequest,
    acknowledgement: RoomActionAcknowledgement,
  ) => void;
  "room:player:kick": (
    payload: KickPlayerRequest,
    acknowledgement: RoomActionAcknowledgement,
  ) => void;
}

export interface ServerToClientEvents {
  pong: (payload: PongResponse) => void;
  "server:error": (payload: ErrorPayload) => void;
  "room:snapshot": (snapshot: RoomSnapshot) => void;
  "room:player:joined": (payload: RoomPlayerEvent) => void;
  "room:player:left": (payload: RoomPlayerEvent) => void;
  "room:player:ready": (payload: RoomReadyEvent) => void;
  "room:settings:updated": (settings: RoomSettings) => void;
  "room:host:changed": (payload: RoomHostChangedEvent) => void;
  "room:error": (payload: ErrorPayload) => void;
  "room:closed": (payload: RoomClosedEvent) => void;
  "room:session:expired": (payload: RoomSessionExpiredEvent) => void;
  "presence:update": (payload: PresenceUpdateEvent) => void;
}


export const gamePhaseSchema = z.enum([
  "WAITING",
  "WORD_SELECTION",
  "DRAWING",
  "ROUND_RESULTS",
  "GAME_OVER",
]);
export const turnModePolicySchema = z.enum(["normal", "hidden"]);

export const gameSnapshotSchema = z.object({
  gameId: z.string().uuid(),
  roomId: z.string().uuid(),
  phase: gamePhaseSchema,
  roundNumber: z.number().int().nonnegative(),
  totalRounds: z.number().int().positive(),
  turnNumber: z.number().int().nonnegative(),
  drawerPlayerId: z.string().uuid().nullable(),
  phaseStartedAt: z.number().int().nonnegative().nullable(),
  phaseEndsAt: z.number().int().nonnegative().nullable(),
  stateVersion: z.number().int().nonnegative(),
  playerOrder: z.array(z.string().uuid()),
  scores: z.record(z.string(), z.number().int()),
  guessedPlayerIds: z.array(z.string().uuid()),
  wordLength: z.number().int().positive().nullable(),
  maskedWord: z.string().nullable(),
  turnMode: turnModePolicySchema.nullable(),
}).strict();

export type GamePhase = z.infer<typeof gamePhaseSchema>;
export type TurnModePolicy = z.infer<typeof turnModePolicySchema>;
export type GameSnapshot = z.infer<typeof gameSnapshotSchema>;

export const chooseGameWordRequestSchema = z.object({
  gameId: z.string().uuid(),
  word: z.string().trim().min(1).max(40),
  expectedStateVersion: z.number().int().nonnegative(),
}).strict();

export const requestGameStateSchema = z.object({
  gameId: z.string().uuid(),
}).strict();

export type ChooseGameWordRequest = z.infer<typeof chooseGameWordRequestSchema>;
export type RequestGameState = z.infer<typeof requestGameStateSchema>;

export type GameErrorCode =
  | "GAME_NOT_IN_ROOM"
  | "GAME_NOT_FOUND"
  | "GAME_ALREADY_ACTIVE"
  | "GAME_NOT_READY"
  | "GAME_NOT_ENOUGH_PLAYERS"
  | "GAME_NOT_HOST"
  | "INVALID_PHASE"
  | "NOT_DRAWER"
  | "INVALID_WORD"
  | "STALE_STATE"
  | "PLAYER_DISCONNECTED"
  | "INVALID_PAYLOAD"
  | "INTERNAL_ERROR";

export interface GameActionSuccess {
  ok: true;
  snapshot: GameSnapshot;
}

export interface GameActionFailure {
  ok: false;
  error: { code: GameErrorCode; message: string };
}

export type GameActionResult = GameActionSuccess | GameActionFailure;
export type GameActionAcknowledgement = (result: GameActionResult) => void;

export interface GamePhaseEvent {
  gameId: string;
  phase: GamePhase;
  stateVersion: number;
  phaseStartedAt: number | null;
  phaseEndsAt: number | null;
}

export interface GameTurnEvent {
  gameId: string;
  roundNumber: number;
  totalRounds: number;
  turnNumber: number;
  drawerPlayerId: string | null;
  stateVersion: number;
}

export interface GameWordOptionsEvent {
  gameId: string;
  stateVersion: number;
  choices: string[];
  deadline: number;
}

export interface GamePrivateWordEvent {
  gameId: string;
  stateVersion: number;
  word: string;
  deadline: number | null;
}

export interface GameTimerEvent {
  gameId: string;
  phase: GamePhase;
  stateVersion: number;
  serverTime: number;
  deadline: number | null;
}

export interface GameErrorEvent {
  code: GameErrorCode;
  message: string;
}

export interface ClientToServerEvents {
  ping: (payload: PingRequest) => void;
  "room:create": (payload: CreateRoomRequest, acknowledgement: RoomActionAcknowledgement) => void;
  "room:join": (payload: JoinRoomRequest, acknowledgement: RoomActionAcknowledgement) => void;
  "room:leave": (acknowledgement: RoomActionAcknowledgement) => void;
  "room:ready:set": (payload: ReadyRequest, acknowledgement: RoomActionAcknowledgement) => void;
  "room:settings:update": (
    payload: UpdateRoomSettingsRequest,
    acknowledgement: RoomActionAcknowledgement,
  ) => void;
  "room:player:kick": (
    payload: KickPlayerRequest,
    acknowledgement: RoomActionAcknowledgement,
  ) => void;
  "game:start": (acknowledgement: GameActionAcknowledgement) => void;
  "game:word:choose": (
    payload: ChooseGameWordRequest,
    acknowledgement: GameActionAcknowledgement,
  ) => void;
  "game:state:request": (
    payload: RequestGameState,
    acknowledgement: GameActionAcknowledgement,
  ) => void;
}

export interface ServerToClientEvents {
  pong: (payload: PongResponse) => void;
  "server:error": (payload: ErrorPayload) => void;
  "room:snapshot": (snapshot: RoomSnapshot) => void;
  "room:player:joined": (payload: RoomPlayerEvent) => void;
  "room:player:left": (payload: RoomPlayerEvent) => void;
  "room:player:ready": (payload: RoomReadyEvent) => void;
  "room:settings:updated": (settings: RoomSettings) => void;
  "room:host:changed": (payload: RoomHostChangedEvent) => void;
  "room:error": (payload: ErrorPayload) => void;
  "room:closed": (payload: RoomClosedEvent) => void;
  "room:session:expired": (payload: RoomSessionExpiredEvent) => void;
  "presence:update": (payload: PresenceUpdateEvent) => void;
  "game:snapshot": (snapshot: GameSnapshot) => void;
  "game:phase": (payload: GamePhaseEvent) => void;
  "game:turn": (payload: GameTurnEvent) => void;
  "game:word:options": (payload: GameWordOptionsEvent) => void;
  "game:word:private": (payload: GamePrivateWordEvent) => void;
  "game:round:started": (snapshot: GameSnapshot) => void;
  "game:round:ended": (snapshot: GameSnapshot) => void;
  "game:finished": (snapshot: GameSnapshot) => void;
  "game:timer:update": (payload: GameTimerEvent) => void;
  "game:error": (payload: GameErrorEvent) => void;
}
