# Skribbly — Vercel Hobby deployment

## Hosting layout

- Vercel project: `skribbly`.
- `server`: Node.js Socket.IO server in the Vercel Container Runtime, publicly routed under `/api/*`.
- `web`: Vite frontend, publicly routed under `/*`.
- The container builds from the monorepo root so it can include the contracts and game-engine workspace packages.
- Render remains available as the rollback deployment. This migration branch does not modify `main`.

## Vercel settings

The root `vercel.json` defines both services and routes the browser's same-origin requests to the appropriate service.

The browser build uses:

```text
SKRIBBLY_DEPLOY_TARGET=vercel
VITE_SERVER_URL=same-origin
```

The container starts `apps/server/dist/index.js`, binds to `0.0.0.0:$PORT`, and configures Socket.IO at:

```text
/api/socket-io/socket.io
```

The server derives the client origin from Vercel's deployment environment variables; `CLIENT_ORIGIN` is used as a fallback. Local development continues to use its existing Node server and Socket.IO path.

## Free-plan limits

Vercel lists Hobby at $0/month. The current included Fluid Compute limits are 4 active CPU hours, 360 GB-hours of provisioned memory and 1 million Function invocations; the Container Registry includes 10 GB. Hobby projects are paused when included usage limits are exceeded rather than automatically switching to Pro billing. These quotas are shared at the team level and are not unlimited. Monitor usage in Vercel before sharing the game widely.

## Important multiplayer limitation

The current authoritative managers are still in-memory:

- `RoomManager`: room codes, session tokens, membership and host/readiness state.
- `GameSessionManager`: match state, scores, chat, phase deadlines and standings.
- `DrawingSessionManager`: strokes, operation sequence, undo history and deduplication.

The Container Runtime fixes the server packaging/runtime mismatch, but it does not turn these Maps into shared Redis state. Vercel may run multiple container instances, and an instance restart loses its in-memory rooms and games. Cross-instance multiplayer and reliable recovery still require a shared Redis-backed state repository, atomic mutations and cross-instance Socket.IO fan-out. The current Upstash credentials are configured server-side but are not yet consumed by these managers.

Do not describe cross-instance multiplayer, restart recovery or production game durability as verified until that work and the corresponding tests are complete.

## Release verification

- Build the Vercel Container service and Vite web service.
- Confirm `/api/health` returns HTTP 200.
- Confirm the WebSocket handshake succeeds at `/api/socket-io/socket.io`.
- Exercise create/join/ready/start, drawing/eraser/undo, chat/guess scoring, reconnect, round completion and podium.
- Test more than one concurrent game session and test instance termination/reconnect after the Redis state layer is implemented.

## Cost and rollback policy

- Stay on Vercel Hobby and Upstash Free.
- Do not add a payment method, start a trial, or enable paid upgrades.
- Render remains untouched until the Vercel version is verified.
