"use client";

import type { QueueItem, RoomSnapshot } from "@karaoke/shared";
import { secondsUntil } from "@/party/format";
import { useJoinLink } from "@/party/joinAddress";
import { QRCode } from "./QRCode";
import { ProgressBar } from "./VideoProgress";

/** The pending songs after the one on stage, in order (the TV sees the full queue). */
export function nextItems(snapshot: RoomSnapshot): QueueItem[] {
  return snapshot.queue.scope === "full"
    ? snapshot.queue.items
    : snapshot.queue.upcoming;
}

export function LobbyScreen({ snapshot }: { snapshot: RoomSnapshot }) {
  const online = snapshot.guests.filter(g => g.online);
  const join = useJoinLink(snapshot.roomCode);
  return (
    <section
      data-testid="waiting-screen"
      className="flex min-h-screen flex-col items-center justify-center gap-8 p-12 text-center"
    >
      <h1 className="text-5xl font-bold">Who&apos;s singing first?</h1>
      <QRCode url={join.url} size={240} />
      {join.unreachableHost && (
        <p
          data-testid="join-address-warning"
          className="max-w-2xl rounded-lg bg-yellow-900/60 p-4 text-lg text-yellow-100"
        >
          Phones can&apos;t open {join.unreachableHost}. Open this page with
          this computer&apos;s Wi-Fi address instead (like
          http://192.168.1.50:3967/tv), or set PUBLIC_URL on the server.
        </p>
      )}
      <p className="text-2xl text-gray-300">
        Scan to join, or enter room code{" "}
        <span
          data-testid="room-code"
          className="font-mono text-4xl font-bold tracking-widest text-white"
        >
          {snapshot.roomCode}
        </span>
      </p>
      {online.length > 0 && (
        <ul
          data-testid="lobby-guests"
          className="flex flex-wrap justify-center gap-4 text-xl"
        >
          {online.map(g => (
            <li key={g.id} style={{ color: g.color }}>
              <span aria-hidden>{g.avatarEmoji}</span> {g.name}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function BumperScreen({
  snapshot,
  serverNow,
}: {
  snapshot: RoomSnapshot;
  serverNow: number;
}) {
  const item = snapshot.currentItem;
  if (!item) return null;
  return (
    <section
      data-testid="next-song-splash"
      className="flex min-h-screen flex-col items-center justify-center gap-6 p-12 text-center"
    >
      <p className="text-2xl uppercase tracking-widest text-gray-400">
        Up next
      </p>
      <p className="text-6xl" aria-hidden>
        {item.singer.avatarEmoji}
      </p>
      <p className="text-5xl font-bold" style={{ color: item.singer.color }}>
        {item.singer.name}
      </p>
      <p data-testid="next-song-title" className="text-4xl">
        {item.track.title}
      </p>
      <p className="text-2xl text-gray-400">{item.track.artist}</p>
      <p
        data-testid="countdown-timer"
        className="text-7xl font-bold tabular-nums"
      >
        {secondsUntil(snapshot.phase.endsAt, serverNow)}
      </p>
      {snapshot.download?.status === "fetching" && (
        <div
          data-testid="bumper-video-progress"
          className="flex w-full flex-col items-center gap-3 text-xl text-gray-400"
        >
          <p>Getting the video ready…</p>
          <ProgressBar progress={snapshot.download.progress} />
        </div>
      )}
    </section>
  );
}

export function ScoreScreen({ snapshot }: { snapshot: RoomSnapshot }) {
  const score = snapshot.lastScore;
  const item = snapshot.currentItem;
  const next = nextItems(snapshot)[0];
  if (!score || !item) return null;
  return (
    <section
      data-testid="rating-animation"
      className="flex min-h-screen flex-col items-center justify-center gap-6 p-12 text-center"
    >
      <p className="text-3xl" style={{ color: item.singer.color }}>
        {item.singer.avatarEmoji} {item.singer.name}
      </p>
      <p data-testid="performance-rating" className="text-9xl font-black">
        {score.rating.grade}
      </p>
      <p className="text-4xl font-bold">{score.rating.score} points</p>
      <p className="text-3xl text-gray-300">{score.rating.message}</p>
      {next && (
        <p data-testid="score-next-up" className="text-2xl text-gray-400">
          Up next: {next.singer.name} with {next.track.title}
        </p>
      )}
    </section>
  );
}

export function StoppedScreen({ snapshot }: { snapshot: RoomSnapshot }) {
  const next = nextItems(snapshot)[0];
  return (
    <section
      data-testid="stopped-screen"
      className="flex min-h-screen flex-col items-center justify-center gap-4 p-12 text-center"
    >
      <h1 className="text-5xl font-bold">The host paused the party</h1>
      {next && (
        <p className="text-2xl text-gray-400">
          {next.singer.name} is next with {next.track.title}
        </p>
      )}
    </section>
  );
}

export function NextUpSidebar({ snapshot }: { snapshot: RoomSnapshot }) {
  const next = nextItems(snapshot).slice(0, 3);
  if (next.length === 0) return null;
  return (
    <aside
      data-testid="next-up-sidebar"
      className="absolute bottom-24 right-6 w-72 rounded-xl bg-gray-900/80 p-4"
    >
      <h2 className="mb-2 text-sm uppercase tracking-wide text-gray-400">
        Next up
      </h2>
      <ol className="space-y-2">
        {next.map(item => (
          <li key={item.id}>
            <p className="truncate font-semibold">{item.track.title}</p>
            <p
              className="truncate text-sm"
              style={{ color: item.singer.color }}
            >
              {item.singer.avatarEmoji} {item.singer.name}
            </p>
          </li>
        ))}
      </ol>
    </aside>
  );
}
