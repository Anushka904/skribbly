# Skribbly architecture

## Workspace boundaries

- apps/web is the React browser client.
- apps/server owns HTTP endpoints, Socket.IO connections, validation, and later the authoritative game services.
- packages/contracts contains shared TypeScript event maps, DTOs, and Zod schemas.
- packages/game-engine is a framework-independent home for deterministic game rules.

The dependency direction is apps -> packages. Shared packages do not import application code, and the game engine does not depend on UI, networking, or storage libraries.

## Phase 1 runtime

The browser connects to the single Node.js server over Socket.IO. The server validates the shared ping payload and responds only to the requesting socket. The browser records connection state and round-trip time in the small persisted application store.

No Redis, database, accounts, matchmaking, rooms, or gameplay rules are part of this phase.
