import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { GameFinalStanding } from "@skribbly/contracts";
import { Confetti } from "./Confetti";
import { GameOverScreen } from "./GameOverScreen";
import { buildFinalStandings, buildPodium } from "./finalStandings";
import { WinnerPodium } from "./WinnerPodium";

const players = [
  { playerId: "one", nickname: "Ana", avatarId: "sunny", joinedAt: 1 },
  { playerId: "two", nickname: "Ben", avatarId: "unknown-avatar", joinedAt: 2 },
  { playerId: "three", nickname: "Cleo", avatarId: "fox", joinedAt: 3 },
  { playerId: "four", nickname: "Dev", avatarId: "owl", joinedAt: 4 },
];

function serverStandings(scores: Record<string, number>): GameFinalStanding[] {
  return buildFinalStandings(scores, players).map((entry) => ({
    playerId: entry.playerId,
    nickname: entry.nickname,
    avatarId: entry.avatarId,
    joinedAt: entry.joinedAt ?? 0,
    score: entry.score,
    rank: entry.rank,
    placement: entry.placement,
    participationStatus: entry.participationStatus ?? "active",
  }));
}

function renderPodium(entries: readonly GameFinalStanding[]): string {
  return renderToStaticMarkup(createElement(WinnerPodium, {
    podium: buildPodium(entries),
    selfPlayerId: "one",
    reduceMotion: true,
  }));
}

describe("WinnerPodium rendering", () => {
  it("renders three ranked places with real scores and accessible ordinal descriptions", () => {
    const html = renderPodium(serverStandings({ one: 300, two: 200, three: 100, four: 0 }));
    expect(html).toContain('aria-label="Podium: the top players by final score"');
    expect(html).toContain('data-count="3"');
    expect(html).toContain('data-testid="podium-place-1"');
    expect(html).toContain('data-testid="podium-place-2"');
    expect(html).toContain('data-testid="podium-place-3"');
    expect(html).toContain("1st place: Ana, 300 points.");
    expect(html).toContain("2nd place: Ben, 200 points.");
    expect(html).toContain("3rd place: Cleo, 100 points.");
    expect(html).toContain("300");
    expect(html).toContain("200");
    expect(html).toContain("100");
  });

  it("renders tied first-place players with equal placement columns", () => {
    const html = renderPodium(serverStandings({ one: 300, two: 300, three: 100, four: 0 }));
    expect(html).toContain('data-tied-first="true"');
    expect(html.match(/class="podium__place /g)).toHaveLength(3);
    expect(html).toContain('data-rank="1"');
  });

  it("renders second-place ties without assigning the bronze tier", () => {
    const html = renderPodium(serverStandings({ one: 400, two: 300, three: 300, four: 100 }));
    expect((html.match(/data-rank="2"/g) ?? [])).toHaveLength(2);
    expect((html.match(/podium__place--silver/g) ?? [])).toHaveLength(2);
  });

  it("renders third-place rank correctly when the tie extends beyond the three podium slots", () => {
    const html = renderPodium(serverStandings({ one: 400, two: 300, three: 200, four: 200 }));
    expect(html).toContain('data-count="3"');
    expect(html).toContain('data-rank="3"');
    expect(html).not.toContain('data-testid="podium-place-4"');
  });

  it("renders a full four-player result list while limiting the visual podium to three", () => {
    const finalStandings = serverStandings({ one: 400, two: 300, three: 200, four: 100 });
    const html = renderToStaticMarkup(createElement(GameOverScreen, {
      totalRounds: 2,
      finalStandings,
      selfPlayerId: "one",
      isHost: false,
      leaving: false,
      resetting: false,
      onLeave: () => undefined,
      onPlayAgain: () => undefined,
      onReturnToLobby: () => undefined,
    }));
    expect(html).toContain('data-count="3"');
    expect(html).toContain("Dev");
    expect(html).toContain('data-rank="4"');
    expect(html).toContain('data-testid="game-final-roster"');
  });

  it("renders one- and two-player matches without placeholder podium entries", () => {
    const one = renderPodium(serverStandings({ one: 100 }));
    const two = renderPodium(serverStandings({ one: 100, two: 50 }));
    expect(one).toContain('data-count="1"');
    expect(one).not.toContain('data-testid="podium-place-2"');
    expect(two).toContain('data-count="2"');
    expect(two).not.toContain('data-testid="podium-place-3"');
  });

  it("keeps long nicknames accessible and falls back safely for a missing avatar", () => {
    const longRoster = [{
      playerId: "long",
      nickname: "TheVeryLongDoodleNickname",
      avatarId: "not-a-real-avatar",
      joinedAt: 0,
    }];
    const html = renderToStaticMarkup(createElement(WinnerPodium, {
      podium: buildPodium(buildFinalStandings({ long: 10 }, longRoster)),
      selfPlayerId: null,
      reduceMotion: true,
    }));
    expect(html).toContain('title="TheVeryLongDoodleNickname"');
    expect(html).toContain("TheVeryLongDoodleNickname");
    expect(html).toContain("avatar-badge");
  });

  it("renders no podium items for an empty or fully invalid result", () => {
    expect(renderPodium([])).toContain('data-count="0"');
    const invalid = [{
      playerId: "bad",
      nickname: "",
      avatarId: "sunny",
      joinedAt: 0,
      score: -1,
      rank: 0,
      placement: 1,
      participationStatus: "left",
    }] as unknown as GameFinalStanding[];
    const html = renderPodium(invalid);
    expect(html).toContain('data-count="0"');
    expect(html).not.toContain("podium__place");
  });
});

describe("GameOverScreen result presentation", () => {
  it("shows departed participants in the frozen standings and host post-game actions", () => {
    const finalStandings = [
      ...serverStandings({ one: 300, two: 200, three: 100 }),
    ];
    finalStandings[1] = { ...finalStandings[1]!, participationStatus: "disconnected" };
    finalStandings[2] = { ...finalStandings[2]!, participationStatus: "left" };
    const html = renderToStaticMarkup(createElement(GameOverScreen, {
      totalRounds: 2,
      finalStandings,
      selfPlayerId: "one",
      isHost: true,
      leaving: false,
      resetting: false,
      onLeave: () => undefined,
      onPlayAgain: () => undefined,
      onReturnToLobby: () => undefined,
    }));
    expect(html).toContain("Match complete.");
    expect(html).toContain("Cleo");
    expect(html).toContain("Left during match");
    expect(html).toContain("Disconnected at match end");
    expect(html).toContain("Play again");
    expect(html).toContain("Back to lobby");
  });

  it("does not render confetti when reduced motion is requested", () => {
    expect(renderToStaticMarkup(createElement(Confetti, { reduceMotion: true }))).toBe("");
  });
});
