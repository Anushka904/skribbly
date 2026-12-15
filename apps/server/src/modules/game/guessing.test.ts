import { describe, expect, it } from "vitest";
import { containsWholeAnswer, editDistance, hintablePositions, isCloseGuess, maskSecretWord, normalizeGuess } from "./guessing.js";

describe("guess normalization and hints", () => {
  it("normalizes case and whitespace while preserving Hindi marks", () => {
    expect(normalizeGuess("  BUTTERFLY  ", "en")).toBe("butterfly");
    expect(normalizeGuess("  crème   brûlée ", "fr")).toBe("creme brulee");
    expect(normalizeGuess("किताब", "hi")).toBe("किताब");
  });

  it("detects the complete answer inside a sentence without matching inside other words", () => {
    expect(containsWholeAnswer("i think the answer is butterfly!", "butterfly")).toBe(true);
    expect(containsWholeAnswer("ice cream, maybe?", "ice cream")).toBe(true);
    expect(containsWholeAnswer("concatenate these strings", "cat")).toBe(false);
    expect(containsWholeAnswer("a butterfly-shaped drawing", "butterfly")).toBe(true);
    expect(containsWholeAnswer("किताबों", "किताब")).toBe(false);
  });

  it("detects close guesses conservatively", () => {
    expect(editDistance("butterfly", "butterfyl")).toBe(1);
    expect(isCloseGuess("butterfyl", "butterfly")).toBe(true);
    expect(isCloseGuess("bat", "cat")).toBe(false);
    expect(isCloseGuess("spaceship", "banana")).toBe(false);
  });

  it("reveals only letter positions and preserves spaces and punctuation", () => {
    const word = "ice cream!";
    const positions = hintablePositions(word);
    expect(positions.length).toBe(8);
    expect(maskSecretWord(word, new Set())).toContain("＿");
    expect(maskSecretWord(word, new Set([0]))).toMatch(/^i /);
    expect(maskSecretWord(word, new Set(positions))).toContain("!");
  });
});
