"use client";

import { comboLabel } from "@/party/useCombo";

/** "×12 On fire!" while a guest taps fast; nothing otherwise. */
export function ComboBadge({
  combo,
  className = "",
}: {
  combo: number;
  className?: string;
}) {
  const label = comboLabel(combo);
  if (!label) return null;
  return (
    <span
      key={label}
      data-testid="cheer-combo"
      aria-live="polite"
      className={`animate-combo-bump inline-block rounded-full bg-yellow-300 px-3 py-0.5 font-black text-purple-900 ${className}`}
    >
      {label}
    </span>
  );
}
