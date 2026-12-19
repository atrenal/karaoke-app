// Stands in for @/party/PartyProvider in screen tests: the test sets the state and
// a fake connection whose replies it controls.
import { useSyncExternalStore, type ReactNode } from "react";
import { vi } from "vitest";
import type { Ack, RoomSnapshot } from "@karaoke/shared";
import {
  CheerTicks,
  IdentifyEvents,
  ShoutOutEvents,
  SoundEvents,
} from "@/party/cheer-ticks";
import type { PartyConnection, PartyState } from "@/party/connection";
import { NOW } from "./fixtures";

type Reply = Ack<unknown>;

export function fakeConnection() {
  const replies: Record<string, Reply> = {};
  const reply = (event: string): Promise<Reply> =>
    Promise.resolve(replies[event] ?? { ok: true, data: null });
  return {
    replies,
    act: vi.fn((event: string, _payload?: object) => reply(event)),
    call: vi.fn((event: string, _payload?: unknown) => reply(event)),
    register: vi.fn(),
    cheer: vi.fn(),
    ticks: new CheerTicks(),
    playSound: vi.fn(),
    sounds: new SoundEvents(),
    shoutOut: vi.fn(),
    shoutOuts: new ShoutOutEvents(),
    identify: new IdentifyEvents(),
    enterRoomCode: vi.fn(),
    becomeHost: vi.fn(async () => {}),
    storedRoomCode: vi.fn((): string | null => null),
    serverNow: vi.fn(() => NOW),
    dismissNotice: vi.fn(),
    startOver: vi.fn(),
    rejoin: vi.fn(),
  };
}
export type FakeConnection = ReturnType<typeof fakeConnection>;

let current: { connection: FakeConnection | null; state: PartyState } = {
  connection: null,
  state: {
    status: "connecting",
    connected: false,
    snapshot: null,
    offsetMs: 0,
    notice: null,
    setupError: null,
  },
};
const listeners = new Set<() => void>();

export function setParty(
  state: Partial<PartyState> & { snapshot?: RoomSnapshot | null },
  connection: FakeConnection | null = current.connection
): void {
  current = {
    connection,
    state: { ...current.state, connected: true, ...state },
  };
  for (const l of listeners) l();
}

export function resetParty(): void {
  current = {
    connection: null,
    state: {
      status: "connecting",
      connected: false,
      snapshot: null,
      offsetMs: 0,
      notice: null,
      setupError: null,
    },
  };
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useParty() {
  const value = useSyncExternalStore(subscribe, () => current);
  return {
    connection: value.connection as unknown as PartyConnection | null,
    state: value.state,
  };
}

export function useServerNow(): number {
  return NOW;
}

export function PartyProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
