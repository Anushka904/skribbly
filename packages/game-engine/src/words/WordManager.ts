import type { GameLanguage, RoomSettings } from "@skribbly/contracts";

export interface WordChoiceOptions {
  language: GameLanguage;
  count: number;
  customWords: string[];
  customOnly: boolean;
}

export const WORD_BANK: Record<GameLanguage, readonly string[]> = {
  en: [
    "apple", "airplane", "alligator", "anchor", "ant", "astronaut", "avocado",
    "backpack", "banana", "basketball", "beach", "bear", "bicycle", "bird",
    "bridge", "butterfly", "cake", "camera", "campfire", "candle", "car",
    "castle", "cat", "cheese", "chicken", "cloud", "clown", "coffee",
    "computer", "cookie", "crown", "dinosaur", "dolphin", "donut", "dragon",
    "drum", "elephant", "envelope", "firefighter", "fish", "flower", "football",
    "frog", "ghost", "giraffe", "guitar", "hamburger", "helicopter", "ice cream",
    "island", "jellyfish", "kangaroo", "key", "kite", "koala", "ladder", "lemon",
    "lightning", "lion", "lighthouse", "magnet", "mango", "mermaid", "mirror",
    "moon", "mountain", "mushroom", "octopus", "owl", "paintbrush", "pancake",
    "panda", "penguin", "piano", "pineapple", "pizza", "planet", "pumpkin",
    "rainbow", "robot", "rocket", "sandwich", "shark", "skateboard", "snowman",
    "spider", "star", "strawberry", "sunflower", "sunglasses", "sword", "telescope",
    "telephone", "tiger", "toothbrush", "train", "treasure", "turtle", "umbrella",
    "volcano", "watermelon", "whale", "windmill", "wizard", "zebra",
  ],
  hi: [],
  fr: [],
  es: [],
};

function shuffle<T>(values: readonly T[], random: () => number): T[] {
  const copy = [...values];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [copy[index], copy[target]] = [copy[target]!, copy[index]!];
  }
  return copy;
}

function normalizeWord(word: string): string {
  return word.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

export class WordManager {
  constructor(private readonly random: () => number = Math.random) {}

  chooseCandidates(options: WordChoiceOptions): string[] {
    const languageBank = WORD_BANK[options.language].length > 0
      ? WORD_BANK[options.language]
      : WORD_BANK.en;
    const source = options.customOnly ? options.customWords : [
      ...languageBank,
      ...options.customWords,
    ];
    const unique = [...new Map(source.map((word) => [normalizeWord(word), word.trim()])).values()];
    const count = Math.max(1, Math.min(options.count, unique.length));
    return shuffle(unique, this.random).slice(0, count);
  }

  isCandidate(word: string, candidates: readonly string[]): boolean {
    const normalized = normalizeWord(word);
    return candidates.some((candidate) => normalizeWord(candidate) === normalized);
  }

  getCandidatesForSettings(settings: RoomSettings): string[] {
    return this.chooseCandidates({
      language: settings.language,
      count: settings.wordChoices,
      customWords: settings.customWords,
      customOnly: settings.customOnly,
    });
  }
}
