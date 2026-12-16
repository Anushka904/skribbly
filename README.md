# Skribbly

Skribbly is a real-time multiplayer drawing and guessing game inspired by Skribbl.io. It combines a server-authoritative multiplayer game engine with an illustrated, paper-like interface, synchronized drawing, chat, guessing, scoring and a post-game winner podium.

## Current product

- Private multiplayer rooms with six-character codes and invitation URLs.
- Server-owned player sessions, room membership, presence, readiness, host controls and settings.
- Host-started matches with private word selection, per-turn deadlines, deterministic drawer rotation and server-authoritative score awards.
- Live chat, close-guess feedback, correct-guess announcements, hints and a live leaderboard.
- A normalized vector drawing protocol with mouse/touch/pointer input, brush, eraser, undo, clear, ordered acknowledgements, replay and snapshot recovery.
- A final results screen with a ranked top-three podium and full final standings.
- Host-only **Play again** and **Back to lobby** actions.
- Responsive layouts and reduced-motion-aware celebrations.

The backend is designed for an initial **single-instance production deployment**. Rooms, sessions, active games, drawing histories, chat, rate-limit buckets and frozen results are process-local and are cleared by a backend restart. Production hosting, security controls, health checks, graceful shutdown, monitoring guidance and deployment configuration are documented in [docs/production-deployment.md](docs/production-deployment.md).

## Technology stack

| Area | Technologies |
| --- | --- |
| Web client | React 19, TypeScript, Vite, Tailwind CSS v4, Motion, Zustand |
| Server | Node.js, Express 5, Socket.IO |
| Shared contracts | TypeScript, Zod |
| Game engine | Framework-independent TypeScript finite-state machine |
| Tests | Vitest, real Socket.IO integration clients, Playwright |
| Workspace | pnpm 12.29.0 monorepo |

Node.js 24.24.0 is pinned for the production build and CI. The supported package engine range is Node.js >=22.13.0 and <25.

## Repository structure

```text
apps/
  web/                  React application, pages, stores and browser services
  server/               Express, Socket.IO handlers and session managers
packages/
  contracts/            Shared event types, Zod schemas and acknowledgements
  game-engine/          Game state, transitions, turns, scoring and deadlines
docs/
  architecture.md
  socket-events.md
  drawing-protocol.md
  gameplay-chat-scoring.md
```

The dependency direction is `apps -> packages`. Shared packages do not import application code. The game engine does not depend on React, Express, Socket.IO or browser APIs.

## Local setup

Prerequisites: Node.js 24.24.0 (or another supported Node 22/24 release), Corepack, pnpm 12.29.0 and Git.

From the repository root:

```bash
corepack enable
corepack prepare pnpm@12.29.0 --activate
pnpm install --frozen-lockfile
```

Copy the example environment file to the repository root:

**Windows PowerShell**
```powershell
Copy-Item .env.example .env
```

**macOS / Linux**
```bash
cp .env.example .env
```

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3001` | HTTP and Socket.IO port |
| `HOST` | `0.0.0.0` | Bind address; lets other devices on the local network reach the server |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Allowed web-client origin |
| `VITE_SERVER_URL` | `http://127.0.0.1:3001` | Server URL used by the browser socket client |
| `GAME_WORD_SELECTION_MS` | `15000` | Word-selection deadline in milliseconds |
| `GAME_ROUND_RESULTS_MS` | `3000` | Delay before the next turn |
| `GAME_DRAWER_RECONNECT_GRACE_MS` | `5000` | Time allowed for a disconnected drawer to reconnect |
| `GAME_DRAWING_DURATION_OVERRIDE_MS` | `0` | Optional server-side test override; zero uses the room's drawing-time setting |

Do not commit `.env` or put private credentials in `VITE_*` variables. Vite variables are exposed to the browser. Game timing and authorization decisions remain server-owned.

### Start the application

Start the web client and server together:

```bash
pnpm dev
```

Or use separate terminals:

```bash
# Terminal 1 — server
pnpm dev:server

# Terminal 2 — web client
pnpm dev:web
```

Open [http://localhost:5173](http://localhost:5173). The server health check is [http://127.0.0.1:3001/health](http://127.0.0.1:3001/health); it should return JSON containing `"status": "ok"`.

### Local-network phone testing

For a phone on the same Wi-Fi network:

1. Keep `HOST=0.0.0.0` in the repository-root `.env`.
2. Open Vite on the computer's LAN address, for example `http://192.168.x.x:5173`.
3. Allow inbound TCP traffic to ports 5173 and 3001 in the computer firewall.
4. Confirm the phone and computer are on the same network.

The server's private-LAN origin allowance is for development only. This setup does not replace HTTPS or production-origin configuration.

## Room and gameplay flow

1. A player chooses a nickname and illustrated avatar, then creates a room or joins with a room code / invite URL.
2. Each connected player marks themselves ready. Only the host can start, and at least two connected players must be ready.
3. Room settings and the match's initial player order are captured by the server.
4. The assigned drawer receives private word choices. The other players receive only the public game snapshot.
5. The drawer chooses one candidate. The server validates player identity, phase, candidate and state version before starting the drawing deadline.
6. The selected word is sent only to the drawer. Other players see the masked word and synchronized drawing.
7. Chat guesses are classified by the server. Correct answers are not echoed as raw chat text; the server sends a correct-guess event and awards points to the guesser and drawer.
8. The server ends the turn when the deadline expires or all eligible connected guessers have answered. It publishes a round summary and advances the next turn.
9. Drawer order rotates between rounds. When all configured turns finish, the server freezes final results and broadcasts `GAME_OVER`.

## Drawing protocol

The browser sends normalized coordinates and vector operations. The server checks the current room member, game ID, game state version, drawer identity, phase, deadline, payload limits and rate limits before assigning an authoritative sequence number and broadcasting an accepted operation.

The existing drawing protocol supports:

- Brush and eraser strokes.
- Pointer input and touch-friendly controls.
- Ordered stroke start, point-batch and stroke-end operations.
- A bounded point count, bounded batches and payload validation.
- Undo of the latest completed stroke and clear with a non-undoable history barrier.
- Server snapshots, operation replay, late-join recovery and reconnect recovery.
- Drawer-only authorization; observers cannot alter the shared board.

See [docs/drawing-protocol.md](docs/drawing-protocol.md) for event payloads, limits, ordering and recovery rules. The browser implementation is under `apps/web/src/features/drawing`.

## Final results, Play again and Back to lobby

The server records the match participants when a game starts: player ID, nickname, avatar and join order. It tracks each participant as active, disconnected or left. When the game ends, it freezes each participant's final score, rank, placement and participation status. The podium is rendered from this frozen server result, not reconstructed from the room's current player list.

A participant who leaves during the match remains in the final standings and is labelled as having left. A disconnected participant remains visible. Reconnecting after `GAME_OVER` restores the same frozen result payload while the server process and room session remain alive.

Only the room host can choose a shared post-game action:

**Play again**
- Starts a new server-authoritative game in the same room.
- Creates a new game ID and fresh game, turn, score, drawing, chat and timer state.
- Retains the room code, settings, host and connected player sessions.
- Resets readiness and gives the new match a fresh initial drawer.

**Back to lobby**
- Ends the previous game instance and cancels its outstanding game timers.
- Clears the previous drawing session and game state.
- Retains the room, code, settings, host and player sessions.
- Resets readiness and navigates every connected room member back to the lobby.

Old game IDs are rejected by the new session. These room and result records are still process-local; they are not durable across a server restart.

## Validation and test commands

Run the required checks from the repository root:

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
pnpm build
```

- `pnpm test` runs contract, game-engine, server and web unit/integration tests.
- Server integration tests use real Socket.IO clients and an injected manual scheduler for deterministic deadline and lifecycle assertions.
- Playwright E2E tests use actual browser contexts connected to a real local backend. Multiplayer scenarios use separate browser contexts rather than a mocked backend.
- The chat journey checks message delivery in rendered chat logs and includes viewport checks for widths from 320px through 1920px.
- The game reset journey exercises Play again and Back to lobby through the visible UI with two independent browser sessions.
- The CI workflow installs Chromium, Firefox and WebKit and runs the complete E2E suite three times consecutively.

### Install Playwright browser engines

```bash
pnpm exec playwright install --with-deps chromium firefox webkit
```

Run the complete cross-browser E2E suite:

```bash
pnpm test:e2e
```

The configured projects are `chromium`, `firefox` and `webkit`. The local runner uses the same backend/frontend startup commands as CI. When a browser engine is unavailable locally, install it with the command above rather than silently skipping that project.

## Accessibility and performance gates

The browser suite includes an accessibility smoke pass for the primary entry and lobby flows. It checks named controls and links, programmatic labels for visible form fields, the dialog name, keyboard focus containment/restoration, visible keyboard focus, and a 4.5:1 text-contrast floor for modal and window title bars. These automated checks are targeted regression guards; they are not a substitute for a full WCAG 2.2 AA audit or assistive-technology review.

The web production build also checks the compressed size of the initial static dependency graph. The current budgets are 300 KiB for initial JavaScript and 100 KiB for initial CSS (gzip). Lazy-loaded page chunks are kept outside the initial-load budget and remain visible in the Vite build output.

Before public release, perform a keyboard-only pass through room creation, joining, lobby settings, chat, word selection, game-over actions and sharing. Also test with a screen reader (NVDA or VoiceOver), browser zoom at 200% and 400%, and forced-colours/high-contrast settings. Record any remaining issues rather than treating a passing smoke test as WCAG certification.

## Mobile device checklist

Browser viewport tests do not prove physical Android or iOS behaviour. On actual devices, manually verify:

- Android Chrome and iOS Safari room creation/joining and reconnect behaviour.
- Brush and eraser touch input, pointer cancellation and canvas coordinates after resize/orientation changes.
- Drawing board behaviour at device pixel ratios above 1.
- Chat input and keyboard opening/closing while preserving the active guess.
- Safe-area insets, bottom controls, scrolling and accidental page movement during drawing.
- Reconnection after a network interruption and after the phone backgrounds the browser.

The physical-device checks must be recorded separately from Playwright viewport results.

## Production deployment and operations

Phase 2 prepares (but does not execute) the production deployment.

- Architecture: Vercel static frontend + one always-on Render Node Web Service for Socket.IO.
- The Render Blueprint is `render.yaml`; the Vercel build/output configuration is `vercel.json`.
- Production environment variables and provider setup are documented in [docs/production-deployment.md](docs/production-deployment.md).
- Production CI is protected by a manual, main-only workflow in `.github/workflows/deploy-production.yml`; Render auto-deploy is off.
- Backend readiness/liveness endpoints: `/readyz` and `/livez`. The Phase 1 `/health` contract is retained for the client diagnostic.
- Production requires an explicit HTTPS `CLIENT_ORIGIN` allowlist and a Vercel build-time `VITE_SERVER_URL` that points at a public HTTPS backend origin.
- The initial deployment must stay at one backend instance. Rooms and active matches do not survive a backend restart; players must create/join a room again after a process replacement.

No hosting account, paid plan, domain, DNS record, deploy hook, secret or live deployment has been created by this repository change. Physical-device Android/iOS and assistive-technology testing remain release checklist items.

## Troubleshooting

**The web page loads, but room creation or sockets fail.** Check that the server is running, `/health` responds, `CLIENT_ORIGIN` matches the browser origin, and `VITE_SERVER_URL` points to the server.

**A phone cannot connect.** Use the computer's LAN IP rather than `localhost`, keep `HOST=0.0.0.0`, verify both devices share Wi-Fi and allow the server ports through the firewall.

**A player sees a reconnecting state.** Keep the backend running and allow the Socket.IO reconnect process to complete. Session and game state are in memory and are lost on server restart.

**The drawing canvas says it is restoring.** Wait for the authoritative drawing history to load. If the drawing status becomes an error, use the board's retry-sync control. Only the current drawer can submit strokes.

**Playwright cannot launch a browser.** Install all configured engines with `pnpm exec playwright install --with-deps chromium firefox webkit`.

## Documentation

- [docs/architecture.md](docs/architecture.md) — workspace boundaries, authoritative game session and phase transitions.
- [docs/socket-events.md](docs/socket-events.md) — shared typed room, game, chat and drawing event contracts.
- [docs/drawing-protocol.md](docs/drawing-protocol.md) — drawing protocol, operation semantics, limits and recovery.
- [docs/gameplay-chat-scoring.md](docs/gameplay-chat-scoring.md) — chat, guessing, scoring, rate limits and hints.

Hosting architecture, security hardening, production configuration, monitoring and deployment are intentionally left to the next phase.
