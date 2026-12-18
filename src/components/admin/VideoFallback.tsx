"use client";

import { useState } from "react";
import {
  CLIENT_EVENTS,
  VIDEO_CACHE_SONGS,
  type ClientEvent,
  type RoomSnapshot,
} from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";

type Props = { connection: PartyConnection; snapshot: RoomSnapshot };

/** 0 B, 12 MB, 1.4 GB. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return bytes === 0 ? "0 B" : "under 1 MB";
  const mb = bytes / (1024 * 1024);
  return mb < 1024 ? `${Math.round(mb)} MB` : `${(mb / 1024).toFixed(1)} GB`;
}

/** Choices for how many played videos to keep, plus the current one. */
function keepChoices(current: number): number[] {
  const choices = [1, 2, 3, 5, 10, 20, VIDEO_CACHE_SONGS.max];
  return [...new Set([...choices, current])].sort((a, b) => a - b);
}

/**
 * The yt-dlp fallback: off by default, and only offered when the server has
 * yt-dlp. Fetched videos are deleted when the party ends, or here.
 */
export function VideoFallback({ connection, snapshot }: Props) {
  const [error, setError] = useState<string | null>(null);
  const { videoFallback, videoCacheBytes, videoCacheSongs, forceYtdlp } =
    snapshot.rules;
  const run = async (event: ClientEvent, payload: object) => {
    const reply = await connection.act(event, payload);
    setError(reply.ok ? null : reply.message);
  };
  return (
    <section
      data-testid="video-fallback"
      className="space-y-3 rounded-lg bg-white p-4 text-gray-900"
    >
      <h2 className="font-semibold">Playing YouTube videos with yt-dlp</h2>
      {videoFallback === "unavailable" ? (
        <p
          data-testid="video-fallback-unavailable"
          className="text-sm text-gray-600"
        >
          Some owners block their videos from playing outside YouTube, and those
          songs are skipped. A server with yt-dlp installed can fetch them
          instead (see the README).
        </p>
      ) : (
        <>
          <label className="flex items-center justify-between gap-3">
            <span>Fetch them with yt-dlp</span>
            <input
              type="checkbox"
              data-testid="video-fallback-toggle"
              checked={videoFallback === "on"}
              onChange={e =>
                run(CLIENT_EVENTS.setVideoFallback, { on: e.target.checked })
              }
              className="h-5 w-5 accent-purple-600"
            />
          </label>
          <p className="text-sm text-gray-600">
            The server downloads the video and the TV plays the copy. This goes
            against YouTube&rsquo;s terms of service, so it&rsquo;s off unless
            you switch it on. Copies are deleted when the party ends.
          </p>
          <label className="flex items-center justify-between gap-3">
            <span>Play songs through yt-dlp first</span>
            <input
              type="checkbox"
              data-testid="force-ytdlp-toggle"
              checked={forceYtdlp === "on"}
              onChange={e =>
                run(CLIENT_EVENTS.setForceYtdlp, { on: e.target.checked })
              }
              className="h-5 w-5 accent-purple-600"
            />
          </label>
          <p className="text-sm text-gray-600">
            Every YouTube song downloads while the song before it plays, and the
            TV plays the copy. If yt-dlp can&rsquo;t get one, YouTube&rsquo;s
            player plays it instead.
          </p>
          <label className="flex items-center justify-between gap-3">
            <span>Played videos to keep</span>
            <select
              data-testid="video-cache-songs"
              value={videoCacheSongs}
              onChange={e =>
                run(CLIENT_EVENTS.setVideoCacheSongs, {
                  songs: Number(e.target.value),
                })
              }
              className="rounded-lg border border-gray-300 px-2 py-1"
            >
              {keepChoices(videoCacheSongs).map(n => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <p className="text-sm text-gray-600">
            Older copies are deleted, but never the song playing or the next
            one.
          </p>
          <div className="flex items-center justify-between gap-3">
            <span
              data-testid="video-cache-size"
              className="text-sm text-gray-600"
            >
              Downloaded videos: {formatBytes(videoCacheBytes)}
            </span>
            <button
              type="button"
              data-testid="video-cache-clear"
              disabled={videoCacheBytes === 0}
              onClick={() => run(CLIENT_EVENTS.clearVideoCache, {})}
              className="rounded-lg border border-gray-300 px-3 py-1 text-sm disabled:opacity-50"
            >
              Clear downloaded videos
            </button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}
