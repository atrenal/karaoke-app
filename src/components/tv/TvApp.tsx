"use client";

import { useEffect, useState, type ReactElement } from "react";
import {
  CLIENT_EVENTS,
  type PlaybackReport,
  type RoomSnapshot,
} from "@karaoke/shared";
import { ScreenSetup } from "@/components/host/ScreenSetup";
import { StatusScreen } from "@/components/phone/StatusScreen";
import { useParty, useServerNow } from "@/party/PartyProvider";
import { useRoomLink } from "@/party/useRoomLink";
import type { PartyConnection, PartyState } from "@/party/connection";
import { useJoinAddressRefresh, useJoinLink } from "@/party/joinAddress";
import {
  BumperScreen,
  LobbyScreen,
  NextUpSidebar,
  ScoreScreen,
  StoppedScreen,
} from "./PhaseScreens";
import { CrowdLayer } from "./CrowdLayer";
import { GapMusicPlayer } from "./GapMusic";
import { QRCode } from "./QRCode";
import { SongScreen } from "./SongScreen";
import { ShoutOutLayer } from "./ShoutOutLayer";
import { SoundboardPlayer } from "./SoundboardPlayer";
import { TvHostPanel } from "./TvHostPanel";
import { AnnouncementBanner, IdentifyOverlay, RemovedTv } from "./TvOverlays";
import { LocalVideoLayer } from "./LocalVideoLayer";
import { YouTubeLayer } from "./YouTubeLayer";

/**
 * The YouTube player exists from the bumper on, so it has loaded by the song.
 * While the server fetches or plays a copy (download), it doesn't load.
 */
function showsYouTube(snapshot: RoomSnapshot): boolean {
  const { phase } = snapshot.phase;
  return (
    (phase === "bumper" || phase === "song") &&
    snapshot.currentItem?.track.source === "youtube" &&
    snapshot.download === null
  );
}

/** The song's video: YouTube's player, or the copy the server fetched. */
function VideoLayer(props: {
  snapshot: RoomSnapshot;
  serverNow: number;
  report(report: PlaybackReport): void;
}) {
  const { snapshot } = props;
  const key = snapshot.currentItem?.id;
  if (snapshot.download && snapshot.phase.phase === "song") {
    return <LocalVideoLayer key={key} {...props} />;
  }
  return showsYouTube(snapshot) ? <YouTubeLayer key={key} {...props} /> : null;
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

/** Keys that open the host panel: H on a keyboard, the menu key on TV remotes. */
const PANEL_KEYS = new Set(["h", "contextmenu", "menu"]);

/** These keys toggle the host panel, unless the user is typing (the PIN field). */
function useHostToggle() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.tagName === "INPUT";
      if (typing || !PANEL_KEYS.has(e.key.toLowerCase())) return;
      e.preventDefault();
      setOpen(o => !o);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return [open, setOpen] as const;
}

/** Outside the lobby: a small QR code and the room code in the corner. */
function CornerJoin({ roomCode }: { roomCode: string }) {
  const join = useJoinLink(roomCode);
  return (
    <div className="absolute right-6 top-6 z-40 text-center text-gray-400">
      <QRCode url={join.url} size={96} className="opacity-70" />
      <p className="mt-1 font-mono text-lg tracking-widest">{roomCode}</p>
      {join.unreachableHost && (
        <p
          data-testid="join-address-warning-corner"
          className="mt-1 max-w-[10rem] text-xs text-yellow-200"
        >
          Phones can&apos;t open {join.unreachableHost}. Set PUBLIC_URL
        </p>
      )}
    </div>
  );
}

/** Before the party shows: outdated, removed by the host, or setting up. */
function notShowing(
  connection: PartyConnection | null,
  state: PartyState
): ReactElement | null {
  if (state.status === "outdated") return <StatusScreen kind="outdated" dark />;
  if (!connection) return null;
  if (state.status === "removed") {
    return <RemovedTv onReconnect={connection.rejoin} />;
  }
  if (state.status !== "needs-setup") return null;
  return (
    <ScreenSetup
      connection={connection}
      screen="tv"
      error={state.setupError}
      busy={false}
    />
  );
}

export function TvApp() {
  const { connection, state } = useParty();
  const serverNow = useServerNow(250);
  const [hostOpen, setHostOpen] = useHostToggle();
  const snapshot = state.snapshot;
  useRoomLink(snapshot?.roomCode);
  useJoinAddressRefresh(state.connected);

  const notJoined = notShowing(connection, state);
  if (notJoined) return notJoined;
  if (!connection || !snapshot) return <StatusScreen kind="connecting" dark />;
  const phase = snapshot.phase.phase;
  const ownNumber = snapshot.tvs.find(t => t.you)?.number;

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
        {ownNumber !== undefined && (
          <span data-testid="tv-number">TV {ownNumber}</span>
        )}
        {snapshot.you.tvRole === "mirror" && (
          <span
            data-testid="mirror-badge"
            className="rounded bg-gray-800 px-2 py-0.5"
          >
            Mirror (muted)
          </span>
        )}
      </div>
      {phase !== "lobby" && <CornerJoin roomCode={snapshot.roomCode} />}
      {state.notice && (
        <p
          role="alert"
          className="absolute inset-x-6 top-16 z-50 rounded-lg bg-red-900 p-4 text-red-200"
        >
          {state.notice}
        </p>
      )}
      <VideoLayer
        snapshot={snapshot}
        serverNow={serverNow}
        report={r => void connection.call(CLIENT_EVENTS.playbackReport, r)}
      />
      <div className="relative z-10">
        <Stage snapshot={snapshot} serverNow={serverNow} />
      </div>
      <CrowdLayer ticks={connection.ticks} snapshot={snapshot} />
      <SoundboardPlayer sounds={connection.sounds} snapshot={snapshot} />
      <GapMusicPlayer snapshot={snapshot} serverNow={serverNow} />
      <AnnouncementBanner snapshot={snapshot} />
      <IdentifyOverlay events={connection.identify} />
      <ShoutOutLayer shoutOuts={connection.shoutOuts} snapshot={snapshot} />
      {phase === "song" && <NextUpSidebar snapshot={snapshot} />}
      {/* Hidden until focused: a remote's arrow keys reach it, then OK opens the panel. */}
      <button
        type="button"
        data-testid="tv-settings-button"
        aria-label="Host controls and TV settings"
        onClick={() => setHostOpen(o => !o)}
        className="absolute bottom-4 left-4 z-40 rounded-full p-2 text-2xl opacity-0 focus:opacity-100 focus:ring-2 focus:ring-purple-400 hover:opacity-60"
      >
        ⚙
      </button>
      {hostOpen && (
        <TvHostPanel
          connection={connection}
          snapshot={snapshot}
          serverNow={serverNow}
          onClose={() => setHostOpen(false)}
        />
      )}
    </div>
  );
}
