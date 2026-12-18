"use client";

import Link from "next/link";
import { useState } from "react";
import type { RoomSnapshot } from "@karaoke/shared";
import { CopyLogs } from "@/components/host/CopyLogs";
import { HostUnlock } from "@/components/host/HostUnlock";
import { ScreenSetup } from "@/components/host/ScreenSetup";
import { HostAccess } from "@/components/host/HostAccess";
import { SoundPicker, TvScreens } from "@/components/host/TvScreens";
import { StatusScreen } from "@/components/phone/StatusScreen";
import { useParty, useServerNow } from "@/party/PartyProvider";
import { useBuildInfo } from "@/party/useBuildInfo";
import { useRoomLink } from "@/party/useRoomLink";
import { AdminPlayback } from "./AdminPlayback";
import { AdminQueue } from "./AdminQueue";
import { GuestList } from "./GuestList";
import { KeylessSearch } from "./KeylessSearch";
import { PartyTools } from "./PartyTools";
import { SongCatalogSwitch } from "./SongCatalogSwitch";
import { VideoFallback } from "./VideoFallback";
import { EndParty, SongGap, SoundboardSwitch } from "./PartySettings";

const TABS = [
  ["playback", "Playback"],
  ["queue", "Queue"],
  ["status", "Party"],
  ["screens", "TVs & hosts"],
] as const;
type Tab = (typeof TABS)[number][0];

function PartyStatus({ snapshot }: { snapshot: RoomSnapshot }) {
  const build = useBuildInfo();
  const online = snapshot.guests.filter(g => g.online).length;
  return (
    <dl
      data-testid="system-status"
      className="grid grid-cols-2 gap-3 rounded-lg bg-white p-4 text-gray-900"
    >
      <dt className="text-gray-500">Room code</dt>
      <dd data-testid="room-code" className="font-mono text-lg font-bold">
        {snapshot.roomCode}
      </dd>
      <dt className="text-gray-500">Guests online</dt>
      <dd data-testid="user-count">
        {online} of {snapshot.guests.length}
      </dd>
      <dt className="text-gray-500">Songs waiting</dt>
      <dd data-testid="queue-count">
        {snapshot.queue.scope === "full"
          ? snapshot.queue.items.length
          : snapshot.queue.total}
      </dd>
      <dt className="text-gray-500">Songs per singer</dt>
      <dd data-testid="per-singer-limit">
        {snapshot.rules.perSingerLimit || "No limit"}
      </dd>
      {build && (
        <>
          <dt className="text-gray-500">Version</dt>
          <dd data-testid="build-info" className="font-mono">
            {build.version} · {build.commit}
          </dd>
        </>
      )}
    </dl>
  );
}

const LINK =
  "rounded-lg bg-purple-100 px-3 py-2 text-sm font-medium text-purple-800 focus:ring-2 focus:ring-purple-500";

/** Back to the show: the TV screen for this room, or the guest's own phone page. */
function ScreenLinks({ roomCode }: { roomCode: string }) {
  return (
    <nav className="flex gap-2" aria-label="Other screens">
      <Link
        data-testid="admin-open-tv"
        href={`/tv?room=${encodeURIComponent(roomCode)}`}
        className={LINK}
      >
        📺 TV screen
      </Link>
      <Link data-testid="admin-open-phone" href="/" className={LINK}>
        🎤 Phone page
      </Link>
    </nav>
  );
}

export function AdminApp() {
  const { connection, state } = useParty();
  const serverNow = useServerNow(500);
  const [tab, setTab] = useState<Tab>("playback");
  const snapshot = state.snapshot;
  useRoomLink(snapshot?.roomCode);

  if (state.status === "outdated") return <StatusScreen kind="outdated" />;
  if (connection && state.status === "needs-setup") {
    return (
      <ScreenSetup
        connection={connection}
        screen="admin"
        error={state.setupError}
        busy={false}
      />
    );
  }
  if (!connection || !snapshot) return <StatusScreen kind="connecting" />;

  return (
    <main className="min-h-screen bg-gray-50">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-white px-4 py-3">
        <div>
          <h1
            data-testid="app-title"
            className="text-lg font-semibold text-gray-900"
          >
            Karaoke Party · Host
          </h1>
          <p data-testid="connection-status" className="text-sm text-gray-600">
            {state.connected ? "Connected" : "Reconnecting…"}
          </p>
        </div>
        <ScreenLinks roomCode={snapshot.roomCode} />
      </header>
      {state.notice && (
        <p
          role="alert"
          data-testid="error-message"
          className="m-4 border-l-4 border-red-400 bg-red-50 p-4 text-sm text-red-700"
        >
          {state.notice}
        </p>
      )}
      {!snapshot.you.isHost ? (
        <div
          data-testid="admin-unlock"
          className="mx-auto mt-8 max-w-md rounded-2xl bg-white p-8 shadow"
        >
          <HostUnlock
            connection={connection}
            pinSet={snapshot.rules.pinSet}
            pinRequired={snapshot.rules.pinRequired}
          />
        </div>
      ) : (
        <div
          data-testid="admin-interface"
          className="mx-auto max-w-2xl space-y-4 p-4"
        >
          <nav className="flex gap-2" aria-label="Host sections">
            {TABS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                data-testid={`admin-tab-${id}`}
                aria-pressed={tab === id}
                onClick={() => setTab(id)}
                className={`rounded-lg px-4 py-2 font-medium focus:ring-2 focus:ring-purple-500 ${tab === id ? "bg-purple-600 text-white" : "bg-white text-gray-700"}`}
              >
                {label}
              </button>
            ))}
          </nav>
          {tab === "playback" && (
            <>
              <AdminPlayback
                connection={connection}
                snapshot={snapshot}
                serverNow={serverNow}
              />
              <SoundPicker connection={connection} snapshot={snapshot} />
            </>
          )}
          {tab === "queue" && (
            <AdminQueue connection={connection} snapshot={snapshot} />
          )}
          {tab === "status" && (
            <>
              <PartyStatus snapshot={snapshot} />
              <PartyTools connection={connection} snapshot={snapshot} />
              <GuestList snapshot={snapshot} connection={connection} />
              <SongGap connection={connection} snapshot={snapshot} />
              <VideoFallback connection={connection} snapshot={snapshot} />
              <KeylessSearch connection={connection} snapshot={snapshot} />
              <SoundboardSwitch connection={connection} snapshot={snapshot} />
              <SongCatalogSwitch connection={connection} snapshot={snapshot} />
              <CopyLogs />
              <EndParty connection={connection} />
            </>
          )}
          {tab === "screens" && (
            <>
              <TvScreens connection={connection} snapshot={snapshot} />
              <HostAccess connection={connection} snapshot={snapshot} />
            </>
          )}
        </div>
      )}
    </main>
  );
}
