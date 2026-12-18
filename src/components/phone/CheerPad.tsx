"use client";

import { useState } from "react";
import {
  CHEER_EMOJIS,
  type CheerEmoji,
  type RoomSnapshot,
  type ShoutOut,
} from "@karaoke/shared";
import { useCombo } from "@/party/useCombo";
import { CheerButton } from "./CheerButton";
import { CheerPage } from "./CheerPage";
import { ComboBadge } from "./ComboBadge";
import { ShoutOutButtons } from "./ShoutOutButtons";

type CheerPadProps = {
  snapshot: RoomSnapshot;
  onCheer(emoji: CheerEmoji): void;
  onShoutOut(shout: ShoutOut): void;
};

/**
 * During a song: emoji buttons to cheer the singer (fast taps build a combo) and
 * shout-outs that pop up on the TV. The singer can cheer along (it shows on the TV). The skip vote lives on the Queue tab, away from these
 * buttons. "Full screen" opens the cheer page, which closes by itself when the
 * song ends.
 */
export function CheerPad({ snapshot, onCheer, onShoutOut }: CheerPadProps) {
  const [fullScreen, setFullScreen] = useState(false);
  const { combo, tap } = useCombo();
  const cheer = (emoji: CheerEmoji) => {
    tap();
    onCheer(emoji);
  };
  const inSong = snapshot.phase.phase === "song" && !!snapshot.currentItem;
  // Closed for good once the song ends, so it never pops up on the next one.
  if (!inSong && fullScreen) setFullScreen(false);
  if (!inSong || !snapshot.currentItem) return null;
  const singer = snapshot.currentItem.singer;
  const mine = snapshot.currentItem.guestId === snapshot.you.guestId;
  return (
    <section
      data-testid="cheer-pad"
      aria-label="Cheer the singer"
      className="bg-gradient-to-r from-purple-600 to-pink-600 px-4 py-3 text-white"
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <p className="min-w-0 truncate text-sm">
          {mine
            ? "You're on! Your cheers show on the TV too"
            : `Cheer for ${singer.avatarEmoji} ${singer.name}`}
        </p>
        <ComboBadge combo={combo} className="shrink-0 text-xs" />
        <button
          type="button"
          data-testid="cheer-page-open"
          onClick={() => setFullScreen(true)}
          className="shrink-0 rounded-lg bg-white/20 px-3 py-1 text-sm font-medium focus:ring-2 focus:ring-white"
        >
          Full screen
        </button>
      </div>
      <div className="grid grid-cols-6 gap-2">
        {CHEER_EMOJIS.map(emoji => (
          <CheerButton
            key={emoji}
            emoji={emoji}
            testId="cheer-button"
            onCheer={cheer}
            className="rounded-xl bg-white/15 py-2 text-2xl"
          />
        ))}
      </div>
      {!mine && (
        <div className="mt-3">
          <ShoutOutButtons onShoutOut={onShoutOut} />
        </div>
      )}
      {fullScreen && (
        <CheerPage
          singer={singer}
          mine={mine}
          onCheer={onCheer}
          onShoutOut={onShoutOut}
          onClose={() => setFullScreen(false)}
        />
      )}
    </section>
  );
}
