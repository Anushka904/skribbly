# Skribbly

Skribbly is a real-time multiplayer drawing and guessing game inspired by the playful spirit of Skribbl.io. It is being built in phases with a server-authoritative game engine and a hand-drawn, paper-inspired browser interface.

## Current implementation

### Phase 1 — foundation

- pnpm TypeScript monorepo
- React, Vite, Tailwind CSS, Motion, Zustand
- Express and Socket.IO server
- Shared socket contracts and Zod validation
- Guest profile and preferences
- Server health endpoint and ping/pong connection check

### Phase 2 — rooms and lobby

- Private room creation with collision-checked six-character codes
- Joining by room code or invitation URL
- Server-issued stable guest session credentials for lobby reconnection
- Server-owned room/player membership, presence, readiness and settings
- Host-only settings updates and basic kick controls
- Host transfer after a 20-second disconnect grace period
- Disconnected member expiry after 60 seconds
- Responsive lobby, player cards, copy/share invitation controls
- Three-independent-browser Playwright lobby scenario and real Socket.IO integration tests

The backend is a single process with an in-memory room store. Active rooms and sessions are intentionally lost on server restart. Redis, PostgreSQL, accounts, public matchmaking, drawing and gameplay are not yet implemented.

## Technology stack

- React 19, TypeScript, Vite, Tailwind CSS v4, Motion, Zustand
- Node.js, Express 5, Socket.IO, Zod
- pnpm workspaces
- Vitest for unit and integration tests
- Playwright for real-browser end-to-end tests

## Repository structure

    apps/web                 React browser application
    apps/server              Express and Socket.IO server
    packages/contracts      Shared event types and Zod schemas
    packages/game-engine    Framework-independent game rules package
    docs                     Architecture and socket event documentation

The dependency direction is apps -> packages. Shared packages never import application code. The game engine remains independent of UI, networking and persistence.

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

The committed pnpm-lock.yaml makes installs reproducible. Use "pnpm install --frozen-lockfile" for a strict dependency install after the first setup.

## Environment variables

Copy .env.example to .env in the repository root.

| Variable | Default | Description |
| --- | --- | --- |
| PORT | 3001 | HTTP and Socket.IO server port |
| HOST | 127.0.0.1 | Backend bind address |
| CLIENT_ORIGIN | http://localhost:5173 | Browser origin allowed by HTTP and Socket.IO CORS |
| VITE_SERVER_URL | http://localhost:3001 | Backend URL used by the browser socket service |

Do not commit .env or place credentials in VITE_ variables. VITE_SERVER_URL is public browser configuration, not a secret.

## Run the application

Start both applications from the repository root:

    pnpm dev

Or start them separately in two PowerShell terminals:

Terminal 1 — backend:

    pnpm dev:server

Terminal 2 — frontend:

    pnpm dev:web

Open http://localhost:5173. The API health endpoint is http://localhost:3001/health.

## How rooms work

1. Enter a nickname and select an avatar on the home page.
2. Create a room, or choose Join with a code.
3. Share the six-character code or invitation URL (/room/AB12CD).
4. Players see the same lobby roster, readiness and settings.
5. The host can change settings and remove regular members. Everyone can toggle their own ready status.
6. Leave the room using the lobby's Leave room control.

The correct room snapshot is sent only to current room members. The browser receives an opaque server-issued room session token and stores it in localStorage for reconnecting after refresh. The server does not trust the browser's stored player ID; the token is resolved against the in-memory session registry. Socket IDs are transport identifiers and are not used as player identities.

A player who disconnects is marked offline and unready. The host transfer grace period is 20 seconds; disconnected membership expires after 60 seconds. Reconnecting within the grace period restores the same player. These timers are process-local and do not survive a server restart.

## Quality checks

    pnpm lint
    pnpm typecheck
    pnpm test
    pnpm build

For browser tests, install Chromium once:

    pnpm exec playwright install chromium

Then run:

    pnpm test:e2e

The room Playwright test opens three independent browser contexts (separate pages, cookies and local storage), creates a private room in one, joins by code in another and invitation URL in the third, verifies synchronized player presence and readiness, changes a host setting and checks it in both guest browsers, reloads one guest to verify session restoration, then leaves and verifies roster updates.

The Vitest room integration test uses three independent Socket.IO clients against a real in-process HTTP/Socket.IO server. It exercises create, join, snapshot synchronization, readiness, settings propagation, non-host permission rejection, invalid codes, duplicate membership and leave behavior.

## Documentation

- docs/architecture.md — module boundaries, room lifecycle and reconnection model
- docs/socket-events.md — shared typed socket event contract
