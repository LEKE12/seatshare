import type { ReactNode } from "react";

export type ChipTone = "brand" | "accent" | "women" | "muted" | "danger";

const tones: Record<ChipTone, string> = {
  brand: "bg-brand-soft text-brand",
  accent: "bg-accent-soft text-accent-ink",
  women: "bg-women-soft text-women",
  muted: "bg-page text-muted border border-line",
  danger: "bg-danger/10 text-[#B42318]",
};

export function Chip({ tone = "brand", children }: { tone?: ChipTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold ${tones[tone]}`}
    >
      {children}
    </span>
  );
}
