import { NextResponse } from "next/server";
import { CONTRACT_VERSION } from "@karaoke/shared";

/** The contract version this server speaks, for the client's reload guard. */
export async function GET() {
  return NextResponse.json(
    { contractVersion: CONTRACT_VERSION },
    { headers: { "cache-control": "no-store" } }
  );
}
