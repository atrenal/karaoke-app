"use client";

import { useEffect } from "react";
import { CHEER_EMOJIS, type CheerEmoji, type Singer } from "@karaoke/shared";

type CheerPageProps = {
  singer: Singer;
  mine: boolean;
  onCheer(emoji: CheerEmoji): void;
  onClose(): void;
};

/** Full-screen cheering: six big buttons, easy to hit without looking. */
export function CheerPage({ singer, mine, onCheer, onClose }: CheerPageProps) {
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
      <div className="mt-4 grid flex-1 grid-cols-2 grid-rows-3 gap-3">
        {CHEER_EMOJIS.map(emoji => (
          <button
            key={emoji}
            type="button"
            data-testid="cheer-page-button"
            aria-label={`Cheer ${emoji}`}
            onClick={() => onCheer(emoji)}
            className="touch-manipulation select-none rounded-3xl bg-white/15 text-6xl transition-transform active:scale-90 focus:ring-2 focus:ring-white"
          >
            {emoji}
          </button>
        ))}
      </div>
    </section>
  );
}
