"use client";

import { useState } from "react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  Bars3Icon,
  ChevronDoubleUpIcon,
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
import { QueueHistory } from "./QueueHistory";
import { SongRequests } from "./SongRequests";
import { beforeIdForMove, useDragReorder, type Drag } from "./useDragReorder";

type Props = { connection: PartyConnection; snapshot: RoomSnapshot };

/** Where "move down" lands: before the item two places on, or at the end. */
export function beforeIdForDown(
  items: readonly QueueItem[],
  index: number
): string | null {
  return beforeIdForMove(items, index, index + 1);
}

/** The drop line: above the target row when moving up, below it when moving down. */
function dropMark(drag: Drag | null, index: number): string {
  if (!drag || drag.to === drag.from) return "";
  if (index === drag.from) return "opacity-40";
  if (index !== drag.to) return "";
  return drag.to < drag.from
    ? "border-t-4 border-purple-500"
    : "border-b-4 border-purple-500";
}

const ICON_BUTTON =
  "rounded p-2 text-gray-600 disabled:opacity-30 focus:ring-2 focus:ring-purple-500";

type RowProps = {
  item: QueueItem;
  index: number;
  last: boolean;
  mark: string;
  handle: ReturnType<ReturnType<typeof useDragReorder>["handleProps"]>;
  move(to: number): void;
  remove(): void;
};

function QueueRow({ item, index, last, mark, handle, move, remove }: RowProps) {
  const title = item.track.title;
  return (
    <li
      data-testid="admin-queue-item"
      className={`flex items-center gap-1 p-2 ${mark}`}
    >
      <span
        {...handle}
        data-testid="drag-handle"
        aria-hidden
        className="cursor-grab touch-none p-2 text-gray-400"
      >
        <Bars3Icon className="w-5 h-5" />
      </span>
      <span className="w-6 text-sm text-gray-500">{index + 1}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-gray-900">{title}</p>
        <p className="truncate text-sm text-gray-600">
          {item.singer.avatarEmoji} {item.singer.name} ·{" "}
          {formatDuration(item.track.durationSec)}
        </p>
      </div>
      <button
        type="button"
        data-testid="play-next-button"
        aria-label={`Play ${title} next`}
        title="Play next"
        disabled={index === 0}
        onClick={() => move(0)}
        className={ICON_BUTTON}
      >
        <ChevronDoubleUpIcon className="w-5 h-5" aria-hidden />
      </button>
      <button
        type="button"
        data-testid="move-up-button"
        aria-label={`Move ${title} up`}
        disabled={index === 0}
        onClick={() => move(index - 1)}
        className={ICON_BUTTON}
      >
        <ArrowUpIcon className="w-5 h-5" aria-hidden />
      </button>
      <button
        type="button"
        data-testid="move-down-button"
        aria-label={`Move ${title} down`}
        disabled={last}
        onClick={() => move(index + 1)}
        className={ICON_BUTTON}
      >
        <ArrowDownIcon className="w-5 h-5" aria-hidden />
      </button>
      <button
        type="button"
        data-testid="admin-remove-song"
        aria-label={`Remove ${title}`}
        onClick={remove}
        className="rounded p-2 text-red-600 focus:ring-2 focus:ring-red-500"
      >
        <TrashIcon className="w-5 h-5" aria-hidden />
      </button>
    </li>
  );
}

/**
 * The waiting songs, for the host: drag a row by its handle, or use play next,
 * up, down and remove. Host moves bypass fair rotation and the lock-in.
 */
export function AdminQueue({ connection, snapshot }: Props) {
  const [error, setError] = useState<string | null>(null);
  const items = snapshot.queue.scope === "full" ? snapshot.queue.items : [];
  const run = async (event: ClientEvent, payload: object) => {
    const reply = await connection.act(event, payload);
    setError(reply.ok ? null : reply.message);
  };
  const move = (from: number, to: number) =>
    run(CLIENT_EVENTS.moveSong, {
      queueItemId: items[from].id,
      beforeId: beforeIdForMove(items, from, to),
    });
  const { listRef, drag, handleProps } = useDragReorder(move);

  return (
    <section data-testid="queue-management" className="space-y-2">
      <SongRequests connection={connection} snapshot={snapshot} />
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
        ref={listRef}
        data-testid="admin-queue-list"
        className="divide-y divide-gray-100 rounded-lg bg-white"
      >
        {items.map((item, i) => (
          <QueueRow
            key={item.id}
            item={item}
            index={i}
            last={i === items.length - 1}
            mark={dropMark(drag, i)}
            handle={handleProps(i)}
            move={to => move(i, to)}
            remove={() =>
              run(CLIENT_EVENTS.removeSong, { queueItemId: item.id })
            }
          />
        ))}
      </ol>
      <QueueHistory connection={connection} snapshot={snapshot} />
    </section>
  );
}
