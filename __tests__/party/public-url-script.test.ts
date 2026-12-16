// @vitest-environment node
// scripts/lib/public-url.sh, run under bash with stand-in `ip` and `hostname`.
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const LIB = resolve("scripts/lib/public-url.sh");
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "public-url-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

type Network = { route?: string; addrs?: string; hostnameI?: string };

/** Runs `script` after sourcing the library, in a folder with stand-in commands. */
function run(script: string, net: Network = {}, env: NodeJS.ProcessEnv = {}) {
  const stub = (name: string, body: string) => {
    const file = join(dir, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  };
  writeFileSync(join(dir, "route.txt"), net.route ?? "");
  writeFileSync(join(dir, "addrs.txt"), net.addrs ?? "");
  stub(
    "ip",
    `case "$*" in *route*) cat "${dir}/route.txt";; *addr*) cat "${dir}/addrs.txt";; esac`
  );
  stub("hostname", `echo "${net.hostnameI ?? ""}"`);
  return execFileSync(
    "bash",
    ["-euo", "pipefail", "-c", `. "${LIB}"\n${script}`],
    {
      cwd: dir,
      encoding: "utf8",
      env: { PATH: `${dir}:/usr/bin:/bin`, ...env },
    }
  ).trim();
}

const WIFI_ROUTE =
  "1.1.1.1 via 192.168.1.1 dev wlan0 src 192.168.1.50 uid 1000\n    cache";
const VPN_ROUTE = "1.1.1.1 dev tun0 table 51820 src 10.8.0.2 uid 1000";
const ADDRS = [
  "3: docker0    inet 172.17.0.1/16 brd 172.17.255.255 scope global docker0",
  "4: tun0    inet 10.8.0.2/24 scope global tun0",
  "5: wlan0    inet 192.168.1.50/24 brd 192.168.1.255 scope global dynamic wlan0",
].join("\n");

describe("lan_address", () => {
  it("takes the default route's source on a real interface", () => {
    expect(run("lan_address", { route: WIFI_ROUTE })).toBe("192.168.1.50");
  });

  it("skips a VPN route for the first real interface", () => {
    expect(run("lan_address", { route: VPN_ROUTE, addrs: ADDRS })).toBe(
      "192.168.1.50"
    );
  });

  it("falls back to hostname -I without Docker bridges or link-local", () => {
    expect(
      run("lan_address", {
        hostnameI: "172.18.0.1 169.254.3.4 10.0.0.7 fe80::1",
      })
    ).toBe("10.0.0.7");
    expect(run("lan_address", { hostnameI: "172.17.0.1" })).toBe("localhost");
  });
});

describe("env_file_value", () => {
  it("reads .env the way Compose does", () => {
    const read = (text: string) => {
      writeFileSync(join(dir, ".env"), text);
      return run("env_file_value .env PUBLIC_URL");
    };
    expect(read("PUBLIC_URL=http://a:1\n")).toBe("http://a:1");
    expect(read("export PUBLIC_URL = http://b:2  # mine\n")).toBe("http://b:2");
    expect(read(`PUBLIC_URL="http://c:3"\n`)).toBe("http://c:3");
    expect(read("PUBLIC_URL=''\n")).toBe("");
    expect(read("# PUBLIC_URL=http://x\nOTHER_PUBLIC_URL=y\n")).toBe("");
    expect(run("env_file_value missing.env PUBLIC_URL")).toBe("");
  });
});

describe("pick_public_url", () => {
  const env = () => readFileSync(join(dir, ".env"), "utf8");

  it("saves the detected address in .env once", () => {
    const out = run('pick_public_url 192.168.1.50 3967; echo "=$PUBLIC_URL"');
    expect(out).toContain("Saved PUBLIC_URL=http://192.168.1.50:3967 in .env");
    expect(out).toMatch(/=http:\/\/192\.168\.1\.50:3967$/);
    expect(env()).toContain("PUBLIC_URL=http://192.168.1.50:3967\n");
    expect(run('pick_public_url 10.0.0.9 3967; echo "=$PUBLIC_URL"')).toBe(
      "=http://192.168.1.50:3967"
    );
    expect(env().match(/^PUBLIC_URL=/gm)).toHaveLength(1);
  });

  it("fills in an empty value, and leaves the shell's alone", () => {
    writeFileSync(join(dir, ".env"), 'PUBLIC_URL=""\n');
    run("pick_public_url 192.168.1.50 3967");
    expect(run("env_file_value .env PUBLIC_URL")).toBe(
      "http://192.168.1.50:3967"
    );
    const shell = run(
      'pick_public_url 10.0.0.9 80; echo "=$PUBLIC_URL"',
      {},
      {
        PUBLIC_URL: "http://mine:1",
      }
    );
    expect(shell).toBe("=http://mine:1");
    expect(run('pick_public_url localhost 80; echo "=${PUBLIC_URL:-}"')).toBe(
      "=http://192.168.1.50:3967"
    );
  });

  it("saves nothing without an address", () => {
    expect(run('pick_public_url localhost 80; echo "=${PUBLIC_URL:-}"')).toBe(
      "="
    );
  });
});

describe("keep_public_url", () => {
  it("keeps the container's value only when nothing else sets one", () => {
    const kept = run('keep_public_url http://old:1; echo "=$PUBLIC_URL"');
    expect(kept).toContain("Keeping PUBLIC_URL=http://old:1 from the running");
    expect(kept).toMatch(/=http:\/\/old:1$/);
    expect(run('keep_public_url ""; echo "=${PUBLIC_URL:-}"')).toBe("=");
    writeFileSync(join(dir, ".env"), "PUBLIC_URL=http://new:2\n");
    expect(run('keep_public_url http://old:1; echo "=${PUBLIC_URL:-}"')).toBe(
      "="
    );
    expect(
      run(
        'keep_public_url http://old:1; echo "=$PUBLIC_URL"',
        {},
        {
          PUBLIC_URL: "http://shell:3",
        }
      )
    ).toBe("=http://shell:3");
  });
});
