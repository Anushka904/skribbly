# Phase 6 — Interaction and motion polish

Phase 6 improves the responsiveness of the original Phase 5 interface without changing its visual identity.

## Guardrails

- No palette, font, illustration, spacing, layout, card, border, shadow or background redesign.
- No new dependencies or image-generation assets.
- No Socket.IO event, server lifecycle, score calculation, word privacy or drawing protocol changes.
- The active drawing canvas is not moved or animated when entering the drawing phase.
- Motion uses the existing `motion` package and follows `prefers-reduced-motion`.

## Shared motion convention

`apps/web/src/lib/motion.ts` contains the small shared timing presets:
- `fast`: short control/timer feedback.
- `standard`: non-drawing game-phase entrance.
- `list`: player presence feedback.
- `modal`: dialog entrance and exit.
- `reorder`: leaderboard rank movement.

`getMotionTransition` returns a zero-duration transition when reduced motion is requested.

## Interaction improvements

### Home and dialogs
- Avatar hover/press feedback uses the shared fast transition while retaining the existing avatar styling.
- Shared dialogs fade/scale in and out without changing their appearance.
- Dialogs now focus the autofocus/first control, trap Tab navigation, close with Escape and restore focus to the opener.
- Room creation and joining ignore duplicate submit attempts while a request is pending.

### Lobby
- Player cards retain their existing entrance and layout feedback and now animate out when a player leaves.
- Ready/start/leave/kick handlers guard against concurrent room actions.
- Room setting controls become temporarily disabled while an authoritative setting update is pending.
- Leave-room confirmation uses the shared animated dialog.
- Invitation feedback timers are replaced cleanly and are cleared when the component unmounts.

### Game
- Non-drawing game phases enter with a short fade/shift; the drawing phase deliberately skips the entrance transform/animation to protect pointer responsiveness.
- Word choices enter with a restrained stagger.
- The timer value uses a brief tick transition; its displayed value continues to come from the existing server-offset clock calculation.
- Leaderboard rows use Motion layout transitions to follow the order delivered by the existing leaderboard state. Scores remain server-authoritative.
- Leaving the game has a pending state and ignores duplicate leave requests.

### Existing feedback retained
The Phase 5 CSS already provides tactile button press feedback, chat-message entrance feedback, score-pop feedback, hint reveal feedback and reduced-motion overrides. Those styles are retained rather than replaced.

## Validation

Run the repository CI workflow, which executes install, lint, type-check, unit/integration tests, Playwright E2E and production build. The pull request description records the latest results.
