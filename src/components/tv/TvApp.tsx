"use client";

import { useEffect, useState } from "react";
import { CLIENT_EVENTS, type RoomSnapshot } from "@karaoke/shared";
import { ScreenSetup } from "@/components/host/ScreenSetup";
import { StatusScreen } from "@/components/phone/StatusScreen";
import { useParty, useServerNow } from "@/party/PartyProvider";
import { useRoomLink } from "@/party/useRoomLink";
import {
  BumperScreen,
  LobbyScreen,
  NextUpSidebar,
  ScoreScreen,
  StoppedScreen,
  joinUrl,
} from "./PhaseScreens";
import { CrowdLayer } from "./CrowdLayer";
import { QRCode } from "./QRCode";
import { SongScreen } from "./SongScreen";
import { TvHostPanel } from "./TvHostPanel";
import { YouTubeLayer } from "./YouTubeLayer";

/** The YouTube player exists from the bumper on, so it has loaded by the song. */
function showsYouTube(snapshot: RoomSnapshot): boolean {
  const { phase } = snapshot.phase;
  return (
    (phase === "bumper" || phase === "song") &&
    snapshot.currentItem?.track.source === "youtube"
  );
}

function Stage({
  snapshot,
  serverNow,
}: {
  snapshot: RoomSnapshot;
  serverNow: number;
}) {
  switch (snapshot.phase.phase) {
    case "lobby":
      return <LobbyScreen snapshot={snapshot} />;
    case "bumper":
      return <BumperScreen snapshot={snapshot} serverNow={serverNow} />;
    case "song":
      return <SongScreen snapshot={snapshot} serverNow={serverNow} />;
    case "score":
      return <ScoreScreen snapshot={snapshot} />;
    case "stopped":
      return <StoppedScreen snapshot={snapshot} />;
  }
}

/** H toggles the host panel, unless the user is typing (the PIN field). */
function useHostToggle() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.tagName === "INPUT";
      if (!typing && e.key.toLowerCase() === "h") setOpen(o => !o);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return [open, setOpen] as const;
}

export function TvApp() {
  const { connection, state } = useParty();
  const serverNow = useServerNow(250);
  const [hostOpen, setHostOpen] = useHostToggle();
  const snapshot = state.snapshot;
  useRoomLink(snapshot?.roomCode);

  if (state.status === "outdated") return <StatusScreen kind="outdated" dark />;
  if (connection && state.status === "needs-setup") {
    return (
      <ScreenSetup
        connection={connection}
        screen="tv"
        error={state.setupError}
        busy={false}
      />
    );
  }
  if (!connection || !snapshot) return <StatusScreen kind="connecting" dark />;
  const phase = snapshot.phase.phase;

  return (
    <div
      data-testid="tv-interface"
      className="relative min-h-screen overflow-hidden bg-black text-white"
    >
      <div className="absolute left-6 top-6 z-40 flex items-center gap-2 text-sm text-gray-400">
        <span
          data-testid="connection-indicator"
          className={`h-2 w-2 rounded-full ${state.connected ? "bg-green-500" : "bg-red-500"}`}
        />
        <span data-testid="connection-status">
          {state.connected ? "Connected" : "Reconnecting…"}
        </span>
        {snapshot.you.tvRole === "mirror" && (
          <span
            data-testid="mirror-badge"
            className="rounded bg-gray-800 px-2 py-0.5"
          >
            Mirror (muted)
          </span>
        )}
      </div>
      {phase !== "lobby" && (
        <div className="absolute right-6 top-6 z-40 text-center text-gray-400">
          <QRCode
            url={joinUrl(snapshot.roomCode)}
            size={96}
            className="opacity-70"
          />
          <p className="mt-1 font-mono text-lg tracking-widest">
            {snapshot.roomCode}
          </p>
        </div>
      )}
      {state.notice && (
        <p
          role="alert"
          className="absolute inset-x-6 top-16 z-50 rounded-lg bg-red-900 p-4 text-red-200"
        >
          {state.notice}
        </p>
      )}
      {showsYouTube(snapshot) && (
        <YouTubeLayer
          key={snapshot.currentItem!.id}
          snapshot={snapshot}
          serverNow={serverNow}
          report={r => void connection.call(CLIENT_EVENTS.playbackReport, r)}
        />
      )}
      <div className="relative z-10">
        <Stage snapshot={snapshot} serverNow={serverNow} />
      </div>
      <CrowdLayer ticks={connection.ticks} snapshot={snapshot} />
      {phase === "song" && <NextUpSidebar snapshot={snapshot} />}
      {hostOpen && (
        <TvHostPanel
          connection={connection}
          snapshot={snapshot}
          onClose={() => setHostOpen(false)}
        />
      )}
    </div>
  );
}
