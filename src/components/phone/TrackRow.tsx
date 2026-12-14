"use client";

import { PlusIcon } from "@heroicons/react/24/outline";
import { hasEstimatedLength, type Track } from "@karaoke/shared";
import { formatDuration } from "@/party/format";

type TrackRowProps = { track: Track; onAdd(track: Track): void };

export function TrackRow({ track, onAdd }: TrackRowProps) {
  return (
    <li
      data-testid="song-item"
      className="flex items-center justify-between gap-3 px-4 py-3 bg-white border-b border-gray-100"
    >
      <div className="min-w-0">
        <p
          data-testid="song-title"
          className="font-medium text-gray-900 truncate"
        >
          {track.title}
        </p>
        <p data-testid="song-artist" className="text-sm text-gray-600 truncate">
          {track.artist}
          {hasEstimatedLength(track)
            ? ""
            : ` · ${formatDuration(track.durationSec)}`}
          {track.kind === "video" ? " · video" : ""}
        </p>
      </div>
      <button
        type="button"
        data-testid="add-song-button"
        aria-label={`Add ${track.title} to the queue`}
        onClick={() => onAdd(track)}
        className="shrink-0 rounded-full bg-purple-600 p-2 text-white hover:bg-purple-700 focus:ring-2 focus:ring-purple-500 focus:ring-offset-2"
      >
        <PlusIcon className="w-5 h-5" aria-hidden />
      </button>
    </li>
  );
}
