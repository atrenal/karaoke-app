"use client";

import { useCallback, useState } from "react";
import {
  CLIENT_EVENTS,
  type AddSongResult,
  type RoomSnapshot,
  type Track,
} from "@karaoke/shared";
import { AppHeader } from "@/components/mobile/AppHeader";
import { ConfirmationDialog } from "@/components/mobile/ConfirmationDialog";
import {
  NavigationTabs,
  type TabType,
} from "@/components/mobile/NavigationTabs";
import type { PartyConnection, PartyState } from "@/party/connection";
import { useParty, useServerNow } from "@/party/PartyProvider";
import { formatEta } from "@/party/format";
import { useTrackHistory } from "@/party/useTrackHistory";
import { useCheering } from "@/party/useCheering";
import { CatalogBrowser } from "./CatalogBrowser";
import { CheerPad } from "./CheerPad";
import { SoundboardPad } from "./SoundboardPad";
import { JoinForm } from "./JoinForm";
import { MySongs } from "./MySongs";
import { PhoneQueue } from "./PhoneQueue";
import { ProfileEditor } from "./ProfileEditor";
import { StatusScreen } from "./StatusScreen";

type Dialog = { title: string; message: string; type: "success" | "error" };

function queueCount(snapshot: RoomSnapshot): number {
  return snapshot.queue.scope === "full"
    ? snapshot.queue.items.length
    : snapshot.queue.total;
}

type ShowDialog = (dialog: Dialog) => void;

/** Add and remove, with the reply shown in the dialog. */
function useSongActions(
  connection: PartyConnection,
  record: (track: Track) => void,
  show: ShowDialog
) {
  const addSong = async (track: Track) => {
    const reply = await connection.act<AddSongResult>(CLIENT_EVENTS.addSong, {
      trackId: track.id,
    });
    if (!reply.ok) {
      show({ title: "Not added", message: reply.message, type: "error" });
      return;
    }
    record(track);
    const { position, etaAt, awaitingApproval } = reply.data;
    if (awaitingApproval) {
      show({
        title: "Sent to the host",
        message: `${track.title} joins the queue once the host approves it.`,
        type: "success",
      });
      return;
    }
    show({
      title: "Added to the queue!",
      message: `${track.title} is number ${position}, ${formatEta(etaAt, connection.serverNow())}.`,
      type: "success",
    });
  };

  const removeSong = async (queueItemId: string) => {
    const reply = await connection.act(CLIENT_EVENTS.removeSong, {
      queueItemId,
    });
    if (!reply.ok) {
      show({ title: "Not removed", message: reply.message, type: "error" });
    }
  };

  return { addSong, removeSong };
}

type JoinedProps = {
  connection: PartyConnection;
  state: PartyState;
  snapshot: RoomSnapshot;
};

/** The phone once it's in the party: search, the queue and My Songs. */
function JoinedPhone({ connection, state, snapshot }: JoinedProps) {
  const serverNow = useServerNow(1000);
  const [tab, setTab] = useState<TabType>("search");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [editing, setEditing] = useState(false);
  const history = useTrackHistory(snapshot.you.guestId);
  // Stable, so the dialog's auto-close timer survives the clock re-rendering.
  const closeDialog = useCallback(() => setDialog(null), []);
  const { addSong, removeSong } = useSongActions(
    connection,
    history.record,
    setDialog
  );
  const me = snapshot.guests.find(g => g.id === snapshot.you.guestId);
  const cheer = useCheering(connection);

  return (
    <div className="min-h-screen bg-gray-50">
      <AppHeader
        isConnected={state.connected}
        userName={me ? `${me.avatarEmoji} ${me.name}` : ""}
        error={state.notice}
        isHost={snapshot.you.isHost}
        hostHref={`/admin?room=${snapshot.roomCode}`}
        onEditProfile={me ? () => setEditing(true) : undefined}
      />
      {editing && me && (
        <ProfileEditor
          connection={connection}
          me={me}
          onClose={() => setEditing(false)}
        />
      )}
      <CheerPad
        snapshot={snapshot}
        onCheer={cheer}
        onShoutOut={connection.shoutOut}
      />
      <SoundboardPad connection={connection} snapshot={snapshot} />
      <NavigationTabs
        activeTab={tab}
        onTabChange={setTab}
        queueCount={queueCount(snapshot)}
      />
      {snapshot.rules.queueLocked && !snapshot.you.isHost && (
        <p
          data-testid="queue-locked-banner"
          className="mx-4 mt-3 rounded-lg bg-amber-100 p-3 text-center text-amber-900"
        >
          🔒 Last call: the host has closed the queue for now
        </p>
      )}
      {tab === "search" && (
        <div data-testid="search-content">
          <CatalogBrowser
            onAdd={addSong}
            keylessSearch={snapshot.rules.keylessSearch === "on"}
            songCatalog={snapshot.rules.songCatalog === "on"}
          />
        </div>
      )}
      {tab === "queue" && (
        <div data-testid="queue-content">
          <PhoneQueue
            snapshot={snapshot}
            serverNow={serverNow}
            onRemove={removeSong}
            connection={connection}
          />
        </div>
      )}
      {tab === "my-songs" && (
        <div data-testid="my-songs-content">
          <MySongs
            entries={history.entries}
            onToggleFavorite={history.toggle}
            onAdd={addSong}
          />
        </div>
      )}
      <ConfirmationDialog
        isOpen={dialog !== null}
        title={dialog?.title ?? ""}
        message={dialog?.message ?? ""}
        type={dialog?.type ?? "success"}
        autoCloseDelay={dialog?.type === "error" ? 0 : 2000}
        onClose={closeDialog}
      />
    </div>
  );
}

/** Shows the join form until the phone is in a party, then the party screens. */
export function PhoneApp() {
  const { connection, state } = useParty();
  const snapshot = state.snapshot;

  if (state.status === "outdated") return <StatusScreen kind="outdated" />;
  if (state.status === "ended" || state.status === "removed") {
    return (
      <StatusScreen kind={state.status}>
        <button
          type="button"
          data-testid="start-over-button"
          onClick={() => connection?.startOver()}
          className="mt-4 rounded-lg bg-purple-600 px-6 py-3 font-semibold text-white focus:ring-2 focus:ring-purple-400"
        >
          {state.status === "removed" ? "Join again" : "Join a new party"}
        </button>
      </StatusScreen>
    );
  }
  const onForm =
    state.status === "needs-setup" || (state.status === "joining" && !snapshot);
  if (onForm) {
    return (
      <JoinForm
        roomCode={connection?.storedRoomCode() ?? null}
        error={state.setupError}
        busy={state.status === "joining"}
        onJoin={(name, code) => connection?.register(name, code)}
      />
    );
  }
  if (!connection || !snapshot) return <StatusScreen kind="connecting" />;
  return (
    <JoinedPhone connection={connection} state={state} snapshot={snapshot} />
  );
}
