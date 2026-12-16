# Skribbly UI/UX redesign + winner podium

This ZIP contains **only the files that changed**, in their original folder structure.
Unzip it over the root of your repository (merge/overwrite), then run `pnpm install` (no new
dependencies were added) and `pnpm dev`.

Nothing in `apps/server`, `packages/contracts`, `packages/game-engine`, the Zustand stores, the
socket service, `DrawingCanvas`, `useDrawingInput` or the drawing protocol was touched. The
existing frontend was modified in place; it was not replaced.

## Visual direction (from the moodboard)

| Reference | What was translated |
|---|---|
| Doodletopia starter pack, UI share (pp. 1-2) | Thick ink outlines, sky/meadow world, awning + puffy outlined sign lettering, pinned paper notes, tag-shaped and tile-shaped controls, hard offset "sticker" shadows |
| Stationery cards (p. 3) | Butter / cocoa / strawberry accents, soft paper surfaces, handwritten captions (Caveat) |
| Retro-OS windows (pp. 4-5) | Window chrome with pixel title bars for chat, scores, players, modals; pixel type for HUD values |
| Toy console (p. 6) | Turquoise + bubblegum-pink bezel around the canvas and the game-over screen, chunky "console key" buttons, scanline screen |

Type: Baloo 2 (UI and headings), Silkscreen (HUD, timer, scores), Caveat (handwritten notes).
They load from Google Fonts in `styles/global.css`, as the project already did for its previous fonts.

## What changed

* **Design system** - `styles/` is split into `tokens.css`, `base.css`, `ui.css`, `home.css`,
  `lobby.css`, `game.css`, `podium.css`, imported by `global.css`. All previous class names that the
  components and tests rely on were kept.
* **New shared components** - `World` (clouds + meadow backdrop), `WindowPanel`, `PlayerAvatar`,
  `Brand`, `doodles/Doodles.tsx` (inline SVG clouds, stars, crown, medals, bunting...).
* **Landing page** - shop-front hero with live player preview, tile-style setup, one entrance animation.
* **Lobby** - ticket-style room code, invite controls, players window with host/you/ready/presence
  states and a "READY" stamp, open-seat tile, console-style ready/start strip.
* **Game screen** - the large heading block was replaced by a compact HUD (round, drawer, timer) to
  give the canvas more room. Chat, scores and players are window panels. Word and masked word are a
  taped paper note. Canvas geometry (aspect ratios, max-height, 2px border) is unchanged; the pink
  bezel is drawn with `box-shadow` so layout and canvas measurement are not affected.
* **Phones** - the whole drawing setup (HUD, word, canvas, toolbar) fits a 390x844 screen without
  scrolling; all toolbar controls are at least 40x40 px.
* **Winner podium** - `features/results/` (see below).
* **Copy/UX tidy-ups** - removed all-caps "eyebrow" labels, arrows, middle dots; the lobby footer now
  distinguishes "invite someone" from "waiting for everyone to tap ready".
* `apps/web/package.json` - `test` now runs `vitest run src` so the new tests are included
  (the old script listed a single file).

## Winner podium

Shown only when the server moves the game to `GAME_OVER` (never after a single round; the per-round
`ROUND_RESULTS` screen is unchanged).

* **Data**: the public `scores` map from the GAME_OVER snapshot plus the room's player list. No
  hardcoded or invented players, and no private data (word choices are never involved).
* **Ranking rule** (`finalStandings.ts`) mirrors the server's `emitLeaderboard`: score descending, then
  earliest `joinedAt`, with competition ranking so tied scores share a rank (1, 1, 3). A last
  tie-break on `playerId` keeps the order identical on every client.
* **Ties**: tied players share a tier (two golds, etc.). If more than three tie for first, the podium
  shows three and a "+N more tied" note; the full list is always in "Final standings".
* **Fewer than three players**: only real, ranked players are drawn. No empty placeholders.
* **Consistency**: standings are frozen per `gameId` the first time they are computed, so a player
  leaving from the game-over screen cannot reshuffle the podium for everyone else.
* **Accessibility**: the podium is an ordered list in 1st-2nd-3rd reading order, with spoken
  "1st place: Name, N points", and a polite live-region announcement of the result.
* **Motion**: bronze, silver, gold reveal in sequence, score count-up, one confetti burst, crown wobble.
  With `prefers-reduced-motion` the confetti is not rendered, scores appear at their final value, and
  CSS animations are effectively disabled.
* **Players who left mid-game** are not ranked (their nickname/avatar no longer exist in the room),
  exactly like the server's own leaderboard.

## Limitation: "Play again" and "Back to lobby" need a backend change

I did **not** add these buttons, because the server cannot support them yet and a frontend-only
version would be a dummy control.

What I found: after `GAME_OVER` the finished session stays registered in `GameSessionManager` and the
room stays flagged as having an active game. I found no code path that resets either after game over,
so `game:start` would be rejected with `GAME_ALREADY_ACTIVE`, and the client router keeps showing the
game screen for any non-`WAITING` snapshot.

What exists today: "Back to home" (leave room), with a note suggesting creating a new room for a rematch.

Ranking data is **not** the problem: final scores are fully exposed.

A minimal backend change would be: (1) a host-only socket event, e.g. `game:reset`, added to
`packages/contracts`; (2) a server handler that, when the session is in `GAME_OVER`, removes the
session, clears the room's active-game flag, resets ready flags and broadcasts the room snapshot;
(3) a client handler that clears the game store so the app returns to the lobby. `GameOverScreen`
already accepts optional `onPlayAgain` / `onReturnToLobby` props and renders those buttons only when
provided, so step (3) is a few lines in `GamePage`. I did not implement this because you asked not to
change the backend or contracts without need.

## Verification (run in my sandbox)

| Check | Result |
|---|---|
| `pnpm typecheck` | pass |
| `pnpm lint` | 0 errors; 1 warning that already existed (`useDrawingInput.ts`) |
| `pnpm test` | 112 tests pass (web went from 18 to 34: 16 new ranking/podium tests) |
| `pnpm build` | pass |
| E2E `home.smoke`, `multiplayer-lobby`, `mobile-sharing`, `game-lifecycle` (full 3-player game through GAME_OVER and the roster) | pass |
| E2E `drawing-multiplayer` | phone/laptop alignment test passes. The long draw/erase/undo test fails, **as it also did on your untouched code** in my sandbox (the preview-ink check at ~line 161); with the redesign it runs further (to ~line 169) before the 12 s turn runs out |
| E2E `gameplay-chat` | **Flaky here.** It passed on the untouched code in most of my runs, and passed on the redesign in some but not all. The test races a hint reveal (~2.5 s) against a 12 s turn, and the chat steps ran ~0.5-1 s slower on my build in this sandbox, so I cannot claim it is equivalent. Please run `pnpm test:e2e` on your machine |
| Manual run on the real server | Full 2-player and 3-player games driven in a browser: lobby, word choice, drawing with real strokes, guessing, round results, podium. 3 players showed identical gold/silver/bronze on three different viewports, and the podium stayed unchanged after the winner left. No horizontal overflow at 390 px, 1100 px or 1280 px |

Two regressions were found by the existing e2e tests during the work and fixed (the `.player-count`
"3/8" contract and the 40 px touch-target rule for colour swatches), plus one stacking bug.

**Not verified**: a live match over a real network with real people, Safari/Firefox, a physical phone,
and the reduced-motion path in a browser (implemented, not exercised).

## Other notes

* Files I touched use LF line endings; your checkout had CRLF. If you use `autocrlf` this produces no noise.
* The tab/emoji avatars are unchanged data (`types/avatar.ts`); they are now rendered as round stickers.
* On very narrow phones the wordmark is hidden in the in-game header to save room (the mark stays).

## File list

Modified (16):
`apps/web/package.json`, `pages/HomePage.tsx`, `pages/LobbyPage.tsx`, `pages/GamePage.tsx`,
`features/chat/components/GameChatPanel.tsx`, `features/chat/components/GameLeaderboard.tsx`,
`features/rooms/components/{HostControls,LobbyPlayerCard,PlayerList,RoomCode,RoomSettings}.tsx`,
`styles/global.css`  (all under `apps/web/src/` except package.json)

Added (14):
`components/doodles/Doodles.tsx`, `components/ui/{Brand,PlayerAvatar,WindowPanel,World}.tsx`,
`features/results/{Confetti,CountUp,GameOverScreen,WinnerPodium}.tsx`,
`features/results/finalStandings.ts`, `features/results/finalStandings.test.ts`,
`styles/{tokens,base,ui,home,lobby,game,podium}.css`

Deleted: none.
