"use client";

import { HandThumbUpIcon } from "@heroicons/react/24/solid";
import { CLIENT_EVENTS, type Ack, type RoomSnapshot } from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";

type Props = {
  connection: PartyConnection;
  snapshot: RoomSnapshot;
  dark: boolean;
  onReply(reply: Ack<null>): void;
};

/**
 * Once a guest votes to skip, the host sees the count and can agree: the song is
 * vote-skipped at once, without waiting for the majority.
 */
export function SkipVoteAgree({ connection, snapshot, dark, onReply }: Props) {
  const vote = snapshot.skipVote;
  if (!vote || vote.votes === 0) return null;
  const agree = async () =>
    onReply(
      await connection.act<null>(CLIENT_EVENTS.voteSkip, {
        queueItemId: vote.queueItemId,
      })
    );
  const people =
    vote.votes === 1 ? "1 guest wants" : `${vote.votes} guests want`;
  return (
    <div
      data-testid="host-skip-vote"
      role="status"
      className={`flex flex-wrap items-center gap-3 rounded-lg px-4 py-2 ${dark ? "bg-amber-900/60 text-amber-100" : "bg-amber-50 text-amber-900 border border-amber-200"}`}
    >
      <span data-testid="host-skip-vote-count">
        {people} to skip ({vote.votes} of {vote.needed} votes)
      </span>
      <button
        type="button"
        data-testid="agree-skip-button"
        onClick={agree}
        className="flex items-center gap-2 rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-gray-900 hover:bg-amber-400 focus:ring-2 focus:ring-amber-300"
      >
        <HandThumbUpIcon className="w-5 h-5" aria-hidden /> Agree and skip
      </button>
    </div>
  );
}
