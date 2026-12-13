// Vote skip: open during the song phase, playing or paused. Votes reset per song.
// The quorum is re-checked on every vote and whenever the eligible set may have
// shrunk (guests age out of voterActiveWindowMs), at least every CHECK_MS.
import {
  ERROR_CODES,
  eligibleVoterIds,
  fail,
  ok,
  skipReached,
  votesNeeded,
  type Ack,
  type SkipVote,
} from "@karaoke/shared";
import type { Room } from "./core.ts";

export const VOTE_CHECK_MS = 10_000;

export type SkipVotes = { itemId: string | null; voters: Set<string> };

function stage(room: Room) {
  const item = room.current();
  return room.state.phase.phase === "song" && item ? item : null;
}

function eligible(room: Room, singerId: string): string[] {
  return eligibleVoterIds(
    [...room.state.guests.values()],
    singerId,
    room.now()
  );
}

/** The vote as `viewer` sees it, or null outside the song phase. */
export function skipVoteView(
  room: Room,
  viewerGuestId: string | null
): SkipVote | null {
  const item = stage(room);
  const { votes } = room;
  if (!item || votes.itemId !== item.id) return null;
  const ids = new Set(eligible(room, item.guestId));
  return {
    queueItemId: item.id,
    votes: [...votes.voters].filter(id => ids.has(id)).length,
    needed: votesNeeded(ids.size),
    youVoted: viewerGuestId !== null && votes.voters.has(viewerGuestId),
  };
}

/** Skips the song once eligible votes reach the quorum. True if it did. */
export function checkVoteSkip(room: Room): boolean {
  const item = stage(room);
  const { votes } = room;
  if (!item || votes.itemId !== item.id || votes.voters.size === 0) {
    return false;
  }
  if (!skipReached([...votes.voters], eligible(room, item.guestId))) {
    return false;
  }
  room.finishCurrent("vote-skipped");
  return true;
}

export function voteSkip(
  room: Room,
  guestId: string,
  queueItemId: string
): Ack<null> {
  const item = stage(room);
  if (!item || item.id !== queueItemId) {
    return fail(ERROR_CODES.VOTING_CLOSED, "Voting is over for that song");
  }
  if (item.guestId === guestId) {
    return fail(
      ERROR_CODES.CANNOT_VOTE_OWN_SONG,
      "You can't vote to skip your own song"
    );
  }
  const { votes } = room;
  if (votes.itemId !== item.id) {
    votes.itemId = item.id;
    votes.voters.clear();
  }
  if (votes.voters.has(guestId)) {
    return fail(
      ERROR_CODES.ALREADY_VOTED,
      "You already voted to skip this one"
    );
  }
  votes.voters.add(guestId);
  if (!checkVoteSkip(room)) room.changed();
  return ok(null);
}
