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
import { MAX_TRACK_SEC } from "@karaoke/shared";
import { recordClientLog } from "@/party/logs";
import {
  SoundHint,
  TapToStart,
  useBlocked,
  useSoundAllowed,
  useStall,
} from "./YouTubeWaiting";

export { STALL_LIMIT_MS } from "./YouTubeWaiting";

/** How often the main TV tells the server where the video is. */
export const REPORT_EVERY_MS = 2_000;
/** A song whose player isn't ready by then is reported as failed. */
export const LOAD_TIMEOUT_MS = 15_000;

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
  leader: boolean,
  soundAllowed: boolean
) {
  const lastClock = useRef<string | null>(null);
  const lastSeek = useRef(-Infinity);
  const { clock, volume, muted } = snapshot.phase;
  const durationSec = snapshot.currentItem!.track.durationSec;
  useEffect(() => {
    if (!player || !clock || snapshot.phase.phase !== "song") return;
    const key = JSON.stringify(clock);
    const seeked = followClock(player, {
      clock,
      serverNow,
      durationSec,
      volume,
      muted,
      soundAllowed,
      leader,
      clockChanged: key !== lastClock.current,
      sinceSeekMs: serverNow - lastSeek.current,
    });
    if (seeked) lastSeek.current = serverNow;
    lastClock.current = key;
  });
}

type Reporting = {
  itemId: string;
  player: YouTubePlayer | null;
  state: number;
  playing: boolean;
  paused: boolean;
  /** Changes whenever the server re-anchors the clock (seek, restart, play). */
  clockKey: string;
  leader: boolean;
  error: string | null;
  setError(message: string): void;
  report(report: PlaybackReport): void;
};

type Done = { current: PlaybackReport["kind"] | null };

/** Sends through the latest props; after the end or a failure, nothing more. */
function reporter(live: { current: Reporting }, done: Done) {
  const sendOnce = (report: PlaybackReport) => {
    if (!live.current.leader || done.current) return;
    done.current = report.kind;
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
      // A live stream or a video over 4 h has no length the server accepts.
      ...(durationSec > 0 && durationSec <= MAX_TRACK_SEC
        ? { durationSec }
        : {}),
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
  const done: Done = useRef(null);
  const live = useRef(r);
  live.current = r;
  const { sendOnce, progress } = reporter(live, done);
  const { state, playing, paused, error, player, itemId, clockKey, leader } = r;

  // The host restarting or seeking an ended video plays it again: report again.
  useEffect(() => {
    if (done.current === "ended") done.current = null;
  }, [clockKey]);

  // Also on becoming main: a mirror promoted after the end reports it then.
  useEffect(() => {
    if (!playing) return;
    if (state === YT_STATE.ended)
      sendOnce({ kind: "ended", queueItemId: itemId });
    if (state === YT_STATE.playing) progress();
  }, [state, playing, leader]);

  // A refused video (even one refused during the bumper, or while this TV was a
  // mirror) fails the song once, so the server can try the yt-dlp fallback.
  useEffect(() => {
    if (playing && error) {
      recordClientLog("error", `YouTube player failed on ${itemId}:`, error);
      sendOnce({ kind: "error", queueItemId: itemId, message: error });
    }
  }, [playing, error, leader]);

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

  const shouldPlay = playing && !paused;
  useStall(state, shouldPlay, () =>
    live.current.setError("The video stopped loading")
  );
  return useBlocked(state, shouldPlay) && !error;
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
  const soundAllowed = useSoundAllowed();
  useFollow(player, snapshot, serverNow, leader, soundAllowed);
  // Playing again clears an earlier stall or error, so a mirror that recovered
  // doesn't fail the song if it later becomes the main TV.
  useEffect(() => {
    if (state === YT_STATE.playing) setError(null);
  }, [state]);
  const blocked = useReports({
    itemId: item.id,
    player,
    state,
    playing,
    paused: clock?.rate === 0,
    clockKey: JSON.stringify(clock),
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
        {playing && clock.rate === 1 && state !== YT_STATE.playing && (
          <div
            data-testid="youtube-buffering"
            className="absolute inset-0 flex items-center justify-center bg-gradient-to-b from-purple-950 to-black text-3xl text-gray-300"
          >
            {(leader && error) || "Getting the video ready…"}
          </div>
        )}
      </div>
      {playing && leader && !soundAllowed && !snapshot.phase.muted && (
        <SoundHint />
      )}
      {playing && blocked && leader && (
        <TapToStart onTap={() => player?.playVideo()} />
      )}
    </>
  );
}
