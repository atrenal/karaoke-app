"use client";

import { useState, type FormEvent } from "react";
import { LockClosedIcon } from "@heroicons/react/24/outline";
import { PinSchema } from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";
import { unlockHost } from "@/party/host";

type HostUnlockProps = {
  connection: PartyConnection;
  pinSet: boolean;
  dark?: boolean;
};

/** Enter the host PIN, or choose one when the party has none yet. */
export function HostUnlock({
  connection,
  pinSet,
  dark = false,
}: HostUnlockProps) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const valid = PinSchema.safeParse(pin).success;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    const reply = await unlockHost(connection, pin, pinSet);
    setBusy(false);
    if (reply.ok) setPin("");
    setError(reply.ok ? null : reply.message);
  };

  const text = dark ? "text-white" : "text-gray-900";
  return (
    <form
      data-testid="host-unlock"
      onSubmit={submit}
      className={`space-y-3 ${text}`}
    >
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <LockClosedIcon className="w-5 h-5" aria-hidden />
        {pinSet ? "Enter the host PIN" : "Choose a host PIN"}
      </h2>
      {!pinSet && (
        <p className={dark ? "text-gray-400" : "text-gray-600"}>
          4–8 digits. Anyone with it can run the party, so keep it to yourself.
        </p>
      )}
      <input
        data-testid="pin-input"
        type="password"
        inputMode="numeric"
        autoComplete="off"
        aria-label="Host PIN"
        value={pin}
        onChange={e => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
        className="w-full px-4 py-3 rounded-lg border border-gray-300 text-lg tracking-widest text-gray-900"
      />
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
