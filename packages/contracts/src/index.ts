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
  | "RATE_LIMITED"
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
  "server:restarting": (payload: { retryAfterMs: number }) => void;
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
export const gameParticipantStatusSchema = z.enum(["active", "disconnected", "left"]);
export const gameFinalStandingSchema = z.object({
  playerId: z.string().uuid(),
  nickname: z.string().min(1).max(18),
  avatarId: z.string().min(1).max(32),
  joinedAt: z.number().int().nonnegative(),
  score: z.number().int().nonnegative(),
  rank: z.number().int().positive(),
  placement: z.number().int().positive(),
  participationStatus: gameParticipantStatusSchema,
}).strict();
export type GameParticipantStatus = z.infer<typeof gameParticipantStatusSchema>;
export type GameFinalStanding = z.infer<typeof gameFinalStandingSchema>;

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
  finalStandings: z.array(gameFinalStandingSchema).nullable().optional(),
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

export const gameResetModeSchema = z.enum(["lobby", "rematch"]);
export const gameResetRequestSchema = z.object({
  gameId: z.string().uuid(),
  mode: gameResetModeSchema,
}).strict();

export type ChooseGameWordRequest = z.infer<typeof chooseGameWordRequestSchema>;
export type RequestGameState = z.infer<typeof requestGameStateSchema>;
export type GameResetMode = z.infer<typeof gameResetModeSchema>;
export type GameResetRequest = z.infer<typeof gameResetRequestSchema>;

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
  | "GAME_NOT_FINISHED"
  | "INVALID_PAYLOAD"
  | "RATE_LIMITED"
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

export interface GameResetActionSuccess {
  ok: true;
  mode: GameResetMode;
  room: RoomSnapshot;
  snapshot: GameSnapshot | null;
}
export interface GameResetActionFailure {
  ok: false;
  error: { code: GameErrorCode; message: string };
}
export type GameResetActionResult = GameResetActionSuccess | GameResetActionFailure;
export type GameResetActionAcknowledgement = (result: GameResetActionResult) => void;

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
  "game:reset": (
    payload: GameResetRequest,
    acknowledgement: GameResetActionAcknowledgement,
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
  "game:lobby": (payload: { gameId: string | null; roomCode: string }) => void;
}


/* Phase 4.1 — authoritative drawing protocol */
export const drawingToolSchema = z.enum(["brush", "eraser"]);

export const drawingPointSchema = z.object({
  x: z.number().finite().min(0).max(1),
  y: z.number().finite().min(0).max(1),
  pressure: z.number().finite().min(0).max(1).optional(),
}).strict();

export const drawingStrokeSchema = z.object({
  id: z.string().uuid(),
  gameId: z.string().uuid(),
  tool: drawingToolSchema,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  /** Width is a fraction of the shorter canvas dimension. */
  width: z.number().finite().min(0.002).max(0.06),
  points: z.array(drawingPointSchema).min(1).max(1_200),
  sequence: z.number().int().positive(),
  ended: z.boolean(),
}).strict();

const drawingSequenceSchema = z.number().int().positive();
const drawingBatchIndexSchema = z.number().int().min(0).max(2_000);

export const drawingStrokeStartRequestSchema = z.object({
  gameId: z.string().uuid(),
  stateVersion: z.number().int().nonnegative(),
  strokeId: z.string().uuid(),
  tool: drawingToolSchema,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  width: z.number().finite().min(0.002).max(0.06),
  point: drawingPointSchema,
}).strict();

export const drawingStrokePointsRequestSchema = z.object({
  gameId: z.string().uuid(),
  stateVersion: z.number().int().nonnegative(),
  strokeId: z.string().uuid(),
  batchIndex: drawingBatchIndexSchema,
  points: z.array(drawingPointSchema).min(1).max(32),
}).strict();

export const drawingStrokeEndRequestSchema = z.object({
  gameId: z.string().uuid(),
  stateVersion: z.number().int().nonnegative(),
  strokeId: z.string().uuid(),
}).strict();

export const drawingUndoRequestSchema = z.object({
  gameId: z.string().uuid(),
  stateVersion: z.number().int().nonnegative(),
}).strict();

export const drawingClearRequestSchema = z.object({
  gameId: z.string().uuid(),
  stateVersion: z.number().int().nonnegative(),
}).strict();

export const drawingHistoryRequestSchema = z.object({
  gameId: z.string().uuid(),
}).strict();

export type DrawingTool = z.infer<typeof drawingToolSchema>;
export type DrawingPoint = z.infer<typeof drawingPointSchema>;
export type DrawingStroke = z.infer<typeof drawingStrokeSchema>;
export type DrawingStrokeStartRequest = z.infer<typeof drawingStrokeStartRequestSchema>;
export type DrawingStrokePointsRequest = z.infer<typeof drawingStrokePointsRequestSchema>;
export type DrawingStrokeEndRequest = z.infer<typeof drawingStrokeEndRequestSchema>;
export type DrawingUndoRequest = z.infer<typeof drawingUndoRequestSchema>;
export type DrawingClearRequest = z.infer<typeof drawingClearRequestSchema>;
export type DrawingHistoryRequest = z.infer<typeof drawingHistoryRequestSchema>;

export const drawingOperationSchema = z.discriminatedUnion("type", [
  z.object({
    sequence: drawingSequenceSchema,
    type: z.literal("stroke:start"),
    stroke: drawingStrokeSchema,
  }).strict(),
  z.object({
    sequence: drawingSequenceSchema,
    type: z.literal("stroke:points"),
    strokeId: z.string().uuid(),
    batchIndex: drawingBatchIndexSchema,
    points: z.array(drawingPointSchema).min(1).max(32),
  }).strict(),
  z.object({
    sequence: drawingSequenceSchema,
    type: z.literal("stroke:end"),
    strokeId: z.string().uuid(),
  }).strict(),
  z.object({
    sequence: drawingSequenceSchema,
    type: z.literal("stroke:cancel"),
    strokeId: z.string().uuid(),
    reason: z.enum(["drawer-disconnected", "turn-ended", "stroke-interrupted"]),
  }).strict(),
  z.object({
    sequence: drawingSequenceSchema,
    type: z.literal("undo"),
    targetStrokeId: z.string().uuid(),
  }).strict(),
  z.object({
    sequence: drawingSequenceSchema,
    type: z.literal("clear"),
  }).strict(),
]);

export type DrawingOperation = z.infer<typeof drawingOperationSchema>;

export const drawingHistorySnapshotSchema = z.object({
  gameId: z.string().uuid(),
  stateVersion: z.number().int().nonnegative(),
  turnNumber: z.number().int().positive(),
  sequence: z.number().int().nonnegative(),
  activeStrokeId: z.string().uuid().nullable(),
  /** The currently visible strokes, in paint order; the active stroke may be partial. */
  strokes: z.array(drawingStrokeSchema).max(250),
  /** The ordered accepted operation log, including undo and clear barriers. */
  operations: z.array(drawingOperationSchema).max(6_000),
}).strict().superRefine((snapshot, context) => {
  let previous = 0;
  for (let index = 0; index < snapshot.operations.length; index += 1) {
    const operation = snapshot.operations[index]!;
    if (operation.sequence !== index + 1 || operation.sequence <= previous) {
      context.addIssue({
        code: "custom",
        path: ["operations", index, "sequence"],
        message: "Drawing operation sequences must be contiguous, increasing, and start at one.",
      });
      break;
    }
    if (
      operation.type === "stroke:start"
      && (
        operation.stroke.sequence !== operation.sequence
        || operation.stroke.gameId !== snapshot.gameId
      )
    ) {
      context.addIssue({
        code: "custom",
        path: ["operations", index, "stroke"],
        message: "A stroke start must match its operation sequence and snapshot game.",
      });
      break;
    }
    previous = operation.sequence;
  }
  if (previous !== snapshot.sequence) {
    context.addIssue({
      code: "custom",
      path: ["sequence"],
      message: "The snapshot sequence must match its latest operation.",
    });
  }
  if (snapshot.strokes.some((stroke) => stroke.gameId !== snapshot.gameId)) {
    context.addIssue({
      code: "custom",
      path: ["strokes"],
      message: "Every stroke in a snapshot must belong to its game.",
    });
  }
  const activeStrokes = snapshot.strokes.filter((stroke) => !stroke.ended);
  if (
    activeStrokes.length > 1
    || (activeStrokes[0]?.id ?? null) !== snapshot.activeStrokeId
  ) {
    context.addIssue({
      code: "custom",
      path: ["activeStrokeId"],
      message: "A snapshot may contain at most one active stroke and its ID must match.",
    });
  }
});

export type DrawingHistorySnapshot = z.infer<typeof drawingHistorySnapshotSchema>;

export type DrawingErrorCode =
  | "DRAWING_NOT_IN_ROOM"
  | "DRAWING_GAME_NOT_FOUND"
  | "DRAWING_NOT_ACTIVE"
  | "DRAWING_NOT_DRAWER"
  | "DRAWING_DEADLINE_PASSED"
  | "DRAWING_STALE_STATE"
  | "DRAWING_INVALID_STROKE"
  | "DRAWING_DUPLICATE_STROKE"
  | "DRAWING_STROKE_NOT_FOUND"
  | "DRAWING_STROKE_ALREADY_ENDED"
  | "DRAWING_OUT_OF_ORDER"
  | "DRAWING_DUPLICATE_EVENT"
  | "DRAWING_TOO_COMPLEX"
  | "DRAWING_TOO_MANY_STROKES"
  | "DRAWING_TOO_MANY_OPERATIONS"
  | "DRAWING_TOTAL_POINTS_LIMIT"
  | "DRAWING_RATE_LIMITED"
  | "DRAWING_ACTIVE_STROKE"
  | "DRAWING_NOTHING_TO_UNDO"
  | "DRAWING_INVALID_PAYLOAD"
  | "DRAWING_INTERNAL_ERROR";

export interface DrawingActionSuccess {
  ok: true;
  sequence: number;
  duplicate?: boolean;
  stroke?: DrawingStroke;
  targetStrokeId?: string;
  history?: DrawingHistorySnapshot;
}

export interface DrawingActionFailure {
  ok: false;
  error: { code: DrawingErrorCode; message: string };
}

export type DrawingActionResult = DrawingActionSuccess | DrawingActionFailure;
export type DrawingActionAcknowledgement = (result: DrawingActionResult) => void;

export interface DrawingStrokeEvent {
  gameId: string;
  stateVersion: number;
  sequence: number;
  stroke: DrawingStroke;
}

export interface DrawingStrokePointsEvent {
  gameId: string;
  stateVersion: number;
  sequence: number;
  strokeId: string;
  batchIndex: number;
  points: DrawingPoint[];
}

export interface DrawingStrokeEndEvent {
  gameId: string;
  stateVersion: number;
  sequence: number;
  strokeId: string;
}

export interface DrawingStrokeCancelEvent {
  gameId: string;
  stateVersion: number;
  sequence: number;
  strokeId: string;
  reason: "drawer-disconnected" | "turn-ended" | "stroke-interrupted";
}

export interface DrawingUndoEvent {
  gameId: string;
  stateVersion: number;
  sequence: number;
  targetStrokeId: string;
}

export interface DrawingClearEvent {
  gameId: string;
  stateVersion: number;
  sequence: number;
}

export interface DrawingErrorEvent {
  code: DrawingErrorCode;
  message: string;
}

export interface ClientToServerEvents {
  "drawing:stroke:start": (
    payload: DrawingStrokeStartRequest,
    acknowledgement: DrawingActionAcknowledgement,
  ) => void;
  "drawing:stroke:points": (
    payload: DrawingStrokePointsRequest,
    acknowledgement: DrawingActionAcknowledgement,
  ) => void;
  "drawing:stroke:end": (
    payload: DrawingStrokeEndRequest,
    acknowledgement: DrawingActionAcknowledgement,
  ) => void;
  "drawing:undo": (
    payload: DrawingUndoRequest,
    acknowledgement: DrawingActionAcknowledgement,
  ) => void;
  "drawing:clear": (
    payload: DrawingClearRequest,
    acknowledgement: DrawingActionAcknowledgement,
  ) => void;
  "drawing:history:request": (
    payload: DrawingHistoryRequest,
    acknowledgement: DrawingActionAcknowledgement,
  ) => void;
}

export interface ServerToClientEvents {
  "drawing:stroke": (payload: DrawingStrokeEvent) => void;
  "drawing:stroke:points": (payload: DrawingStrokePointsEvent) => void;
  "drawing:stroke:end": (payload: DrawingStrokeEndEvent) => void;
  "drawing:stroke:cancel": (payload: DrawingStrokeCancelEvent) => void;
  "drawing:undo": (payload: DrawingUndoEvent) => void;
  "drawing:clear": (payload: DrawingClearEvent) => void;
  "drawing:history:snapshot": (snapshot: DrawingHistorySnapshot) => void;
  "drawing:error": (payload: DrawingErrorEvent) => void;
}


/* Phase 5 — chat, guessing, hints and scoring */
export const gameChatSendRequestSchema = z.object({
  gameId: z.string().uuid(),
  stateVersion: z.number().int().nonnegative(),
  message: z.string().trim().min(1).max(200),
}).strict();

export const gameChatHistoryRequestSchema = z.object({
  gameId: z.string().uuid(),
}).strict();

export type GameChatSendRequest = z.infer<typeof gameChatSendRequestSchema>;
export type GameChatHistoryRequest = z.infer<typeof gameChatHistoryRequestSchema>;

export type GameChatMessageKind = "chat" | "system" | "correct_guess";

export interface GameChatMessage {
  messageId: string;
  gameId: string;
  playerId: string;
  nickname: string;
  avatarId: string;
  kind: GameChatMessageKind;
  text: string;
  createdAt: number;
  points?: number;
}

export interface GameGuessCorrectEvent {
  gameId: string;
  stateVersion: number;
  playerId: string;
  nickname: string;
  points: number;
  drawerPlayerId: string;
  drawerPoints: number;
  guessedCount: number;
  eligibleGuesserCount: number;
  scores: Record<string, number>;
}

export interface GameGuessCloseEvent {
  gameId: string;
  stateVersion: number;
  message: string;
}

export interface GameHintEvent {
  gameId: string;
  stateVersion: number;
  maskedWord: string;
  revealedCount: number;
  hintsRemaining: number;
}

export interface GameLeaderboardEntry {
  playerId: string;
  nickname: string;
  avatarId: string;
  score: number;
  rank: number;
  guessedCorrectly: boolean;
  isDrawer: boolean;
}

export type GameRoundCompletionReason =
  | "time_expired"
  | "everyone_guessed"
  | "drawer_disconnected"
  | "player_removed"
  | "skipped";

export interface GameRoundSummaryEvent {
  gameId: string;
  stateVersion: number;
  roundNumber: number;
  turnNumber: number;
  drawerPlayerId: string | null;
  correctWord: string | null;
  completionReason: GameRoundCompletionReason;
  guessedPlayerIds: string[];
  scoreDeltas: Record<string, number>;
  scores: Record<string, number>;
}

export type GameChatActionKind = "chat" | "correct" | "close" | "ignored" | "history";

export interface GameChatActionSuccess {
  ok: true;
  kind: GameChatActionKind;
  message?: GameChatMessage;
  messages?: GameChatMessage[];
  points?: number;
}

export interface GameChatActionFailure {
  ok: false;
  error: {
    code: "GAME_CHAT_INVALID" | "GAME_CHAT_RATE_LIMITED" | "GAME_CHAT_DRAWER_RESTRICTED" | "GAME_NOT_FOUND" | "GAME_NOT_IN_ROOM" | "GAME_NOT_ACTIVE" | "GAME_STALE_STATE";
    message: string;
  };
}

export type GameChatActionResult = GameChatActionSuccess | GameChatActionFailure;
export type GameChatActionAcknowledgement = (result: GameChatActionResult) => void;

export interface ClientToServerEvents {
  "game:chat:send": (payload: GameChatSendRequest, acknowledgement: GameChatActionAcknowledgement) => void;
  "game:chat:history:request": (payload: GameChatHistoryRequest, acknowledgement: GameChatActionAcknowledgement) => void;
}

export interface ServerToClientEvents {
  "game:chat:message": (payload: GameChatMessage) => void;
  "game:chat:history": (payload: { gameId: string; messages: GameChatMessage[] }) => void;
  "game:guess:correct": (payload: GameGuessCorrectEvent) => void;
  "game:guess:close": (payload: GameGuessCloseEvent) => void;
  "game:leaderboard:update": (payload: { gameId: string; entries: GameLeaderboardEntry[] }) => void;
  "game:hint:revealed": (payload: GameHintEvent) => void;
  "game:round:summary": (payload: GameRoundSummaryEvent) => void;
}
