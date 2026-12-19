"use client";

import type { ReactNode } from "react";

const TEXT = {
  connecting: {
    title: "Connecting to the party…",
    body: "Make sure you're on the same Wi-Fi as the TV.",
  },
  outdated: {
    title: "This page needs an update",
    body: "The party server was updated. Close this tab and open the link again.",
  },
  ended: {
    title: "The party's over",
    body: "Thanks for singing! Scan the code on the TV to join the next one.",
  },
  removed: {
    title: "The host removed you from the party",
    body: "Your waiting songs were taken off the queue.",
  },
  "tv-removed": {
    title: "The host disconnected this TV",
    body: "It's no longer showing the party.",
  },
} as const;

/** Full-screen message while a screen can't show the party yet. */
export function StatusScreen({
  kind,
  dark = false,
  children,
}: {
  kind: keyof typeof TEXT;
  dark?: boolean;
  children?: ReactNode;
}) {
  const { title, body } = TEXT[kind];
  return (
    <main
      data-testid={`status-${kind}`}
      className={`min-h-screen flex flex-col items-center justify-center gap-2 p-8 text-center ${dark ? "bg-black text-white" : "bg-gray-50 text-gray-900"}`}
    >
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className={dark ? "text-gray-400" : "text-gray-600"}>{body}</p>
      {children}
    </main>
  );
}
