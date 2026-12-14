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
  getVolume(): number;
  isMuted(): boolean;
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

/** Gives up on the API script after this, so the next song tries again. */
export const API_LOAD_TIMEOUT_MS = 15_000;

/** Loads https://www.youtube.com/iframe_api once per page; a failed load is retried. */
export function loadYouTubeApi(): Promise<YouTubeApi> {
  const w = window as YouTubeWindow;
  if (w.YT?.Player) return Promise.resolve(w.YT as YouTubeApi);
  if (loading) return loading;
  const attempt: Promise<YouTubeApi> = new Promise<YouTubeApi>(
    (resolve, reject) => {
      const previous = w.onYouTubeIframeAPIReady;
      w.onYouTubeIframeAPIReady = () => {
        previous?.();
        if (loading === attempt) loading = null; // later calls find window.YT
        resolve(w.YT as YouTubeApi);
      };
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      let failed = false;
      const fail = () => {
        if (failed) return;
        failed = true;
        if (loading === attempt) loading = null;
        script.remove();
        reject(new Error("The YouTube player didn't load"));
      };
      script.onerror = fail;
      setTimeout(() => {
        if (!w.YT?.Player) fail();
      }, API_LOAD_TIMEOUT_MS);
      document.head.append(script);
    }
  );
  loading = attempt;
  return attempt;
}

/**
 * Hides YouTube's controls, keyboard, annotations and related videos where it can.
 * The player starts muted: every browser lets a muted video play on its own, so
 * the TV never waits for a tap. Sound comes on once the page may play it.
 */
export const PLAYER_VARS = {
  autoplay: 0,
  mute: 1,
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
/** Mirrors don't report, so they also catch up when they drift this far... */
export const SEEK_ON_DRIFT_SEC = 5;
/** ...but no more often than this, so a slow mirror gets to buffer. */
export const DRIFT_SEEK_COOLDOWN_MS = 5_000;

type Clock = NonNullable<PhaseState["clock"]>;

export type Follow = {
  clock: Clock;
  serverNow: number;
  durationSec: number;
  volume: number;
  muted: boolean;
  /**
   * The browser lets this page play sound: someone clicked or pressed a key on it.
   * Until then the video plays muted, since unmuting would make the browser pause it.
   */
  soundAllowed: boolean;
  /** The main TV leads: its reports move the clock, so it seeks only when the clock moves. */
  leader: boolean;
  clockChanged: boolean;
  /** How long ago this player last seeked, in ms. */
  sinceSeekMs: number;
};

function shouldSeek(f: Follow, off: number): boolean {
  if (f.clockChanged && off > SEEK_ON_CHANGE_SEC) return true;
  return (
    !f.leader &&
    off > SEEK_ON_DRIFT_SEC &&
    f.sinceSeekMs > DRIFT_SEEK_COOLDOWN_MS
  );
}

/**
 * Mute and volume, only where the player differs: every call is a message to
 * YouTube's iframe, and the TV follows the clock several times a second.
 */
function applyOutput(player: YouTubePlayer, f: Follow) {
  const silent = f.muted || !f.leader || !f.soundAllowed;
  if (silent) {
    if (!player.isMuted()) player.mute();
    return;
  }
  if (player.isMuted()) player.unMute();
  const volume = Math.round(f.volume * 100);
  if (player.getVolume() !== volume) player.setVolume(volume);
}

/** Volume, seek, play and pause from the server clock. Returns true if it seeked. */
export function followClock(player: YouTubePlayer, f: Follow): boolean {
  applyOutput(player, f);
  const target = positionAt(f.clock, f.serverNow, f.durationSec);
  const seek = shouldSeek(f, Math.abs(player.getCurrentTime() - target));
  if (seek) player.seekTo(target, true);
  const state = player.getPlayerState();
  const moving = state === YT_STATE.playing || state === YT_STATE.buffering;
  if (f.clock.rate === 0) {
    if (moving) player.pauseVideo();
  } else if (!moving && (state !== YT_STATE.ended || seek)) {
    player.playVideo();
  }
  return seek;
}

type ActivationNavigator = Navigator & {
  userActivation?: { hasBeenActive: boolean };
};

/**
 * Whether the browser will let this page play sound now: it has had a click, tap
 * or key press. A browser that can't tell is trusted, as before.
 */
export function pageHasBeenActive(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    (navigator as ActivationNavigator).userActivation?.hasBeenActive ?? true
  );
}
