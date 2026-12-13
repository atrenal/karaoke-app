"use client";

import { useState, type FormEvent } from "react";
import { UserIcon } from "@heroicons/react/24/outline";

type JoinFormProps = {
  roomCode: string | null;
  error: string | null;
  busy: boolean;
  onJoin(name: string, roomCode: string): void;
};

/** First visit on a phone: a name, and the room code shown on the TV. */
export function JoinForm({ roomCode, error, busy, onJoin }: JoinFormProps) {
  const [name, setName] = useState("");
  const [code, setCode] = useState(roomCode ?? "");
  const ready = name.trim().length > 0 && code.trim().length === 4 && !busy;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) onJoin(name.trim(), code.trim().toUpperCase());
  };

  return (
    <main className="min-h-screen bg-gradient-to-br from-purple-600 to-blue-600 flex items-center justify-center p-4">
      <div
        data-testid="user-setup"
        className="max-w-md w-full bg-white rounded-2xl shadow-xl p-8"
      >
        <div className="text-center mb-8">
          <div className="mx-auto w-16 h-16 bg-purple-100 rounded-full flex items-center justify-center mb-4">
            <UserIcon className="w-8 h-8 text-purple-600" aria-hidden />
          </div>
          <h1 className="text-2xl font-bold text-gray-900 mb-2">
            Welcome to Karaoke!
          </h1>
          <p className="text-gray-600">Enter your name to join the party</p>
        </div>
        <form onSubmit={submit} className="space-y-6">
          <label className="block text-sm font-medium text-gray-700">
            Your name
            <input
              data-testid="username-input"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Enter your name"
              className="mt-2 w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 text-lg text-gray-900 placeholder-gray-500"
              maxLength={40}
              autoComplete="nickname"
              required
              autoFocus
            />
          </label>
          <label className="block text-sm font-medium text-gray-700">
            Room code (on the TV)
            <input
              data-testid="room-code-input"
              value={code}
              onChange={e => setCode(e.target.value.toUpperCase())}
              placeholder="ABCD"
              className="mt-2 w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 text-lg tracking-widest uppercase text-gray-900 placeholder-gray-400"
              maxLength={4}
              autoCapitalize="characters"
              autoComplete="off"
              required
            />
          </label>
          {error && (
            <p
              data-testid="setup-error"
              role="alert"
              className="text-sm text-red-700"
            >
              {error}
            </p>
          )}
          <button
            type="submit"
            data-testid="join-session-button"
            disabled={!ready}
            className="w-full bg-purple-600 text-white py-3 px-4 rounded-lg font-semibold text-lg hover:bg-purple-700 focus:ring-2 focus:ring-purple-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {busy ? "Joining..." : "Join the party"}
          </button>
        </form>
        <p className="mt-6 text-center text-xs text-gray-500">
          Your name will be visible to other guests
        </p>
      </div>
    </main>
  );
}
