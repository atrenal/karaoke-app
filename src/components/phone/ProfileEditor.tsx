"use client";

import { useState, type FormEvent } from "react";
import { AVATARS, CLIENT_EVENTS, type PublicGuest } from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";

type ProfileEditorProps = {
  connection: PartyConnection;
  me: Pick<PublicGuest, "name" | "avatarEmoji">;
  onClose(): void;
};

/** Change my name and icon. The server renames my queued songs too. */
export function ProfileEditor({ connection, me, onClose }: ProfileEditorProps) {
  const [name, setName] = useState(me.name);
  const [avatar, setAvatar] = useState<string>(me.avatarEmoji);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const reply = await connection.act(CLIENT_EVENTS.updateProfile, {
      name: name.trim(),
      avatarEmoji: avatar,
    });
    setBusy(false);
    if (reply.ok) onClose();
    else setError(reply.message);
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center">
      <form
        data-testid="profile-editor"
        aria-label="Edit profile"
        onSubmit={save}
        className="w-full max-w-md space-y-5 rounded-t-2xl bg-white p-6 sm:rounded-2xl"
      >
        <h2 className="text-lg font-semibold text-gray-900">Your profile</h2>
        <label className="block text-sm font-medium text-gray-700">
          Your name
          <input
            data-testid="profile-name-input"
            value={name}
            onChange={e => setName(e.target.value)}
            className="mt-2 w-full rounded-lg border border-gray-300 px-4 py-3 text-lg text-gray-900 focus:ring-2 focus:ring-purple-500"
            maxLength={40}
            autoComplete="nickname"
            required
          />
        </label>
        <fieldset>
          <legend className="text-sm font-medium text-gray-700">
            Your icon
          </legend>
          <div className="mt-2 grid grid-cols-6 gap-2">
            {AVATARS.map(emoji => (
              <button
                key={emoji}
                type="button"
                data-testid="avatar-option"
                aria-label={`Icon ${emoji}`}
                aria-pressed={avatar === emoji}
                onClick={() => setAvatar(emoji)}
                className="rounded-xl py-2 text-2xl aria-pressed:bg-purple-100 aria-pressed:ring-2 aria-pressed:ring-purple-500 focus:ring-2 focus:ring-purple-400"
              >
                {emoji}
              </button>
            ))}
          </div>
        </fieldset>
        {error && (
          <p
            role="alert"
            data-testid="profile-error"
            className="text-sm text-red-700"
          >
            {error}
          </p>
        )}
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-lg border border-gray-300 py-3 font-semibold text-gray-700 focus:ring-2 focus:ring-purple-500"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-testid="profile-save-button"
            disabled={busy || name.trim().length === 0}
            className="flex-1 rounded-lg bg-purple-600 py-3 font-semibold text-white disabled:opacity-50 focus:ring-2 focus:ring-purple-500"
          >
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
