// Serves videos the yt-dlp fallback fetched (GET /media/video/<id>.<ext>), with
// byte ranges so the TV's <video> element can seek.
import { createReadStream, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";

export const VIDEO_PREFIX = "/media/video/";

const TYPES: Record<string, string> = { mp4: "video/mp4", webm: "video/webm" };

/** The byte range a Range header asks for, or null for the whole file. */
export function parseRange(
  header: string | undefined,
  size: number
): { start: number; end: number } | "bad" | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return "bad";
  let start: number;
  let end: number;
  if (match[1] === "") {
    // A suffix range: the last N bytes.
    start = Math.max(0, size - Number(match[2]));
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  return start > end || start >= size ? "bad" : { start, end };
}

function notFound(res: ServerResponse): void {
  res.writeHead(404, { "content-type": "text/plain" });
  res.end("Not found");
}

/** The file's size, or null once it's gone (a clear or prune can race a request). */
function sizeOf(path: string): number | null {
  try {
    return statSync(path).size;
  } catch {
    return null;
  }
}

export function serveVideo(
  req: IncomingMessage,
  res: ServerResponse,
  path: string | null
): void {
  const size = path ? sizeOf(path) : null;
  if (!path || size === null) return notFound(res);
  const type =
    TYPES[path.split(".").at(-1) ?? ""] ?? "application/octet-stream";
  const range = parseRange(req.headers.range, size);
  if (range === "bad") {
    res.writeHead(416, { "content-range": `bytes */${size}` });
    res.end();
    return;
  }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  res.writeHead(range ? 206 : 200, {
    "content-type": type,
    "content-length": end - start + 1,
    "accept-ranges": "bytes",
    "cache-control": "no-store",
    ...(range ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
  });
  if (req.method === "HEAD" || size === 0) {
    res.end();
    return;
  }
  const stream = createReadStream(path, { start, end });
  // A file deleted mid-stream, or a TV that went away, ends the response quietly.
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}
