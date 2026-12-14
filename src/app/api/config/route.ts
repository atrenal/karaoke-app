import { NextResponse } from "next/server";
import { CONTRACT_VERSION } from "@karaoke/shared";

/**
 * The contract version this server speaks, for the client's reload guard, and
 * whether guests can search YouTube by name (YOUTUBE_API_KEY) or only paste links.
 */
export async function GET() {
  return NextResponse.json(
    {
      contractVersion: CONTRACT_VERSION,
      youtubeSearch: Boolean(process.env.YOUTUBE_API_KEY?.trim()),
    },
    { headers: { "cache-control": "no-store" } }
  );
}
