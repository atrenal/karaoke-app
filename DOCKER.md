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
links. `KARAOKE_PORT` changes the host port (default 3967). To update afterwards, use
`scripts/update.sh` (next section).

## Day to day: `karaoke.sh`

`./karaoke.sh` wraps the install and update scripts in one command:

```bash
./karaoke.sh start            # start (installs and builds the first time)
./karaoke.sh stop             # stop; the party is kept
./karaoke.sh restart          # restart and reload .env; phones reconnect by themselves
./karaoke.sh update           # on main: git pull, rebuild here, self-test, restart
./karaoke.sh update --image   # download the newest published image (scripts/update.sh)
./karaoke.sh rollback         # back to the version before (again to undo)
./karaoke.sh status           # running or not, version, links and rollback target
./karaoke.sh logs [lines]     # follow the server log
./karaoke.sh links            # phone, TV and host links with a QR code
```

It needs Linux with Docker Engine and Compose v2 (`docker compose`, not the old
`docker-compose`). The first start installs Docker only on Ubuntu or Debian, through
`install-ubuntu.sh`; on other distributions install Docker and its Compose plugin
first. macOS isn't supported yet.

It keeps the port the server already runs on, and when the computer's Wi-Fi address
changes, `start` and `restart` update an old private address saved as `PUBLIC_URL` in
`.env`. `update` runs only on `main` (`KARAOKE_UPDATE_ANY_BRANCH=yes` updates another
branch) and refuses to run over local changes to tracked files.

## Updating and rolling back

`scripts/update.sh` works on installs run with Docker Compose (`install-ubuntu.sh` or
`docker compose up`), not on a container started with plain `docker run`.

```bash
./scripts/update.sh              # newest version (ghcr.io/atrenal/karaoke-party:latest)
./scripts/update.sh list         # last 15 pushes to main: * running, d = image ready
./scripts/update.sh abc1234      # a commit (image tag sha-abc1234)
./scripts/update.sh v0.2.0       # a release tag (image tag 0.2.0)
./scripts/update.sh rollback     # swap back to the previous version; again to undo
./scripts/update.sh status       # running version and commit, and the rollback target
./scripts/update.sh --build [c]  # build commit c (default: main on GitHub) here
```

How it works:

- **Images.** `docker-publish.yml` pushes `latest` and `main` for every push to
  `main`, `sha-<7 chars>` for every push, and `X.Y.Z`, `X.Y` and `X` for `vX.Y.Z` git
  tags, for amd64 and arm64. Commits from before the update script have no `sha-`
  image; use `--build` for those. The package is public, so pulls need no login. If
  you ever make it private, run `docker login ghcr.io -u <you>` once with a token that
  has `read:packages`.
- **Switch.** The chosen image is tagged `karaoke-party:latest`, which is what
  `docker-compose.yml` runs, and the one it replaces is kept as
  `karaoke-party:previous`. `docker compose up -d --no-build` then recreates the
  container on the same volume. `rollback` swaps the two tags, so it needs no
  download. Older downloaded versions are untagged after a good switch to save disk.
- **Health check and automatic rollback.** After the restart the script waits up to
  90 seconds (`KARAOKE_UPDATE_TIMEOUT`, in whole seconds) for `/healthz` from a
  container running the new image. If the new
  version crashes, never answers or never starts (a compose error, say), it prints
  its log, puts the previous image back and restarts it. `rollback` still goes where
  it went before the failed attempt, and the script exits with an error.
- **Backups.** Before each switch the running server copies its database to
  `/data/backups/karaoke-<time>.db` (`VACUUM INTO`, safe while it runs). The last 10
  are kept. If the backup fails (a full disk, say), nothing is switched. When the
  server isn't running, there's nothing to back up and the switch goes ahead.
  The backups live in the same volume, so they protect against a bad version, not a
  lost disk; copy them off the machine with
  `docker compose cp karaoke-party:/data/backups ./karaoke-backups`.
- **Restoring a backup.** Rolling back the code doesn't roll back the data. To put a
  backup back, stop the server, check the backup, keep a copy of the current
  database, then copy the backup over it:

  ```bash
  docker compose stop karaoke-party
  docker compose run --rm --no-deps karaoke-party ls /data/backups   # pick one
  docker compose run --rm --no-deps -e B=/data/backups/karaoke-<time>.db \
    --entrypoint sh karaoke-party -c 'set -e
    node -e "const { DatabaseSync } = require(\"node:sqlite\");
      const r = new DatabaseSync(process.env.B, { readOnly: true }).prepare(\"PRAGMA integrity_check\").get();
      if (r.integrity_check !== \"ok\") { console.error(r); process.exit(1); }"
    for f in /data/karaoke.db*; do cp "$f" "/data/backups/before-restore-${f##*/}"; done
    cp "$B" /data/karaoke.db && rm -f /data/karaoke.db-wal /data/karaoke.db-shm'
  docker compose start karaoke-party
  ```

- **Your checkout.** Updating to the newest version first fast-forwards this clone
  when it's on a clean `main`, so the restart already uses the new
  `docker-compose.yml` and scripts. Otherwise it says so and goes on with the
  compose file you have. Pinning a commit or rolling back leaves the clone alone.
- **Settings** come from `.env`. The port stays the one the container runs on now
  unless `KARAOKE_PORT` is set. `PUBLIC_URL` comes from the shell or `.env`; an
  install from before it was saved in `.env` keeps the running container's value,
  and the update prints it. Other settings given only on the install's command
  line are not remembered: put them in `.env`.
- **One at a time.** The update and install scripts share a lock (`.update.lock`),
  so two can't run at once.

`--build` uses `git archive` of the commit as the build context, so it never touches
your working tree, and builds offline from commits already fetched. Re-running
`install-ubuntu.sh` still works: it rebuilds from the checkout and, once the build
succeeds, keeps the version it replaced as `previous`. It takes no backup and has no
automatic rollback, so prefer `update.sh` (or `update.sh --build`) for updates.

## Quick start

```bash
cp .env.docker.example .env      # optional: ADMIN_PIN_HASH, PER_SINGER_LIMIT, …
echo PUBLIC_URL=http://192.168.1.50:3967 >> .env   # your computer's Wi-Fi address
docker compose up -d --build     # http://localhost:3967
```

Or without Compose:

```bash
docker build -t karaoke-party .
docker volume create karaoke-data
docker run -d --name karaoke-party -p 3000:3000 -v karaoke-data:/data \
  -e PUBLIC_URL=http://192.168.1.50:3000 karaoke-party
```

Docker gives the container its own internal address (usually 172.17.x.x), which
only the computer running Docker can reach. Phones use the computer's Wi-Fi address
with the published port instead, so tell the server that address with `PUBLIC_URL`
and the TV's QR code shows it. `install-ubuntu.sh` works it out (skipping Docker
bridges and VPNs) and saves it in `.env`, unless the shell or `.env` already sets
it. Find the address with `hostname -I` (Linux), `ipconfig getifaddr en0` (macOS) or
`ipconfig` (Windows, "IPv4 Address"). Without `PUBLIC_URL`, a TV opened on
`localhost` or the container's address still shows its QR code, with a warning that
phones can't open it. A `PUBLIC_URL` that is itself `localhost` or the container's
address is ignored, with a warning in the log. With `--network host` the server sees
the computer's own addresses and finds the Wi-Fi address itself.

Open `/tv?room=CODE` (the installer prints it) on the TV and scan its QR code from a phone. The first phone to
join becomes the host (its Host link opens the controls without a PIN), unless a PIN is set or `ADMIN_PIN_HASH` is
set. Any screen can still choose the first host PIN on `/admin`; on a network you don't trust, set
`ADMIN_PIN_HASH` before guests arrive.

The TV and host screens need the room code too. The server prints it when it starts,
with both links (`docker compose logs karaoke-app | grep "room code"`); open
`/tv?room=CODE` on the TV. Opened without it, `/tv` and `/admin` ask for the code,
or for the host PIN instead, and remember it after that. To keep the same code
across fresh databases (handy for a printed sign), set `ROOM_CODE`.

## Settings

All optional.

| Variable                    | What it does                                                                  | Default            |
| --------------------------- | ----------------------------------------------------------------------------- | ------------------ |
| `ADMIN_PIN_HASH`            | Host PIN fixed by the server owner, as a scrypt hash                          | _unset_            |
| `ROOM_CODE`                 | Fixed room code: 4 letters, no I or O                                         | random, then kept  |
| `PUBLIC_URL`                | Address phones open, for the TV's QR code: Wi-Fi address and host port        | _unset_            |
| `PER_SINGER_LIMIT`          | Songs one singer may have waiting; 0 = no limit                               | `0`                |
| `NEXT_SONG_DURATION`        | "Up next" splash, in ms; the host can change it                               | `5000`             |
| `RATING_ANIMATION_DURATION` | Score screen, in ms; the host can change it                                   | `6000`             |
| `PORT`                      | Port inside the container                                                     | `3000`             |
| `KARAOKE_DB`                | SQLite file                                                                   | `/data/karaoke.db` |
| `YTDLP_PATH`                | yt-dlp for the opt-in video fallback and keyless search; empty turns both off | `/app/bin/yt-dlp`  |
| `KARAOKE_VIDEO_DIR`         | Where fetched copies go                                                       | `/data/videos`     |
| `VIDEO_CACHE_MB`            | Most space the copies may take, in MB                                         | `2048`             |

The video fallback's copies are served at `/media/video/<id>.mp4` without a host
token, like the rest of the party: anyone on the network who knows the id of a
fetched video can download it. They are deleted when the party ends.

Make the PIN hash with the image itself. It asks for the PIN, so it never lands in
your shell history:

```bash
docker run --rm -it karaoke-party node packages/server/scripts/hash-pin.ts
```

Put the hash in `.env` inside single quotes, `ADMIN_PIN_HASH='scrypt$…'`. Compose
expands `$` in unquoted and double-quoted `.env` values, which would cut the hash
short and stop the server at boot. Written directly into `docker-compose.yml`, every
`$` in it would have to be doubled to `$$`.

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
   The TV's QR code shows `PUBLIC_URL` when it's set, and otherwise the address
   the TV page was opened with. If the address changes, edit `PUBLIC_URL` in
   `.env` and run `./scripts/update.sh` (or `docker compose up -d`).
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
- After a restart, the party plays on by itself once the TV reconnects (autoplay,
  on by default), unless the host had pressed Stop or turned autoplay off.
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

- **Something broke mid-party:** on the host page's Party tab (or the TV's H
  panel), tap **Copy logs** and paste the report into a text file, or tap **Save
  .txt**. It holds the server's recent lines, what every screen reported, and the
  lines from before the last crash or restart, with tokens, PINs and the room code
  hidden. The server keeps those lines in `/data/party.log` (readable by its owner
  only, cut to its newest half past 1 MB).
- **Exits at boot with a database error:** the volume isn't writable by uid 1001
  (see the bind-mount trap).
- **`[party] ignored … damaged … row(s)`:** the database had rows it couldn't read.
  The server drops them and keeps going.
- **Phones can't connect through a proxy:** check WebSocket forwarding and the `Host`
  header (see above).
