"use client";

// A tap combo on the phone: taps less than COMBO_GAP_MS apart build a streak, and
// the streak ends COMBO_GAP_MS after the last tap. Only the phone sees it; it's
// there to make fast tapping feel good.
import { useCallback, useEffect, useRef, useState } from "react";

export const COMBO_GAP_MS = 800;
/** A streak shows from this many taps. */
export const COMBO_SHOW_AT = 5;

/** The cheer line for a streak of `n` taps, or null below COMBO_SHOW_AT. */
export function comboLabel(n: number): string | null {
  if (n < COMBO_SHOW_AT) return null;
  if (n >= 50) return `×${n} LEGENDARY!`;
  if (n >= 25) return `×${n} Unstoppable!`;
  if (n >= 10) return `×${n} On fire!`;
  return `×${n} combo`;
}

export function useCombo() {
  const [combo, setCombo] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );
  const tap = useCallback(() => {
    setCombo(n => n + 1);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCombo(0), COMBO_GAP_MS);
  }, []);
  return { combo, tap };
}
