# Skribbly architecture

## Workspace boundaries

- apps/web is the React browser client.
- apps/server owns HTTP endpoints, Socket.IO connections, validation, rooms, guest sessions and later authoritative game services.
- packages/contracts contains shared TypeScript event maps, DTOs and Zod schemas.
- packages/game-engine is a framework-independent home for deterministic game rules.

The dependency direction is apps -> packages. Shared packages do not import application code. The game engine does not depend on React, Express, Socket.IO or persistence.

## Phase 1 runtime

The browser connects to the single Node.js server over Socket.IO. The server validates the ping payload and responds to the requesting socket. The browser records connection state in the application store.

## Phase 2 room runtime

RoomManager is the in-memory source of truth for rooms, members, player ordering, settings and session-token references. Each connected socket is mapped to a stable server-generated player ID. Socket IDs are never exposed in public room snapshots.

The browser's room session credential is issued only by the server on room creation/join and is stored locally for refresh recovery. On a new Socket.IO handshake, the server resolves the token and reattaches the socket to the same player membership if it still exists. A client-provided player ID is only a display hint and is never used for authorization.

Socket handlers validate payloads with shared Zod contracts, resolve the calling socket's membership, enforce host/member permissions, mutate the room manager synchronously (single-process atomic operations), then broadcast a safe room snapshot to that Socket.IO room.

## Room lifecycle and cleanup

- Explicit leave removes the member immediately; if the host leaves, the oldest connected member becomes host.
- Unexpected disconnection marks the player disconnected and not ready.
- A disconnected host transfers to the oldest connected player after 20 seconds, unless the original host reconnects first.
- Disconnected membership expires after 60 seconds.
- Empty rooms are deleted.
- Session credentials are revoked when a player leaves, is kicked or expires.

The grace timers and room/session records are process-local. Restarting the server clears active rooms and invalidates their session tokens. Redis, database persistence and multi-instance coordination are intentionally deferred.

## Security boundaries

- Room codes identify joinable rooms but do not authorize member-only snapshots.
- Room snapshots contain public lobby fields only; internal socket IDs and session credentials are excluded.
- The server generates player IDs and session tokens.
- Only the current owner can update settings or kick members.
- Room settings are merged with existing settings and fully validated before mutation.
- Room capacity counts connected and temporarily disconnected memberships to avoid oversubscription during reconnect grace periods.
