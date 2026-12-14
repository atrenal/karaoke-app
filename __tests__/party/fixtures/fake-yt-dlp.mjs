#!/usr/bin/env node
// A stand-in yt-dlp for the keyless search tests. It answers --version, and for a
// search prints what `--flat-playlist --dump-json` would, chosen by the query:
// "slow" hangs, "broken" prints junk, "crash" exits 1, anything else prints a
// song, a Short, a stream, a too-long video and one titled after the query.
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("2026.12.01");
  process.exit(0);
}
const dash = args.indexOf("--");
const target = dash >= 0 ? args[dash + 1] : undefined;
if (!target?.startsWith("ytsearch")) {
  console.error("ERROR: no search after --");
  process.exit(2);
}
const term = target.slice(target.indexOf(":") + 1);
if (term.includes("slow")) setTimeout(() => {}, 60_000);
else if (term.includes("broken")) console.log("<html>not json</html>");
else if (term.includes("crash")) {
  console.error("ERROR: Unable to download webpage");
  process.exit(1);
} else {
  const line = entry => console.log(JSON.stringify(entry));
  line({
    id: "dQw4w9WgXcQ",
    title: "Queen - Bohemian Rhapsody (Karaoke Version)",
    channel: "Sing King",
    duration: 355,
    live_status: null,
    url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  });
  line({ id: "shortAAAAAA", title: "Clip", channel: "X", duration: 30 });
  line({
    id: "shortBBBBBB",
    title: "Short",
    duration: 90,
    url: "https://www.youtube.com/shorts/shortBBBBBB",
  });
  line({
    id: "liveCCCCCCC",
    title: "Live",
    duration: null,
    live_status: "is_live",
  });
  line({
    id: "longDDDDDDD",
    title: "Long mix",
    channel: "Y",
    duration: 5 * 3600,
  });
  line({ id: "echoEEEEEEE", title: term, uploader: "Echo", duration: 200.4 });
}
