// YouTube's IFrame Player API on the TV: loading it once, and keeping a player on
// the server's playback clock. The embed is YouTube's own player, used within its
// terms: nothing is downloaded or stored.
import { positionAt, type PhaseState } from "@karaoke/shared";

export const YT_STATE = {
  unstarted: -1,
  ended: 0,
  playing: 1,
  paused: 2,
  buffering: 3,
  cued: 5,
} as const;

/** The parts of YT.Player the TV uses. */
export type YouTubePlayer = {
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  pauseVideo(): void;
  setVolume(volume: number): void;
  mute(): void;
  unMute(): void;
  destroy(): void;
};

type PlayerEvent = { data: number };
export type PlayerOptions = {
  videoId: string;
  host?: string;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?(): void;
    onStateChange?(event: PlayerEvent): void;
    onError?(event: PlayerEvent): void;
  };
};
export type YouTubeApi = {
  Player: new (element: HTMLElement, options: PlayerOptions) => YouTubePlayer;
};

type YouTubeWindow = Window & {
  YT?: Partial<YouTubeApi>;
  onYouTubeIframeAPIReady?: () => void;
};

let loading: Promise<YouTubeApi> | null = null;

/** Loads https://www.youtube.com/iframe_api once per page. */
export function loadYouTubeApi(): Promise<YouTubeApi> {
  const w = window as YouTubeWindow;
  if (w.YT?.Player) return Promise.resolve(w.YT as YouTubeApi);
  loading ??= new Promise<YouTubeApi>((resolve, reject) => {
    const previous = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve(w.YT as YouTubeApi);
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => {
      loading = null;
      reject(new Error("The YouTube player didn't load"));
    };
    document.head.append(script);
  });
  return loading;
}

/** Hides YouTube's controls, keyboard, annotations and related videos where it can. */
export const PLAYER_VARS = {
  autoplay: 0,
  controls: 0,
  disablekb: 1,
  fs: 0,
  iv_load_policy: 3,
  playsinline: 1,
  rel: 0,
} as const;

/** Why YouTube's player refused a video (its onError codes). */
export function playerErrorMessage(code: number): string {
  if (code === 101 || code === 150)
    return "The video's owner blocks playing it here";
  if (code === 100) return "The video was removed or made private";
  if (code === 2) return "The video id is invalid";
  return `The YouTube player failed (${code})`;
}

/** A clock change this big moves the video (host seek, restart). */
export const SEEK_ON_CHANGE_SEC = 2;
/** Mirrors don't report, so they also catch up when they drift this far. */
export const SEEK_ON_DRIFT_SEC = 5;

type Clock = NonNullable<PhaseState["clock"]>;

export type Follow = {
  clock: Clock;
  serverNow: number;
  durationSec: number;
  volume: number;
  muted: boolean;
  /** The main TV leads: its reports move the clock, so it seeks only when the clock moves. */
  leader: boolean;
  clockChanged: boolean;
};

/** Volume, seek, play and pause from the server clock. */
export function followClock(player: YouTubePlayer, f: Follow): void {
  if (f.muted || !f.leader) player.mute();
  else {
    player.unMute();
    player.setVolume(Math.round(f.volume * 100));
  }
  const target = positionAt(f.clock, f.serverNow, f.durationSec);
  const off = Math.abs(player.getCurrentTime() - target);
  if (
    (f.clockChanged && off > SEEK_ON_CHANGE_SEC) ||
    (!f.leader && off > SEEK_ON_DRIFT_SEC)
  ) {
    player.seekTo(target, true);
  }
  const state = player.getPlayerState();
  const moving = state === YT_STATE.playing || state === YT_STATE.buffering;
  if (f.clock.rate === 0) {
    if (moving) player.pauseVideo();
  } else if (!moving && state !== YT_STATE.ended) {
    player.playVideo();
  }
}
