"use client";

import { positionAt, type RoomSnapshot, type Track } from "@karaoke/shared";
import { formatDuration } from "@/party/format";
import { DemoAudio } from "./DemoAudio";
import { DEMO_LYRICS, demoLineIndexAt, isDemoTrack } from "@/party/demoSong";
import { lineIndexAt, mockLyricLines } from "./mockLyrics";

function Lyrics({ lines, index }: { lines: string[]; index: number }) {
  const first = Math.max(0, index - 1);
  return (
    <div data-testid="lyrics-display" className="space-y-4 text-center">
      {lines.slice(first, index + 3).map((line, i) => {
        const current = first + i === index;
        return (
          <p
            key={first + i}
            data-testid={current ? "current-lyric" : undefined}
            className={
              current
                ? "text-5xl font-bold text-white"
                : "text-3xl text-gray-500"
            }
          >
            {line}
          </p>
        );
      })}
    </div>
  );
}

function Progress({
  position,
  duration,
}: {
  position: number;
  duration: number;
}) {
  const percent = duration > 0 ? Math.min(100, (position / duration) * 100) : 0;
  return (
    <div data-testid="playback-progress" className="w-full max-w-4xl">
      <div className="h-2 rounded-full bg-gray-800">
        <div
          data-testid="progress-bar-fill"
          className="h-2 rounded-full bg-purple-500"
          style={{ width: `${percent}%` }}
        />
      </div>
      <div className="mt-2 flex justify-between text-gray-400">
        <span data-testid="playback-current-time">
          {formatDuration(position)}
        </span>
        <span data-testid="playback-duration">{formatDuration(duration)}</span>
      </div>
    </div>
  );
}

/** Lyric lines and the current one: timed for the demo song, evenly spread otherwise. */
function lyricsAt(track: Track, singer: string, position: number) {
  if (isDemoTrack(track)) {
    return {
      lines: DEMO_LYRICS.map(l => l.text),
      index: demoLineIndexAt(position),
    };
  }
  const lines = mockLyricLines(track, singer);
  return {
    lines,
    index: lineIndexAt(lines.length, position, track.durationSec),
  };
}

/** The song phase: what's on, the lyric line by the server clock, and progress. */
export function SongScreen({
  snapshot,
  serverNow,
}: {
  snapshot: RoomSnapshot;
  serverNow: number;
}) {
  const item = snapshot.currentItem;
  const clock = snapshot.phase.clock;
  if (!item || !clock) return null;
  const { track, singer } = item;
  const position = positionAt(clock, serverNow, track.durationSec);
  const lyrics = lyricsAt(track, singer.name, position);
  const { volume, muted } = snapshot.phase;
  const playsAudio = isDemoTrack(track) && snapshot.you.tvRole === "main";
  const showLyrics = track.kind === "audio" && track.hasLyrics;
  // A YouTube video plays behind this screen (YouTubeLayer); keep text legible on it.
  const onVideo = track.source === "youtube";
  const veil = onVideo ? "rounded-xl bg-black/60 px-6 py-3" : "";

  return (
    <section className="flex min-h-screen flex-col items-center justify-between p-12">
      <header data-testid="current-song-info" className={`text-center ${veil}`}>
        <h1 data-testid="current-song-title" className="text-4xl font-bold">
          {track.title}
        </h1>
        <p data-testid="current-song-artist" className="text-2xl text-gray-400">
          {track.artist}
        </p>
        <p className="mt-2 text-xl" style={{ color: singer.color }}>
          <span aria-hidden>{singer.avatarEmoji}</span> {singer.name}
        </p>
      </header>
      {showLyrics ? (
        <Lyrics lines={lyrics.lines} index={lyrics.index} />
      ) : onVideo ? (
        <div className="flex-1" />
      ) : (
        <div data-testid="video-placeholder" className="text-2xl text-gray-500">
          {track.kind === "video"
            ? "Video plays here once a real source is connected"
            : "No lyrics for this one, sing your heart out!"}
        </div>
      )}
      {playsAudio && (
        <DemoAudio
          clock={clock}
          serverNow={serverNow}
          durationSec={track.durationSec}
          volume={volume}
          muted={muted}
        />
      )}
      {clock.rate === 0 && (
        <p
          data-testid="paused-indicator"
          className="text-3xl font-semibold text-yellow-400"
        >
          Paused
        </p>
      )}
      <div className={`w-full max-w-4xl ${veil}`}>
        <Progress position={position} duration={track.durationSec} />
      </div>
    </section>
  );
}
