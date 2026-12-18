"use client";

import { XMarkIcon } from "@heroicons/react/24/outline";
import type { RoomSnapshot } from "@karaoke/shared";
import { Seek } from "@/components/admin/AdminPlayback";
import { AdminQueue } from "@/components/admin/AdminQueue";
import { SongGap, SoundboardSwitch } from "@/components/admin/PartySettings";
import { CopyLogs } from "@/components/host/CopyLogs";
import { HostUnlock } from "@/components/host/HostUnlock";
import { PlaybackButtons } from "@/components/host/PlaybackButtons";
import { TvScreens } from "@/components/host/TvScreens";
import type { PartyConnection } from "@/party/connection";
import { useGapMusicSetting } from "@/party/gap-music/setting";
import { YouTubeAccount } from "./YouTubeAccount";

type Props = {
  connection: PartyConnection;
  snapshot: RoomSnapshot;
  serverNow: number;
  onClose(): void;
};

/** This TV's music between songs, on by default. */
function GapMusicSwitch() {
  const [on, setOn] = useGapMusicSetting();
  return (
    <label
      data-testid="gap-music-settings"
      className="flex items-center justify-between gap-3 rounded-lg bg-white p-4 text-gray-900"
    >
      <span>
        <span className="block font-semibold">Music between songs</span>
        <span className="block text-sm text-gray-600">
          A DJ groove fills the score and &quot;next up&quot; screens, then
          sweeps into the next song
        </span>
      </span>
      <input
        type="checkbox"
        data-testid="gap-music-toggle"
        checked={on}
        onChange={e => setOn(e.target.checked)}
        className="h-5 w-5 shrink-0 accent-purple-600"
      />
    </label>
  );
}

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
          <GapMusicSwitch />
          <TvScreens connection={connection} snapshot={snapshot} />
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
