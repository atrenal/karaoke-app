"use client";

// How far along the TV's video is while it gets ready.

/**
 * A bar that fills as the server downloads the video (progress 0 to 1), or slides
 * while there's no way to tell how far along it is, or once the download is done
 * and yt-dlp is still putting the file together (progress 1).
 */
export function ProgressBar({
  progress,
  className = "",
}: {
  progress?: number;
  className?: string;
}) {
  const finishing = progress !== undefined && progress >= 1;
  const known = progress !== undefined && !finishing;
  const percent = Math.round((progress ?? 0) * 100);
  return (
    <div
      className={`flex w-2/3 max-w-xl flex-col items-center gap-2 ${className}`}
    >
      <div
        data-testid="video-progress"
        role="progressbar"
        aria-label="Video loading"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={known ? percent : undefined}
        className="h-3 w-full overflow-hidden rounded-full bg-white/15"
      >
        <div
          className={`h-full rounded-full bg-purple-500 transition-[width] duration-500 ${
            known ? "" : "w-1/4 animate-slide-across"
          }`}
          style={known ? { width: `${Math.max(2, percent)}%` } : undefined}
        />
      </div>
      {known && <p className="text-xl text-gray-400">{percent}%</p>}
      {finishing && (
        <p className="text-xl text-gray-400">Finishing the video…</p>
      )}
    </div>
  );
}

/** The TV's "getting the video ready" screen, with its progress bar. */
export function VideoWaiting({
  testId,
  error,
  progress,
}: {
  testId: string;
  /** Why the video won't play: shown instead of the bar. */
  error?: string | null;
  progress?: number;
}) {
  return (
    <div
      data-testid={testId}
      className="absolute inset-0 flex flex-col items-center justify-center gap-6 bg-gradient-to-b from-purple-950 to-black text-3xl text-gray-300"
    >
      <p>{error || "Getting the video ready…"}</p>
      {!error && <ProgressBar progress={progress} />}
    </div>
  );
}
