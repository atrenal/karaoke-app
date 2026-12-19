"use client";

import { useState } from "react";
import { CLIENT_EVENTS, type RoomSnapshot } from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";

// A host's vote skips at once, so the host phone says so.
function voteLabel(voted: boolean, host: boolean): string {
  if (voted) return "You voted to skip";
  return host ? "Skip now (host)" : "Vote to skip";
}

/**
 * The skip vote, on the Queue tab's now-on-stage card, well away from the cheer
 * buttons so a fast cheer never lands on it. The singer doesn't get it.
 */
export function VoteSkip({
  connection,
  snapshot,
}: {
  connection: PartyConnection;
  snapshot: RoomSnapshot;
}) {
  const [error, setError] = useState<string | null>(null);
  const vote = snapshot.skipVote;
  const mine = snapshot.currentItem?.guestId === snapshot.you.guestId;
  if (!vote || mine || snapshot.phase.phase !== "song") return null;
  const send = async () => {
    const reply = await connection.act(CLIENT_EVENTS.voteSkip, {
      queueItemId: vote.queueItemId,
    });
    setError(reply.ok ? null : reply.message);
  };
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/20 pt-3">
      <button
        type="button"
        data-testid="vote-skip-button"
        onClick={send}
        disabled={vote.youVoted}
        className="rounded-lg bg-black/30 px-4 py-2 text-sm font-medium text-white disabled:opacity-60 focus:ring-2 focus:ring-white"
      >
        {voteLabel(vote.youVoted, snapshot.you.isHost)}
      </button>
      <span data-testid="skip-votes" className="text-sm text-purple-100">
        {vote.votes} of {vote.needed} votes
      </span>
      {error && (
        <p
          role="alert"
          data-testid="vote-skip-error"
          className="w-full text-xs text-red-100"
        >
          {error}
        </p>
      )}
    </div>
  );
}
