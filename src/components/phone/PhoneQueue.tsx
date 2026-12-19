"use client";

import { TrashIcon } from "@heroicons/react/24/outline";
import type { QueueItem, RoomSnapshot } from "@karaoke/shared";
import { EmptyQueue } from "@/components/mobile/EmptyQueue";
import type { PartyConnection } from "@/party/connection";
import { formatDuration, formatEta } from "@/party/format";
import { VoteSkip } from "./VoteSkip";

const STAGE_LABEL: Record<string, string> = {
  bumper: "Up now",
  song: "Now singing",
  score: "Just finished",
};

type RowProps = {
  item: QueueItem;
  /** Null for a request waiting for the host. */
  position: number | null;
  note?: string;
  canRemove: boolean;
  onRemove(id: string): void;
};

function QueueRow({ item, position, note, canRemove, onRemove }: RowProps) {
  return (
    <li
      data-testid={position === null ? "my-request" : "queue-item"}
      className="flex items-center gap-3 px-4 py-3 bg-white border-b border-gray-100"
    >
      <span className="w-6 text-sm font-semibold text-gray-500">
        {position ?? <span aria-hidden>⏳</span>}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-medium text-gray-900 truncate">{item.track.title}</p>
        <p className="text-sm text-gray-600 truncate">
          {item.track.artist} · {formatDuration(item.track.durationSec)}
        </p>
        <p data-testid="added-by" className="text-xs text-gray-500">
          <span aria-hidden>{item.singer.avatarEmoji}</span> {item.singer.name}
          {note ? ` · ${note}` : ""}
        </p>
      </div>
      {canRemove && (
        <button
          type="button"
          data-testid="remove-song-button"
          aria-label={`Remove ${item.track.title}`}
          onClick={() => onRemove(item.id)}
          className="p-2 text-gray-500 hover:text-red-600 focus:ring-2 focus:ring-red-500 rounded-full"
        >
          <TrashIcon className="w-5 h-5" aria-hidden />
        </button>
      )}
    </li>
  );
}

function NowOnStage({
  snapshot,
  connection,
}: {
  snapshot: RoomSnapshot;
  connection?: PartyConnection;
}) {
  const item = snapshot.currentItem;
  if (!item) return null;
  const paused = snapshot.phase.clock?.rate === 0;
  return (
    <section
      data-testid="now-playing"
      className="m-4 rounded-xl bg-purple-600 p-4 text-white shadow"
    >
      <p className="text-xs uppercase tracking-wide opacity-80">
        {paused ? "Paused" : STAGE_LABEL[snapshot.phase.phase]}
      </p>
      <p className="text-lg font-semibold">{item.track.title}</p>
      <p className="text-sm opacity-90">
        {item.track.artist} · sung by {item.singer.name}
      </p>
      {connection && <VoteSkip connection={connection} snapshot={snapshot} />}
    </section>
  );
}

type PhoneQueueProps = {
  snapshot: RoomSnapshot;
  serverNow: number;
  onRemove(queueItemId: string): void;
  /** Lets the now-on-stage card offer the skip vote. */
  connection?: PartyConnection;
};

export function PhoneQueue({
  snapshot,
  serverNow,
  onRemove,
  connection,
}: PhoneQueueProps) {
  const me = snapshot.you.guestId;
  const host = snapshot.you.isHost;
  const queue = snapshot.queue;
  const canRemove = (item: QueueItem) => host || item.guestId === me;
  const upcoming = queue.scope === "full" ? queue.items : queue.upcoming;
  const empty = upcoming.length === 0 && !snapshot.currentItem;

  return (
    <div className="pb-8">
      <NowOnStage snapshot={snapshot} connection={connection} />
      {snapshot.requests.length > 0 && (
        <ul data-testid="my-requests" className="mb-2">
          {snapshot.requests.map(item => (
            <QueueRow
              key={item.id}
              item={item}
              position={null}
              note="Waiting for the host to approve"
              canRemove
              onRemove={onRemove}
            />
          ))}
        </ul>
      )}
      {empty && snapshot.requests.length === 0 && <EmptyQueue />}
      <ol>
        {upcoming.map((item, i) => (
          <QueueRow
            key={item.id}
            item={item}
            position={i + 1}
            canRemove={canRemove(item)}
            onRemove={onRemove}
          />
        ))}
        {queue.scope === "guest" &&
          queue.mine.map(({ item, position, etaAt }) => (
            <QueueRow
              key={item.id}
              item={item}
              position={position}
              note={formatEta(etaAt, serverNow)}
              canRemove
              onRemove={onRemove}
            />
          ))}
      </ol>
      {queue.scope === "guest" && queue.later.length > 0 && (
        <p
          data-testid="later-singers"
          className="px-4 py-3 text-sm text-gray-600"
        >
          Later:{" "}
          {queue.later
            .map(s => (s.songs > 1 ? `${s.name} ×${s.songs}` : s.name))
            .join(", ")}
        </p>
      )}
    </div>
  );
}
