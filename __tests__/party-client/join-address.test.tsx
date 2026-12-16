import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LobbyScreen } from "@/components/tv/PhaseScreens";
import {
  fetchJoinAddress,
  forgetJoinAddress,
  joinUrl,
} from "@/party/joinAddress";
import { snapshot } from "./fixtures";

function answer(body: unknown, ok = true) {
  return vi.fn(() =>
    Promise.resolve({ ok, json: () => Promise.resolve(body) } as Response)
  );
}

beforeEach(() => forgetJoinAddress());
afterEach(() => forgetJoinAddress());

describe("join address", () => {
  it("builds the link from the server's address or the page's own", () => {
    expect(joinUrl("KRAZ", "http://192.168.1.50:3967")).toBe(
      "http://192.168.1.50:3967/?room=KRAZ"
    );
    expect(joinUrl("KRAZ", null)).toBe(`${window.location.origin}/?room=KRAZ`);
  });

  it("asks the server once and falls back on any failure", async () => {
    const ok = answer({
      baseUrl: "http://10.0.0.4:3000",
      pageReachable: false,
    });
    expect(await fetchJoinAddress(ok)).toEqual({
      baseUrl: "http://10.0.0.4:3000",
      pageReachable: false,
    });
    await fetchJoinAddress(ok);
    expect(ok).toHaveBeenCalledTimes(1);
    const fallback = { baseUrl: null, pageReachable: true };
    forgetJoinAddress();
    expect(await fetchJoinAddress(answer({}, false))).toEqual(fallback);
    forgetJoinAddress();
    expect(await fetchJoinAddress(answer({ nope: 1 }))).toEqual(fallback);
  });

  it("puts the Wi-Fi address in the TV's QR code", async () => {
    vi.stubGlobal(
      "fetch",
      answer({ baseUrl: "http://192.168.1.50:3967", pageReachable: false })
    );
    render(<LobbyScreen snapshot={snapshot()} />);
    await waitFor(() =>
      expect(screen.getByAltText(/QR Code for/)).toHaveAttribute(
        "alt",
        "QR Code for http://192.168.1.50:3967/?room=KRAZ"
      )
    );
    expect(screen.queryByTestId("join-address-warning")).toBeNull();
  });

  it("says how to fix an address phones can't open", async () => {
    vi.stubGlobal("fetch", answer({ baseUrl: null, pageReachable: false }));
    render(<LobbyScreen snapshot={snapshot()} />);
    expect(await screen.findByTestId("join-address-warning")).toHaveTextContent(
      `Phones can't open ${window.location.host}`
    );
    expect(screen.getByTestId("join-address-warning")).toHaveTextContent(
      "PUBLIC_URL"
    );
  });
});
