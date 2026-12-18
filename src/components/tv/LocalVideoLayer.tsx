"use client";

import { useEffect, useRef, useState } from "react";
import {
  positionAt,
  type Download,
  type PlaybackReport,
  type RoomSnapshot,
} from "@karaoke/shared";
import { REPORT_EVERY_MS } from "./YouTubeLayer";
import { SoundHint, useSoundAllowed } from "./YouTubeWaiting";
import { VideoWaiting } from "./VideoProgress";

/** Re-seek the video when it drifts this far from the server clock. */
const DRIFT_SEC = 1;

type Props = {
  snapshot: RoomSnapshot;
  serverNow: number;
  report(report: PlaybackReport): void;
};

/**
 * On the server clock: playing or paused, at the right second, at the host's
 * volume. Muted until the browser lets the page play sound: every browser plays a
 * muted video on its own, so the TV never waits for a tap.
 */
function follow(
  video: HTMLVideoElement,
  snapshot: RoomSnapshot,
  serverNow: number,
  soundAllowed: boolean,
  onBlocked: () => void
) {
  const { clock, volume, muted } = snapshot.phase;
  if (!clock) return;
  const leader = snapshot.you.tvRole === "main";
  video.muted = muted || !leader || !soundAllowed;
  video.volume = volume;
  const duration = snapshot.currentItem!.track.durationSec;
  const target = positionAt(clock, serverNow, duration);
  if (Math.abs(video.currentTime - target) > DRIFT_SEC) {
    video.currentTime = target;
  }
  if (clock.rate === 0) {
    if (!video.paused) video.pause();
  } else if (video.paused && !video.ended) {
    video.play().catch(onBlocked);
  }
}

/** The copy's real length, for a song that only had an estimate. */
export function realLength(video: { duration: number }): {
  durationSec?: number;
} {
  const d = video.duration;
  return Number.isFinite(d) && d > 0 ? { durationSec: d } : {};
}

/** How far the download has got, while it runs. */
function fetched(download: Download): number | undefined {
  return download.status === "fetching" ? download.progress : undefined;
}

type Live = { current: { leader: boolean; report(r: PlaybackReport): void } };

/** The main TV reports where the copy is every few seconds while it plays. */
function useProgressReports(
  ref: { current: HTMLVideoElement | null },
  live: Live,
  url: string | null,
  itemId: string
) {
  useEffect(() => {
    if (!url) return;
    const every = setInterval(() => {
      const video = ref.current;
      if (!video || !live.current.leader || video.paused) return;
      live.current.report({
        kind: "progress",
        queueItemId: itemId,
        positionSec: video.currentTime,
        ...realLength(video),
      });
    }, REPORT_EVERY_MS);
    return () => clearInterval(every);
  }, [url, itemId]);
}

/**
 * A YouTube song played from the copy the server fetched with yt-dlp: one YouTube
 * refused to play embedded, or any song with yt-dlp first on (both opt-in). While it downloads, a waiting
 * screen; then the file follows the server clock like any other song, and the
 * main TV reports progress, the end and any failure.
 */
export function LocalVideoLayer({ snapshot, serverNow, report }: Props) {
  const ref = useRef<HTMLVideoElement>(null);
  const [blocked, setBlocked] = useState(false);
  const download = snapshot.download!;
  const itemId = snapshot.currentItem!.id;
  const leader = snapshot.you.tvRole === "main";
  const live = useRef({ leader, report });
  live.current = { leader, report };
  const soundAllowed = useSoundAllowed();

  useEffect(() => {
    if (ref.current && download.url) {
      follow(ref.current, snapshot, serverNow, soundAllowed, () =>
        setBlocked(true)
      );
    }
  });

  useProgressReports(ref, live, download.url, itemId);

  const send = (r: PlaybackReport) => live.current.leader && report(r);
  const failed: PlaybackReport = {
    kind: "error",
    queueItemId: itemId,
    message: "The downloaded video didn't play",
  };

  // A mirror that becomes main reports the end or a failure it saw as a mirror.
  useEffect(() => {
    const video = ref.current;
    if (!leader || !video) return;
    if (video.error) send(failed);
    else if (video.ended) send({ kind: "ended", queueItemId: itemId });
  }, [leader]);

  return (
    <div data-testid="local-video-layer" className="absolute inset-0 z-0">
      {download.url ? (
        <video
          ref={ref}
          data-testid="local-video"
          src={download.url}
          playsInline
          preload="auto"
          className="h-full w-full bg-black object-contain"
          onEnded={() => send({ kind: "ended", queueItemId: itemId })}
          onError={() => send(failed)}
        />
      ) : (
        <VideoWaiting
          testId="local-video-fetching"
          progress={fetched(download)}
        />
      )}
      {download.url && leader && !soundAllowed && !snapshot.phase.muted && (
        <SoundHint />
      )}
      {blocked && leader && (
        <div className="absolute inset-x-0 bottom-40 z-30 flex justify-center">
          <button
            type="button"
            data-testid="local-video-unblock"
            onClick={() => {
              setBlocked(false);
              ref.current?.play().catch(() => setBlocked(true));
            }}
            className="rounded-full bg-purple-600 px-8 py-4 text-2xl font-semibold text-white"
          >
            ▶ Tap to start the video
          </button>
        </div>
      )}
    </div>
  );
}
