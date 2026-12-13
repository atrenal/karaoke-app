import { NextResponse } from "next/server";
import { CONTRACT_VERSION } from "@karaoke/shared";
import { getServerConfig } from "@/lib/config";

export async function GET() {
  try {
    const config = getServerConfig();
    return NextResponse.json({ ...config, contractVersion: CONTRACT_VERSION });
  } catch (error) {
    console.error("Error getting server config:", error);
    return NextResponse.json(
      { error: "Failed to get configuration" },
      { status: 500 }
    );
  }
}
