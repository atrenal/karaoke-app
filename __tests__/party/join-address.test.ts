// @vitest-environment node
import type { AddressInfo } from "node:net";
import type { NetworkInterfaceInfo } from "node:os";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JOIN_ADDRESS_PATH, JoinAddressSchema } from "@karaoke/shared";
import { MOCK_CATALOG } from "../../packages/server/src/app.ts";
import { publicUrl } from "../../packages/server/src/config.ts";
import {
  createJoinAddress,
  isLoopback,
  lanAddress,
  publicUrlProblem,
  runningInContainer,
  splitHost,
} from "../../packages/server/src/http/join-address.ts";
import { createHttpServer } from "../../packages/server/src/http/server.ts";

function nic(address: string, internal = false): NetworkInterfaceInfo {
  const family = address.includes(":") ? "IPv6" : "IPv4";
  return {
    address,
    family,
    internal,
    netmask: "255.255.255.0",
    mac: "00:00:00:00:00:00",
    cidr: null,
    ...(family === "IPv6" ? { scopeid: 0 } : {}),
  } as NetworkInterfaceInfo;
}

const LAPTOP = {
  lo: [nic("127.0.0.1", true), nic("::1", true)],
  docker0: [nic("172.17.0.1")],
  wlan0: [nic("fe80::1"), nic("192.168.1.50")],
};
const CONTAINER = {
  lo: [nic("127.0.0.1", true)],
  eth0: [nic("172.17.0.2")],
};

describe("PUBLIC_URL", () => {
  it("keeps an http(s) address without a trailing slash", () => {
    expect(publicUrl(undefined)).toBeNull();
    expect(publicUrl("  ")).toBeNull();
    expect(publicUrl("http://192.168.1.50:3967/")).toBe(
      "http://192.168.1.50:3967"
    );
    expect(publicUrl("192.168.1.50:3967")).toBe("http://192.168.1.50:3967");
    expect(publicUrl("https://party.home/karaoke/")).toBe(
      "https://party.home/karaoke"
    );
  });

  it("warns when it drops credentials, a query or a fragment", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(publicUrl("http://me:pw@192.168.1.50:3967/?x=1#y")).toBe(
      "http://192.168.1.50:3967"
    );
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("dropping"));
    warn.mockRestore();
  });

  it("ignores anything else, with a warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(publicUrl("ftp://party.home")).toBeNull();
    expect(publicUrl("http://")).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

describe("join address", () => {
  it("splits Host headers and spots loopback names", () => {
    expect(splitHost("192.168.1.50:3967")).toEqual({
      name: "192.168.1.50",
      port: "3967",
    });
    expect(splitHost("[::1]:3000")).toEqual({ name: "::1", port: "3000" });
    expect(splitHost("[fe80::1]")).toEqual({ name: "fe80::1", port: null });
    expect(splitHost("fe80::1")).toEqual({ name: "fe80::1", port: null });
    expect(splitHost("Party.Local")).toEqual({
      name: "party.local",
      port: null,
    });
    for (const name of [
      "localhost",
      "tv.localhost",
      "127.0.0.2",
      "::1",
      "0.0.0.0",
    ]) {
      expect(isLoopback(name)).toBe(true);
    }
    for (const name of ["0:0:0:0:0:0:0:1", "::ffff:127.0.0.1"]) {
      expect(isLoopback(name)).toBe(true);
    }
    expect(splitHost("localhost.:3000").name).toBe("localhost");
    expect(isLoopback("192.168.1.50")).toBe(false);
    expect(isLoopback("fe80::1")).toBe(false);
  });

  it("picks the Wi-Fi address over bridges and VPNs", () => {
    expect(lanAddress(LAPTOP)).toBe("192.168.1.50");
    expect(lanAddress({ ...LAPTOP, wlan0: undefined })).toBeNull();
    expect(
      lanAddress({ en0: [nic("100.64.0.9")], en1: [nic("10.0.0.4")] })
    ).toBe("10.0.0.4");
    expect(lanAddress({ en0: [nic("100.64.0.9")] })).toBe("100.64.0.9");
    expect(lanAddress({ eth0: [nic("169.254.10.2")] })).toBeNull();
    expect(
      lanAddress({
        "vEthernet (WSL)": [nic("172.20.0.1")],
        VMnet1: [nic("192.168.56.1")],
        Tailscale: [nic("100.100.1.2")],
        "Wi-Fi": [nic("192.168.1.50")],
      })
    ).toBe("192.168.1.50");
  });

  it("uses PUBLIC_URL whatever the page's address", () => {
    const join = createJoinAddress({
      publicUrl: "http://192.168.1.50:3967",
      port: 3000,
      interfaces: () => CONTAINER,
      inContainer: true,
    });
    expect(join("localhost:3967")).toEqual({
      baseUrl: "http://192.168.1.50:3967",
      pageReachable: true,
    });
  });

  it("swaps localhost for the Wi-Fi address outside Docker", () => {
    const join = createJoinAddress({
      publicUrl: null,
      port: 3000,
      interfaces: () => LAPTOP,
      inContainer: false,
    });
    expect(join("localhost:3100")).toEqual({
      baseUrl: "http://192.168.1.50:3100",
      pageReachable: false,
    });
    expect(join(null).baseUrl).toBe("http://192.168.1.50:3000");
    expect(join("192.168.1.50:3000")).toEqual({
      baseUrl: null,
      pageReachable: true,
    });
  });

  it("flags localhost and the container's own address under Docker", () => {
    const join = createJoinAddress({
      publicUrl: null,
      port: 3000,
      interfaces: () => CONTAINER,
      inContainer: true,
    });
    const stuck = { baseUrl: null, pageReachable: false };
    expect(join("localhost:3967")).toEqual(stuck);
    expect(join("172.17.0.2:3000")).toEqual(stuck);
    expect(join("192.168.1.50:3967")).toEqual({
      baseUrl: null,
      pageReachable: true,
    });
  });

  it("treats host networking like no container", () => {
    const join = createJoinAddress({
      publicUrl: null,
      port: 3000,
      interfaces: () => LAPTOP,
      inContainer: true,
    });
    expect(join("192.168.1.50:3967")).toEqual({
      baseUrl: null,
      pageReachable: true,
    });
    expect(join("localhost:3967").baseUrl).toBe("http://192.168.1.50:3967");
  });

  it("ignores a PUBLIC_URL phones can't open", () => {
    const join = createJoinAddress({
      publicUrl: "http://localhost:3967",
      port: 3000,
      interfaces: () => CONTAINER,
      inContainer: true,
    });
    expect(join("localhost:3967")).toEqual({
      baseUrl: null,
      pageReachable: false,
    });
    expect(publicUrlProblem("http://localhost:3967", CONTAINER, true)).toMatch(
      /can't open/
    );
    expect(publicUrlProblem("http://172.17.0.2:3000", CONTAINER, true)).toMatch(
      /can't open/
    );
    expect(
      publicUrlProblem("http://172.17.0.2:3000", LAPTOP, false)
    ).toBeNull();
    expect(publicUrlProblem("http://192.168.1.50:3967")).toBeNull();
  });

  it("knows whether it runs in a container", () => {
    expect(typeof runningInContainer()).toBe("boolean");
    expect(runningInContainer({ KUBERNETES_SERVICE_HOST: "10.0.0.1" })).toBe(
      true
    );
  });
});

describe("GET /api/join-address", () => {
  let server: Server | null = null;
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(async () => {
    if (server) await new Promise(r => server!.close(r));
    server = null;
  });

  async function listen(withJoin: boolean) {
    server = createHttpServer({
      local: MOCK_CATALOG.search,
      ...(withJoin
        ? {
            joinAddress: createJoinAddress({
              publicUrl: null,
              port: 3000,
              interfaces: () => LAPTOP,
              inContainer: false,
            }),
          }
        : {}),
    });
    await new Promise<void>(r => server!.listen(0, r));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it("answers for the page's Host, or a forwarded one", async () => {
    const base = await listen(true);
    const res = await fetch(base + JOIN_ADDRESS_PATH);
    expect(res.status).toBe(200);
    const body = JoinAddressSchema.parse(await res.json());
    expect(body.baseUrl).toMatch(/^http:\/\/192\.168\.1\.50:\d+$/);
    const proxied = await fetch(base + JOIN_ADDRESS_PATH, {
      headers: { "x-forwarded-host": "party.home" },
    });
    expect(await proxied.json()).toEqual({
      baseUrl: null,
      pageReachable: true,
    });
  });

  it("falls through without a join address", async () => {
    const base = await listen(false);
    expect((await fetch(base + JOIN_ADDRESS_PATH)).status).toBe(404);
  });
});
