// The demo song: the one mock track with real audio (public/demo/demo-song.mp3, an
// original 40 s backing track at 120 bpm with a soft melody guide) and lyrics timed
// to it. A new install can try the whole party with it: queue, TV, lyrics, score.
import type { Track } from "@karaoke/shared";

/** Matches the "Demo Song" row of the server's mock catalog. */
export const DEMO_SOURCE_ID = "karaoke-party--demo-song";
export const DEMO_AUDIO_URL = "/demo/demo-song.mp3";

/** Lines with the second they start; each sung line lasts two bars (4 s). */
export const DEMO_LYRICS: readonly { at: number; text: string }[] = [
  { at: 0, text: "♪ Get ready… ♪" },
  { at: 4, text: "Pick up the mic, the night is new" },
  { at: 8, text: "The words light up, they're here for you" },
  { at: 12, text: "Your friends are here, the lights are low" },
  { at: 16, text: "So take a breath and here we go" },
  { at: 20, text: "Sing it loud, sing it proud" },
  { at: 24, text: "Your voice is ringing through the crowd" },
  { at: 28, text: "One more line, you're doing fine" },
  { at: 32, text: "Now pick a song and take your time" },
  { at: 36, text: "♪ That's the demo! ♪" },
];

export function isDemoTrack(track: Pick<Track, "source" | "sourceId">) {
  return track.source === "mock" && track.sourceId === DEMO_SOURCE_ID;
}

/** The line being sung at `positionSec`: the last one that has started. */
export function demoLineIndexAt(positionSec: number): number {
  let index = 0;
  DEMO_LYRICS.forEach((line, i) => {
    if (positionSec >= line.at) index = i;
  });
  return index;
}
