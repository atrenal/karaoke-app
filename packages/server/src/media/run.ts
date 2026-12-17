// Runs yt-dlp (or any helper command) in its own process group, so a timeout or a
// cancel also stops what it started (ffmpeg), and reads yt-dlp's progress lines.
import { spawn } from "node:child_process";
import { childEnv } from "./child-env.ts";

export type RunResult = { code: number; stderr: string };
export type Run = (
  bin: string,
  args: string[],
  timeoutMs: number,
  signal?: AbortSignal,
  /** Each line the command prints on stdout (yt-dlp's progress with --newline). */
  onLine?: (line: string) => void
) => Promise<RunResult>;

/** Kills the child and anything it started (yt-dlp runs ffmpeg to merge). */
function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

/** Calls `onLine` once per complete line of a stream. */
function lines(onLine: (line: string) => void) {
  let rest = "";
  return (d: Buffer) => {
    const parts = (rest + d.toString()).split(/\r?\n|\r/);
    rest = parts.pop() ?? "";
    for (const line of parts) onLine(line);
  };
}

/** Runs a command, keeping the end of its stderr; a missing binary is code -1. */
export const runCommand: Run = (bin, args, timeoutMs, signal, onLine) =>
  new Promise(resolve => {
    let stderr = "";
    const child = spawn(bin, args, {
      stdio: ["ignore", onLine ? "pipe" : "ignore", "pipe"],
      detached: true,
      // yt-dlp runs YouTube's scripts in Node: keep the server's secrets out.
      env: childEnv(),
    });
    const kill = () => killTree(child.pid);
    const timer = setTimeout(kill, timeoutMs);
    signal?.addEventListener("abort", kill, { once: true });
    const done = (result: RunResult) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", kill);
      resolve(result);
    };
    if (onLine) child.stdout?.on("data", lines(onLine));
    child.stderr?.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-2000);
    });
    child.on("error", error => done({ code: -1, stderr: error.message }));
    child.on("close", code => done({ code: code ?? -1, stderr }));
  });

const PERCENT = /^\[download\]\s+(\d{1,3}(?:\.\d+)?)%/;

/**
 * Turns yt-dlp's "[download]  42.3% of …" lines into one fraction for the whole
 * fetch. With ffmpeg it downloads the picture, then the sound: the picture is most
 * of the bytes, so it counts for the first 90%. Never goes backwards.
 */
export function progressTracker(
  twoParts: boolean,
  emit: (fraction: number) => void
): (line: string) => void {
  let part = 0;
  let last = 0;
  let shown = 0;
  return line => {
    const match = PERCENT.exec(line.trim());
    if (!match) return;
    const percent = Math.min(100, Number(match[1]));
    // A new file starts again from 0.
    if (percent + 20 < last && part === 0) part = 1;
    last = percent;
    const fraction = !twoParts
      ? percent / 100
      : part === 0
        ? (percent / 100) * 0.9
        : 0.9 + (percent / 100) * 0.1;
    const rounded = Math.floor(fraction * 100) / 100;
    if (rounded <= shown) return;
    shown = rounded;
    emit(rounded);
  };
}
