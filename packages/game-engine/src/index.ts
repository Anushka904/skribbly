/**
 * Framework-independent game engine package.
 *
 * The authoritative state machine, turn rules, scoring, and round transitions
 * are intentionally introduced in Phase 3. This package stays independent
 * from React, Express, Socket.IO, and persistence adapters.
 */
export const GAME_ENGINE_PACKAGE = "@skribbly/game-engine" as const;
