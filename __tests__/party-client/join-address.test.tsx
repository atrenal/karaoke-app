import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LobbyScreen } from "@/components/tv/PhaseScreens";
import {
  currentJoinAddress,
  forgetJoinAddress,
  joinUrl,
  refreshJoinAddress,
} from "@/party/joinAddress";
import { snapshot } from "./fixtures";

function answer(body: unknown, ok = true) {
  return vi.fn(() =>
    Promise.resolve({ ok, json: () => Promise.resolve(body) } as Response)
  );
}

const LAN = { baseUrl: "http://192.168.1.50:3967", pageReachable: false };
const STUCK = { baseUrl: null, pageReachable: false };

beforeEach(() => forgetJoinAddress());
afterEach(() => {
  forgetJoinAddress();
  vi.useRealTimers();
});

describe("join address", () => {
  it("builds the link from the server's address or the page's own", () => {
    expect(joinUrl("KRAZ", "http://192.168.1.50:3967")).toBe(
      "http://192.168.1.50:3967/?room=KRAZ"
    );
    expect(joinUrl("KRAZ", null)).toBe(`${window.location.origin}/?room=KRAZ`);
  });

  it("shares one lookup at a time, and asks again when told to", async () => {
    const ok = answer(LAN);
    await Promise.all([refreshJoinAddress(ok), refreshJoinAddress(ok)]);
    expect(ok).toHaveBeenCalledTimes(1);
    expect(currentJoinAddress()).toEqual(LAN);
    await refreshJoinAddress(answer(STUCK));
    expect(currentJoinAddress()).toEqual(STUCK);
  });

  it("retries a failed lookup with backoff, keeping the last answer", async () => {
    vi.useFakeTimers();
    await refreshJoinAddress(answer(LAN));
    const flaky = vi
      .fn()
      .mockRejectedValueOnce(new Error("restarting"))
      .mockResolvedValueOnce({ ok: false, json: () => Promise.resolve({}) })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({}) })
      .mockResolvedValue({ ok: true, json: () => Promise.resolve(STUCK) });
    await refreshJoinAddress(flaky);
    expect(currentJoinAddress()).toEqual(LAN);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(flaky).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(flaky).toHaveBeenCalledTimes(3);
    expect(currentJoinAddress()).toEqual(LAN);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(flaky).toHaveBeenCalledTimes(4);
    expect(currentJoinAddress()).toEqual(STUCK);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(flaky).toHaveBeenCalledTimes(4);
  });

  it("puts the Wi-Fi address in the TV's QR code", async () => {
    render(<LobbyScreen snapshot={snapshot()} />);
    await act(() => refreshJoinAddress(answer(LAN)));
    expect(await screen.findByAltText(/QR Code for/)).toHaveAttribute(
      "alt",
      "QR Code for http://192.168.1.50:3967/?room=KRAZ"
    );
    expect(screen.queryByTestId("join-address-warning")).toBeNull();
  });

  it("says how to fix an address phones can't open", async () => {
    render(<LobbyScreen snapshot={snapshot()} />);
    await act(() => refreshJoinAddress(answer(STUCK)));
    expect(screen.getByTestId("join-address-warning")).toHaveTextContent(
      `Phones can't open ${window.location.host}`
    );
    expect(screen.getByTestId("join-address-warning")).toHaveTextContent(
      "PUBLIC_URL"
    );
  });
});
