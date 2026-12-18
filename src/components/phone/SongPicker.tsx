"use client";

import { ArrowLeftIcon } from "@heroicons/react/24/outline";
import { karaokeQuery, type SongListEntry, type Track } from "@karaoke/shared";
import { songDetails, youtubeSearchUrl } from "@/party/songlist";
import { YouTubeSearch } from "./YouTubeSearch";

type Props = {
  song: SongListEntry;
  onAdd(track: Track): void;
  onBack(): void;
  keylessSearch?: boolean;
};

/** Without YouTube search on the party: find the video on YouTube, paste the link. */
function PasteHint({ query }: { query: string }) {
  return (
    <div data-testid="song-picker-hint" className="space-y-3 p-4 text-sm">
      <p className="text-gray-700">
        This party can&rsquo;t search YouTube by name. Find a karaoke video of
        the song on YouTube, copy its link, then paste it in the search box.
      </p>
      <a
        href={youtubeSearchUrl(query)}
        target="_blank"
        rel="noreferrer"
        data-testid="song-picker-youtube-link"
        className="block rounded-lg bg-red-600 px-4 py-3 text-center font-semibold text-white"
      >
        Search YouTube for this song
      </a>
    </div>
  );
}

/** A catalog song has no media: look for a karaoke video of it to queue. */
export function SongPicker({ song, onAdd, onBack, keylessSearch }: Props) {
  const query = karaokeQuery(song);
  return (
    <section data-testid="song-picker">
      <button
        type="button"
        data-testid="song-picker-back"
        onClick={onBack}
        className="flex items-center gap-1 px-4 py-3 font-medium text-purple-700"
      >
        <ArrowLeftIcon className="h-4 w-4" aria-hidden /> Back to songs
      </button>
      <div className="px-4 pb-2">
        <h2
          data-testid="song-picker-title"
          className="text-lg font-semibold text-gray-900"
        >
          {song.title}
        </h2>
        <p className="text-sm text-gray-600">{song.artist}</p>
        <p className="text-sm text-gray-500">
          {songDetails(song)}
          {song.album ? ` · ${song.album}` : ""}
        </p>
      </div>
      <p className="px-4 text-sm text-gray-600">
        Pick a karaoke video of it to add to the queue.
      </p>
      <YouTubeSearch
        key={query}
        query={query}
        onAdd={onAdd}
        keyless={keylessSearch}
        autoRun
        hint={<PasteHint query={query} />}
      />
    </section>
  );
}
