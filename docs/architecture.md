# Skribbly architecture

## Workspace boundaries

- apps/web is the React browser client.
- apps/server owns HTTP endpoints, Socket.IO connections, validation, rooms, guest sessions and game-session orchestration.
- packages/contracts contains shared TypeScript event maps, DTOs and Zod schemas.
- packages/game-engine contains deterministic state transitions, turn rotation, word selection, public snapshot projection, game-mode policy and timer abstractions.

The dependency direction is apps -> packages. Shared packages do not import application code. The game engine does not depend on React, Express, Socket.IO, browser APIs or persistence.

## Room ownership

RoomManager remains the in-memory source of truth for room membership, connected status, host permissions, settings and session-token references. It exposes full internal snapshots and server-derived player/socket relationships to the game service. Room snapshots, room action acknowledgements and settings-update events are personalized at the socket boundary: the current host receives the custom-word list, while other members receive an empty customWords array. A room becomes game-active once the host starts; joining and settings edits are blocked thereafter.

## Game ownership

GameSessionManager is the transport orchestration layer. It owns one active GameSession and timer per room, coordinates room membership with the pure engine, and delivers public and private Socket.IO messages. It validates the calling socket through RoomManager; clients never provide authoritative player IDs, drawer IDs, phase values or deadlines.

The engine's core types and transition functions are framework-independent. GameState stores the phase, round/turn coordinates, drawer ID, version, player order, zero scores and guessed-player extension point. GameSession holds server-only selected word and current candidate list. Public snapshot projection is a deliberate allow-list; secret data is never embedded in a broadcast state object.

## State machine and turn order

The supported phases are WAITING, WORD_SELECTION, DRAWING, ROUND_RESULTS and GAME_OVER. State-changing engine functions require the expected phase, validate the actor/selection in the service boundary, and increment stateVersion.

Turn numbers are one-based positions in the current round. Round one uses the captured eligible player order. Every following round rotates its first drawer one position forward from the base order. Players who are disconnected or removed are skipped; permanently removed players are removed from future base order. If fewer than two connected players remain, the game ends safely.

COMBINATION game mode alternates per-turn policy: odd-numbered turns are Normal and even-numbered turns are Hidden. The actual progressive hint system is intentionally deferred.

## Timer architecture

The server stores absolute phaseStartedAt and phaseEndsAt deadlines. GameClock wraps an injectable scheduler; a new deadline cancels the previous scheduled task. Timer callbacks capture stateVersion and are ignored if the game has advanced. The browser derives its countdown from the server-provided deadline/time offset and never determines progression.

Defaults are 15 seconds for word selection, the room's configured drawing time, 3 seconds for round results, and 5 seconds to allow the current drawer to reconnect before their turn is skipped. These are server-side configurable values. Tests inject a manual scheduler and short durations rather than sleeping through full turns.

## Word privacy

The internal session stores wordChoices and secretWord. Public snapshots never serialize either. During WORD_SELECTION only the assigned drawer receives game:word:options; during DRAWING only that drawer receives game:word:private. Generic game:snapshot, game:phase, game:turn, round events and action acknowledgements contain no candidate list or selected word. The selected word is not revealed through public snapshots or generic room events in Phase 3, including ROUND_RESULTS and GAME_OVER. A later phase must explicitly define a safe reveal policy.

## Player lifecycle

A disconnected drawer has a short independent grace period. Reconnecting before expiry cancels the skip and receives the current snapshot plus authorized private drawer data. If the drawer does not return, the server advances the turn. When a player leaves, is kicked or expires from the room, the game removes that player from future turn order; if that player was drawing, their turn ends and the game advances. The game ends if fewer than two connected players remain.

All rooms, sessions, game states and timers are in-memory and are lost on server restart. No Redis or database is introduced in this phase.

## Extension points

- Drawing sync can use a dedicated stroke/event module keyed by game ID and state version.
- Guessing/scoring can add server-only correct-answer validation and mutate the existing scores/guessedPlayerIds fields.
- Progressive hints can use the turn mode and a scheduled extension of the same timer abstraction.


## Phase 5 — chat, guessing, hints and scoring

Each active GameSession owns a bounded GameChatManager (last 50 messages) and per-player token buckets. GameSessionManager resolves the sender through RoomManager and owns all classification: normal chat, incorrect chat/guess, private close-guess feedback or correct guess. Correct guess text is never appended to chat; the public transcript contains only a safe "player guessed the word" notification.

The secret word remains server-only. Guess normalization uses NFKC, locale-aware case folding and whitespace normalization; accent marks are removed only for Latin-script words, while Indic combining marks are preserved. Close guesses use optimal-string-alignment Damerau–Levenshtein distance with conservative length and distance thresholds.

The deterministic scoring module is part of the framework-independent game engine. It awards 100–1,000 points based on the server's remaining drawing time and 100 points to the drawer per correct guess. Awards mutate the existing GameState scores and guessedPlayerIds; they do not create a second score store. All guess handling is synchronous within the event loop and duplicate awards are rejected.

Hint tasks use the GameSessionManager's injected scheduler and drawing duration. Normal turns reveal at evenly spaced fractions of the configured drawing time. Hidden turns schedule no hints; Combination uses the GameState turnMode assigned by the existing game engine. Hint tasks are scoped to game/round/turn/drawer and are cancelled on turn completion or game end.

The selected word can be disclosed only through the explicit game:round:summary event after the server transitions to ROUND_RESULTS. Public snapshots, chat history, guess notifications, hints and error payloads never include the selected word during WORD_SELECTION or DRAWING.
