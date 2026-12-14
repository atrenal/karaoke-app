// The YouTube calls the YouTube source makes, and turning their answers into tracks.
// Data API v3 (search.list, 100 quota units; videos.list, 1 unit) with a key, or
// oEmbed (no key, no quota, no duration) for a pasted link. Nothing is downloaded:
// the TV plays the video in YouTube's own embedded player.
import {
  MAX_TRACK_SEC,
  YOUTUBE_ESTIMATED_SEC,
  trackId,
  type Track,
} from "@karaoke/shared";

export type Fetch = typeof fetch;

const API = "https://www.googleapis.com/youtube/v3";
const OEMBED = "https://www.youtube.com/oembed";
const TIMEOUT_MS = 8_000;
/** Used until the TV reports the real length of a video found without the API. */
export const UNKNOWN_DURATION_SEC = YOUTUBE_ESTIMATED_SEC;
/** In search results, shorter than this is a Short or a clip, not a song. */
export const SEARCH_MIN_SEC = 60;

/** Why a call failed, which decides what the source does next. */
export type YouTubeErrorKind =
  | "quota"
  | "key"
  | "unplayable"
  | "unavailable"
  /** Keyless search (yt-dlp) failed. */
  | "search";

export class YouTubeError extends Error {
  readonly kind: YouTubeErrorKind;
  constructor(kind: YouTubeErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtube-nocookie\.com)$/;

/** A YouTube link inside other text, as the YouTube app shares it ("Watch … https://youtu.be/…"). */
const LINK_IN_TEXT =
  /(?:https?:\/\/)?(?:[\w-]+\.)*(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\/\S+/i;

/** The video id in a pasted YouTube link (watch, youtu.be, shorts, embed, live), or null. */
export function videoIdFromLink(text: string): string | null {
  const link = text.match(LINK_IN_TEXT)?.[0] ?? text;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(link) ? link : `https://${link}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const path = url.pathname.split("/").filter(Boolean);
  let id: string | null | undefined = null;
  if (host === "youtu.be") id = path[0];
  else if (HOSTS.test(host)) {
    id =
      path[0] === "watch"
        ? url.searchParams.get("v")
        : ["shorts", "embed", "live", "v"].includes(path[0] ?? "")
          ? path[1]
          : null;
  }
  return id && VIDEO_ID.test(id) ? id : null;
}

/** ISO 8601 duration (PT3M42S, P1DT2H) in seconds; 0 for live or unknown. */
export function parseDuration(iso: string): number {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso);
  if (!m) return 0;
  const [d, h, min, s] = m.slice(1).map(v => Number(v ?? 0));
  return ((d * 24 + h) * 60 + min) * 60 + s;
}

/** "Artist - Song (Karaoke Version)" becomes artist and song; else the channel sings. */
export function splitTitle(title: string, channel: string) {
  const clean = title
    .replace(/\s*[([][^)\]]*(karaoke|instrumental|lyrics?)[^)\]]*[)\]]/gi, "")
    .replace(/\s*\|.*$/, "")
    .trim();
  const dash = /^(.+?)\s+[-–—]\s+(.+)$/.exec(clean);
  if (dash) return { artist: dash[1].trim(), title: dash[2].trim() };
  return { artist: channel, title: clean || title };
}

export function youtubeTrack(
  videoId: string,
  rawTitle: string,
  channel: string,
  durationSec: number
): Track {
  const { artist, title } = splitTitle(rawTitle, channel);
  return {
    id: trackId("youtube", videoId),
    source: "youtube",
    sourceId: videoId,
    title: title.slice(0, 300),
    artist: artist.slice(0, 300),
    album: channel.slice(0, 300) || undefined,
    durationSec,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    kind: "video",
    hasLyrics: false,
  };
}

type ApiError = { error?: { errors?: { reason?: string }[] } };

async function apiFailure(res: Response): Promise<YouTubeError> {
  const body = (await res.json().catch(() => ({}))) as ApiError;
  const reason = body.error?.errors?.[0]?.reason ?? "";
  if (/quotaExceeded|dailyLimitExceeded/.test(reason)) {
    return new YouTubeError("quota", "YouTube's daily quota is used up");
  }
  // Too many calls a second: not the key's fault, so try again later.
  if (/rateLimitExceeded/i.test(reason)) {
    return new YouTubeError("unavailable", "YouTube asked to slow down");
  }
  if (res.status === 400 || res.status === 403) {
    return new YouTubeError("key", `YouTube refused the API key (${reason})`);
  }
  return new YouTubeError("unavailable", `YouTube answered ${res.status}`);
}

async function getJson(fetchImpl: Fetch, url: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new YouTubeError("unavailable", "Couldn't reach YouTube");
  }
  if (!res.ok) throw await apiFailure(res);
  return res.json();
}

type VideoItem = {
  id: string;
  snippet?: {
    title?: string;
    channelTitle?: string;
    liveBroadcastContent?: string;
  };
  contentDetails?: { duration?: string };
  status?: { embeddable?: boolean };
};

/** Embeddable, finished (not live) videos of a song's length, as tracks, in `ids` order. */
export async function fetchVideos(
  fetchImpl: Fetch,
  key: string,
  ids: readonly string[],
  minSec = 1
): Promise<Track[]> {
  if (ids.length === 0) return [];
  const params = new URLSearchParams({
    part: "snippet,contentDetails,status",
    id: ids.join(","),
    key,
  });
  const body = (await getJson(fetchImpl, `${API}/videos?${params}`)) as {
    items?: VideoItem[];
  };
  const found = new Map((body.items ?? []).map(v => [v.id, v]));
  return ids.flatMap(id => {
    const v = found.get(id);
    return v ? playable(v, minSec) : [];
  });
}

function playable(v: VideoItem, minSec: number): Track[] {
  const duration = parseDuration(v.contentDetails?.duration ?? "");
  const live = (v.snippet?.liveBroadcastContent ?? "none") !== "none";
  if (!v.status?.embeddable || live || !VIDEO_ID.test(v.id)) return [];
  if (duration < minSec || duration > MAX_TRACK_SEC) return [];
  const { title = "", channelTitle = "" } = v.snippet ?? {};
  return title ? [youtubeTrack(v.id, title, channelTitle, duration)] : [];
}

/** Video ids for a search, embeddable only. Costs 100 quota units whatever the size. */
export async function searchVideoIds(
  fetchImpl: Fetch,
  key: string,
  query: string,
  max: number
): Promise<string[]> {
  const params = new URLSearchParams({
    part: "id",
    type: "video",
    videoEmbeddable: "true",
    safeSearch: "moderate",
    maxResults: String(max),
    q: query,
    key,
  });
  const body = (await getJson(fetchImpl, `${API}/search?${params}`)) as {
    items?: { id?: { videoId?: string } }[];
  };
  return (body.items ?? []).flatMap(i => i.id?.videoId ?? []);
}

/** A pasted link without the API: title and channel, no duration, no quota. */
export async function fetchOEmbed(
  fetchImpl: Fetch,
  videoId: string
): Promise<Track> {
  const params = new URLSearchParams({
    url: `https://www.youtube.com/watch?v=${videoId}`,
    format: "json",
  });
  let res: Response;
  try {
    res = await fetchImpl(`${OEMBED}?${params}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new YouTubeError("unavailable", "Couldn't reach YouTube");
  }
  if (res.status === 401 || res.status === 403) {
    throw new YouTubeError(
      "unplayable",
      "That video can't play outside YouTube"
    );
  }
  if (!res.ok) throw new YouTubeError("unplayable", "That video wasn't found");
  const body = (await res.json()) as { title?: string; author_name?: string };
  if (!body.title)
    throw new YouTubeError("unplayable", "That video wasn't found");
  return youtubeTrack(
    videoId,
    body.title,
    body.author_name ?? "",
    UNKNOWN_DURATION_SEC
  );
}
