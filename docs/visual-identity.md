# Skribbly — Phase 6.1 Visual Identity

## Direction

**Cozy illustrated midnight sketchbook.** The UI combines an atmospheric dark olive/charcoal environment with warm paper surfaces, pencil-like outlines, chalk accents and restrained star-gold details. The illustrations are accents and environment art, not substitutes for real interface components.

The visual language is based on the four references supplied for Phase 6.1:
1. Hand-painted irregular spiral contours and a starry olive night sky.
2. Imperfect chalk-drawn stars, constellations, moons and wavy marks.
3. A moonlit olive landscape with a cream moon, flowing lines and a leafy silhouette.
4. A delicate long-eared bunny with a tiny companion and pencil shading.

## Tokens

| Token | Value | Use |
|---|---|---|
| Night | `#222921` | Main page environment |
| Deep olive | `#303B2E` | Panels, heading accents |
| Forest | `#465641` | Strong muted green |
| Moss | `#66765D` | Secondary green detail |
| Sage | `#A3B196` | Soft contrast / status |
| Warm ivory | `#F2EBDD` | Main paper surfaces |
| Aged paper | `#E5DDCA` | Secondary paper surfaces |
| Star gold | `#D6BF83` | Primary action / small accents |

Typography: Fraunces for editorial display headings, DM Sans for interface and body copy.

## Illustration assets

The following originals were generated with Creative Claw `image/nano-banana-3` at 1K, using the corresponding supplied reference as the primary style reference:

| Asset | Role | Creative Claw library URL |
|---|---|---|
| Spiral night background | Low-contrast environment texture | https://cdn.creativeclaw.co/u/a9ac90e9/images/703a433c-4f22-4ad3-a525-1feed7a191e8.png |
| Chalk doodle sheet | Stars, moons, constellations, wavy lines, leaves | https://cdn.creativeclaw.co/u/a9ac90e9/images/79030df7-dc91-499d-91b7-908f854da8fc.png |
| Moonlit landscape | Home hero artwork | https://cdn.creativeclaw.co/u/a9ac90e9/images/a07f8341-70de-4c6a-8160-093e03f9ebe5.png |
| Bunny mascot | Lobby and game-completion illustration | https://cdn.creativeclaw.co/u/a9ac90e9/images/cc954aa5-80a4-494c-a0b0-77aede612d49.png |

**Asset hosting note:** these are permanent Creative Claw library URLs, referenced directly by `apps/web/src/styles/global.css`. The images have not been copied into `apps/web/public/assets/illustrations/` in this change because the repository execution environment did not provide a direct binary-download path from the Creative Claw CDN. For a fully self-hosted deployment, download the originals from the Creative Claw media library, place them in `apps/web/public/assets/illustrations/`, then update the four `url(...)` references in the Phase 6.1 stylesheet block to `/assets/illustrations/<filename>`.

## Placement and usability rules

- The home hero uses the moonlit landscape as atmosphere; all heading and action text remains real HTML.
- Lobby panels use warm paper surfaces over the night environment. The bunny is used as a single small point of character, not repeated on every card.
- The game stage remains readable with paper-like panels and quiet borders.
- The drawing board remains an unobstructed, light sketchbook surface. No decorative artwork is layered over either canvas.
- Chat, leaderboard, player states, timers and buttons use high-contrast text and muted status colors.
- Layouts reuse the existing React components and existing responsive layout rather than duplicating gameplay UI.

## Engineering constraints

Phase 6.1 is a presentation layer. It must not change socket event contracts, server-authoritative room/game state, word privacy, scoring, reconnect recovery, drawing operations or canvas rendering. Interaction/animation enhancements are deliberately deferred to Phase 6.2.
