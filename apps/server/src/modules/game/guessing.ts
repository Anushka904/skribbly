import type { GameLanguage } from "@skribbly/contracts";

const localeByLanguage: Record<GameLanguage, string> = {
  en: "en",
  hi: "hi",
  fr: "fr",
  es: "es",
};

/** Normalize user input without removing Hindi vowel signs or other Indic marks. */
export function normalizeGuess(value: string, language: GameLanguage): string {
  const normalized = value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase(localeByLanguage[language]);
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
  const matrix = Array.from(
    { length: a.length + 1 },
    () => Array<number>(b.length + 1).fill(0),
  );
  for (let row = 0; row <= a.length; row += 1) matrix[row]![0] = row;
  for (let column = 0; column <= b.length; column += 1) matrix[0]![column] = column;

  // Optimal-string-alignment Damerau-Levenshtein also counts one adjacent
  // transposition as a single typo (for example, "butterfyl" vs "butterfly").
  for (let row = 1; row <= a.length; row += 1) {
    for (let column = 1; column <= b.length; column += 1) {
      const substitution = a[row - 1] === b[column - 1] ? 0 : 1;
      let distance = Math.min(
        matrix[row - 1]![column]! + 1,
        matrix[row]![column - 1]! + 1,
        matrix[row - 1]![column - 1]! + substitution,
      );
      if (
        row > 1
        && column > 1
        && a[row - 1] === b[column - 2]
        && a[row - 2] === b[column - 1]
      ) {
        distance = Math.min(distance, matrix[row - 2]![column - 2]! + 1);
      }
      matrix[row]![column] = distance;
    }
  }
  return matrix[a.length]![b.length]!;
}

/** Conservative close-guess matching; intentionally avoids fuzzy matches on short words. */
/** Match the complete answer as a word/phrase in a chat sentence, not as a substring. */
export function containsWholeAnswer(message: string, answer: string): boolean {
  if (!answer) return false;
  let searchFrom = 0;
  while (searchFrom <= message.length - answer.length) {
    const index = message.indexOf(answer, searchFrom);
    if (index < 0) return false;
    const before = Array.from(message.slice(0, index)).at(-1);
    const after = Array.from(message.slice(index + answer.length))[0];
    const isWordCharacter = (value: string | undefined) =>
      value !== undefined && /[\p{L}\p{M}\p{N}\u200c\u200d]/u.test(value);
    if (!isWordCharacter(before) && !isWordCharacter(after)) return true;
    searchFrom = index + 1;
  }
  return false;
}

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
  if (typeof Intl.Segmenter === "function") {
    return Array.from(
      new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value),
      (entry) => entry.segment,
    );
  }

  const result: string[] = [];
  let joinNext = false;
  for (const point of Array.from(value)) {
    if (result.length > 0 && (joinNext || /\p{M}/u.test(point) || point === "\u200d")) {
      result[result.length - 1] += point;
    } else {
      result.push(point);
    }
    joinNext = point === "\u200d";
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
