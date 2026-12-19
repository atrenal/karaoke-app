// What PartyConnection needs from its surroundings, and the state it exposes.
import type { RoomSnapshot } from "@karaoke/shared";

/** The parts of a Socket.IO client socket this uses. */
export type PartySocket = {
  connected: boolean;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  off(event: string, listener: (...args: unknown[]) => void): unknown;
  /** Fire-and-forget (cheer batches). */
  emit(event: string, payload: unknown): unknown;
  timeout(ms: number): {
    emit(
      event: string,
      payload: unknown,
      callback: (error: Error | null, reply: unknown) => void
    ): unknown;
  };
};

export type PartyEnv = {
  now(): number;
  every(ms: number, fn: () => void): () => void;
  /** Returns the server's contract version from /api/config, if it can. */
  serverContract(): Promise<number | null>;
  reload(): void;
};

export type PartyStatus =
  | "connecting"
  | "needs-setup"
  | "joining"
  | "joined"
  | "outdated"
  /** The host ended the party; the phone forgot its guest. */
  | "ended"
  /** The host removed this TV or guest (a phone forgot its guest). */
  | "removed";

export type PartyState = {
  status: PartyStatus;
  connected: boolean;
  snapshot: RoomSnapshot | null;
  /** serverTime − clientTime, in ms. */
  offsetMs: number;
  /** Background failures worth showing (not replies to the user's own taps). */
  notice: string | null;
  /** Why the phone is back on the join form. */
  setupError: string | null;
};

export const INITIAL_PARTY_STATE: PartyState = {
  status: "connecting",
  connected: false,
  snapshot: null,
  offsetMs: 0,
  notice: null,
  setupError: null,
};
