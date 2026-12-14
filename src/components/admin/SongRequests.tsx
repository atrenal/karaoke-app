"use client";

import { useState } from "react";
import { CheckIcon, XMarkIcon } from "@heroicons/react/24/outline";
import {
  CLIENT_EVENTS,
  type ClientEvent,
  type RoomSnapshot,
} from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";

type Props = { connection: PartyConnection; snapshot: RoomSnapshot };

/**
 * The host's approval switch and, while it's on, the songs guests asked for.
 * Approve queues a song by fair rotation; reject removes it.
 */
export function SongRequests({ connection, snapshot }: Props) {
  const [error, setError] = useState<string | null>(null);
  const required = snapshot.rules.approvalRequired;
  const run = async (event: ClientEvent, payload: object) => {
    const reply = await connection.act(event, payload);
    setError(reply.ok ? null : reply.message);
  };

  return (
    <section
      data-testid="song-requests"
      className="space-y-2 rounded-lg bg-white p-3 text-gray-900"
    >
      <label className="flex items-center justify-between gap-3">
        <span className="font-medium">Approve songs before they play</span>
        <input
          type="checkbox"
          data-testid="approval-toggle"
          checked={required}
          onChange={e =>
            run(CLIENT_EVENTS.setApproval, { required: e.target.checked })
          }
          className="h-5 w-5 accent-purple-600"
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {required && snapshot.requests.length === 0 && (
        <p data-testid="song-requests-empty" className="text-sm text-gray-500">
          No requests waiting.
        </p>
      )}
      <ul className="divide-y divide-gray-100">
        {snapshot.requests.map(item => (
          <li
            key={item.id}
            data-testid="song-request"
            className="flex items-center gap-2 py-2"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{item.track.title}</p>
              <p className="truncate text-sm text-gray-600">
                {item.singer.avatarEmoji} {item.singer.name}
              </p>
            </div>
            <button
              type="button"
              data-testid="approve-song-button"
              aria-label={`Approve ${item.track.title}`}
              onClick={() =>
                run(CLIENT_EVENTS.approveSong, { queueItemId: item.id })
              }
              className="rounded p-2 text-green-700 focus:ring-2 focus:ring-green-500"
            >
              <CheckIcon className="h-5 w-5" aria-hidden />
            </button>
            <button
              type="button"
              data-testid="reject-song-button"
              aria-label={`Reject ${item.track.title}`}
              onClick={() =>
                run(CLIENT_EVENTS.removeSong, { queueItemId: item.id })
              }
              className="rounded p-2 text-red-600 focus:ring-2 focus:ring-red-500"
            >
              <XMarkIcon className="h-5 w-5" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
