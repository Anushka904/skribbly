# Drawing protocol — Phase 4.1

Phase 4.1 adds a server-authoritative, per-turn drawing session. It is an in-memory extension of the existing game session; it does not add a second game clock, another Socket.IO connection, Redis, or a database.

## Ownership and eligibility

The existing GameSessionManager remains the source of truth for gameId, phase, drawerPlayerId, stateVersion, turnNumber, and phaseEndsAt.

Every mutating drawing request is validated against the server's current game snapshot and the socket's existing RoomManager membership. The member must be connected, the game ID and state version must match, the phase must be DRAWING, the current drawer must match the member resolved from the socket, and the server deadline must still be in the future. Player IDs, drawer IDs, phase names, deadlines and sequence numbers are never accepted from the client as authority.

The state-change callback from GameSessionManager creates a blank drawing session on entry to DRAWING, preserves the current drawing if a non-drawer leaves during the same turn, freezes the session on ROUND_RESULTS, removes it when the next WORD_SELECTION begins, and deletes it at GAME_OVER. A turn therefore cannot inherit the preceding turn's drawing.

## Stroke format

Coordinates are normalized to [0, 1] relative to the canvas width and height. Width is a fraction of the shorter canvas dimension. Color must be a six-digit hex value. Pressure is optional and normalized to [0, 1].

| Limit | Default |
| --- | ---: |
| Points per batch | 32 |
| Points per stroke | 1,200 |
| Strokes per turn | 250 |
| Total points per turn | 20,000 |
| Operations per turn | 6,000 |
| Active strokes per drawer | 1 |
| Encoded event payload | 8 KiB |
| Drawing actions per second | 90, burst capacity 180 |

The backend can lower the configurable limits through DrawingSessionManagerOptions.limits. The one-active-stroke setting is a fixed protocol invariant in this version: one pointer stream must finish or cancel before another stroke begins. Contract schemas enforce the protocol's hard maximums; the backend applies configured limits before storing or broadcasting data. A token bucket is scoped to the authenticated player and is cleaned up when the player's membership is removed.

## Ordered operations

Every accepted command gets its sequence number from the server. The sequence starts at 1 for each drawing turn and increases strictly for every accepted operation.

| Operation | Server behavior |
| --- | --- |
| stroke:start | Validates metadata and first point, registers one active stroke, and broadcasts drawing:stroke. |
| stroke:points | Requires the next batch index, validates the bounded point batch, appends points and broadcasts drawing:stroke:points. |
| stroke:end | Finalizes the active stroke and broadcasts drawing:stroke:end. |
| stroke:cancel | System operation that discards an incomplete stroke after drawer disconnect, interruption, or turn end. |
| undo | Removes the most recent completed visible stroke, including an eraser stroke, and broadcasts its exact stroke ID. |
| clear | Removes all visible strokes and broadcasts a clear operation. |

The events drawing:stroke, drawing:stroke:points, drawing:stroke:end, drawing:stroke:cancel, drawing:undo, and drawing:clear carry server-assigned sequence numbers and the current drawing-turn identity. The originating drawer receives the acknowledgement rather than a duplicate room broadcast. Other connected members receive the accepted operation only after validation.

Point batches are indexed from zero for each stroke. Repeating an already accepted batch with identical points is acknowledged idempotently with its original sequence. Repeating that batch index with different content is rejected. A skipped batch index is rejected. Repeated stroke IDs are rejected for the rest of that turn. Repeating an already completed stroke-end request is idempotent while the same drawer/turn remains active.

## Undo and clear semantics

Undo removes the latest completed stroke still visible on the current canvas. An active stroke must be completed or cancelled first. Eraser strokes participate in the same undo order as brush strokes.

Clear is a permanent history barrier for visible content: all currently visible strokes are removed and a clear operation is appended to the ordered log. Undo cannot restore content from before that clear. A new stroke drawn after clear can be undone normally. If clear arrives while a stroke is active, the server first records and broadcasts a stroke:cancel for that incomplete stroke, then records and broadcasts clear.

This makes undo deterministic across all clients and prevents a clear from being accidentally reversed by a later undo.

## History and reconstruction

DrawingHistorySnapshot includes:
- gameId, stateVersion, turnNumber and the high-water sequence;
- the current visible strokes in paint order (including a partial active stroke, if any);
- activeStrokeId;
- the full ordered operation log for the current turn.

A client can reconstruct the current canvas by replaying operations in sequence order: start a stroke, append each point batch, mark end, remove the targeted stroke for undo, remove all visible strokes for clear, and remove the active stroke for cancel. The strokes array is the server's canonical current visible state and can be used to verify the replay result.

History is scoped to one game turn. It contains drawing data only and does not contain secret words or word candidates.

## Reconnection boundary

Room-session authentication remains the existing sessionToken flow. After RoomManager restores the player, GameSessionManager restores the public game state and private drawer state where permitted, then DrawingSessionManager sends the current turn's history snapshot directly to the reconnected socket.

A member can also request drawing:history:request. The handler resolves the member and room from the socket, checks the active game and current turn, sends drawing:history:snapshot, and acknowledges the same high-water snapshot. The snapshot send and acknowledgement are performed synchronously in one server handler on the same Socket.IO connection. Socket.IO preserves message order on that connection: the snapshot establishes the sequence boundary, and subsequent live drawing events are delivered after it. Clients should discard live events at or below the snapshot sequence and apply only the next sequence; on a gap they should request a fresh snapshot.

History can be requested during the current DRAWING phase and its ROUND_RESULTS transition. The next WORD_SELECTION clears the previous turn's drawing session, so a later turn cannot retrieve it.

## Incomplete strokes and deadlines

A drawer disconnect immediately cancels their incomplete active stroke. If the game engine's existing reconnect grace permits the player to return, the player can receive the same turn's snapshot and start a new stroke. Leaving DRAWING freezes mutations immediately because authorization reads the game engine's current phase and deadline. The transition callback also cancels any active partial stroke and records that cancellation. Packets arriving after the phase transition or absolute deadline are rejected.

## Socket acknowledgement failures

All drawing requests use the shared DrawingActionResult union. Invalid schemas are rejected as DRAWING_INVALID_PAYLOAD; server authorization and state failures use a specific DrawingErrorCode. The requester receives drawing:error plus the acknowledgement failure. No invalid operation is broadcast.

Phase 4.2 consumes this protocol in the browser. The frontend serializes stroke start, point batches and stroke end through the existing socket, applies server acknowledgement sequences locally, and buffers peer events until contiguous. Any sequence gap causes a fresh history snapshot request. Optimistic preview data is kept separate from accepted server history.
