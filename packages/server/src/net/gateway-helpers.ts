// Pure pieces of the gateway: reading Socket.IO arguments, the contract check,
// validation messages, turning handler throws into INTERNAL replies, and the boot
// snapshot version.
import {
  CLIENT_EVENTS,
  CONTRACT_VERSION,
  ERROR_CODES,
  fail,
  type Ack,
  type ClientEvent,
} from "@karaoke/shared";
import { META_KEYS } from "../room/types.ts";
import type { Db } from "../store/db.ts";

export type Reply = Ack<unknown> | null;

export const CONTRACT_MISMATCH = fail(
  ERROR_CODES.CONTRACT_MISMATCH,
  "This page is out of date. Reload to update it"
);

/**
 * Checked before the schema, so a client built for another contract version is told
 * to reload instead of getting a validation error it can't act on.
 */
export function contractMismatch(event: ClientEvent, raw: unknown): boolean {
  if (event !== CLIENT_EVENTS.join) return false;
  const version = (raw as { contractVersion?: unknown } | null)
    ?.contractVersion;
  return version !== CONTRACT_VERSION;
}

export function validationMessage(
  event: string,
  error: { issues: { path: PropertyKey[]; message: string }[] }
) {
  const issue = error.issues[0];
  const where = issue?.path.length
    ? ` (${issue.path.map(String).join(".")})`
    : "";
  return `Invalid ${event} request${where}: ${issue?.message ?? "bad payload"}`;
}

/** Splits Socket.IO's (payload?, ack?) arguments. */
export function splitArgs(args: unknown[]) {
  const last = args[args.length - 1];
  const ack =
    typeof last === "function" ? (last as (r: unknown) => void) : null;
  const payload = ack && args.length === 1 ? undefined : args[0];
  return { ack, payload };
}

/** Handlers that return a promise (they await scrypt). */
export const ASYNC_EVENTS: readonly ClientEvent[] = [
  CLIENT_EVENTS.hostUnlock,
  CLIENT_EVENTS.setPin,
];

const INTERNAL = () =>
  fail(ERROR_CODES.INTERNAL, "Something went wrong on the server");

/** runSafely for the async handlers. */
export async function runSafelyAsync(
  fn: () => Reply | Promise<Ack<unknown>>
): Promise<Ack<unknown>> {
  try {
    return (await fn()) ?? INTERNAL();
  } catch (error) {
    console.error("[party] handler failed:", error);
    return INTERNAL();
  }
}

/** A bug in a handler becomes an INTERNAL reply instead of a dead socket. */
export function runSafely(fn: () => Reply): Reply {
  try {
    return fn();
  } catch (error) {
    console.error("[party] handler failed:", error);
    return INTERNAL();
  }
}

/** Starts above both the last stored version and the clock, so it never goes back. */
export function bootVersion(db: Db, now: number): number {
  const row = db
    .prepare("SELECT value FROM meta WHERE key = ?")
    .get(META_KEYS.snapshotVersion) as { value: string } | undefined;
  const stored = Number(row?.value ?? 0);
  return Math.max(Number.isFinite(stored) ? stored + 1 : 0, now);
}
