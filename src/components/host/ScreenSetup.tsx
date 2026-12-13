"use client";

import { useState, type FormEvent } from "react";
import { RoomCodeSchema } from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";
import { HostUnlock } from "./HostUnlock";

type ScreenSetupProps = {
  connection: PartyConnection;
  screen: "tv" | "admin";
  error: string | null;
  busy: boolean;
};

const WHERE = {
  tv: "the TV",
  admin: "host controls",
} as const;

/**
 * A TV or admin screen opened without its room code: type the code (it's printed
 * in the server log and on any joined phone's link), or unlock with the host PIN.
 */
export function ScreenSetup({
  connection,
  screen,
  error,
  busy,
}: ScreenSetupProps) {
  const dark = screen === "tv";
  const [code, setCode] = useState("");
  const parsed = RoomCodeSchema.safeParse(code);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (parsed.success && !busy) connection.enterRoomCode(parsed.data);
  };

  const panel = dark ? "bg-gray-900 text-white" : "bg-white text-gray-900";
  const muted = dark ? "text-gray-400" : "text-gray-600";
  return (
    <main
      data-testid="screen-setup"
      className={`min-h-screen flex items-center justify-center p-6 ${dark ? "bg-black" : "bg-gray-50"}`}
    >
      <div className={`w-full max-w-md space-y-8 rounded-2xl p-8 ${panel}`}>
        <form onSubmit={submit} className="space-y-3">
          <h1 className="text-2xl font-bold">Open {WHERE[screen]}</h1>
          <p className={muted}>
            Enter the party&apos;s room code. The server prints it when it
            starts, with a link like <code>/{screen}?room=ABCD</code>.
          </p>
          <input
            data-testid="room-code-input"
            aria-label="Room code"
            value={code}
            onChange={e => setCode(e.target.value.toUpperCase())}
            placeholder="ABCD"
            maxLength={4}
            autoCapitalize="characters"
            autoComplete="off"
            className="w-full rounded-lg border border-gray-300 px-4 py-3 text-lg uppercase tracking-widest text-gray-900"
          />
          {error && (
            <p
              data-testid="setup-error"
              role="alert"
              className="text-sm text-red-500"
            >
              {error}
            </p>
          )}
          <button
            type="submit"
            data-testid="room-code-button"
            disabled={!parsed.success || busy}
            className="w-full rounded-lg bg-purple-600 py-3 font-semibold text-white disabled:opacity-50 focus:ring-2 focus:ring-purple-400"
          >
            {busy ? "Joining…" : "Join"}
          </button>
        </form>
        <div className={`border-t pt-6 ${dark ? "border-gray-700" : ""}`}>
          <p className={`mb-3 text-sm ${muted}`}>Or, if you run the party:</p>
          <HostUnlock connection={connection} pinSet dark={dark} />
        </div>
      </div>
    </main>
  );
}
