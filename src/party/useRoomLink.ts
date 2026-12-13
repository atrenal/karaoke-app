"use client";

import { useEffect } from "react";

/**
 * Keeps `?room=` in the address bar once a screen has joined, so a bookmark or a
 * reload of the TV or admin screen joins straight back in.
 */
export function useRoomLink(roomCode: string | null | undefined): void {
  useEffect(() => {
    if (!roomCode) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("room") === roomCode) return;
    url.searchParams.set("room", roomCode);
    window.history.replaceState(window.history.state, "", url);
  }, [roomCode]);
}
