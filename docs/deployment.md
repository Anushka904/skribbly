# Production deployment and operations

## Recommended architecture

Use two Render services from this repository:

- **Frontend:** Render Static Site, served by its global CDN.
- **Backend:** one Render Node.js Web Service running Express and Socket.IO.

Render supports public inbound WebSocket connections on web services and does not impose a fixed WebSocket connection duration. Deployments, platform maintenance and network failures can still interrupt an open socket, so clients must reconnect with backoff. Skribbly already uses Socket.IO's heartbeat and retry behavior. See [Render WebSockets](https://render.com/docs/websocket).

The Blueprint pins the backend to Render's **Free** web-service compute in Singapore (512 MB RAM, one instance). Singapore is a sensible latency starting point for an India-based launch; verify actual latency from your player locations.

### Cost and free-tier decision

The selected setup uses **$0 Render compute**: a Free Node web service for Socket.IO and a free Static Site for the Vite frontend. No paid plan, add-on, database, domain purchase or Vercel service is required. See [Render pricing](https://render.com/pricing).

The backend Free instance has 512 MB RAM and receives 750 instance-hours per month, shared across Free web services in the workspace. It spins down after 15 minutes without inbound HTTP requests or WebSocket messages. The next request or new socket connection can take about a minute to wake it. Free instances may restart at any time, have no persistent disk, and are limited to one instance. Render describes Free compute as intended for hobby projects and previews, not production: [Free instance limitations](https://render.com/docs/free).

Active Skribbly sessions exchange WebSocket traffic, which keeps the Free service awake while messages continue; when the game is idle and no inbound traffic arrives, the service can sleep. Players may see a cold-start delay when they next open the app. Free bandwidth and build-pipeline quotas also apply. If a workspace has a payment method, over-limit usage may result in charges; keep an eye on the Render Billing / Monthly Included Usage page and do not upgrade the service. The free tier is suitable for a portfolio/demo launch, but it is not always-on hosting.

Keep Socket.IO on the Node web service rather than moving it into Vercel serverless functions.

## State and scaling

The application is currently **single-instance and in-memory**:

- `RoomManager`: rooms, room codes, player membership, socket membership and session-token lookup.
- `GameSessionManager`: active games, clocks, scheduled tasks, per-match chat, participant roster and final standings.
- `DrawingSessionManager`: drawing history, sequences, active strokes and drawing rate-limit buckets.
- Socket handlers: reconnect grace periods, host-transfer timers and player cleanup timers.

A backend restart clears these structures. Active rooms and games do not survive restarts. When a client reconnects with an old token, the new process cannot find it and emits `room:session:expired`. The client clears both room and game state and returns to the home screen. This is a clear recovery path, not restoration of the previous match.

No database is needed for the current no-account, temporary-room product. Add persistent storage only when there is a concrete product requirement for accounts, profiles, room recovery, durable match history or statistics.

**Do not scale horizontally.** A Socket.IO Redis adapter distributes Socket.IO broadcasts but does not share Skribbly's own room/game/drawing maps, session tokens, timers, authoritative game ownership or in-memory rate limits. Multi-instance support requires a separate design for shared authoritative state, sessions, timer ownership/coordination, locking and restart recovery.

## Environment and security

### Backend environment

Configure these values in the backend service:

| Variable | Production value |
| --- | --- |
| `NODE_ENV` | `production` |
| `PORT` | Let Render inject it |
| `HOST` | `0.0.0.0` |
| `CLIENT_ORIGIN` | Exact public HTTPS frontend origin |
| `SOCKET_EVENT_WINDOW_MS` | `10000` |
| `SOCKET_MAX_EVENTS_PER_WINDOW` | `240` |
| `SOCKET_ROOM_CREATE_MAX_PER_MINUTE` | `5` |
| `SOCKET_ROOM_JOIN_MAX_PER_MINUTE` | `12` |
| `SOCKET_CHAT_MAX_PER_WINDOW` | `12` |
| `SOCKET_MAX_HTTP_BUFFER_BYTES` | `65536` |
| `SOCKET_MAX_CONNECTIONS` | `200` | Maximum concurrent Socket.IO clients accepted by this single backend process |

Game timing variables retain their validated defaults in `.env.example`. Production startup now requires `CLIENT_ORIGIN` to be an explicit public HTTPS origin (no localhost, private/internal hostname or IP, path, query, fragment or credentials). It also requires `HOST=0.0.0.0` and rejects the test-only drawing-duration override. HTTP CORS and Socket.IO use the same exact origin policy. Development LAN allowances are disabled in production. CORS is a browser-origin control, not user authentication or DDoS protection.

Render terminates public TLS and forwards HTTP to the process. The backend listens on Render's injected `PORT` and binds to `0.0.0.0`; browser traffic uses HTTPS/WSS.

The Socket.IO HTTP buffer is capped at 64 KiB. The process accepts at most 200 concurrent Socket.IO clients by default; adjust `SOCKET_MAX_CONNECTIONS` only after load testing the selected instance. General event traffic, room creation/join and chat are throttled per socket. Drawing events retain their separate server-side drawer authorization, Zod checks, 8 KiB event cap, stroke/point/operation limits and drawing token bucket. These per-process/per-socket controls are basic abuse and resource guards, not distributed-denial-of-service protection. Add edge/WAF protection and shared rate limits if traffic requires it.

Baseline security headers are set by Express. The static site configures cache headers, HSTS, frame denial and a **Content-Security-Policy-Report-Only** policy. Report-only is deliberate: the application currently imports Google Fonts and includes runtime styling. Check browser console violations on the deployed site before enforcing CSP. Once the real backend host is known, narrow `connect-src` to the actual API and WebSocket host.

Never put secrets in Vite `VITE_*` variables; they are embedded in the browser bundle. The production frontend build rejects missing, HTTP, localhost, private-address or malformed backend URLs. Changing the backend URL requires rebuilding/redeploying the frontend.

## Health, shutdown and recovery

- `GET /health/live`: liveness; returns 200 while the process is running.
- `GET /health/ready`: readiness; returns 200 while accepting work and 503 after shutdown begins. Render uses this path for its health check.
- `GET /health`: backwards-compatible liveness endpoint used by current client diagnostics.

On SIGTERM/SIGINT the process withdraws readiness, rejects new Socket.IO handshakes, broadcasts a `server:restarting` notice with a retry delay, disposes manager-owned timers and closes Socket.IO/HTTP connections. Browsers explicitly start a fresh Socket.IO connection after that notice because Socket.IO does not automatically reconnect following a server-initiated disconnect. The app has a 25-second safety timeout; the Blueprint allows Render 30 seconds. Clients reconnect with backoff. Since state is in memory, a restart expires the room session and the UI returns home.

## Logs and monitoring

The server writes structured JSON records with timestamp, level, service and event. It records boot/shutdown, socket/Engine.IO errors, room/game lifecycle and HTTP error categories. Session tokens, private words, chat content and drawing points are not logged.

Use the Render service dashboard and logs to monitor:
- failed liveness/readiness checks and deploy/restart events;
- HTTP 5xx and Socket.IO/Engine.IO connection failures;
- socket disconnect/reconnect frequency;
- CPU/RAM pressure on the selected instance;
- bandwidth/traffic usage and deploy history.

No paid monitoring product or external credentials are added. Add a third-party error-monitoring provider only after explicitly choosing its data-handling and cost terms.

## Render Blueprint and manual deployment

The root `render.yaml` describes the two services but does not create them. Both use `autoDeployTrigger: off`; no production deploy workflow or repository deployment secret is added. The services are configured for `main`, so do not create/sync them until the production branch is approved and merged by the repository owner.

The services' URLs are generated by Render. During Blueprint setup, supply the exact values for `CLIENT_ORIGIN` and `VITE_SERVER_URL`. If the static service's first build starts before the backend URL is known, the production URL guard intentionally fails closed; set the real backend URL after the backend service is created, then manually retry the static-site deploy. Set the backend's `CLIENT_ORIGIN` to the exact static-site origin before allowing players to connect.

### Release checklist

This guide is preparation only. No Render service has been created and no live deploy has been run.

1. Review PR #7 and all follow-up commits; merge only after approval and required CI checks.
2. In Render, select **New → Blueprint**, connect `Anushka904/skribbly`, and select `main`. Review both proposed services and costs before applying.
3. Confirm `skribbly-server` uses the Node runtime, the **Free** compute plan, Singapore region, one instance, and auto-deploy disabled.
4. Configure backend environment: `NODE_ENV=production`, `HOST=0.0.0.0`, the exact frontend `CLIENT_ORIGIN`, and the socket-limit values above. Let Render set `PORT`.
5. Deploy the backend manually. Verify `https://<backend-host>/health/live` and `/health/ready` both return 200.
6. Confirm the static site publishes `apps/web/dist`, uses Node `22.24.0`, and has `SKRIBBLY_DEPLOY_TARGET=production`.
7. Set static build variable `VITE_SERVER_URL=https://<backend-host>` (origin only, no path). Set backend `CLIENT_ORIGIN=https://<frontend-host>` (exact origin). Rebuild the frontend after setting it.
8. Confirm production assets do not point to localhost, loopback or a LAN IP. Review CSP report-only violations and headers.
9. Open the public frontend in two independent browser contexts/devices. Verify socket connection, room creation, invite joining, chat, drawing/eraser/undo, score sync, final podium, Play again and Back to lobby.
10. Interrupt one client's network and verify reconnect. Restart the backend during a test room; verify the expired session clears stale UI and returns the player home. The old room/game is expected to end.
11. Review Render logs and metrics for failed checks, socket errors, restarts, memory/CPU pressure and traffic.
12. Record the deployed commit SHA and manual smoke-test results. Keep auto-deploy disabled until a deliberate release policy is approved.

## CI/CD and rollback

GitHub Actions validates pull requests to `main`, post-merge pushes to `main`, and manual runs: lint, TypeScript, unit/integration tests, three full Playwright passes each for Chromium/Firefox/WebKit, and production build/bundle budgets. The production build validates the backend URL using a synthetic public-format HTTPS test hostname (`https://skribbly-api-smoke.dev`); it does not contact a real server.

There is intentionally no automated production deploy workflow and no repository deploy secret. Render auto-deploy is disabled. Configure branch protection/required checks for `main` in GitHub repository settings. Any future automated deployment should use a protected GitHub Environment with required reviewer approval and a `main`-only branch restriction.

For rollback, use Render deploy history to roll both services to a compatible known-good pair. The frontend embeds its backend URL and client/server contracts can evolve together. After rollback, verify health endpoints and run a two-client smoke test. A backend rollback ends active in-memory rooms.

## Manual device and accessibility checklist

These checks are **not covered by CI and have not been physically performed as part of this repository handoff**. Record the device, OS/browser version, build SHA and result for each pass.

- [ ] **Android Chrome:** create/join a room, draw with a finger, switch brush/eraser, undo/clear, rotate the device, background/resume the tab, and confirm the connection status recovers.
- [ ] **iOS Safari:** repeat the room and drawing flows; verify the share sheet, viewport resizing, safe-area insets around the notch/home indicator, and browser background/resume behavior.
- [ ] **Touch and stylus:** verify pointer down/move/up/cancel, uninterrupted strokes, quick taps, pointer capture, and that drawing does not accidentally scroll the page. Test stylus input where a device is available.
- [ ] **Rotation and layout:** switch portrait/landscape during lobby and gameplay; check that the canvas, toolbar, chat, leaderboard, dialogs and podium remain usable without clipped controls.
- [ ] **Network interruption:** toggle airplane mode or Wi-Fi during a room and during a match; restore connectivity and confirm the client reconnects, restores a valid live session, or clears an expired session without leaving a frozen game screen.
- [ ] **Keyboard:** complete home, lobby, settings, dialogs and post-game actions without a pointer; confirm logical Tab order, Enter/Space activation, Escape behavior and clearly visible focus indicators.
- [ ] **Screen readers:** use TalkBack on Android and VoiceOver on iOS to verify accessible names for controls, form errors, player/chat updates, connection status, timers and results announcements.
- [ ] **Zoom and reflow:** verify 200% and 400% browser zoom with no inaccessible actions or horizontal overflow on the home page, lobby, game screen and results screen.
- [ ] **Reduced motion:** enable the OS reduced-motion setting and confirm celebrations, transitions and animated UI are appropriately reduced.
- [ ] **Browser diagnostics:** review console errors, failed asset requests, CSP report-only violations and network/Socket.IO failures during the above flows.

CI cannot verify a real provider deployment, public DNS/TLS, physical-device input, screen-reader operation or a full WCAG 2.2 AA audit. Complete the above checks and the two-device production smoke test before public launch; record remaining defects rather than treating this checklist as a claim of compliance.
