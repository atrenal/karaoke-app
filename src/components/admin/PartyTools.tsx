"use client";

import { useState, type FormEvent } from "react";
import {
  ANNOUNCEMENT_RULES,
  CLIENT_EVENTS,
  type RoomSnapshot,
} from "@karaoke/shared";
import { useHostAction } from "@/components/host/useHostAction";
import type { PartyConnection } from "@/party/connection";

type Props = { connection: PartyConnection; snapshot: RoomSnapshot };

/** One tap for the usual ones. */
export const QUICK_ANNOUNCEMENTS = [
  "🍕 Food's here!",
  "🎂 Happy birthday!",
  "⏰ Last few songs!",
  "🥤 Grab a drink, back in 5",
] as const;

const CHIP =
  "rounded-full bg-purple-100 px-3 py-1 text-sm text-purple-800 focus:ring-2 focus:ring-purple-400";

/** A message across every TV for a few seconds. */
function Announce({ connection, snapshot }: Props) {
  const { run, error } = useHostAction(connection);
  const [text, setText] = useState("");
  const send = async (message: string) => {
    if (await run(CLIENT_EVENTS.announce, { text: message })) setText("");
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) void send(text.trim());
  };
  return (
    <form onSubmit={submit} className="space-y-2">
      <label htmlFor="announce-text" className="block font-medium">
        Announce on the TV
      </label>
      <div className="flex gap-2">
        <input
          id="announce-text"
          data-testid="announce-input"
          value={text}
          maxLength={ANNOUNCEMENT_RULES.maxLength}
          onChange={e => setText(e.target.value)}
          placeholder="Pizza's in the kitchen!"
          className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2"
        />
        <button
          type="submit"
          data-testid="announce-button"
          disabled={!text.trim()}
          className="rounded-lg bg-purple-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
        >
          Show
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {QUICK_ANNOUNCEMENTS.map(message => (
          <button
            key={message}
            type="button"
            data-testid="announce-quick"
            onClick={() => send(message)}
            className={CHIP}
          >
            {message}
          </button>
        ))}
        {snapshot.announcement && (
          <button
            type="button"
            data-testid="announce-clear"
            onClick={() => send("")}
            className="rounded-full border border-gray-300 px-3 py-1 text-sm"
          >
            Take it down
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </form>
  );
}

/** Last call: guests can't add songs while it's on; the host still can. */
function QueueLock({ connection, snapshot }: Props) {
  const { run, error } = useHostAction(connection);
  return (
    <div className="space-y-1 border-t border-gray-100 pt-3">
      <label className="flex items-center justify-between gap-3">
        <span>
          <span className="block font-medium">Last call</span>
          <span className="block text-sm text-gray-600">
            Close the queue: guests can&apos;t add songs, the ones waiting still
            play
          </span>
        </span>
        <input
          type="checkbox"
          data-testid="queue-lock-toggle"
          checked={snapshot.rules.queueLocked}
          onChange={e =>
            run(CLIENT_EVENTS.setQueueLocked, { locked: e.target.checked })
          }
          className="h-5 w-5 shrink-0 accent-purple-600"
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

export function PartyTools(props: Props) {
  return (
    <section
      data-testid="party-tools"
      className="space-y-3 rounded-lg bg-white p-4 text-gray-900"
    >
      <Announce {...props} />
      <QueueLock {...props} />
    </section>
  );
}
