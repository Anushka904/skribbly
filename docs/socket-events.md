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
