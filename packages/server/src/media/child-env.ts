// The environment yt-dlp runs with: only what it needs to find its tools, none of
// the server's secrets (PIN hash, API keys). It matters because yt-dlp runs
// YouTube's challenge scripts in Node, which inherits this environment.
export function childEnv(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: process.env.NODE_ENV,
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
  };
}
