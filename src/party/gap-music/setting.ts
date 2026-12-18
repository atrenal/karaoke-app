// Whether this TV plays music between songs: on unless the host turned it off here.
// Kept in the TV browser's storage, since it's about this TV's speakers.
import { useCallback, useSyncExternalStore } from "react";

export const GAP_MUSIC_KEY = "karaoke.gapMusic";
const CHANGED = "karaoke-gap-music-changed";

function read(): boolean {
  try {
    return window.localStorage.getItem(GAP_MUSIC_KEY) !== "off";
  } catch {
    return true;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useGapMusicSetting(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(subscribe, read, () => true);
  const set = useCallback((value: boolean) => {
    try {
      window.localStorage.setItem(GAP_MUSIC_KEY, value ? "on" : "off");
    } catch {
      // Private mode: the switch just doesn't stick.
    }
    window.dispatchEvent(new Event(CHANGED));
  }, []);
  return [on, set];
}
