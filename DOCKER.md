# Running Karaoke Party in Docker

The image runs one process, the party server (`node packages/server/src/main.ts`). It
serves the web app (phone `/`, TV `/tv`, host `/admin`), `/healthz`,
`/api/catalog/search` and Socket.IO on port 3000. Songs come from the built-in mock
catalog until a real source lands.

## Quick start on Ubuntu

```bash
./scripts/install-ubuntu.sh      # installs Docker if needed, builds, starts, self-tests
# If your firewall is active, uncomment this line:
# sudo ufw allow 3967/tcp
```

It prints the phone link with the room code, a QR code to scan, and the TV and host
links. Run it again to update. `KARAOKE_PORT` changes the host port (default 3967).

## Quick start

```bash
cp .env.docker.example .env      # optional: ADMIN_PIN_HASH, PER_SINGER_LIMIT, …
docker compose up -d --build     # http://localhost:3967
```

Or without Compose:

```bash
docker build -t karaoke-party .
docker volume create karaoke-data
docker run -d --name karaoke-party -p 3000:3000 -v karaoke-data:/data karaoke-party
```

Open `/tv?room=CODE` (the installer prints it) on the TV and scan its QR code from a phone. The first person to open
`/admin` chooses the host PIN, unless `ADMIN_PIN_HASH` is set.

The TV and host screens need the room code too. The server prints it when it starts,
with both links (`docker compose logs karaoke-app | grep "room code"`); open
`/tv?room=CODE` on the TV. Opened without it, `/tv` and `/admin` ask for the code,
or for the host PIN instead, and remember it after that. To keep the same code
across fresh databases (handy for a printed sign), set `ROOM_CODE`.

## Settings

All optional.

| Variable                    | What it does                                         | Default            |
| --------------------------- | ---------------------------------------------------- | ------------------ |
| `ADMIN_PIN_HASH`            | Host PIN fixed by the server owner, as a scrypt hash | _unset_            |
| `ROOM_CODE`                 | Fixed room code: 4 letters, no I or O                | random, then kept  |
| `PER_SINGER_LIMIT`          | Songs one singer may have waiting; 0 = no limit      | `0`                |
| `NEXT_SONG_DURATION`        | "Up next" splash, in ms; the host can change it      | `10000`            |
| `RATING_ANIMATION_DURATION` | Score screen, in ms; the host can change it          | `10000`            |
| `PORT`                      | Port inside the container                            | `3000`             |
| `KARAOKE_DB`                | SQLite file                                          | `/data/karaoke.db` |

Make the PIN hash with the image itself. It asks for the PIN, so it never lands in
your shell history:

```bash
docker run --rm -it karaoke-party node packages/server/scripts/hash-pin.ts
```

Put the hash in `.env`. Written directly into `docker-compose.yml`, every `$` in it
would have to be doubled to `$$`.

## The database volume

`/data` holds the party's SQLite database: the room code, guests, the queue, history
and scores, host sessions and the PIN hash. Keep it on a volume and the party
survives `docker restart`, `docker compose up --build` and image upgrades.

- **Use a named volume** (as `docker-compose.yml` does). Docker copies the image's
  `/data` ownership into a new named volume, so the container's user can write it.
- **Bind-mount trap:** the container runs as uid 1001. A host folder mounted on
  `/data` (`-v ./data:/data`) must be writable by that uid
  (`sudo chown 1001:1001 ./data`), or the server can't open its database and exits.
- **Private:** `/data` is mode 700. Treat the volume like any file holding a
  password hash: don't share it or mount it into other containers.
- **One container per volume.** Two servers on one database would fight over the
  room.
- **Backups:** stop the container (or copy `karaoke.db`, `karaoke.db-wal` and
  `karaoke.db-shm` together), since SQLite runs in WAL mode.

## Your home network

The server only needs to be reachable on your Wi-Fi. Nothing is opened to the
internet, so there's no port forwarding.

1. **Same network.** The server, the TV and the phones must be on the same network.
   A router's guest Wi-Fi usually blocks devices from reaching each other, so keep
   guests on the main Wi-Fi, or turn off "client isolation" (sometimes called "AP
   isolation") for the guest network.
2. **A fixed address for the server.** In your router, reserve the server's current
   IP address (often under DHCP reservation or static lease). Without it, the
   address can change after a reboot and the TV link and bookmarks stop working.
   The TV's QR code always follows the address the TV page was opened with.
3. **Firewall.** Ubuntu's firewall is off by default. If `sudo ufw status` says
   active, allow the port: `sudo ufw allow 3967/tcp`.
4. **Phones on a VPN** can't reach local addresses. Turn the VPN off to join.

## Which version is running

`/healthz` reports the app version and the commit the image was built from, and the
host screen shows them on its **Party** tab:

```bash
curl -s localhost:3967/healthz   # {"ok":true,"contractVersion":3,"version":"0.1.0","commit":"abc1234"}
```

`scripts/install-ubuntu.sh` and the published GHCR image set the commit for you. When
you build by hand, pass it: `docker build --build-arg GIT_COMMIT=$(git rev-parse HEAD) .`.
Without it the commit shows as `unknown`.

## Self-test

The image carries a self-test. It boots a second, throwaway server inside a
temporary container, on its own database and port, then checks the pages,
`/healthz`, catalog search, the demo song's audio, a phone queueing a song, and host
pause and skip. The real party is never touched.

```bash
docker run --rm karaoke-party node scripts/self-test.mjs
```

## Health and shutdown

- The image has a `HEALTHCHECK` on `/healthz`, which answers 200 only when the
  database does (503 otherwise). `docker ps` shows `healthy` once the web app has
  booted.
- `docker stop` sends SIGTERM. The server closes sockets and the database and exits
  with code 0, or forces an exit after 5 s.
- CI builds the image, runs it on a named volume, checks it turns healthy, checks the
  room code, PIN, guest and queue survive `docker restart`, and checks `docker stop`
  exits promptly with code 0 (`.github/workflows/ci.yml`, `scripts/smoke-restart.mjs`).

## Reverse proxies

- Forward WebSocket upgrades on `/socket.io/`.
- Sockets are same-origin only: the browser's `Origin` must match the `Host` header
  (or `X-Forwarded-Host`). Keep the original `Host`, or set `X-Forwarded-Host`.
- The PIN rate limit counts per client address. Behind a proxy every client shares
  the proxy's address, so only the overall limit (20 wrong PINs a minute) applies.

## Troubleshooting

```bash
docker logs karaoke-party                    # [party] lines from the server
curl -s localhost:3000/healthz           # {"ok":true,"contractVersion":…}
docker inspect -f '{{.State.Health.Status}}' karaoke-party
```

- **Exits at boot with a database error:** the volume isn't writable by uid 1001
  (see the bind-mount trap).
- **`[party] ignored … damaged … row(s)`:** the database had rows it couldn't read.
  The server drops them and keeps going.
- **Phones can't connect through a proxy:** check WebSocket forwarding and the `Host`
  header (see above).
