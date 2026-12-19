"use client";

import { useState } from "react";
import type { ClientEvent } from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";

/** Sends a host intent and keeps the last refusal's message to show. */
export function useHostAction(connection: PartyConnection) {
  const [error, setError] = useState<string | null>(null);
  const run = async (event: ClientEvent, payload: object = {}) => {
    const reply = await connection.act(event, payload);
    setError(reply.ok ? null : reply.message);
    return reply.ok;
  };
  return { run, error };
}
