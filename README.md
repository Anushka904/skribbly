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
- Server-issued guest session credentials for refresh recovery
- Server-owned room/player membership, presence, readiness and settings
- Host-only settings updates and kick controls
- Host transfer after a disconnect grace period
- Responsive lobby and three-independent-browser E2E tests

### Phase 3 — authoritative game lifecycle

- Framework-independent game engine with a finite state machine
- Host-only game start, requiring two connected and ready players
- Deterministic turn order with rotating first drawer each round
- Built-in English word bank and custom-word support
- Drawer-only word choices and selected-word delivery
- Server-owned selection and drawing deadlines
- Public game snapshots with private drawer payloads
- Automatic turn/round progression and GAME_OVER
- Current drawer disconnect grace and leave/removal handling
- Three-client Socket.IO lifecycle tests and three-browser Chromium E2E

Phase 3 deliberately does not include drawing canvas, stroke synchronization, chat, guessing, hints or scoring. Scores initialize to zero so later phases can extend the engine without changing its state ownership.

The backend remains a single process with in-memory rooms and games. A server restart clears active rooms, sessions and games. Redis and persistent storage are intentionally deferred.

## Technology stack

- React 19, TypeScript, Vite, Tailwind CSS v4, Motion, Zustand
- Node.js, Express 5, Socket.IO, Zod
- pnpm workspaces
- Vitest for unit and integration tests
- Playwright for real-browser end-to-end tests

## Repository structure

    apps/web                 React browser application
    apps/server              Express, Socket.IO, rooms and game session service
    packages/contracts      Shared event types and Zod schemas
    packages/game-engine    Framework-independent game rules and state machine
    docs                     Architecture and socket event documentation

The dependency direction is apps -> packages. Shared packages never import application code. The game engine does not depend on React, Express, Socket.IO or browser APIs.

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

Use pnpm install --frozen-lockfile after dependencies have been resolved and committed.

## Environment variables

Copy .env.example to .env in the repository root.

| Variable | Default | Description |
| --- | --- | --- |
| PORT | 3001 | HTTP and Socket.IO server port |
| HOST | 127.0.0.1 | Backend bind address |
| CLIENT_ORIGIN | http://localhost:5173 | Browser origin allowed by HTTP and Socket.IO CORS |
| VITE_SERVER_URL | http://localhost:3001 | Backend URL used by the browser socket service |
| GAME_WORD_SELECTION_MS | 15000 | Server word-selection deadline in milliseconds |
| GAME_ROUND_RESULTS_MS | 3000 | Server transition delay after each drawing turn |
| GAME_DRAWER_RECONNECT_GRACE_MS | 5000 | Grace period before a disconnected drawer is skipped |
| GAME_DRAWING_DURATION_OVERRIDE_MS | 0 | Optional test override; zero uses each room's drawingTime |

Do not commit .env or place credentials in VITE_ variables. These game timing values are server configuration, not values supplied by clients.

## Run the application

Start both applications from the repository root:

    pnpm dev

Or start them separately in two PowerShell terminals:

Terminal 1 — backend:

    pnpm dev:server

Terminal 2 — frontend:

    pnpm dev:web

Open http://localhost:5173. The API health endpoint is http://localhost:3001/health.

## How rooms and games work

1. Enter a nickname and select an avatar on the home page.
2. Create a room or join using a six-character room code/invitation URL.
3. Players set themselves ready. The host starts only when at least two connected members are ready.
4. The server freezes the room settings and player order for the game.
5. The assigned drawer receives private word choices. Other clients only receive the public state.
6. The drawer chooses one candidate; the server validates identity, phase, candidate and state version.
7. The server starts the drawing deadline and sends the word only to the drawer.
8. When drawing time expires, the server ends the drawing phase, enters round results, and advances to the next turn. The selected word remains private in this phase.
9. The first drawer rotates by one position each new round. The game ends after every eligible turn in all configured rounds.

The game page now hosts the Phase 4.2 interactive drawing board. The current drawer gets a private word, pointer-driven brush/eraser input and toolbar; other players receive the accepted drawing over the same socket. The frontend uses normalized vector strokes, ordered acknowledgements, replayable snapshots and a high-DPI two-layer canvas. Chat, guessing, hints and scoring remain later work.

## Game state and privacy

The authoritative engine lives in packages/game-engine and has no transport or browser dependencies. The server's GameSessionManager coordinates it with the existing RoomManager and Socket.IO delivery.

Public GameSnapshot payloads contain phase, round/turn, drawer ID, player order, zero-initialized scores, state version, deadlines and a masked word length where appropriate. They never contain the selected secret word or unselected candidates. Room snapshots and settings-update events are personalized: only the current host receives customWords; guests receive an empty customWords array.

Only the current drawer's socket receives game:word:options during WORD_SELECTION and game:word:private during DRAWING. The game action acknowledgement, game:snapshot, phase/turn events, round events and final event remain public-only and secret-free. Phase 3 keeps the selected word private through ROUND_RESULTS and GAME_OVER; reveal behavior can be deliberately added in a later phase.

The phase machine is WAITING -> WORD_SELECTION -> DRAWING -> ROUND_RESULTS -> WORD_SELECTION, ending at GAME_OVER. Turn numbers are one-based positions in the current round order. The first drawer rotates by one position each new round. COMBINATION alternates Normal and Hidden policy by turn: odd turns Normal, even turns Hidden. Actual hint revelation remains a later phase.

Word selection defaults to 15 seconds and auto-selects an assigned candidate when no choice arrives. Drawing uses the room's configured drawingTime. Round results default to 3 seconds. A disconnected drawer has a separate 5-second reconnect grace period. Deadlines are server timestamps and server timers determine progression. The browser countdown only displays time remaining.

The room and game store are process-local. Room settings are locked and new members are not admitted after a game begins. Reconnect restores an existing member to the current public game snapshot; a current drawer also receives the private word state if applicable. A backend restart clears all active sessions and games.

## Phase 4.1 drawing backend

The server maintains one drawing session per active game turn. The current drawer submits normalized brush/eraser strokes and point batches through the existing Socket.IO connection. The backend validates the room member, game ID, game state version, drawer identity, phase, deadline, payload limits and rate limit before assigning a sequence and broadcasting the accepted operation.

Undo removes the most recent completed visible stroke. Clear removes all visible strokes and creates a non-undoable history barrier. Incomplete strokes are discarded on drawer disconnect or turn end. Reconnecting members receive a per-turn history snapshot with visible strokes, ordered operations and a sequence boundary.

See [docs/drawing-protocol.md](docs/drawing-protocol.md) for the protocol, limits, replay model and reconnection ordering. The Phase 4.2 browser implementation lives in `apps/web/src/features/drawing` and includes a small Zustand store, pointer input hook, serialized request queue, canvas renderer, accessible tool controls and history recovery.

## Quality checks

    pnpm lint
    pnpm typecheck
    pnpm test
    pnpm build

For browser tests, install Chromium once:

    pnpm exec playwright install chromium

Then run:

    pnpm test:e2e

The multiplayer lobby test uses three separate browser contexts. The game lifecycle test uses three separate browser contexts to create/join a room, ready all players, start a two-round game, prove only one session sees word choices and the selected word each turn, observe the synchronized server-driven deadlines and transitions, and verify that all three sessions reach GAME_OVER.

The server game integration test uses three real Socket.IO clients and an injected manual scheduler to verify host start permissions, word privacy, unauthorized/stale word choices, automatic selection timeout, drawing timeout, the full two-round rotation and final completion without relying on long wall-clock sleeps.

## Documentation

- docs/architecture.md — workspace boundaries, authoritative game session and phase transitions
- docs/socket-events.md — shared typed room, game and drawing event contracts
- docs/drawing-protocol.md — Phase 4.1 drawing protocol, operation semantics, limits and recovery


## Phase 5 — chat, guessing, hints and scoring

The active game now includes real-time chat and guess classification. The server compares messages against its private selected word, suppresses raw correct answers, sends close-guess feedback only to the submitting player, and awards speed-based points to correct guessers plus a fixed drawer reward.

The live leaderboard is projected from authoritative game scores. Normal turns progressively reveal selected letters using the existing game scheduler; Hidden turns do not reveal letters, and Combination mode follows the existing per-turn policy. The selected word is broadcast only in the explicit round-summary event after the server has entered ROUND_RESULTS.

See [docs/gameplay-chat-scoring.md](docs/gameplay-chat-scoring.md) for scoring, normalization, rate limits, hints and word-privacy rules.


## Phase 6.1 — illustrated midnight sketchbook visual identity

The Phase 6.1 frontend refresh gives Skribbly a cohesive charcoal-green, olive and warm-paper visual language across the home screen, room lobby and live game. The game state, Socket.IO contracts, server-authoritative scoring and drawing protocol remain owned by the existing application layers.

The visual system uses deep charcoal green (`#222921`), dark forest olive (`#303B2E`), forest (`#465641`), moss (`#66765D`), sage (`#A3B196`), warm ivory (`#F2EBDD`), aged paper (`#E5DDCA`) and muted star gold (`#D6BF83`). Fraunces is used for display headings and DM Sans for interface text.

The four illustration assets were generated in Creative Claw using the four supplied reference images and Nano Banana 3 at 1K. Their permanent Creative Claw library URLs are currently referenced by the frontend stylesheet; they are not yet vendored into the repository as local binary files.

See [docs/visual-identity.md](docs/visual-identity.md) for the tokens, artwork roles, asset provenance and layout rules.


## Phase 6.1 — illustrated midnight sketchbook

The frontend now uses a charcoal/olive and warm-paper visual system across the home page, multiplayer lobby and live game. The home hero uses the moonlit illustration; the bunny mascot appears in profile and selected waiting/result states; the drawing canvas stays a clean, undecorated paper surface. See [docs/phase-6-1-visual-system.md](docs/phase-6-1-visual-system.md) for the palette, typography, locally stored illustration files and asset provenance.
