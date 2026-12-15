# Skribbly

Skribbly is a real-time multiplayer drawing and guessing game inspired by the playful spirit of Skribbl.io. The project is being built in phases, with a server-authoritative game engine and a hand-drawn, paper-inspired browser interface.

## Phase 1 foundation

This phase establishes the pnpm monorepo, strict TypeScript applications, shared contracts, a framework-independent game-engine package scaffold, an Express and Socket.IO server, the centralized browser socket service, a persisted Zustand application store, and the initial home screen.

The initial home screen lets a guest choose a nickname, avatar, and language. It deliberately does not show room or start-game controls before those features exist.

## Technology stack

- React, TypeScript, Vite, Tailwind CSS v4, Motion, and Zustand
- Node.js, Express 5, Socket.IO, and Zod
- pnpm workspaces
- Vitest for contract and Socket.IO integration tests

Redis, PostgreSQL, Prisma, accounts, rooms, matchmaking, and gameplay are intentionally deferred to later phases.

## Repository structure

    apps/web                 React browser application
    apps/server              Express and Socket.IO server
    packages/contracts      Shared event types and Zod schemas
    packages/game-engine    Framework-independent game rules package
    docs                     Architecture and event documentation

The dependency direction is apps -> packages. Shared packages never import application code. The game engine remains independent of React, Express, Socket.IO, and persistence.

## Prerequisites

- Node.js 22.13 or newer
- pnpm 12.29.0
- Git
- VS Code (recommended)

## Installation

From the repository root in Windows PowerShell:

    corepack enable
    corepack prepare pnpm@12.29.0 --activate
    pnpm install
    Copy-Item .env.example .env

If Corepack is unavailable, install the pinned package manager with:

    npm install --global pnpm@12.29.0

The first pnpm install creates the workspace lockfile. Commit pnpm-lock.yaml after dependency resolution so future installs can use frozen-lockfile mode.

## Environment variables

Copy .env.example to .env in the repository root.

| Variable | Default | Description |
| --- | --- | --- |
| PORT | 3001 | HTTP and Socket.IO server port |
| HOST | 127.0.0.1 | Backend bind address |
| CLIENT_ORIGIN | http://localhost:5173 | Browser origin allowed by HTTP and Socket.IO CORS |
| VITE_SERVER_URL | http://localhost:3001 | Backend URL used by the browser socket service |

These are local development values only. Do not commit .env or place credentials in VITE_ variables. The VITE_SERVER_URL value is public browser configuration, not a secret.

## Run the application

Start both applications from the repository root:

    pnpm dev

Or start them separately in two PowerShell terminals:

Terminal 1 — backend:

    pnpm dev:server

Terminal 2 — frontend:

    pnpm dev:web

Open http://localhost:5173. The server health endpoint is http://localhost:3001/health.

The frontend performs a real Socket.IO connection and sends a typed ping when connected. A successful pong updates the Zustand round-trip display. If the server stops, the UI shows a reconnecting or disconnected state; Socket.IO retries according to the configured policy.

## Shared contracts

packages/contracts exports the client-to-server and server-to-client Socket.IO event maps, request/response types, and Zod schemas. Both applications depend on this workspace package. Build contracts before running either app; the root scripts do this automatically.

packages/game-engine is deliberately only a scaffold in Phase 1. Deterministic game rules and the authoritative state machine arrive in Phase 3.

## Quality checks

    pnpm lint
    pnpm typecheck
    pnpm test
    pnpm build

The server integration test starts an ephemeral HTTP server, checks /health, opens a real Socket.IO client connection, sends ping, and asserts the matching pong response.

## Development notes

- The backend starts as one process. No Redis or database is required in Phase 1.
- Guest profile preferences are stored in browser localStorage.
- Only the browser's connection preferences are persisted. Room and gameplay state will have separate stores later.
- The server validates all ping payloads using the shared Zod schema.
- See docs/architecture.md and docs/socket-events.md for the current boundaries and event contract.
