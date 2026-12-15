import type { GameLanguage } from "@skribbly/contracts";

const localeByLanguage: Record<GameLanguage, string> = {
  en: "en",
  hi: "hi",
  fr: "fr",
  es: "es",
};

/** Normalize user input without removing Hindi vowel signs or other Indic marks. */
export function normalizeGuess(value: string, language: GameLanguage): string {
  let normalized = value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase(localeByLanguage[language]);
  if (language === "hi") return normalized;

  const decomposed = Array.from(normalized.normalize("NFD"));
  const output: string[] = [];
  let previousBase = "";
  for (const character of decomposed) {
    if (/\p{M}/u.test(character)) {
      if (!/\p{Script=Latin}/u.test(previousBase)) output.push(character);
      continue;
    }
    output.push(character);
    if (/\p{L}/u.test(character)) previousBase = character;
  }
  return output.join("").normalize("NFC");
}

export function editDistance(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  if (a.length > b.length) return editDistance(right, left);
  let previous = Array.from({ length: a.length + 1 }, (_, index) => index);
  for (let row = 1; row <= b.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= a.length; column += 1) {
      current[column] = Math.min(
        current[column - 1]! + 1,
        previous[column]! + 1,
        previous[column - 1]! + (a[column - 1] === b[row - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[a.length]!;
}

/** Conservative close-guess matching; intentionally avoids fuzzy matches on short words. */
export function isCloseGuess(guess: string, secret: string): boolean {
  const left = Array.from(guess);
  const right = Array.from(secret);
  const length = right.length;
  if (length < 5 || left.length < 4) return false;
  if (Math.abs(left.length - length) > 2) return false;
  const threshold = length < 8 ? 1 : Math.min(2, Math.floor(length * 0.2));
  const distance = editDistance(guess, secret);
  return distance > 0 && distance <= threshold;
}

export function splitGraphemes(value: string): string[] {
  const result: string[] = [];
  for (const point of Array.from(value)) {
    if (/\p{M}/u.test(point) && result.length > 0) {
      result[result.length - 1] += point;
    } else if (point === "\u200d" && result.length > 0) {
      result[result.length - 1] += point;
    } else {
      result.push(point);
    }
  }
  return result;
}

export function hintablePositions(word: string): number[] {
  return splitGraphemes(word)
    .map((value, index) => /[\p{L}\p{N}]/u.test(value) ? index : -1)
    .filter((index) => index >= 0);
}

export function maskSecretWord(word: string, revealedPositions: ReadonlySet<number>): string {
  return splitGraphemes(word)
    .map((value, index) => {
      if (!/[\p{L}\p{N}]/u.test(value) || revealedPositions.has(index)) return value;
      return "＿";
    })
    .join(" ");
}
