"use client";

import { useEffect } from "react";
import {
  CHEER_EMOJIS,
  type CheerEmoji,
  type ShoutOut,
  type Singer,
} from "@karaoke/shared";
import { useCombo } from "@/party/useCombo";
import { CheerButton } from "./CheerButton";
import { ComboBadge } from "./ComboBadge";
import { ShoutOutButtons } from "./ShoutOutButtons";

type CheerPageProps = {
  singer: Singer;
  mine: boolean;
  onCheer(emoji: CheerEmoji): void;
  onShoutOut(shout: ShoutOut): void;
  onClose(): void;
};

/**
 * Full-screen cheering: big emoji buttons, easy to hit without looking, a tap
 * combo, and shout-outs for the TV (not on the singer's own phone).
 */
export function CheerPage({
  singer,
  mine,
  onCheer,
  onShoutOut,
  onClose,
}: CheerPageProps) {
  const { combo, tap } = useCombo();
  const cheer = (emoji: CheerEmoji) => {
    tap();
    onCheer(emoji);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <section
      data-testid="cheer-page"
      role="dialog"
      aria-modal="true"
      aria-label="Cheer page"
      className="fixed inset-0 z-40 flex flex-col bg-gradient-to-br from-purple-700 to-pink-600 p-4 text-white"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 truncate text-lg font-semibold">
          {mine ? "You're on!" : `${singer.avatarEmoji} ${singer.name}`}
        </p>
        <button
          type="button"
          data-testid="cheer-page-close"
          onClick={onClose}
          autoFocus
          className="shrink-0 rounded-lg bg-white/20 px-4 py-2 font-medium focus:ring-2 focus:ring-white"
        >
          Done
        </button>
      </div>
      <div className="flex h-8 items-center justify-center">
        <ComboBadge combo={combo} className="text-lg" />
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-3 grid-rows-4 gap-3">
        {CHEER_EMOJIS.map(emoji => (
          <CheerButton
            key={emoji}
            emoji={emoji}
            testId="cheer-page-button"
            onCheer={cheer}
            className="rounded-3xl bg-white/15 text-5xl"
          />
        ))}
      </div>
      {!mine && (
        <div className="mt-3">
          <ShoutOutButtons onShoutOut={onShoutOut} big />
        </div>
      )}
    </section>
  );
}
