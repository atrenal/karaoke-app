"use client";

import { XMarkIcon } from "@heroicons/react/24/outline";
import { CLIENT_EVENTS, type RoomSnapshot } from "@karaoke/shared";
import { Seek } from "@/components/admin/AdminPlayback";
import { AdminQueue } from "@/components/admin/AdminQueue";
import { SongGap, SoundboardSwitch } from "@/components/admin/PartySettings";
import { CopyLogs } from "@/components/host/CopyLogs";
import { HostUnlock } from "@/components/host/HostUnlock";
import { PlaybackButtons } from "@/components/host/PlaybackButtons";
import type { PartyConnection } from "@/party/connection";
import { YouTubeAccount } from "./YouTubeAccount";

type Props = {
  connection: PartyConnection;
  snapshot: RoomSnapshot;
  serverNow: number;
  onClose(): void;
};

/**
 * Press H (or a remote's menu key, or the hidden gear in the corner) on the TV: the admin page's controls (scrub, queue, gap between songs),
 * plus TV settings (YouTube sign-in), behind the host PIN. /admin stays the main place to run the party.
 */
export function TvHostPanel({
  connection,
  snapshot,
  serverNow,
  onClose,
}: Props) {
  const mirror = snapshot.you.tvRole === "mirror";
  return (
    <div
      data-testid="host-controls"
      role="dialog"
      aria-label="Host controls"
      className="absolute left-6 top-20 z-50 max-h-[85vh] w-[28rem] space-y-4 overflow-y-auto rounded-xl bg-gray-900/95 p-6 shadow-xl"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold">Host controls</h2>
        <button
          type="button"
          aria-label="Close host controls"
          onClick={onClose}
          className="rounded-full p-1 hover:bg-gray-800 focus:ring-2 focus:ring-purple-400"
        >
          <XMarkIcon className="w-6 h-6" aria-hidden />
        </button>
      </div>
      {snapshot.you.isHost ? (
        <>
          <Seek
            connection={connection}
            snapshot={snapshot}
            serverNow={serverNow}
          />
          <PlaybackButtons connection={connection} snapshot={snapshot} dark />
          <AdminQueue connection={connection} snapshot={snapshot} />
          <SongGap connection={connection} snapshot={snapshot} />
          <SoundboardSwitch connection={connection} snapshot={snapshot} />
          {mirror && (
            <button
              type="button"
              data-testid="tv-claim-button"
              onClick={() => connection.act(CLIENT_EVENTS.tvClaim)}
              className="w-full rounded-lg bg-purple-600 py-3 font-semibold focus:ring-2 focus:ring-purple-400"
            >
              Take over as main TV
            </button>
          )}
          <YouTubeAccount />
          <CopyLogs dark />
        </>
      ) : (
        <HostUnlock
          connection={connection}
          pinSet={snapshot.rules.pinSet}
          dark
        />
      )}
    </div>
  );
}
