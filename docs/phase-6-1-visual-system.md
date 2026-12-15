# Phase 6.1 — Visual identity

Skribbly's visual direction is a **cozy illustrated midnight sketchbook**: layered charcoal and olive surfaces, warm paper panels, hand-drawn details, a moonlit landscape and a small bunny mascot.

## Palette

| Token | Value |
|---|---|
| Night charcoal | `#222921` |
| Dark forest | `#303B2E` |
| Forest green | `#465641` |
| Moss | `#66765D` |
| Soft sage | `#A3B196` |
| Warm ivory | `#F2EBDD` |
| Aged paper | `#E5DDCA` |
| Star gold | `#D6BF83` |

Tokens are defined in `apps/web/src/styles/global.css`. Fraunces is used for display typography and DM Sans for interface text.

## Generated illustration assets

Generated with Creative Claw's Nano Banana 3 image model using the four user-supplied reference images as ordered visual anchors. Four single-image 1K jobs used 48 credits total.

- `spiral-night-background.jpg` — low-contrast illustrated page texture.
- `chalk-doodle-stickers.jpg` — chalk-star, moon, wave and botanical sticker sheet.
- `moonlit-landscape.jpg` — home hero scene.
- `skribbly-mascot.jpg` — bunny mascot used in selected setup, lobby and game states.

The files in `apps/web/public/assets/illustrations` are local JPEG inspection renditions returned by Creative Claw's image preview endpoint; they are not the original generated 1K PNG files, and JPEG does not retain transparency. The original PNG generations remain saved in the connected Creative Claw library under the corresponding named assets. Replacing the local renditions with original PNG downloads is a follow-up asset handoff step.

## Interface decisions

- Home, lobby and game shells share the charcoal/olive atmospheric backdrop.
- Warm paper surfaces remain reserved for forms, panels, chat and scoreboard content.
- The drawing surface remains a clean, light paper canvas; no background illustration or decorative overlay is placed over the pointer input area.
- The chalk-doodle sheet is used as a low-opacity illustrated flourish behind the lobby intro and is also retained as a local sprite-sheet source for future cropping/reuse; key page accents use typography, CSS and the shared palette.
- The redesign does not replace game state, Socket.IO events, drawing operations, answer-privacy behavior or server-authoritative scoring.

## Phase boundary

This phase covers visual design, responsive layout and illustration integration. Advanced motion and interaction polish remain Phase 6.2.
