"use client";

import { PlusIcon, StarIcon } from "@heroicons/react/24/outline";
import { StarIcon as StarSolid } from "@heroicons/react/24/solid";
import type { Track } from "@karaoke/shared";
import type { HistoryEntry } from "@/party/history";

type MySongsProps = {
  entries: readonly HistoryEntry[];
  onToggleFavorite(trackId: string): void;
  onAdd(track: Track): void;
};

function Row({
  entry,
  onToggleFavorite,
  onAdd,
}: { entry: HistoryEntry } & Omit<MySongsProps, "entries">) {
  const { track, favorite } = entry;
  return (
    <li
      data-testid="song-history-item"
      className="flex items-center gap-2 px-4 py-3 bg-white border-b border-gray-100"
    >
      <div className="min-w-0 flex-1">
        <p className="font-medium text-gray-900 truncate">{track.title}</p>
        <p className="text-sm text-gray-600 truncate">{track.artist}</p>
      </div>
      <button
        type="button"
        data-testid="favorite-button"
        aria-pressed={favorite}
        aria-label={`${favorite ? "Unfavourite" : "Favourite"} ${track.title}`}
        onClick={() => onToggleFavorite(track.id)}
        className="p-2 text-yellow-500 rounded-full focus:ring-2 focus:ring-yellow-400"
      >
        {favorite ? (
          <StarSolid className="w-5 h-5" aria-hidden />
        ) : (
          <StarIcon className="w-5 h-5" aria-hidden />
        )}
      </button>
      <button
        type="button"
        data-testid="requeue-button"
        aria-label={`Add ${track.title} to the queue`}
        onClick={() => onAdd(track)}
        className="p-2 text-purple-700 rounded-full focus:ring-2 focus:ring-purple-500"
      >
        <PlusIcon className="w-5 h-5" aria-hidden />
      </button>
    </li>
  );
}

export function MySongs({ entries, onToggleFavorite, onAdd }: MySongsProps) {
  if (entries.length === 0) {
    return (
      <p data-testid="my-songs-empty" className="p-8 text-center text-gray-500">
        Songs you add show up here, so you can queue them again.
      </p>
    );
  }
  const favorites = entries.filter(e => e.favorite);
  const rest = entries.filter(e => !e.favorite);
  const section = (testid: string, title: string, list: HistoryEntry[]) =>
    list.length > 0 && (
      <section data-testid={testid}>
        <h2 className="px-4 pt-4 pb-2 text-sm font-semibold uppercase text-gray-500">
          {title}
        </h2>
        <ul>
          {list.map(e => (
            <Row
              key={e.track.id}
              entry={e}
              onToggleFavorite={onToggleFavorite}
              onAdd={onAdd}
            />
          ))}
        </ul>
      </section>
    );
  return (
    <div className="pb-8">
      {section("favorites-section", "Favourites", favorites)}
      {section("history-section", "Recently added", rest)}
    </div>
  );
}
