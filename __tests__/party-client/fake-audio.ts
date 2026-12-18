// A stand-in for the Web Audio API: every node, param and method exists and records
// nothing but what the tests read (which create* calls were made, and when).
import { vi } from "vitest";

type Anything = ((...args: unknown[]) => Anything) & Record<string, unknown>;

function anything(): Anything {
  const fields: Record<string | symbol, unknown> = { value: 0 };
  const target = function () {} as unknown as Anything;
  const proxy: Anything = new Proxy(target, {
    get(_, key) {
      if (key === "then") return undefined;
      if (key === "getChannelData") return () => new Float32Array(64);
      if (!(key in fields)) fields[key] = anything();
      return fields[key];
    },
    set(_, key, value) {
      fields[key] = value;
      return true;
    },
    apply: () => proxy,
  });
  return proxy;
}

export type FakeMusicAudio = AudioContext & {
  now: number;
  created: Record<string, number>;
};

/** A running context whose clock the test moves by hand. */
export function fakeMusicAudio(state: AudioContextState = "running") {
  const created: Record<string, number> = {};
  const ac = {
    now: 0,
    state,
    sampleRate: 1000,
    destination: anything(),
    created,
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
          return anything();
        };
      }
      return Reflect.get(target, key, target);
    },
  }) as unknown as FakeMusicAudio;
}
