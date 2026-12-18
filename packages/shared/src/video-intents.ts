// Host intents for YouTube songs played through yt-dlp (see CONTRACT.md, Video
// fallback): the fallback, "yt-dlp first", keyless search and the cache.
import { z } from "zod";
import { ActionIdSchema } from "./ids.ts";
import { VIDEO_CACHE_SONGS } from "./config.ts";

/**
 * Host only. On: a YouTube video that refuses to play embedded is fetched with
 * yt-dlp and played from the server instead of failing. Off by default.
 */
export const SetVideoFallbackSchema = z.object({
  actionId: ActionIdSchema,
  on: z.boolean(),
});

/** Host only. Deletes every video the fallback fetched. */
export const ClearVideoCacheSchema = z.object({ actionId: ActionIdSchema });

/**
 * Host only. How many played videos the yt-dlp cache keeps (oldest go first),
 * besides the song on stage and the next one. 5 by default.
 */
export const SetVideoCacheSongsSchema = z.object({
  actionId: ActionIdSchema,
  songs: z.number().int().min(VIDEO_CACHE_SONGS.min).max(VIDEO_CACHE_SONGS.max),
});

/**
 * Host only. On: with no YouTube API key, guests search YouTube by name through
 * yt-dlp. Off by default.
 */
export const SetKeylessSearchSchema = z.object({
  actionId: ActionIdSchema,
  on: z.boolean(),
});

/**
 * Host only. On ("yt-dlp first"): every YouTube song is fetched with yt-dlp as its
 * bumper starts and plays from the server's copy; YouTube's embedded player is the
 * backup when yt-dlp or the copy fails. Off by default.
 */
export const SetForceYtdlpSchema = z.object({
  actionId: ActionIdSchema,
  on: z.boolean(),
});

export type SetVideoFallback = z.infer<typeof SetVideoFallbackSchema>;
export type SetForceYtdlp = z.infer<typeof SetForceYtdlpSchema>;
export type SetVideoCacheSongs = z.infer<typeof SetVideoCacheSongsSchema>;
