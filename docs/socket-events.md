# Socket event contract

All event maps, DTOs and Zod schemas are defined in packages/contracts. The web client and server import the same declarations.

## Client to server

| Event | Payload | Purpose |
| --- | --- | --- |
| ping | PingRequest | Verify the connection |
| room:create | CreateRoomRequest | Create a private waiting room |
| room:join | JoinRoomRequest | Join a room by code |
| room:leave | none | Voluntarily leave the current room |
| room:ready:set | ReadyRequest | Set the calling player's ready state |
| room:settings:update | UpdateRoomSettingsRequest | Merge and validate host settings |
| room:player:kick | KickPlayerRequest | Host removes a member |
| game:start | none | Host starts a game when all connected members are ready |
| game:word:choose | ChooseGameWordRequest | Current drawer chooses one server-issued candidate |
| game:state:request | RequestGameState | Request the current public game snapshot |
| drawing:stroke:start | DrawingStrokeStartRequest | Begin a normalized brush/eraser stroke |
| drawing:stroke:points | DrawingStrokePointsRequest | Append an ordered bounded point batch |
| drawing:stroke:end | DrawingStrokeEndRequest | Finalize the active stroke |
| drawing:undo | DrawingUndoRequest | Remove the latest visible completed stroke |
| drawing:clear | DrawingClearRequest | Clear visible strokes and create a history barrier |
| drawing:history:request | DrawingHistoryRequest | Request the current turn's reconstructable history snapshot |

Room and game request events use acknowledgements carrying typed result unions. Room snapshots and settings-update events are personalized: only the current host receives customWords; guests receive an empty customWords array. Word selection includes expectedStateVersion; the server rejects stale versions.

## Server to client — room events

| Event | Payload | Purpose |
| --- | --- | --- |
| room:snapshot | RoomSnapshot | Authoritative public lobby view |
| room:player:joined / room:player:left | RoomPlayerEvent | Member presence |
| room:player:ready | RoomReadyEvent | Readiness change |
| room:settings:updated | RoomSettings | Host settings change |
| room:host:changed | RoomHostChangedEvent | Ownership transfer |
| room:error | ErrorPayload | Room-specific error or kick |
| room:closed | RoomClosedEvent | Room closure |
| room:session:expired | RoomSessionExpiredEvent | Session recovery failure |
| presence:update | PresenceUpdateEvent | Connected/disconnected status |

## Server to client — game events

| Event | Payload | Purpose |
| --- | --- | --- |
| game:snapshot | GameSnapshot | Public allow-listed game state |
| game:phase | GamePhaseEvent | Phase and server deadline |
| game:turn | GameTurnEvent | Round, turn and current drawer |
| game:word:options | GameWordOptionsEvent | Candidate words sent only to current drawer |
| game:word:private | GamePrivateWordEvent | Selected word sent only to current drawer |
| game:round:started | GameSnapshot | New round/turn start |
| game:round:ended | GameSnapshot | Turn result; secret word remains private |
| game:finished | GameSnapshot | Final public game state |
| game:timer:update | GameTimerEvent | Server time and absolute deadline |
| game:error | GameErrorEvent | Safe user-facing game error |

game:snapshot, game:phase, game:turn, round events, game-finished events and game action acknowledgements never contain the secret word or candidate choices. The selected word is delivered only through game:word:private to the current drawer's socket. Candidates are delivered only through game:word:options to that socket. The correct word remains private through ROUND_RESULTS and GAME_OVER in Phase 3. Custom word bank contents are also host-only in room snapshots and settings-update messages.

Scores initialize to zero in this phase; score mutation, guesses, chat, canvas and progressive hints are deferred.


## Server to client — drawing events

| Event | Payload | Purpose |
| --- | --- | --- |
| drawing:stroke | DrawingStrokeEvent | Accepted stroke start and initial point |
| drawing:stroke:points | DrawingStrokePointsEvent | Accepted server-sequenced point batch |
| drawing:stroke:end | DrawingStrokeEndEvent | Accepted stroke completion |
| drawing:stroke:cancel | DrawingStrokeCancelEvent | Discard an incomplete stroke after disconnect/interruption/turn end |
| drawing:undo | DrawingUndoEvent | Remove a specific visible stroke |
| drawing:clear | DrawingClearEvent | Remove all visible strokes |
| drawing:history:snapshot | DrawingHistorySnapshot | Reconstructable per-turn drawing state and high-water sequence |
| drawing:error | DrawingErrorEvent | Safe drawing-specific error for the requester |

Drawing mutations are accepted only when the socket's resolved room member is connected, the authoritative game is in DRAWING, the member is the assigned drawer, the game ID/state version match, and the server deadline has not expired. The server assigns each operation's sequence. The drawer receives acknowledgements, while other connected room members receive accepted operations after validation.

Identical point-batch retries are acknowledged with the original sequence; altered duplicates and out-of-order batches are rejected. History snapshots establish a high-water sequence boundary; consumers ignore old/duplicate operations and request a fresh snapshot on a gap. Undo removes the most recent completed visible stroke. Clear empties the visible board and forms a non-undoable barrier, so undo cannot restore pre-clear content.

See docs/drawing-protocol.md for limits, operation semantics, lifecycle, and reconnection ordering.


## Phase 5 — client to server

| Event | Payload | Purpose |
| --- | --- | --- |
| game:chat:send | GameChatSendRequest | Submit a normal chat message or a guess for server-side classification |
| game:chat:history:request | GameChatHistoryRequest | Restore the latest bounded history for the active game |

The sender identity and timestamp are derived from authenticated room membership and the server clock. The client never sends a score, guess classification, correct word or authoritative deadline.

## Phase 5 — server to client

| Event | Payload | Purpose |
| --- | --- | --- |
| game:chat:message | GameChatMessage | Safe public chat/system/correct-guess transcript item |
| game:chat:history | gameId + GameChatMessage[] | Recent bounded game history |
| game:guess:correct | GameGuessCorrectEvent | Public correct-guess and score update; contains no answer text |
| game:guess:close | GameGuessCloseEvent | Private close-guess feedback to the submitting socket |
| game:leaderboard:update | GameLeaderboardEntry[] | Authoritative ordered leaderboard |
| game:hint:revealed | GameHintEvent | Updated masked word and hint counts |
| game:round:summary | GameRoundSummaryEvent | Round result, score deltas and correct word after ROUND_RESULTS begins |

The raw correct submission is never emitted. Close-guess events are sent only to the requesting socket. The game:round:summary event is the sole public payload allowed to contain the selected answer, and it is emitted after the game phase has changed to ROUND_RESULTS.
