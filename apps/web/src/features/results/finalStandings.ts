import type { RoomPlayer } from "@skribbly/contracts";

/**
 * Final game standings.
 *
 * This is a pure function of data every client already receives: the public
 * `scores` map from the GAME_OVER snapshot and the room's player list. It mirrors
 * the server's own leaderboard rule (`GameSessionManager.emitLeaderboard`):
 *   1. highest score first,
 *   2. then earliest `joinedAt`,
 * and uses "competition" ranking, so tied scores share a rank (1, 1, 3).
 * A last tie-break on `playerId` keeps the order identical on every client even
 * if two players ever share a `joinedAt` timestamp.
 *
 * Only players who both have a score in this game and are present in the room are
 * ranked, exactly like the server leaderboard. Nobody is invented to fill a slot.
 */

export type PodiumTier = "gold" | "silver" | "bronze";

export type StandingPlayer = Pick<RoomPlayer, "playerId" | "nickname" | "avatarId" | "joinedAt">;

export interface FinalStanding {
  playerId: string;
  nickname: string;
  avatarId: string;
  score: number;
  /** Competition rank. Tied players share it (1, 1, 3). */
  rank: number;
  /** 1-based position after the deterministic tie-break. Always unique. */
  placement: number;
}

export interface PodiumPlace extends FinalStanding {
  tier: PodiumTier;
}

export interface Podium {
  /** At most three places, in placement order (1st, 2nd, 3rd). Never padded. */
  places: PodiumPlace[];
  /** Everyone sharing first place, which can exceed the three podium slots. */
  winners: FinalStanding[];
  /** Players tied for first who did not fit on the podium. */
  hiddenWinnerCount: number;
}

export function buildFinalStandings(
  scores: Readonly<Record<string, number>>,
  players: readonly StandingPlayer[],
): FinalStanding[] {
  const seen = new Set<string>();
  const eligible = players.filter((player) => {
    if (seen.has(player.playerId) || !Object.hasOwn(scores, player.playerId)) return false;
    seen.add(player.playerId);
    return true;
  });

  const ordered = [...eligible].sort((left, right) => {
    const scoreDelta = (scores[right.playerId] ?? 0) - (scores[left.playerId] ?? 0);
    if (scoreDelta !== 0) return scoreDelta;
    if (left.joinedAt !== right.joinedAt) return left.joinedAt - right.joinedAt;
    return left.playerId < right.playerId ? -1 : left.playerId > right.playerId ? 1 : 0;
  });

  let rank = 0;
  let previousScore: number | null = null;
  return ordered.map((player, index) => {
    const score = scores[player.playerId] ?? 0;
    if (previousScore !== score) rank = index + 1;
    previousScore = score;
    return {
      playerId: player.playerId,
      nickname: player.nickname,
      avatarId: player.avatarId,
      score,
      rank,
      placement: index + 1,
    };
  });
}

const TIER_BY_RANK: Record<number, PodiumTier> = { 1: "gold", 2: "silver", 3: "bronze" };

export function buildPodium(standings: readonly FinalStanding[]): Podium {
  const places: PodiumPlace[] = standings.slice(0, 3).map((standing) => ({
    ...standing,
    // Within the first three placements the competition rank is always 1, 2 or 3.
    tier: TIER_BY_RANK[standing.rank] ?? "bronze",
  }));
  const winners = standings.filter((standing) => standing.rank === 1);
  const hiddenWinnerCount = winners.filter((winner) => winner.placement > 3).length;
  return { places, winners, hiddenWinnerCount };
}

export function ordinal(rank: number): string {
  const lastTwo = rank % 100;
  if (lastTwo >= 11 && lastTwo <= 13) return rank + "th";
  switch (rank % 10) {
    case 1: return rank + "st";
    case 2: return rank + "nd";
    case 3: return rank + "rd";
    default: return rank + "th";
  }
}

/** Plain-language list: "A", "A and B", "A, B and C". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
}

const frozenStandings = new Map<string, FinalStanding[]>();
const MAX_FROZEN_GAMES = 3;

/**
 * Standings are frozen the first time they are computed for a finished game.
 * Without this, a player leaving the room from this screen would remove them from
 * everyone else's podium and could reshuffle the places mid-celebration, so
 * clients would stop agreeing on the final result.
 */
export function getFrozenStandings(
  gameId: string,
  compute: () => FinalStanding[],
): FinalStanding[] {
  const cached = frozenStandings.get(gameId);
  if (cached) return cached;
  const standings = compute();
  if (standings.length === 0) return standings;
  frozenStandings.set(gameId, standings);
  while (frozenStandings.size > MAX_FROZEN_GAMES) {
    const oldest = frozenStandings.keys().next().value;
    if (oldest === undefined) break;
    frozenStandings.delete(oldest);
  }
  return standings;
}

export function clearFrozenStandingsForTests(): void {
  frozenStandings.clear();
}
