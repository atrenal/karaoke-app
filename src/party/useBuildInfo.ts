"use client";

import { useEffect, useState } from "react";

export type BuildInfo = { version: string; commit: string };

/** The running server's version and commit, from /healthz; null until it answers. */
export function useBuildInfo(): BuildInfo | null {
  const [info, setInfo] = useState<BuildInfo | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/healthz", { cache: "no-store" })
      .then(res => res.json())
      .then(body => {
        if (live && typeof body.version === "string") {
          setInfo({ version: body.version, commit: String(body.commit) });
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return info;
}
