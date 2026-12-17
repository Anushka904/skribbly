import type { RoomPlayer } from "@skribbly/contracts";

/**
 * Pure, deterministic ranking and podium helpers.
 *
 * The live GAME_OVER screen consumes the server's frozen GameFinalStanding
 * payload. This helper mirrors the server ordering rule for unit tests and
 * deterministic podium rendering tests; it must not reconstruct final results
 * from the current room roster.
 */

export type PodiumTier = "gold" | "silver" | "bronze";

export type StandingPlayer = Pick<RoomPlayer, "playerId" | "nickname" | "avatarId" | "joinedAt">;

export interface FinalStanding {
  playerId: string;
  nickname: string;
  avatarId: string;
  joinedAt?: number;
  participationStatus?: "active" | "disconnected" | "left";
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
    const score = scores[player.playerId];
    const validPlayer = typeof player.playerId === "string"
      && player.playerId.length > 0
      && typeof player.nickname === "string"
      && player.nickname.trim().length > 0
      && typeof player.avatarId === "string"
      && player.avatarId.length > 0
      && Number.isSafeInteger(player.joinedAt)
      && player.joinedAt >= 0;
    if (
      !validPlayer
      || seen.has(player.playerId)
      || !Object.hasOwn(scores, player.playerId)
      || typeof score !== "number"
      || !Number.isSafeInteger(score)
      || score < 0
    ) return false;
    seen.add(player.playerId);
    return true;
  });

  const ordered = [...eligible].sort((left, right) => {
    const scoreDelta = scores[right.playerId]! - scores[left.playerId]!;
    if (scoreDelta !== 0) return scoreDelta;
    if (left.joinedAt !== right.joinedAt) return left.joinedAt - right.joinedAt;
    return left.playerId < right.playerId ? -1 : left.playerId > right.playerId ? 1 : 0;
  });

  let rank = 0;
  let previousScore: number | null = null;
  return ordered.map((player, index) => {
    const score = scores[player.playerId]!;
    if (previousScore !== score) rank = index + 1;
    previousScore = score;
    return {
      playerId: player.playerId,
      nickname: player.nickname,
      avatarId: player.avatarId,
      joinedAt: player.joinedAt,
      participationStatus: "active",
      score,
      rank,
      placement: index + 1,
    };
  });
}

const TIER_BY_RANK: Record<number, PodiumTier> = { 1: "gold", 2: "silver", 3: "bronze" };

export function buildPodium(standings: readonly FinalStanding[]): Podium {
  const seenPlayers = new Set<string>();
  const seenPlacements = new Set<number>();
  const valid = standings
    .filter((standing) => {
      const isValid = typeof standing.playerId === "string"
        && standing.playerId.length > 0
        && typeof standing.nickname === "string"
        && standing.nickname.trim().length > 0
        && typeof standing.avatarId === "string"
        && standing.avatarId.length > 0
        && Number.isSafeInteger(standing.score)
        && standing.score >= 0
        && Number.isSafeInteger(standing.rank)
        && standing.rank > 0
        && Number.isSafeInteger(standing.placement)
        && standing.placement > 0
        && standing.rank <= standing.placement
        && (standing.joinedAt === undefined || (Number.isSafeInteger(standing.joinedAt) && standing.joinedAt >= 0))
        && (
          standing.participationStatus === undefined
          || standing.participationStatus === "active"
          || standing.participationStatus === "disconnected"
          || standing.participationStatus === "left"
        );
      if (!isValid || seenPlayers.has(standing.playerId) || seenPlacements.has(standing.placement)) return false;
      seenPlayers.add(standing.playerId);
      seenPlacements.add(standing.placement);
      return true;
    })
    .sort((left, right) => left.placement - right.placement);

  const places: PodiumPlace[] = valid.slice(0, 3).map((standing) => ({
    ...standing,
    tier: TIER_BY_RANK[standing.rank] ?? "bronze",
  }));
  const winners = valid.filter((standing) => standing.rank === 1);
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


