"use client";

import { useState } from "react";
import {
  CLIENT_EVENTS,
  type HostSession,
  type RoomSnapshot,
} from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";
import { ConfirmButton } from "./ConfirmButton";
import { useHostAction } from "./useHostAction";

type Props = { connection: PartyConnection; snapshot: RoomSnapshot };

const SCREEN_NAMES = { phone: "phone", admin: "host page", tv: "TV" } as const;

/** "Alice's phone", "Host page + TV 2" and the like. */
export function deviceLabel(device: HostSession): string {
  const parts = device.screens.map(screen => {
    if (screen === "phone" && device.guestName) {
      return `${device.guestName}'s phone`;
    }
    if (screen === "tv" && device.tvNumbers.length > 0) {
      return device.tvNumbers.map(n => `TV ${n}`).join(", ");
    }
    return SCREEN_NAMES[screen];
  });
  const label = parts.join(" + ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

const PIN_OFF_WARNING =
  "Anyone on this Wi-Fi who opens the TV or host page with the room code (it's on the TV) gets full host controls, until the party ends or you turn the PIN back on.";

/** Turning the PIN off asks once more, since it opens the controls to the room. */
function ConfirmPinOff({ onYes, onNo }: { onYes(): void; onNo(): void }) {
  return (
    <div
      data-testid="pin-off-confirm"
      className="space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900"
    >
      <p>{PIN_OFF_WARNING}</p>
      <div className="flex gap-2">
        <button
          type="button"
          data-testid="pin-off-yes"
          onClick={onYes}
          className="rounded-lg bg-red-600 px-3 py-1 font-semibold text-white"
        >
          Turn the PIN off
        </button>
        <button
          type="button"
          onClick={onNo}
          className="rounded-lg border border-gray-300 px-3 py-1"
        >
          Keep it on
        </button>
      </div>
    </div>
  );
}

/** The PIN switch. Off: TV and host pages open unlocked, no PIN asked. */
function PinSwitch({ connection, snapshot }: Props) {
  const { run, error } = useHostAction(connection);
  const [confirming, setConfirming] = useState(false);
  const { pinSet, pinRequired } = snapshot.rules;
  if (!pinSet) return null;
  const setRequired = (required: boolean) => {
    setConfirming(false);
    void run(CLIENT_EVENTS.setPinRequired, { required });
  };
  return (
    <div className="space-y-2 border-t border-gray-100 pt-3">
      <label className="flex items-center justify-between gap-3">
        <span>
          <span className="block font-medium">Ask for the host PIN</span>
          <span className="block text-sm text-gray-600">
            {pinRequired
              ? "Off: TV and host pages opened with the room code unlock without a PIN, until the party ends."
              : `The PIN is off. ${PIN_OFF_WARNING} Turning it back on signs out every other host.`}
          </span>
        </span>
        <input
          type="checkbox"
          data-testid="pin-required-toggle"
          checked={pinRequired}
          onChange={e =>
            e.target.checked ? setRequired(true) : setConfirming(true)
          }
          className="h-5 w-5 shrink-0 accent-purple-600"
        />
      </label>
      {confirming && (
        <ConfirmPinOff
          onYes={() => setRequired(false)}
          onNo={() => setConfirming(false)}
        />
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Host only: the devices that can run the party right now, with a way to take
 * the rights away from one, or from everyone else at once.
 */
export function HostAccess({ connection, snapshot }: Props) {
  const { run, error } = useHostAction(connection);
  const others = snapshot.hosts.filter(d => !d.you);
  return (
    <section
      data-testid="host-access"
      className="space-y-2 rounded-lg bg-white p-4 text-gray-900"
    >
      <h2 className="font-semibold">Hosts</h2>
      <ul className="divide-y divide-gray-100">
        {snapshot.hosts.map(device => (
          <li
            key={device.id}
            data-testid="host-row"
            className="flex items-center gap-3 py-2"
          >
            <span aria-hidden>🔑</span>
            <span className="flex-1 font-medium">
              {deviceLabel(device)}
              {device.you && <span className="text-gray-500"> (you)</span>}
            </span>
            {!device.you && (
              <ConfirmButton
                testId="host-revoke"
                confirmLabel="Tap to remove"
                onConfirm={() =>
                  run(CLIENT_EVENTS.revokeHost, { hostId: device.id })
                }
              >
                Remove host
              </ConfirmButton>
            )}
          </li>
        ))}
      </ul>
      {others.length === 0 && (
        <p className="text-sm text-gray-500">
          Nobody else has host controls open right now. A phone or browser that
          unlocked earlier can still come back until you sign it out.
        </p>
      )}
      <ConfirmButton
        testId="host-revoke-all"
        confirmLabel="Tap to sign them all out"
        onConfirm={() => run(CLIENT_EVENTS.revokeHost, { hostId: null })}
      >
        Sign out every other host, connected or not
      </ConfirmButton>
      {!snapshot.rules.pinRequired && others.length > 0 && (
        <p className="text-sm text-gray-600">
          The PIN is off, so a removed host can open the controls again. Turn
          the PIN on to keep them out.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <PinSwitch connection={connection} snapshot={snapshot} />
    </section>
  );
}
