# Skribbly production deployment and operations

This document prepares a public release without deploying it, creating accounts, purchasing a plan, registering a domain, changing DNS or storing provider credentials in Git.

## 1. Recommended hosting topology

- **Frontend:** Vercel static hosting for the Vite output in `apps/web/dist`.
- **Backend:** one always-on Render Node Web Service running Express and Socket.IO.
- **Region:** Singapore is the closest currently documented Render region to the initial India/Asia audience. Confirm the audience distribution before launch; latency is determined by both player-to-frontend and player-to-backend paths.
- **Database/Redis:** not required for the initial no-account game. Rooms, sessions, active matches, chat history, drawing history, final standings, rate-limit buckets and timers live in backend process memory.
- **Instances:** exactly one Render instance. Do not turn on autoscaling or deploy a second instance.

The Socket.IO Redis adapter only forwards room/broadcast messages. It does not share RoomManager, GameSessionManager, DrawingSessionManager, session tokens, drawing histories or timers. Scaling to multiple instances requires a separate shared authoritative room/game store, cross-instance session lookup, owner/lease semantics, distributed timer coordination and recovery design. Do not scale horizontally by adding a Redis adapter alone.

### Provider selection and pricing

The Render Free web service sleeps after a period with no inbound traffic, and waking it can take around a minute. It is unsuitable for a real-time public multiplayer game: the first room creation or reconnect after an idle interval can stall. Use an always-on paid instance.

The Blueprint currently pins Render plan `1c-2g` (1 CPU / 2 GB RAM; about US$25/month at the time of this handoff) and `numInstances: 1`. Render also lists a smaller paid `0.5c-512mb` plan (about US$7/month); use it only after load-testing and monitoring memory under several concurrent rooms. Prices can change and may exclude bandwidth, workspace, tax or overage charges; verify the Render pricing page before creating the service. The current Render free plan is not a production recommendation.

Vercel is used only for the static frontend. Vercel Functions are not used as the Socket.IO backend: the backend needs a persistent Node process and long-lived inbound WebSocket connections.

## 2. Verified repository and runtime versions

- Monorepo root: repository root (`.`).
- Node: `.node-version` pins 24.24.0; root `engines.node` permits supported Node 22 and 24 majors.
- pnpm: 12.29.0, enforced by `packageManager` and CI.
- Render backend build command:

```bash
corepack enable
corepack prepare pnpm@12.29.0 --activate
pnpm install --frozen-lockfile
pnpm --filter @skribbly/contracts build
pnpm --filter @skribbly/game-engine build
pnpm --filter @skribbly/server build
```

- Render backend start command:

```bash
pnpm --filter @skribbly/server start
```

The start command runs the compiled Node output (`apps/server/dist/index.js`), not tsx watch or a development server.

- Vercel install command: `pnpm install --frozen-lockfile`
- Vercel build command: `pnpm --filter @skribbly/contracts build && pnpm --filter @skribbly/web build`
- Vercel output directory: `apps/web/dist`
- Vercel project root: `.` (repository root).
- Frontend build requires `VITE_SERVER_URL` to be a public HTTPS origin. Vite embeds this value at build time; changing it requires a new Vercel build/deployment.

The root `pnpm build` builds contracts, game-engine, server and web in dependency order. Use it for local release validation.

## 3. Render backend creation

1. Create or open a Render account and choose **New → Blueprint** (or create a Node Web Service manually).
2. Connect the repository and choose the eventual production branch `main`.
3. Use `render.yaml` from the repository root. Review the diff before applying it. The Blueprint contains one paid `1c-2g` web service in Singapore, one instance, `autoDeployTrigger: off`, and a `/readyz` health check.
4. Confirm the plan and price in the dashboard before accepting. This repository action has not created a Render account or service and does not incur a charge.
5. Set the `CLIENT_ORIGIN` environment variable in the Render dashboard after Vercel assigns the real production domain. Example:

```text
CLIENT_ORIGIN=https://skribbly.example
```

If the product intentionally supports both the Vercel domain and a custom domain, add both exact origins separated by commas. Do not use a wildcard, trailing path, or local/LAN address in production. Every entry must use HTTPS.
6. Keep the Blueprint's `HOST=0.0.0.0`, `NODE_ENV=production`, `TRUST_PROXY_HOPS=1`, and `GAME_DRAWING_DURATION_OVERRIDE_MS=0`. Render injects its port; the Node process reads `PORT` and binds to `0.0.0.0`.
7. Do not add a second instance, autoscaling, or Redis adapter.
8. When deployment has actually been authorized, inspect the build logs and confirm the service starts without environment validation errors.

### Render endpoints and transport

- `GET /livez`: process liveness; should return 200 while the process event loop is alive.
- `GET /readyz`: readiness; returns 200 while accepting work and 503 with `Retry-After` while draining.
- `GET /health`: backward-compatible Phase 1 response expected by the current frontend connection diagnostic.
- Socket.IO endpoint: `/socket.io/`; supports WebSocket and HTTP long-polling fallback. Browser handshakes must present an allowed `Origin`.
- TLS is terminated by Render's edge proxy. Public browser traffic uses HTTPS/WSS; the Node process receives the proxied request internally.
- Render sends SIGTERM on deployment/shutdown. The app marks readiness false, emits `server:restarting`, clears process-local game timers and closes Socket.IO/HTTP connections. The service shutdown grace period is configured to 60 seconds; the application has a shorter force-exit bound.

### Render environment variables

| Variable | Value / requirement |
|---|---|
| `NODE_ENV` | `production` |
| `PORT` | Injected by Render (default 10000); do not hard-code locally |
| `HOST` | `0.0.0.0` |
| `CLIENT_ORIGIN` | Exact HTTPS Vercel/custom origin(s), comma-separated |
| `TRUST_PROXY_HOPS` | `1` for Render's single trusted proxy layer |
| `MAX_SOCKET_CONNECTIONS` | `300` initial cap; review against plan/load tests |
| `SOCKET_RATE_LIMIT_WINDOW_MS` | `60000` |
| `ROOM_CREATE_RATE_LIMIT` | `5` per socket/window |
| `ROOM_JOIN_RATE_LIMIT` | `15` per socket/window |
| `ROOM_SETTINGS_RATE_LIMIT` | `30` |
| `ROOM_READY_RATE_LIMIT` | `30` |
| `GAME_ACTION_RATE_LIMIT` | `30` |
| `GAME_STATE_RATE_LIMIT` | `20` |
| `CHAT_HISTORY_RATE_LIMIT` | `20` |
| `GAME_WORD_SELECTION_MS` | `15000` |
| `GAME_ROUND_RESULTS_MS` | `3000` |
| `GAME_DRAWER_RECONNECT_GRACE_MS` | `5000` |
| `GAME_DRAWING_DURATION_OVERRIDE_MS` | `0` |

## 4. Vercel frontend creation

1. Create a Vercel project from the repository.
2. Set **Root Directory** to `.` (the monorepo root).
3. Select the Vite framework preset (or configure the commands below explicitly).
4. Use:
   - Install: `pnpm install --frozen-lockfile`
   - Build: `pnpm --filter @skribbly/contracts build && pnpm --filter @skribbly/web build`
   - Output: `apps/web/dist`
5. Set Production environment variable:

```text
VITE_SERVER_URL=https://<your-render-service>.onrender.com
```

Use the actual public Render URL, without `/socket.io`, a path, query, or credentials. The production Vite config rejects HTTP, loopback, private IP, and path-bearing URLs.
6. Set the Vercel production branch to `main`.
7. For Preview deployments, do not point feature-branch previews at the production multiplayer backend. Either disable preview deployments until a separate staging backend is provisioned, or provide Preview environment variable `VITE_SERVER_URL` pointing to that separate staging service and add that preview origin only to the staging backend's allowlist. Do not broaden the production `CLIENT_ORIGIN` allowlist to arbitrary preview subdomains.
8. Vercel Git integration produces the static deployment for the production branch after the repository is merged and Vercel is configured. Verify the produced deployment's environment variable and output directory in the dashboard.

## 5. Deployment sequence and production smoke checklist

After Phase 2 is merged/approved and the actual services are configured, follow this order:

1. Create the Render service from `render.yaml`, then set the actual Vercel origin in `CLIENT_ORIGIN`.
2. Deploy the backend manually in Render (auto-deploy is off).
3. Confirm the Render deploy is healthy and verify:

```bash
curl -i https://<your-render-service>.onrender.com/livez
curl -i https://<your-render-service>.onrender.com/readyz
curl -i https://<your-render-service>.onrender.com/health
```

4. Create the Vercel production project and set `VITE_SERVER_URL` to that backend.
5. Deploy the frontend from `main` through Vercel's Git integration.
6. Open the frontend and verify the browser uses HTTPS and establishes Socket.IO transport (WebSocket upgrade; long-polling remains supported).
7. Create a room in browser/client A.
8. Join that room from browser/client B on a separate device/network.
9. Verify invite/share link joins the expected room.
10. Mark ready on both clients and start a complete match.
11. Verify chat, correct/incorrect guesses, server scoring and private word visibility.
12. Draw with brush and eraser on the drawer and confirm independent clients receive ordered strokes.
13. Disconnect one client temporarily; confirm it reconnects and restores the same room while the backend process is still alive.
14. Complete the match and verify frozen final standings/podium.
15. Verify host-only Play again and Back to lobby.
16. Verify the restart notice/reconnect flow by performing a controlled service restart in a non-production or maintenance window.
17. Verify Render logs contain structured startup, room/game lifecycle, connection, drain and error events without secrets/private words/session tokens.
18. Check Render CPU, memory, restarts, deploy status, and socket connection/error logs under a real multi-device test.

Do not treat an HTTP health check or a successful Vite build as proof of a live multiplayer deployment. This repository has not been deployed by this phase.

## 6. Release and CI/CD behaviour

- Pull requests and feature branches run lint, type-check, unit/integration tests, full Playwright E2E three times in Chromium/Firefox/WebKit and production build validation.
- Render Blueprint automatic deploy is disabled. The service is configured on `main`; it will not deploy a Phase 2 feature branch automatically.
- The prepared `.github/workflows/deploy-production.yml` requires manual workflow dispatch on `main`, an explicit confirmation checkbox, a successful CI run for the exact commit SHA, and a protected GitHub `production` Environment secret called `RENDER_DEPLOY_HOOK_URL`. The URL must be an HTTPS Render deploy hook. Add the secret only in GitHub Environment settings; do not commit it.
- Vercel production follows its Git integration on `main`. Confirm the deployment reaches Ready and that the Vercel environment variable points to the matching backend before announcing a release.
- For rollback, use Render's dashboard rollback/redeploy of the last known-good API deployment and Vercel's promotion/rollback to the last known-good frontend deployment. Roll back frontend and backend as a compatible pair; avoid rolling the API back behind event contracts that the new client relies on.
- Production deployment has **not** been triggered by this phase.

## 7. State retention, restart and scaling limitations

Skribbly currently has no mandatory user account or persistence feature. Anonymous room state, session-token mappings, in-progress games, timers, drawing history, chat, scoreboards, and frozen final standings are intentionally transient. No database is justified for the initial release.

A temporary browser/network interruption can restore a session while the same backend process remains alive. A Render deployment, process restart, crash or instance replacement clears all rooms and active games. The client is then sent the session-expired response, clears stale room/game UI and asks players to create or join a new room. A game cannot resume across process replacement.

For a later multi-instance release, design and test:
- shared room/player/session records with secure token storage and TTL;
- authoritative room/game ownership/lease or single-writer transactions;
- shared game state and drawing history with version/sequence checks;
- distributed timer coordination and fencing against duplicate callbacks;
- Socket.IO adapter (for Pub/Sub) and a strategy for Engine.IO polling stickiness or WebSocket-only;
- reconnection, room close and result snapshot consistency across nodes;
- migrations, backup/retention and data deletion if user accounts/history are introduced.

Do not assume a Socket.IO Redis adapter alone makes any of the above state durable or shared.

## 8. Monitoring and incident response

For the first release, use Render's service dashboard for current instance health, CPU/memory usage, deploy/restart history and application logs. Application logs are JSON lines with event names, levels and allowlisted metadata. The app logs server start/drain/exit, connection lifecycle, Engine.IO errors, room/game lifecycle, rate-limit rejections and HTTP failures; drawing point batches are intentionally not logged.

No paid third-party monitoring integration is installed or authorized. A later optional Sentry integration should receive sanitized exception metadata only; configure DSN through a server-side secret, scrub headers/auth/session data and never record private drawing words or chat payloads. Define alerts for repeated restarts, readiness failures, sustained memory pressure, high connection errors and repeated 5xx responses before a public marketing launch.

Initial operational thresholds to review (not automatic scaling policy):
- Memory above 75% of the instance budget for 10 minutes: inspect heap growth/active rooms and consider the next paid plan.
- CPU above 80% for 10 minutes or repeated event-loop stalls: inspect Socket.IO/event-loop load and drawing replay.
- Any unexpected restart: treat all active rooms as lost, check deploy/runtime logs, then announce service recovery.
- `/readyz` returning 503 outside an intentional drain: investigate immediately.

## 9. Security posture and known limits

Implemented in this phase:
- strict production HTTPS origin allowlist shared by Express and Socket.IO, with production Origin required for browser Socket.IO handshakes;
- strict production environment validation and no frontend-secret pattern;
- HTTP security headers, non-cacheable API responses, bounded JSON/Socket.IO payloads;
- process socket-capacity cap and configurable bounded per-socket event rate limits; existing per-player chat and drawing token buckets retained;
- existing manager-side room/game/drawing authorization remains the source of truth;
- structured, allowlisted event logs; no raw handshake query/auth, session tokens, private words or drawing point payloads;
- liveness/readiness, controlled drain, restart notification and stale-session UI cleanup;
- Vercel static hashed assets can be cached immutable; the SPA shell is not cached immutable.

Remaining external controls:
- Put a provider/CDN/WAF or upstream DDoS control in front of public services before large-scale public exposure. The process-level limiter is not an edge DDoS shield and a reconnect can receive a new per-socket bucket.
- Run a dependency vulnerability review and provider security review before release.
- Execute real-device Android/iOS testing and an assistive-technology accessibility review.
- Test sustained concurrency and memory against the actual selected plan.
- Review the report-only CSP in browser reports and tighten/enforce only after verifying all font, image, asset and Socket.IO dependencies.

## 10. Rollback and disaster recovery

There is no room/game backup because those records are intentionally ephemeral. A backend restart ends all active rooms. To recover service:
1. restore the previous known-good Render deployment;
2. confirm `/livez` and `/readyz` return 200;
3. confirm the frontend can reconnect to Socket.IO;
4. tell affected players to create/join a new room;
5. check structured logs and memory/CPU before re-enabling a public event.

For a later persistent product, decide on database backup RPO/RTO and room/game snapshot durability before enabling multiple backend instances.