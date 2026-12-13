// Placeholder lyrics for mock tracks, which have no lyric text: evenly timed lines
// built from the title, so the TV shows the clock moving. Real lyrics arrive with
// the first real source.
import type { Track } from "@karaoke/shared";

const VERSES = [
  "♪ ♪ ♪",
  "{title}",
  "Everybody sing along",
  "{title}, oh {title}",
  "Clap your hands, here we go",
  "One more time for {singer}",
  "{title}",
  "♪ ♪ ♪",
] as const;

export function mockLyricLines(track: Track, singer: string): string[] {
  return VERSES.map(line =>
    line.replaceAll("{title}", track.title).replaceAll("{singer}", singer)
  );
}

/** The line being sung at `positionSec`, with lines spread evenly over the song. */
export function lineIndexAt(
  count: number,
  positionSec: number,
  durationSec: number
): number {
  if (count === 0 || durationSec <= 0) return 0;
  const index = Math.floor((positionSec / durationSec) * count);
  return Math.min(count - 1, Math.max(0, index));
}
