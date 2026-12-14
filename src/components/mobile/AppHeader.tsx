"use client";

import {
  getConnectionStatusColor,
  getConnectionStatusText,
} from "@/app/pageHelpers";

interface AppHeaderProps {
  isConnected: boolean;
  userName: string;
  error: string | null;
  /** The host screen for this room; it asks for the PIN unless this phone is host. */
  hostHref?: string;
  /** Shows an "Edit profile" button next to the host link. */
  onEditProfile?: () => void;
  /** This phone has host rights: the host link opens the controls unlocked. */
  isHost?: boolean;
}

export function AppHeader({
  isConnected,
  userName,
  error,
  hostHref,
  onEditProfile,
  isHost = false,
}: AppHeaderProps) {
  return (
    <>
      <div className="bg-white shadow-sm border-b">
        <div className="px-4 py-3">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-semibold text-gray-900">
              Karaoke Party
            </h1>
            <div className="flex items-center gap-1">
              {onEditProfile && (
                <button
                  type="button"
                  data-testid="edit-profile-button"
                  onClick={onEditProfile}
                  className="rounded-lg px-3 py-1 text-sm font-medium text-purple-700 hover:bg-purple-50 focus:ring-2 focus:ring-purple-500"
                >
                  Edit profile
                </button>
              )}
              {hostHref && (
                <a
                  href={hostHref}
                  data-testid="host-link"
                  className="rounded-lg px-3 py-1 text-sm font-medium text-purple-700 hover:bg-purple-50 focus:ring-2 focus:ring-purple-500"
                >
                  {isHost ? "Host controls" : "Host"}
                </a>
              )}
            </div>
          </div>
          <div className="flex items-center mt-1">
            <div
              className={`w-2 h-2 rounded-full mr-2 ${getConnectionStatusColor(isConnected, error)}`}
            />
            <span
              data-testid="connection-status"
              className="text-sm text-gray-600"
            >
              {getConnectionStatusText(isConnected, userName, error)}
            </span>
            {isHost && (
              <span
                data-testid="you-are-host"
                className="ml-2 rounded-full bg-purple-100 px-2 text-xs font-medium text-purple-800"
              >
                You&rsquo;re the host
              </span>
            )}
          </div>
        </div>
      </div>
      {error && (
        <div className="bg-red-50 border-l-4 border-red-400 p-4 mx-4 mt-4">
          <p data-testid="error-message" className="text-sm text-red-700">
            {error}
          </p>
        </div>
      )}
    </>
  );
}
