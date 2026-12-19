// How PartyConnection reads replies: what counts as an ack, the stand-in for no
// answer, and which join failures send a phone back to the join form.
import { ERROR_CODES, fail } from "@karaoke/shared";
import type { PartyStore } from "./storage";
import type { PartyEnv, PartyState } from "./types";

export const NO_ANSWER = fail(
  ERROR_CODES.INTERNAL,
  "The party server didn't answer. Check your connection and try again"
);

export /** Join failures that send a phone back to the join form, and what to forget. */
const SETUP_FAILURES: Partial<Record<string, "roomCode" | "guestToken">> = {
  [ERROR_CODES.BAD_ROOM_CODE]: "roomCode",
  [ERROR_CODES.UNKNOWN_GUEST]: "guestToken",
  [ERROR_CODES.INVALID_NAME]: undefined,
  [ERROR_CODES.INVALID_PAYLOAD]: undefined,
};

/**
 * After a join failure that sends a screen back to its setup form, forgets what
 * the failure says is wrong. False for failures that don't need setup.
 */
export function forgetAfterJoinFailure(
  store: PartyStore,
  code: string,
  sentRoomCode: boolean
): boolean {
  if (!(code in SETUP_FAILURES)) return false;
  const forget = SETUP_FAILURES[code];
  if (forget) store[forget].clear();
  // A TV or admin screen refused without a code: its host token has lapsed.
  if (code === ERROR_CODES.BAD_ROOM_CODE && !sentRoomCode) {
    store.hostToken.clear();
  }
  return true;
}

export function isAck(reply: unknown): boolean {
  return (
    typeof reply === "object" &&
    reply !== null &&
    typeof (reply as { ok?: unknown }).ok === "boolean"
  );
}

/**
 * On a contract mismatch: reloads once per server contract version and returns
 * true. False when this page already reloaded for that version: it needs an update.
 */
export async function reloadOnce(
  store: PartyStore,
  env: Pick<PartyEnv, "serverContract" | "reload">
): Promise<boolean> {
  const server = String((await env.serverContract()) ?? "unknown");
  if (store.reloadedFor.get() === server) return false;
  store.reloadedFor.set(server);
  env.reload();
  return true;
}

/** The state after a refused join: setup form, "update needed", or keep trying. */
export async function afterJoinFailure(
  store: PartyStore,
  env: Pick<PartyEnv, "serverContract" | "reload">,
  reply: { code: string; message: string },
  sentRoomCode: boolean
): Promise<Partial<PartyState> | null> {
  const { code, message } = reply;
  if (code === ERROR_CODES.CONTRACT_MISMATCH) {
    return (await reloadOnce(store, env)) ? null : { status: "outdated" };
  }
  return forgetAfterJoinFailure(store, code, sentRoomCode)
    ? { status: "needs-setup", setupError: message }
    : { status: "connecting", notice: message };
}
