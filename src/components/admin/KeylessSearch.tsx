"use client";

import { useEffect, useState } from "react";
import { CLIENT_EVENTS, type RoomSnapshot } from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";
import { youtubeSearchEnabled } from "@/party/catalog";

type Props = { connection: PartyConnection; snapshot: RoomSnapshot };

/** Whether the server has a YouTube API key, which wins over yt-dlp. */
function useApiKey(): boolean {
  const [hasKey, setHasKey] = useState(false);
  useEffect(() => {
    let live = true;
    void youtubeSearchEnabled().then(on => live && setHasKey(on));
    return () => {
      live = false;
    };
  }, []);
  return hasKey;
}

/**
 * YouTube search by name without an API key, through yt-dlp: off by default, and
 * only offered when the server has yt-dlp.
 */
export function KeylessSearch({ connection, snapshot }: Props) {
  const [error, setError] = useState<string | null>(null);
  const hasKey = useApiKey();
  const { keylessSearch } = snapshot.rules;
  const toggle = async (on: boolean) => {
    const reply = await connection.act(CLIENT_EVENTS.setKeylessSearch, { on });
    setError(reply.ok ? null : reply.message);
  };
  return (
    <section
      data-testid="keyless-search"
      className="space-y-3 rounded-lg bg-white p-4 text-gray-900"
    >
      <h2 className="font-semibold">Search YouTube without a key</h2>
      {keylessSearch === "unavailable" ? (
        <p
          data-testid="keyless-search-unavailable"
          className="text-sm text-gray-600"
        >
          Guests can search YouTube by name with an API key, or through yt-dlp
          without one. This server doesn&rsquo;t have yt-dlp (see the README),
          so guests can only paste links.
        </p>
      ) : (
        <>
          <label className="flex items-center justify-between gap-3">
            <span>Let guests search YouTube by name</span>
            <input
              type="checkbox"
              data-testid="keyless-search-toggle"
              checked={keylessSearch === "on"}
              onChange={e => toggle(e.target.checked)}
              className="h-5 w-5 accent-purple-600"
            />
          </label>
          <p className="text-sm text-gray-600">
            The server reads YouTube&rsquo;s search results with yt-dlp, so no
            API key is needed. This goes against YouTube&rsquo;s terms of
            service, so it&rsquo;s off unless you switch it on.
          </p>
          {hasKey && (
            <p
              data-testid="keyless-search-key"
              className="text-sm text-gray-600"
            >
              This party has a YouTube API key, and searches use it instead.
            </p>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}
