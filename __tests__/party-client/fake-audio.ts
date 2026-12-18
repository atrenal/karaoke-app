// A stand-in for the Web Audio API: every node, param and method exists and records
// nothing but what the tests read (which create* calls were made, and when).
import { vi } from "vitest";

type Anything = ((...args: unknown[]) => Anything) & Record<string, unknown>;

/** Every call made on any node or param: its method name and arguments. */
export type CallLog = [name: string, args: unknown[]][];

function anything(log: CallLog = [], name = ""): Anything {
  const fields: Record<string | symbol, unknown> = { value: 0 };
  const target = function () {} as unknown as Anything;
  const proxy: Anything = new Proxy(target, {
    get(_, key) {
      if (key === "then") return undefined;
      if (key === "getChannelData") return () => new Float32Array(64);
      if (!(key in fields)) fields[key] = anything(log, String(key));
      return fields[key];
    },
    set(_, key, value) {
      fields[key] = value;
      return true;
    },
    apply: (_, __, args) => {
      log.push([name, args]);
      return proxy;
    },
  });
  return proxy;
}

export type FakeMusicAudio = AudioContext & {
  now: number;
  created: Record<string, number>;
  calls: CallLog;
};

/** A running context whose clock the test moves by hand. */
export function fakeMusicAudio(state: AudioContextState = "running") {
  const created: Record<string, number> = {};
  const calls: CallLog = [];
  const ac = {
    now: 0,
    state,
    sampleRate: 1000,
    destination: anything(calls),
    created,
    calls,
    onstatechange: null as null | (() => void),
    get currentTime() {
      return this.now;
    },
    resume: vi.fn(function (this: { state: string }) {
      this.state = "running";
      return Promise.resolve();
    }),
    close: vi.fn(() => Promise.resolve()),
  } as Record<string, unknown>;
  return new Proxy(ac, {
    get(target, key) {
      if (
        typeof key === "string" &&
        key.startsWith("create") &&
        !(key in target)
      ) {
        return () => {
          created[key] = (created[key] ?? 0) + 1;
          return anything(calls);
        };
      }
      return Reflect.get(target, key, target);
    },
  }) as unknown as FakeMusicAudio;
}
