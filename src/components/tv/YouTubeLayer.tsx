"use client";

import { useEffect, useRef, useState } from "react";
import type { PlaybackReport, RoomSnapshot } from "@karaoke/shared";
import {
  PLAYER_VARS,
  YT_STATE,
  followClock,
  loadYouTubeApi,
  playerErrorMessage,
  type YouTubeApi,
  type YouTubePlayer,
} from "@/party/youtube";

/** How often the main TV tells the server where the video is. */
export const REPORT_EVERY_MS = 2_000;
/** A song whose player isn't ready by then is reported as failed. */
export const LOAD_TIMEOUT_MS = 15_000;
/** Should be playing but isn't by then: the browser blocked autoplay. */
const BLOCKED_AFTER_MS = 3_000;

type Props = {
  snapshot: RoomSnapshot;
  serverNow: number;
  report(report: PlaybackReport): void;
  loadApi?: () => Promise<YouTubeApi>;
};

/** Creates the player for one video; YouTube's events update `state`. */
function usePlayer(
  videoId: string,
  loadApi: () => Promise<YouTubeApi>,
  onError: (message: string) => void
) {
  const host = useRef<HTMLDivElement>(null);
  const [player, setPlayer] = useState<YouTubePlayer | null>(null);
  const [state, setState] = useState<number>(YT_STATE.unstarted);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    let live = true;
    let created: YouTubePlayer | null = null;
    loadApi()
      .then(api => {
        if (!live || !host.current) return;
        created = new api.Player(host.current, {
          videoId,
          // Not youtube-nocookie.com: a TV browser signed in to YouTube Premium
          // only plays without ads through the normal host.
          host: "https://www.youtube.com",
          playerVars: PLAYER_VARS,
          events: {
            onReady: () => live && setPlayer(created),
            onStateChange: e => live && setState(e.data),
            onError: e =>
              live && onErrorRef.current(playerErrorMessage(e.data)),
          },
        });
      })
      .catch((e: Error) => live && onErrorRef.current(e.message));
    return () => {
      live = false;
      created?.destroy();
    };
  }, [videoId, loadApi]);

  return { host, player, state };
}

/** Keeps the player on the server clock, every tick of the song. */
function useFollow(
  player: YouTubePlayer | null,
  snapshot: RoomSnapshot,
  serverNow: number,
  leader: boolean
) {
  const lastClock = useRef<string | null>(null);
  const { clock, volume, muted } = snapshot.phase;
  const durationSec = snapshot.currentItem!.track.durationSec;
  useEffect(() => {
    if (!player || !clock || snapshot.phase.phase !== "song") return;
    const key = JSON.stringify(clock);
    followClock(player, {
      clock,
      serverNow,
      durationSec,
      volume,
      muted,
      leader,
      clockChanged: key !== lastClock.current,
    });
    lastClock.current = key;
  });
}

type Reporting = {
  itemId: string;
  player: YouTubePlayer | null;
  state: number;
  playing: boolean;
  paused: boolean;
  leader: boolean;
  error: string | null;
  setError(message: string): void;
  report(report: PlaybackReport): void;
};

/** Sends through the latest props; after the end or a failure, nothing more. */
function reporter(live: { current: Reporting }, done: { current: boolean }) {
  const sendOnce = (report: PlaybackReport) => {
    if (!live.current.leader || done.current) return;
    done.current = true;
    live.current.report(report);
  };
  const progress = () => {
    const { player, leader, itemId, report } = live.current;
    if (!player || !leader || done.current) return;
    const durationSec = player.getDuration();
    report({
      kind: "progress",
      queueItemId: itemId,
      positionSec: Math.max(0, player.getCurrentTime()),
      ...(durationSec > 0 ? { durationSec } : {}),
    });
  };
  return { sendOnce, progress };
}

/**
 * The main TV's reports: progress (with the real length) every few seconds and on
 * starting to play, the end once, a failure once. Returns whether autoplay looks
 * blocked: the song should be playing but the video hasn't started.
 */
function useReports(r: Reporting): boolean {
  const done = useRef(false);
  const live = useRef(r);
  live.current = r;
  const { sendOnce, progress } = reporter(live, done);
  const { state, playing, paused, error, player, itemId } = r;

  useEffect(() => {
    if (!playing) return;
    if (state === YT_STATE.ended)
      sendOnce({ kind: "ended", queueItemId: itemId });
    if (state === YT_STATE.playing) progress();
  }, [state, playing]);

  // A refused video (even one refused during the bumper) fails the song once.
  useEffect(() => {
    if (playing && error) {
      sendOnce({ kind: "error", queueItemId: itemId, message: error });
    }
  }, [playing, error]);

  useEffect(() => {
    if (!playing) return;
    const every = setInterval(progress, REPORT_EVERY_MS);
    return () => clearInterval(every);
  }, [playing]);

  useEffect(() => {
    if (!playing || player) return;
    const timeout = setTimeout(
      () => live.current.setError("The YouTube player didn't load"),
      LOAD_TIMEOUT_MS
    );
    return () => clearTimeout(timeout);
  }, [playing, player]);

  return useBlocked(state, playing && !paused) && !error;
}

/** Should be moving but the video hasn't started: the browser blocked autoplay. */
function useBlocked(state: number, shouldPlay: boolean): boolean {
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    setBlocked(false);
    const moving = state === YT_STATE.playing || state === YT_STATE.buffering;
    if (moving || !shouldPlay) return;
    const timer = setTimeout(() => setBlocked(true), BLOCKED_AFTER_MS);
    return () => clearTimeout(timer);
  }, [state, shouldPlay]);
  return blocked;
}

function TapToStart({ onTap }: { onTap(): void }) {
  return (
    <div className="absolute inset-x-0 bottom-40 z-30 flex justify-center">
      <button
        type="button"
        data-testid="youtube-unblock"
        onClick={onTap}
        className="rounded-full bg-purple-600 px-8 py-4 text-2xl font-semibold text-white focus:ring-4 focus:ring-purple-300"
      >
        ▶ Tap to start the video
      </button>
    </div>
  );
}

/**
 * The YouTube video behind the TV's song screen. It is created during the bumper,
 * so the player is loaded when the song starts, and follows the server clock. The
 * main TV reports progress, the real length, the end and any failure; a blocked
 * or broken video is reported once and the party moves on.
 */
export function YouTubeLayer({
  snapshot,
  serverNow,
  report,
  loadApi = loadYouTubeApi,
}: Props) {
  const item = snapshot.currentItem!;
  const { phase, clock } = snapshot.phase;
  const leader = snapshot.you.tvRole === "main";
  const playing = phase === "song" && clock !== null;
  const [error, setError] = useState<string | null>(null);
  const { host, player, state } = usePlayer(
    item.track.sourceId,
    loadApi,
    setError
  );
  useFollow(player, snapshot, serverNow, leader);
  const blocked = useReports({
    itemId: item.id,
    player,
    state,
    playing,
    paused: clock?.rate === 0,
    leader,
    error,
    setError,
    report,
  });

  return (
    <>
      <div
        data-testid="youtube-layer"
        className={`absolute inset-0 z-0 ${playing ? "" : "invisible"}`}
        aria-hidden={!playing}
      >
        {/* YouTube replaces this div with its iframe; clicks never reach it. */}
        <div className="pointer-events-none h-full w-full">
          <div ref={host} className="h-full w-full" />
        </div>
        {playing && state !== YT_STATE.playing && (
          <div
            data-testid="youtube-buffering"
            className="absolute inset-0 flex items-center justify-center bg-gradient-to-b from-purple-950 to-black text-3xl text-gray-300"
          >
            {error ?? "Getting the video ready…"}
          </div>
        )}
      </div>
      {playing && blocked && leader && (
        <TapToStart onTap={() => player?.playVideo()} />
      )}
    </>
  );
}
