"use client";

import { CLIENT_EVENTS, type RoomSnapshot } from "@karaoke/shared";
import { ConfirmButton } from "@/components/host/ConfirmButton";
import { useHostAction } from "@/components/host/useHostAction";
import type { PartyConnection } from "@/party/connection";

/** Songs each guest has waiting, from the host's full queue. */
export function waitingByGuest(snapshot: RoomSnapshot): Map<string, number> {
  const counts = new Map<string, number>();
  if (snapshot.queue.scope !== "full") return counts;
  for (const item of snapshot.queue.items) {
    counts.set(item.guestId, (counts.get(item.guestId) ?? 0) + 1);
  }
  return counts;
}

/**
 * Everyone who has joined: online first, then by name. With a connection, the host
 * can remove a guest (their waiting songs go, their phone leaves the party).
 */
export function GuestList({
  snapshot,
  connection,
}: {
  snapshot: RoomSnapshot;
  connection?: PartyConnection;
}) {
  const waiting = waitingByGuest(snapshot);
  const guests = [...snapshot.guests].sort(
    (a, b) =>
      Number(b.online) - Number(a.online) || a.name.localeCompare(b.name)
  );
  if (guests.length === 0) {
    return (
      <p data-testid="guest-list-empty" className="text-gray-500">
        Nobody has joined yet.
      </p>
    );
  }
  return (
    <ul
      data-testid="guest-list"
      className="divide-y divide-gray-100 rounded-lg bg-white text-gray-900"
    >
      {guests.map(g => {
        const songs = waiting.get(g.id) ?? 0;
        return (
          <li
            key={g.id}
            data-testid="guest-row"
            className="flex items-center gap-3 p-3"
          >
            <span
              className={`h-2 w-2 rounded-full ${g.online ? "bg-green-500" : "bg-gray-300"}`}
              aria-label={g.online ? "online" : "offline"}
            />
            <span aria-hidden>{g.avatarEmoji}</span>
            <span className="flex-1 font-medium" style={{ color: g.color }}>
              {g.name}
            </span>
            <span className="text-sm text-gray-600">
              {songs === 1 ? "1 song" : `${songs} songs`} waiting
            </span>
            {connection && g.id !== snapshot.you.guestId && (
              <RemoveGuest connection={connection} guestId={g.id} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

function RemoveGuest({
  connection,
  guestId,
}: {
  connection: PartyConnection;
  guestId: string;
}) {
  const { run, error } = useHostAction(connection);
  return (
    <>
      <ConfirmButton
        testId="guest-kick"
        confirmLabel="Tap to remove"
        onConfirm={() => run(CLIENT_EVENTS.kickGuest, { guestId })}
      >
        Remove
      </ConfirmButton>
      {error && (
        <span role="alert" className="text-sm text-red-600">
          {error}
        </span>
      )}
    </>
  );
}
