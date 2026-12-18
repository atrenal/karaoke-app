// Whether the TV may start with sound without a click.
import { afterEach, describe, expect, it, vi } from "vitest";
import { soundAutoplayAllowed } from "@/party/sound";

type Nav = { getAutoplayPolicy?: unknown };

afterEach(() => {
  delete (navigator as Nav).getAutoplayPolicy;
  vi.unstubAllGlobals();
  vi.stubGlobal("fetch", vi.fn());
});

function fakeAudioContext(state: string, resumes: boolean) {
  const close = vi.fn(() => Promise.resolve());
  class FakeContext {
    state = state;
    resume() {
      if (resumes) this.state = "running";
      return resumes ? Promise.resolve() : new Promise<void>(() => {});
    }
    close = close;
  }
  vi.stubGlobal("AudioContext", FakeContext);
  return close;
}

describe("soundAutoplayAllowed", () => {
  it("asks the browser where it can tell", async () => {
    (navigator as Nav).getAutoplayPolicy = () => "allowed";
    expect(await soundAutoplayAllowed()).toBe(true);
    (navigator as Nav).getAutoplayPolicy = () => "allowed-muted";
    expect(await soundAutoplayAllowed()).toBe(false);
  });

  it("checks whether a silent audio context may run", async () => {
    const close = fakeAudioContext("running", true);
    expect(await soundAutoplayAllowed()).toBe(true);
    expect(close).toHaveBeenCalled();
    fakeAudioContext("suspended", true);
    expect(await soundAutoplayAllowed()).toBe(true);
  });

  it("calls it blocked when the context stays suspended, or there is none", async () => {
    vi.useFakeTimers();
    try {
      fakeAudioContext("suspended", false);
      const answer = soundAutoplayAllowed();
      await vi.advanceTimersByTimeAsync(400);
      expect(await answer).toBe(false);
    } finally {
      vi.useRealTimers();
    }
    vi.stubGlobal("AudioContext", undefined);
    expect(await soundAutoplayAllowed()).toBe(false);
  });
});
