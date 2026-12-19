"use client";

import { useEffect, useState, type FormEvent } from "react";
import { LockClosedIcon } from "@heroicons/react/24/outline";
import { ERROR_CODES, PinSchema, type Ack } from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";
import { unlockHost } from "@/party/host";

/**
 * What the form shows after a reply: the server may know better than the form
 * whether a PIN is set (a screen setting up before it joined guesses "set").
 */
export function afterUnlock(
  reply: Ack<unknown>,
  pinSet: boolean
): { pinSet: boolean; error: string | null } {
  if (reply.ok) return { pinSet: true, error: null };
  if (reply.code === ERROR_CODES.PIN_NOT_SET) {
    return {
      pinSet: false,
      error: "No host PIN yet. Choose one to run this party",
    };
  }
  const known = reply.code === ERROR_CODES.PIN_ALREADY_SET || pinSet;
  return { pinSet: known, error: reply.message };
}

type HostUnlockProps = {
  connection: PartyConnection;
  /** From the snapshot. A screen that hasn't joined yet can't know: assume set. */
  pinSet: boolean;
  /** False while the host has turned the PIN off: one button, no PIN. */
  pinRequired?: boolean;
  dark?: boolean;
};

/**
 * Enter the host PIN, or choose one when the party has none yet. If the server
 * says otherwise than `pinSet` (a screen setting up before it joined), the form
 * switches to match.
 */
export function HostUnlock({
  connection,
  pinSet: knownPinSet,
  pinRequired = true,
  dark = false,
}: HostUnlockProps) {
  const [pin, setPin] = useState("");
  const [pinSet, setPinSet] = useState(knownPinSet);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const noPin = knownPinSet && !pinRequired;
  const valid = noPin || PinSchema.safeParse(pin).success;
  useEffect(() => setPinSet(knownPinSet), [knownPinSet]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    const reply = await unlockHost(connection, noPin ? null : pin, pinSet);
    setBusy(false);
    if (reply.ok) setPin("");
    const next = afterUnlock(reply, pinSet);
    setPinSet(next.pinSet);
    setError(next.error);
  };

  const text = dark ? "text-white" : "text-gray-900";
  return (
    <form
      data-testid="host-unlock"
      onSubmit={submit}
      className={`space-y-3 ${text}`}
    >
      <UnlockHeading
        mode={noPin ? "no-pin" : pinSet ? "enter" : "choose"}
        dark={dark}
      />
      {!noPin && <PinField pin={pin} onChange={setPin} />}
      {error && (
        <p
          data-testid="pin-error"
          role="alert"
          className="text-sm text-red-500"
        >
          {error}
        </p>
      )}
      <button
        type="submit"
        data-testid="unlock-button"
        disabled={!valid || busy}
        className="w-full rounded-lg bg-purple-600 py-3 font-semibold text-white disabled:opacity-50 focus:ring-2 focus:ring-purple-400"
      >
        {pinSet ? "Unlock host controls" : "Set PIN and unlock"}
      </button>
    </form>
  );
}

const HEADINGS = {
  "no-pin": {
    title: "Host controls",
    note: "The host turned the PIN off, so no PIN is needed.",
  },
  enter: { title: "Enter the host PIN", note: null },
  choose: {
    title: "Choose a host PIN",
    note: "4–8 digits. Anyone with it can run the party, so keep it to yourself.",
  },
} as const;

function UnlockHeading({
  mode,
  dark,
}: {
  mode: keyof typeof HEADINGS;
  dark: boolean;
}) {
  const { title, note } = HEADINGS[mode];
  return (
    <>
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <LockClosedIcon className="w-5 h-5" aria-hidden />
        {title}
      </h2>
      {note && (
        <p className={dark ? "text-gray-400" : "text-gray-600"}>{note}</p>
      )}
    </>
  );
}

function PinField({
  pin,
  onChange,
}: {
  pin: string;
  onChange(pin: string): void;
}) {
  return (
    <input
      data-testid="pin-input"
      type="password"
      inputMode="numeric"
      autoComplete="off"
      aria-label="Host PIN"
      value={pin}
      onChange={e => onChange(e.target.value.replace(/\D/g, "").slice(0, 8))}
      className="w-full px-4 py-3 rounded-lg border border-gray-300 text-lg tracking-widest text-gray-900"
    />
  );
}
