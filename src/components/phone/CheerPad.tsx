"use client";

import { useState } from "react";
import {
  CHEER_EMOJIS,
  CLIENT_EVENTS,
  type CheerEmoji,
  type RoomSnapshot,
} from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";
import { CheerPage } from "./CheerPage";

type CheerPadProps = {
  connection: PartyConnection;
  snapshot: RoomSnapshot;
  onCheer(emoji: CheerEmoji): void;
};

function VoteSkip({ connection, snapshot }: Omit<CheerPadProps, "onCheer">) {
  const [error, setError] = useState<string | null>(null);
  const vote = snapshot.skipVote;
  if (!vote) return null;
  const send = async () => {
    const reply = await connection.act(CLIENT_EVENTS.voteSkip, {
      queueItemId: vote.queueItemId,
    });
    setError(reply.ok ? null : reply.message);
  };
  return (
    <div className="mt-3 flex items-center justify-between gap-3">
      <button
        type="button"
        data-testid="vote-skip-button"
        onClick={send}
        disabled={vote.youVoted}
        className="rounded-lg bg-gray-800 px-4 py-2 text-sm font-medium text-white disabled:opacity-60 focus:ring-2 focus:ring-purple-400"
      >
        {vote.youVoted ? "You voted to skip" : "Vote to skip"}
      </button>
      <span data-testid="skip-votes" className="text-sm text-purple-100">
        {vote.votes} of {vote.needed} votes
      </span>
      {error && (
        <p
          role="alert"
          data-testid="vote-skip-error"
          className="text-xs text-red-200"
        >
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * During a song: emoji buttons to cheer the singer, and the skip vote. The singer
 * can cheer along (it shows on the TV) but doesn't get the skip button. "Full
 * screen" opens the cheer page, which closes by itself when the song ends.
 */
export function CheerPad({ connection, snapshot, onCheer }: CheerPadProps) {
  const [fullScreen, setFullScreen] = useState(false);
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
        <p className="text-sm">
          {mine
            ? "You're on! Your cheers show on the TV too"
            : `Cheer for ${singer.avatarEmoji} ${singer.name}`}
        </p>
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
          <button
            key={emoji}
            type="button"
            data-testid="cheer-button"
            aria-label={`Cheer ${emoji}`}
            onClick={() => onCheer(emoji)}
            className="rounded-xl bg-white/15 py-2 text-2xl active:scale-90 transition-transform focus:ring-2 focus:ring-white"
          >
            {emoji}
          </button>
        ))}
      </div>
      {!mine && <VoteSkip connection={connection} snapshot={snapshot} />}
      {fullScreen && (
        <CheerPage
          singer={singer}
          mine={mine}
          onCheer={onCheer}
          onClose={() => setFullScreen(false)}
        />
      )}
    </section>
  );
}
