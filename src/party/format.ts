// Small display helpers shared by the phone, TV and admin screens.

/** 75 → "1:15". Negative and fractional seconds are clamped and floored. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

/** "in about 4 min", "up next", or "paused" when the server has no estimate. */
export function formatEta(etaAt: number | null, serverNow: number): string {
  if (etaAt === null) return "waiting for the host";
  const minutes = Math.round((etaAt - serverNow) / 60_000);
  if (minutes <= 0) return "any moment now";
  return `in about ${minutes} min`;
}

/** Seconds left until a server timestamp, never negative. */
export function secondsUntil(at: number | null, serverNow: number): number {
  return at === null ? 0 : Math.max(0, Math.ceil((at - serverNow) / 1000));
}
