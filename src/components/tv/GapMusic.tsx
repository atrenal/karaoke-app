"use client";

import { useEffect, useRef, useState } from "react";
import type { RoomSnapshot } from "@karaoke/shared";
import { createGapMusic, type GapMusic } from "@/party/gap-music/engine";
import { useGapMusicSetting } from "@/party/gap-music/setting";

/** The music's level next to the room volume: a bed under the room, not a song. */
export const GAP_MUSIC_LEVEL = 0.45;
/** In the lobby, waiting for songs, it plays softer still. */
export const LOBBY_FACTOR = 0.6;
/** The lobby's music winds down this long after the last song, so an idle party goes quiet. */
export const LOBBY_MUSIC_MS = 3 * 60_000;
/** How fast it gets out of the way when something else starts. */
export const STOP_FADE_SEC = 0.6;

export type GapMode = "off" | "gap" | "lobby";

/**
 * What the TV plays now. Music fills the score and the "next up" splash, and the
 * wait while the server fetches a song's video; softer in the lobby once a song has
 * played (the queue ran out), for up to LOBBY_MUSIC_MS. Only the main TV plays
 * it, never while muted.
 */
export function gapMusicMode(
  snapshot: RoomSnapshot,
  enabled: boolean,
  serverNow: number = snapshot.serverNow
): GapMode {
  if (!enabled || snapshot.you.tvRole !== "main" || snapshot.phase.muted) {
    return "off";
  }
  switch (snapshot.phase.phase) {
    case "score":
    case "bumper":
      return "gap";
    case "song":
      return snapshot.download?.status === "fetching" ? "gap" : "off";
    case "lobby":
      return snapshot.lastScore &&
        serverNow - snapshot.phase.startedAt < LOBBY_MUSIC_MS
        ? "lobby"
        : "off";
    default:
      return "off";
  }
}

/** One AudioContext for the music, made on first need; any tap or key unlocks it. */
function useMusicAudio(wanted: boolean) {
  const [audio, setAudio] = useState<{
    ac: AudioContext;
    music: GapMusic;
  } | null>(null);
  const [running, setRunning] = useState(false);
  useEffect(() => {
    if (!wanted || audio || typeof window.AudioContext !== "function") return;
    const ac = new window.AudioContext();
    ac.onstatechange = () => setRunning(ac.state === "running");
    setRunning(ac.state === "running");
    setAudio({ ac, music: createGapMusic(ac) });
  }, [wanted, audio]);
  useEffect(() => {
    if (!audio) return;
    const resume = () => void audio.ac.resume().catch(() => {});
    resume();
    window.addEventListener("pointerdown", resume);
    window.addEventListener("keydown", resume);
    return () => {
      window.removeEventListener("pointerdown", resume);
      window.removeEventListener("keydown", resume);
    };
  }, [audio]);
  useEffect(() => () => void audio?.ac.close().catch(() => {}), [audio]);
  return running ? audio : null;
}

/**
 * The DJ between songs. Fades a groove in as a song ends, keeps it going through
 * the score and the "next up" splash, and hands off with a filter sweep and a riser
 * that land on the moment the next song starts.
 */
export function GapMusicPlayer({
  snapshot,
  serverNow,
}: {
  snapshot: RoomSnapshot;
  serverNow: number;
}) {
  const [enabled] = useGapMusicSetting();
  const mode = gapMusicMode(snapshot, enabled, serverNow);
  const audio = useMusicAudio(mode !== "off");
  const level =
    snapshot.phase.volume *
    GAP_MUSIC_LEVEL *
    (mode === "lobby" ? LOBBY_FACTOR : 1);
  const { phase, startedAt, endsAt } = snapshot.phase;
  const handedOff = useRef<number | null>(null);

  useEffect(() => {
    if (!audio) return;
    const { music } = audio;
    if (mode === "off") return music.stop(STOP_FADE_SEC);
    // After the hand-off, the bumper's last moments stay quiet until the song starts.
    if (handedOff.current === startedAt) return;
    if (music.playing) music.update(level, mode === "lobby");
    else music.start(level, mode === "lobby");
  }, [audio, mode, level, startedAt]);

  // Booked once per bumper, on the audio clock, from the server's end time.
  const lead =
    phase === "bumper" && endsAt !== null ? endsAt - serverNow : null;
  useEffect(() => {
    if (!audio || lead === null || handedOff.current === startedAt) return;
    if (!audio.music.playing) return;
    handedOff.current = startedAt;
    audio.music.handOff(audio.ac.currentTime + Math.max(0, lead) / 1000);
  }, [audio, startedAt, lead === null]);

  useEffect(() => () => audio?.music.stop(0.05), [audio]);
  return null;
}
