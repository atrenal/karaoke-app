"use client";

import { useState } from "react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import {
  CLIENT_EVENTS,
  type ClientEvent,
  type QueueItem,
  type RoomSnapshot,
} from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";
import { formatDuration } from "@/party/format";

type Props = { connection: PartyConnection; snapshot: RoomSnapshot };

/** Where "move down" lands: before the item two places on, or at the end. */
export function beforeIdForDown(
  items: readonly QueueItem[],
  index: number
): string | null {
  return items[index + 2]?.id ?? null;
}

export function AdminQueue({ connection, snapshot }: Props) {
  const [error, setError] = useState<string | null>(null);
  const items = snapshot.queue.scope === "full" ? snapshot.queue.items : [];
  const run = async (event: ClientEvent, payload: object) => {
    const reply = await connection.act(event, payload);
    setError(reply.ok ? null : reply.message);
  };
  const move = (item: QueueItem, beforeId: string | null) =>
    run(CLIENT_EVENTS.moveSong, { queueItemId: item.id, beforeId });

  return (
    <section data-testid="queue-management" className="space-y-2">
      {error && (
        <p
          role="alert"
          data-testid="host-action-error"
          className="text-sm text-red-600"
        >
          {error}
        </p>
      )}
      {items.length === 0 && (
        <p data-testid="admin-queue-empty" className="text-gray-500">
          Nothing waiting. Songs guests add show up here.
        </p>
      )}
      <ol
        data-testid="admin-queue-list"
        className="divide-y divide-gray-100 rounded-lg bg-white"
      >
        {items.map((item, i) => (
          <li
            key={item.id}
            data-testid="admin-queue-item"
            className="flex items-center gap-2 p-3"
          >
            <span className="w-6 text-sm text-gray-500">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-gray-900">
                {item.track.title}
              </p>
              <p className="truncate text-sm text-gray-600">
                {item.singer.avatarEmoji} {item.singer.name} ·{" "}
                {formatDuration(item.track.durationSec)}
              </p>
            </div>
            <button
              type="button"
              data-testid="move-up-button"
              aria-label={`Move ${item.track.title} up`}
              disabled={i === 0}
              onClick={() => move(item, items[i - 1].id)}
              className="rounded p-2 text-gray-600 disabled:opacity-30 focus:ring-2 focus:ring-purple-500"
            >
              <ArrowUpIcon className="w-5 h-5" aria-hidden />
            </button>
            <button
              type="button"
              data-testid="move-down-button"
              aria-label={`Move ${item.track.title} down`}
              disabled={i === items.length - 1}
              onClick={() => move(item, beforeIdForDown(items, i))}
              className="rounded p-2 text-gray-600 disabled:opacity-30 focus:ring-2 focus:ring-purple-500"
            >
              <ArrowDownIcon className="w-5 h-5" aria-hidden />
            </button>
            <button
              type="button"
              data-testid="admin-remove-song"
              aria-label={`Remove ${item.track.title}`}
              onClick={() =>
                run(CLIENT_EVENTS.removeSong, { queueItemId: item.id })
              }
              className="rounded p-2 text-red-600 focus:ring-2 focus:ring-red-500"
            >
              <TrashIcon className="w-5 h-5" aria-hidden />
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
