export interface AvatarOption {
  id: string;
  emoji: string;
  label: string;
  background: string;
}

export const AVATARS: AvatarOption[] = [
  { id: "sunny", emoji: "😎", label: "Sunny", background: "avatar--butter" },
  { id: "sprout", emoji: "🐸", label: "Sprout", background: "avatar--mint" },
  { id: "peach", emoji: "🐱", label: "Peach", background: "avatar--coral" },
  { id: "cloud", emoji: "🐻", label: "Cloud", background: "avatar--sky" },
  { id: "berry", emoji: "🐙", label: "Berry", background: "avatar--lilac" },
  { id: "toast", emoji: "🦊", label: "Toast", background: "avatar--paper" },
];
