# Vercel Hobby migration — implementation status

This branch is an in-progress migration. It is intentionally not a production release and must not be deployed until the persistence and multi-instance work below is complete.

## Confirmed target

- One Vercel Services project named `skribbly`.
- `server`: Express 5 / Socket.IO backend, public at `/api/*`.
- `web`: Vite frontend, public at `/`.
- No Vercel service-to-service bindings. The browser uses the same-origin public route; Redis is an external data service.
- Vercel Hobby only. No paid Vercel features or paid hosting services.
- Existing Render deployment remains the rollback target.

## Vercel routing and transport

The root `vercel.json` defines the two services. The backend entrypoint is `apps/server/src/vercel.ts`; unlike the local `src/index.ts`, it exports the HTTP server and never calls `listen()`.

The public Socket.IO endpoint is:

```text
/api/socket-io/socket.io
```

The Vercel browser build must set:

```text
SKRIBBLY_DEPLOY_TARGET=vercel
VITE_SERVER_URL=same-origin
```

In this mode the client connects to `window.location.origin`, uses the Vercel Socket.IO path and requests only the WebSocket transport. Local development remains unchanged and continues to use the configured local backend URL and polling-first transport.

The backend accepts health probes at both the existing local paths and the Vercel paths:

- `/health`, `/health/live`, `/health/ready`
- `/api/health`, `/api/health/live`, `/api/health/ready`

Production and Preview must each have a correct `CLIENT_ORIGIN`. If it is not explicitly configured, the Vercel entrypoint derives it from Vercel's deployment URL variables. Set `NODE_ENV=production` for the Vercel server service.

## Critical release blocker: durable multiplayer state is not implemented yet

The existing product managers are process-local:

- `RoomManager` owns room, code, player, session-token and socket-membership Maps.
- `GameSessionManager` owns active game sessions, clocks, scheduled phase tasks, chat, scores, participants and frozen standings.
- `DrawingSessionManager` owns drawing history, sequence numbers, active strokes, duplicate protection and rate-limit buckets.

Adding a Socket.IO Redis adapter by itself would only distribute Socket.IO broadcasts. It would not make these authoritative manager Maps durable or shared. Do not deploy the application as a working multiplayer product until the managers use shared state and all mutation paths have been made safe across instances.

The Redis persistence phase must cover:

1. Room codes, membership, session-token lookup, host and readiness changes.
2. Authoritative game snapshot, private drawer state, scores, word selection and participant standings.
3. Drawing operations, sequence high-water marks, active stroke cancellation, undo and clear barriers.
4. Absolute phase deadlines and deterministic recovery after a Function restart; do not rely on an in-memory timer as the source of truth.
5. Atomic/idempotent command handling so two Function instances cannot apply the same mutation twice or make conflicting state transitions.
6. Cross-instance Socket.IO event fan-out and player presence/heartbeat expiry.
7. Reconnection and full room/game/drawing restoration after forced disconnect, reload, deployment rollover or the 300-second Function lifetime.

Use the existing free Upstash Redis database only after the adapter and concurrency model have been implemented. Keep all Upstash credentials in server-side Vercel environment variables; never expose them via `VITE_*`.

## Environment variables for a later Vercel preview

Server service:

- `NODE_ENV=production`
- `CLIENT_ORIGIN` — exact HTTPS origin for the deployed browser client (or use Vercel deployment URL derivation in the server entrypoint).
- Existing `SOCKET_*` and `GAME_*` settings from `.env.example`.
- Redis server-side credentials once the persistent repository implementation is ready.

Web service:

- `SKRIBBLY_DEPLOY_TARGET=vercel`
- `VITE_SERVER_URL=same-origin`

Do not set `PORT` or `HOST` for the Vercel Function entrypoint. Those remain relevant to the local Node server only.

## Required verification before any deployment

- Validate the Vercel Services configuration and independently build both services from the workspace lockfile.
- Run `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:e2e` and `pnpm build`.
- Run E2E against Vercel's local Services runtime (`vercel dev`) with at least two independent browser contexts.
- Verify WebSocket-only handshakes at `/api/socket-io/socket.io`.
- Exercise create/join/ready/start, private word visibility, drawer rotation, drawing/eraser/undo, chat/guess scoring, round completion and podium.
- Force WebSocket termination and reconnect a client to a different Function instance; verify complete Redis-backed recovery.
- Exercise two Function instances concurrently and verify atomic game/drawing mutations and cross-instance broadcasts.
- Verify Vercel preview deployment and public production-equivalent behavior before considering a production release.

## Deployment policy

Do not create a production deployment from this branch while the durable multiplayer-state blocker remains. Do not change, pause or delete Render. Do not enable paid plans, trials, add-ons or billing.
