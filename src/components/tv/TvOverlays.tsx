"use client";

import { useEffect, useState } from "react";
import type { RoomSnapshot } from "@karaoke/shared";
import { StatusScreen } from "@/components/phone/StatusScreen";
import type { IdentifyEvents } from "@/party/cheer-ticks";

/** The host's announcement across the top of the TV while it lasts. */
export function AnnouncementBanner({ snapshot }: { snapshot: RoomSnapshot }) {
  const shown = snapshot.announcement;
  if (!shown) return null;
  return (
    <div
      data-testid="tv-announcement"
      role="status"
      className="absolute inset-x-0 top-24 z-50 flex justify-center px-8"
    >
      <p className="rounded-2xl bg-purple-700/95 px-10 py-6 text-center text-5xl font-extrabold text-white shadow-2xl ring-4 ring-pink-400">
        📣 {shown.text}
      </p>
    </div>
  );
}

const IDENTIFY_MS = 5_000;

/** After the host taps "Show number": this TV's number, huge, for a few seconds. */
export function IdentifyOverlay({ events }: { events: IdentifyEvents }) {
  const [number, setNumber] = useState<number | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = events.subscribe(e => {
      setNumber(e.number);
      clearTimeout(timer);
      timer = setTimeout(() => setNumber(null), IDENTIFY_MS);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [events]);
  if (number === null) return null;
  return (
    <div
      data-testid="tv-identify-overlay"
      className="absolute inset-0 z-[60] flex items-center justify-center bg-black/70"
    >
      <p className="text-[14rem] font-black leading-none text-white drop-shadow-2xl">
        TV {number}
      </p>
    </div>
  );
}

/** After the host disconnected this TV: say so, and offer to join again. */
export function RemovedTv({ onReconnect }: { onReconnect(): void }) {
  return (
    <StatusScreen kind="tv-removed" dark>
      <button
        type="button"
        data-testid="tv-reconnect"
        onClick={onReconnect}
        className="mt-4 rounded-lg bg-purple-600 px-6 py-3 font-semibold text-white focus:ring-2 focus:ring-purple-400"
      >
        Reconnect this TV
      </button>
    </StatusScreen>
  );
}
