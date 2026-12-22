import {
  AddSongSchema,
  ApproveSongSchema,
  EndPartySchema,
  HostUnlockSchema,
  JoinSchema,
  MoveSongSchema,
  PlaybackReportSchema,
  PlaybackSchema,
  RemoveSongSchema,
  ResyncSchema,
  SetApprovalSchema,
  SetAutoplaySchema,
  SetAutoDjSchema,
  SetGapMusicSchema,
  RequeueSongSchema,
  SetDurationsSchema,
  SetPinSchema,
  SkipSchema,
  TimeSyncSchema,
  TvClaimSchema,
  UpdateProfileSchema,
  VoteSkipSchema,
} from "./intents.ts";
import {
  ClearVideoCacheSchema,
  SetForceYtdlpSchema,
  SetKeylessSearchSchema,
  SetVideoCacheSongsSchema,
  SetVideoFallbackSchema,
} from "./video-intents.ts";
import {
  AnnounceSchema,
  IdentifyTvSchema,
  KickGuestSchema,
  KickTvSchema,
  RevokeHostSchema,
  SetPinRequiredSchema,
  SetQueueLockedSchema,
} from "./admin-intents.ts";
import { CheerBatchSchema } from "./cheer.ts";
import { PlaySoundSchema, SetSoundboardSchema } from "./sound.ts";
import { SendShoutOutSchema } from "./shout.ts";
import { SetSongCatalogSchema } from "./songlist.ts";

/** Socket.IO event names, client -> server. Kebab-case. */
export const CLIENT_EVENTS = {
  join: "join",
  updateProfile: "update-profile",
  timeSync: "time-sync",
  resync: "resync",
  addSong: "add-song",
  removeSong: "remove-song",
  moveSong: "move-song",
  playback: "playback",
  skip: "skip",
  voteSkip: "vote-skip",
  cheer: "cheer",
  playbackReport: "playback-report",
  hostUnlock: "host-unlock",
  setPin: "set-pin",
  tvClaim: "tv-claim",
  setDurations: "set-durations",
  endParty: "end-party",
  setApproval: "set-approval",
  approveSong: "approve-song",
  setVideoFallback: "set-video-fallback",
  clearVideoCache: "clear-video-cache",
  setVideoCacheSongs: "set-video-cache-songs",
  setKeylessSearch: "set-keyless-search",
  setForceYtdlp: "set-force-ytdlp",
  setAutoplay: "set-autoplay",
  setAutoDj: "set-auto-dj",
  setGapMusic: "set-gap-music",
  requeueSong: "requeue-song",
  playSound: "play-sound",
  setSoundboard: "set-soundboard",
  kickTv: "kick-tv",
  identifyTv: "identify-tv",
  revokeHost: "revoke-host",
  setPinRequired: "set-pin-required",
  announce: "announce",
  setQueueLocked: "set-queue-locked",
  kickGuest: "kick-guest",
  shoutOut: "shout-out",
  setSongCatalog: "set-song-catalog",
} as const;
export type ClientEvent = (typeof CLIENT_EVENTS)[keyof typeof CLIENT_EVENTS];

/** Server -> client. */
export const SERVER_EVENTS = {
  snapshot: "room-snapshot",
  cheerTick: "cheer-tick",
  /** A soundboard sound to play (main TV only), outside the snapshot. */
  sound: "sound",
  /** A guest's shout-out for the singer (the TV shows it), outside the snapshot. */
  shoutOut: "shout-out",
  /** To phones when the host ends the party: they forget their guest and show "party's over". */
  partyEnded: "party-ended",
  /** To one TV after identify-tv: show its number large for a few seconds. */
  identify: "identify",
  /** To a TV or phone the host removed: it is no longer joined. */
  removed: "removed",
  /** Unacked failures (e.g. a dropped cheer batch is silent; this is for the rest). */
  error: "error",
} as const;
export type ServerEvent = (typeof SERVER_EVENTS)[keyof typeof SERVER_EVENTS];

/** Payload schema for each client event: the server validates every one with these. */
export const CLIENT_EVENT_SCHEMAS = {
  [CLIENT_EVENTS.join]: JoinSchema,
  [CLIENT_EVENTS.updateProfile]: UpdateProfileSchema,
  [CLIENT_EVENTS.timeSync]: TimeSyncSchema,
  [CLIENT_EVENTS.resync]: ResyncSchema,
  [CLIENT_EVENTS.addSong]: AddSongSchema,
  [CLIENT_EVENTS.removeSong]: RemoveSongSchema,
  [CLIENT_EVENTS.moveSong]: MoveSongSchema,
  [CLIENT_EVENTS.playback]: PlaybackSchema,
  [CLIENT_EVENTS.skip]: SkipSchema,
  [CLIENT_EVENTS.voteSkip]: VoteSkipSchema,
  [CLIENT_EVENTS.cheer]: CheerBatchSchema,
  [CLIENT_EVENTS.playbackReport]: PlaybackReportSchema,
  [CLIENT_EVENTS.hostUnlock]: HostUnlockSchema,
  [CLIENT_EVENTS.setPin]: SetPinSchema,
  [CLIENT_EVENTS.tvClaim]: TvClaimSchema,
  [CLIENT_EVENTS.setDurations]: SetDurationsSchema,
  [CLIENT_EVENTS.endParty]: EndPartySchema,
  [CLIENT_EVENTS.setApproval]: SetApprovalSchema,
  [CLIENT_EVENTS.approveSong]: ApproveSongSchema,
  [CLIENT_EVENTS.setVideoFallback]: SetVideoFallbackSchema,
  [CLIENT_EVENTS.clearVideoCache]: ClearVideoCacheSchema,
  [CLIENT_EVENTS.setVideoCacheSongs]: SetVideoCacheSongsSchema,
  [CLIENT_EVENTS.setKeylessSearch]: SetKeylessSearchSchema,
  [CLIENT_EVENTS.setForceYtdlp]: SetForceYtdlpSchema,
  [CLIENT_EVENTS.setAutoplay]: SetAutoplaySchema,
  [CLIENT_EVENTS.setAutoDj]: SetAutoDjSchema,
  [CLIENT_EVENTS.setGapMusic]: SetGapMusicSchema,
  [CLIENT_EVENTS.requeueSong]: RequeueSongSchema,
  [CLIENT_EVENTS.playSound]: PlaySoundSchema,
  [CLIENT_EVENTS.setSoundboard]: SetSoundboardSchema,
  [CLIENT_EVENTS.kickTv]: KickTvSchema,
  [CLIENT_EVENTS.identifyTv]: IdentifyTvSchema,
  [CLIENT_EVENTS.revokeHost]: RevokeHostSchema,
  [CLIENT_EVENTS.setPinRequired]: SetPinRequiredSchema,
  [CLIENT_EVENTS.announce]: AnnounceSchema,
  [CLIENT_EVENTS.setQueueLocked]: SetQueueLockedSchema,
  [CLIENT_EVENTS.kickGuest]: KickGuestSchema,
  [CLIENT_EVENTS.shoutOut]: SendShoutOutSchema,
  [CLIENT_EVENTS.setSongCatalog]: SetSongCatalogSchema,
} as const;

/** Events that need a host token (or, for tv-claim, a host-unlocked TV). */
export const HOST_ONLY_EVENTS: readonly ClientEvent[] = [
  CLIENT_EVENTS.moveSong,
  CLIENT_EVENTS.playback,
  CLIENT_EVENTS.skip,
  CLIENT_EVENTS.tvClaim,
  CLIENT_EVENTS.setDurations,
  CLIENT_EVENTS.endParty,
  CLIENT_EVENTS.setApproval,
  CLIENT_EVENTS.approveSong,
  CLIENT_EVENTS.setVideoFallback,
  CLIENT_EVENTS.clearVideoCache,
  CLIENT_EVENTS.setVideoCacheSongs,
  CLIENT_EVENTS.setKeylessSearch,
  CLIENT_EVENTS.setForceYtdlp,
  CLIENT_EVENTS.setAutoplay,
  CLIENT_EVENTS.setAutoDj,
  CLIENT_EVENTS.setGapMusic,
  CLIENT_EVENTS.requeueSong,
  CLIENT_EVENTS.setSoundboard,
  CLIENT_EVENTS.kickTv,
  CLIENT_EVENTS.identifyTv,
  CLIENT_EVENTS.revokeHost,
  CLIENT_EVENTS.setPinRequired,
  CLIENT_EVENTS.announce,
  CLIENT_EVENTS.setQueueLocked,
  CLIENT_EVENTS.kickGuest,
  CLIENT_EVENTS.setSongCatalog,
];

/** Events a socket may send before it has joined. */
export const PRE_JOIN_EVENTS: readonly ClientEvent[] = [
  CLIENT_EVENTS.join,
  CLIENT_EVENTS.timeSync,
  CLIENT_EVENTS.hostUnlock,
  CLIENT_EVENTS.setPin,
];

/** Events with no ack callback. */
export const UNACKED_EVENTS: readonly ClientEvent[] = [
  CLIENT_EVENTS.cheer,
  CLIENT_EVENTS.playSound,
  CLIENT_EVENTS.shoutOut,
];
