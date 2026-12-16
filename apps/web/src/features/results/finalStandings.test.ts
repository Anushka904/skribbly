import { describe, expect, it } from "vitest";
import {
  buildFinalStandings,
  buildPodium,
  joinNames,
  ordinal,
  type FinalStanding,
  type StandingPlayer,
} from "./finalStandings";

function player(playerId: string, nickname: string, joinedAt: number): StandingPlayer {
  return { playerId, nickname, avatarId: "sunny", joinedAt };
}

describe("buildFinalStandings", () => {
  const players = [player("a", "Ana", 1), player("b", "Ben", 2), player("c", "Cleo", 3), player("d", "Dev", 4)];

  it("ranks players by their actual final scores, highest first", () => {
    const standings = buildFinalStandings({ a: 120, b: 340, c: 80, d: 200 }, players);
    expect(standings.map((entry) => entry.nickname)).toEqual(["Ben", "Dev", "Ana", "Cleo"]);
    expect(standings.map((entry) => entry.rank)).toEqual([1, 2, 3, 4]);
    expect(standings.map((entry) => entry.score)).toEqual([340, 200, 120, 80]);
  });

  it("uses competition ranking for ties and breaks them by join order", () => {
    const standings = buildFinalStandings({ a: 100, b: 300, c: 300, d: 50 }, players);
    expect(standings.map((entry) => entry.nickname)).toEqual(["Ben", "Cleo", "Ana", "Dev"]);
    expect(standings.map((entry) => entry.rank)).toEqual([1, 1, 3, 4]);
    expect(standings.map((entry) => entry.placement)).toEqual([1, 2, 3, 4]);
  });

  it("produces the same result regardless of the order players arrive in", () => {
    const scores = { a: 70, b: 70, c: 70, d: 70 };
    const forwards = buildFinalStandings(scores, players);
    const backwards = buildFinalStandings(scores, [...players].reverse());
    expect(backwards).toEqual(forwards);
    expect(forwards.every((entry) => entry.rank === 1)).toBe(true);
  });

  it("falls back to player id when two players share a join time", () => {
    const standings = buildFinalStandings({ x: 5, y: 5 }, [player("y", "Yan", 9), player("x", "Xia", 9)]);
    expect(standings.map((entry) => entry.playerId)).toEqual(["x", "y"]);
  });

  it("ignores scores for players who are not in the room and players without a score", () => {
    const standings = buildFinalStandings({ a: 10, ghost: 999 }, [player("a", "Ana", 1), player("b", "Ben", 2)]);
    expect(standings.map((entry) => entry.playerId)).toEqual(["a"]);
  });

  it("keeps a genuine score of zero", () => {
    const standings = buildFinalStandings({ a: 0, b: 0 }, [player("a", "Ana", 1), player("b", "Ben", 2)]);
    expect(standings).toHaveLength(2);
    expect(standings.every((entry) => entry.score === 0 && entry.rank === 1)).toBe(true);
  });

  it("returns an empty list when nobody can be ranked", () => {
    expect(buildFinalStandings({}, players)).toEqual([]);
    expect(buildFinalStandings({ a: 1 }, [])).toEqual([]);
  });

  it("rejects negative, fractional and non-finite score data", () => {
    const standings = buildFinalStandings(
      { a: -1, b: 1.5, c: Number.NaN, d: Number.POSITIVE_INFINITY },
      players,
    );
    expect(standings).toEqual([]);
  });

  it("rejects malformed participant identity data", () => {
    const invalid = [
      { playerId: "", nickname: "Nobody", avatarId: "sunny", joinedAt: 1 },
      { playerId: "x", nickname: "   ", avatarId: "sunny", joinedAt: 1 },
      { playerId: "y", nickname: "Y", avatarId: "", joinedAt: 1 },
    ] satisfies StandingPlayer[];
    expect(buildFinalStandings({ x: 5, y: 6, "": 10 }, invalid)).toEqual([]);
  });

  it("ignores duplicate player entries", () => {
    const standings = buildFinalStandings({ a: 1 }, [player("a", "Ana", 1), player("a", "Ana again", 2)]);
    expect(standings).toHaveLength(1);
  });
});

describe("buildPodium", () => {
  const roster = [player("a", "Ana", 1), player("b", "Ben", 2), player("c", "Cleo", 3), player("d", "Dev", 4)];

  it("assigns gold, silver and bronze to the top three", () => {
    const podium = buildPodium(buildFinalStandings({ a: 3, b: 9, c: 6, d: 1 }, roster));
    expect(podium.places.map((place) => [place.nickname, place.tier])).toEqual([
      ["Ben", "gold"],
      ["Cleo", "silver"],
      ["Ana", "bronze"],
    ]);
  });

  it("never pads the podium when fewer than three players are ranked", () => {
    const two = buildPodium(buildFinalStandings({ a: 5, b: 8 }, roster));
    expect(two.places.map((place) => place.nickname)).toEqual(["Ben", "Ana"]);
    const one = buildPodium(buildFinalStandings({ a: 5 }, roster));
    expect(one.places).toHaveLength(1);
    expect(buildPodium([]).places).toEqual([]);
  });

  it("shares a tier between tied players", () => {
    const podium = buildPodium(buildFinalStandings({ a: 10, b: 10, c: 4, d: 4 }, roster));
    expect(podium.places.map((place) => [place.nickname, place.tier])).toEqual([
      ["Ana", "gold"],
      ["Ben", "gold"],
      ["Cleo", "bronze"],
    ]);
    expect(podium.winners).toHaveLength(2);
    expect(podium.hiddenWinnerCount).toBe(0);
  });

  it("shares silver between players tied for second", () => {
    const standings = buildFinalStandings({ a: 100, b: 80, c: 80, d: 40 }, roster);
    const podium = buildPodium(standings);
    expect(podium.places.map((place) => [place.nickname, place.rank, place.tier])).toEqual([
      ["Ana", 1, "gold"],
      ["Ben", 2, "silver"],
      ["Cleo", 2, "silver"],
    ]);
  });

  it("keeps a tie for third in the full standings without inventing podium places", () => {
    const standings = buildFinalStandings({ a: 100, b: 80, c: 60, d: 60 }, roster);
    expect(standings.map((entry) => entry.rank)).toEqual([1, 2, 3, 3]);
    expect(buildPodium(standings).places.map((place) => place.nickname)).toEqual(["Ana", "Ben", "Cleo"]);
  });

  it("ignores malformed, duplicate and colliding podium entries", () => {
    const invalid = [
      { playerId: "a", nickname: "Ana", avatarId: "sunny", score: 10, rank: 1, placement: 1 },
      { playerId: "b", nickname: "Ben", avatarId: "sunny", score: Number.NaN, rank: 2, placement: 2 },
      { playerId: "c", nickname: "Cleo", avatarId: "sunny", score: 8, rank: 2, placement: 2 },
      { playerId: "d", nickname: "Dev", avatarId: "sunny", score: -3, rank: 2, placement: 3 },
      { playerId: "a", nickname: "Duplicate", avatarId: "sunny", score: 1, rank: 1, placement: 4 },
    ] as unknown as FinalStanding[];
    const podium = buildPodium(invalid);
    expect(podium.places.map((place) => place.playerId)).toEqual(["a"]);
    expect(podium.winners.map((winner) => winner.playerId)).toEqual(["a"]);
  });

  it("reports winners that do not fit on a three-place podium", () => {
    const podium = buildPodium(buildFinalStandings({ a: 7, b: 7, c: 7, d: 7 }, roster));
    expect(podium.places).toHaveLength(3);
    expect(podium.winners).toHaveLength(4);
    expect(podium.hiddenWinnerCount).toBe(1);
  });
});

describe("formatting helpers", () => {
  it("builds ordinals", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23].map(ordinal)).toEqual([
      "1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd",
    ]);
  });

  it("joins names in plain language", () => {
    expect(joinNames([])).toBe("");
    expect(joinNames(["Ana"])).toBe("Ana");
    expect(joinNames(["Ana", "Ben"])).toBe("Ana and Ben");
    expect(joinNames(["Ana", "Ben", "Cleo"])).toBe("Ana, Ben and Cleo");
  });
});
