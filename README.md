# Karaoke Party

Karaoke for a room full of friends. Guests queue songs from their phones, the TV
shows who's up and the lyrics, and a host keeps things moving.

> **Status: mid-rewrite.** This fork started as Karaoke For Jellyfin. The Jellyfin
> layer is gone. Songs come from **YouTube** (see [YouTube songs](#youtube-songs)) and
> a small built-in **mock catalog** (placeholder lyrics, no audio, plus one **demo
> song** with real music and timed lyrics).

Three screens, all served by one process:

1. **Phone** (`/`): join with a name and the room code from the TV (or scan its QR
   code), browse artists or search, queue songs, see your place in line and an
   estimated start time, and requeue from **My Songs**.
2. **TV** (`/tv?room=CODE`): the lobby with the room code and QR code, an "Up next"
   splash, the song with lyrics and progress, then the score. Press **H** for host
   controls.
3. **Host** (`/admin?room=CODE`): unlock with the host PIN, then play/pause, restart, skip,
   stop, seek, volume and mute, reorder or remove queued songs, and see who's in
   the party.

## Guides

- [Hosting a karaoke party](docs/hosting-a-party.md): a step-by-step walkthrough of a
  whole night, with screenshots.
- [Running it on Windows](docs/windows.md): Docker Desktop and the double-click start
  script.
- [Letting people join over the internet](docs/internet-access.md): what to lock down
  first, then Tailscale or a Cloudflare tunnel.

## Song catalog

The phone's song search also browses a catalog of popular songs from 1980 to now,
most popular first, filtered by language (English, Japanese, Korean, Filipino and
more) and decade, and searches it by title or artist. Picking a song looks for a
karaoke video of it on YouTube (or, without YouTube search, links to YouTube's
search page so the guest can paste a link). The app ships with a starter catalog
built from CC0 MusicBrainz and ListenBrainz data, with shelves for each language
and decade so Japanese, Korean and Filipino songs are well covered; a bigger build
goes in as `data/songs.tsv` (or `songs.tsv.gz`, `/data` in Docker). The host can
switch the catalog off in Party settings. See
[docs/SONG-CATALOG.md](docs/SONG-CATALOG.md).

## YouTube songs

- **Add a song:** on the phone, paste a YouTube link (from the YouTube app's Share
  button) into the song search and tap **Find this YouTube video**. Karaoke videos
  with the lyrics on screen work best. No setup or API key is needed.
- **Search by name (optional):** set `YOUTUBE_API_KEY` (see
  [`.env.example`](.env.example)) and phones also get **Search YouTube**. The free
  quota allows about 99 searches a day; repeated searches are cached.
- **Search by name without a key (optional):** on a server with yt-dlp (the Docker
  image has it), the host can switch on **Search YouTube without a key** (Party tab).
  The server then reads YouTube's search results with yt-dlp, with no API key or
  quota. It is off by default because it goes against YouTube's terms of service,
  and an API key, when set, is used instead.
- **No ads:** sign the TV's browser in to a YouTube Premium account once. Open the
  TV's host panel (**H**, a remote's menu key, or arrow to the hidden ⚙ in the
  bottom-left corner and press OK), enter the PIN, and use **Sign in to YouTube**.
  The browser stays signed in. Use Chrome; other browsers may hide the sign-in from
  the player. That account's history will list every song guests play.
- Videos whose owners block playing them outside YouTube are skipped and marked as
  failed, unless the host switches on the **video fallback** (Party tab): the server
  then fetches the video with [yt-dlp](https://github.com/yt-dlp/yt-dlp) and the TV
  plays the copy. It is off by default because downloading goes against YouTube's
  terms of service. The Docker image includes yt-dlp; on other installs, install it
  yourself (plus ffmpeg for 720p copies; without it copies are single files, often
  360p). The image pins a yt-dlp version and checks its signature; YouTube changes
  often, so update the image (or your own yt-dlp) when copies stop working. Copies
  are deleted when the party ends, or with **Clear downloaded videos**, and never
  take more than `VIDEO_CACHE_MB`.
- **Sound:** videos (YouTube's player and yt-dlp copies alike) start on their own,
  muted if they must, so the TV never waits for a tap. If a TV's video still
  doesn't start, **Start on TV** on the host's phone makes every TV try again. Browsers only let a page play
  sound after someone clicks or presses a key on it, unless the site is allowed to
  autoplay sound: the TV checks, and starts with sound when it may. Otherwise it
  shows a hint until one click or key press turns the sound on for every song after.
  For a TV that should never need it, allow sound/autoplay for the party's address
  in the browser's site settings, or start Chrome with
  `--autoplay-policy=no-user-gesture-required` (for example in a kiosk shortcut).
- **Smooth starts with yt-dlp first:** the next song downloads while the current one
  plays, and the "up next" screen ends as soon as its video is ready (3 s at least,
  the host's bumper length at most). While a copy downloads, the TV shows a progress
  bar. The cache keeps the 5 most recently played copies (the host can change it),
  besides the song playing and the next one.

## How it works

- `packages/server` is the party server: one Node 24 process that serves the Next.js
  web app, `/healthz`, `/api/catalog/search` and Socket.IO.
- The server owns the room: the queue (fair rotation, a per-singer limit), the
  phases (lobby → bumper → song → score), and the playback clock. Screens send
  intents and get acknowledgements; everything they show comes from versioned
  snapshots.
- State is kept in SQLite (`KARAOKE_DB`), so a restart keeps guests, the queue and
  host sessions.
- Autoplay is on by default (the host can turn it off on the host page): songs never
  wait for the host. After a restart the interrupted song starts again once the TV
  is back, and a song added while stopped starts at once. Only the host's own Stop
  holds the party, even across a restart, until a song is added or the host plays.
- `packages/shared` holds the contract (zod schemas, events, rules) used by both
  sides. [`packages/shared/CONTRACT.md`](packages/shared/CONTRACT.md) describes it.

## Running it

### Before you start

- **Docker.** The party runs in Docker: Docker Desktop on Windows and macOS, Docker
  Engine on Linux (the Ubuntu script installs it for you).
- **One network.** The server, the TV and the phones must be on the same Wi-Fi or
  router. Guest Wi-Fi, mobile data and VPNs keep phones out. To let people join from
  elsewhere, see [docs/internet-access.md](docs/internet-access.md).
- **A browser on the TV** (Chrome works best) and speakers connected to it.

### Quick start on Windows

Install [Docker Desktop](https://www.docker.com/products/docker-desktop/), open it
once, then download this repository (**Code > Download ZIP**, then Extract All) and
double-click **`start-windows.cmd`**. It finds your Wi-Fi address, downloads the
server, starts it, prints the links and opens the TV screen. Run it again to update.
The script is new and not yet tested on a real Windows PC (beta). Details,
troubleshooting and the manual route are in [docs/windows.md](docs/windows.md).

### Quick start on Ubuntu

On the machine that will host the party (same Wi-Fi as the TV and the phones):

```bash
git clone https://github.com/atrenal/karaoke-app.git
cd karaoke-app
./scripts/install-ubuntu.sh
# If your firewall is active, uncomment this line:
# sudo ufw allow 3967/tcp
```

The script installs Docker if it's missing (it asks for your password), builds and
starts the server, waits until it's healthy, runs the self-test, then prints a QR
code and the links:

- **Phone:** scan the QR code, type your name, and tap **Try the demo song**.
- **TV:** open the printed `/tv?room=CODE` link on the TV or a laptop. The demo song plays
  40 seconds of music with lyrics. If the TV asks, tap **Tap to turn on the music**.
- **Host:** open the printed `/admin?room=CODE` link and choose the host PIN.

`KARAOKE_PORT=8080 ./scripts/install-ubuntu.sh` uses another port.

### Day to day: `karaoke.sh`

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

### Updating and rolling back

Once it's installed, `scripts/update.sh` switches versions in about a minute. It
downloads the ready-made image GitHub publishes for each push to `main` (only the
layers that changed), restarts the server, and keeps the party: room code, PIN,
guests, queue and scores.

```bash
./scripts/update.sh              # newest version
./scripts/update.sh list         # recent versions, newest first (* = running)
./scripts/update.sh abc1234      # the version built from that commit
./scripts/update.sh rollback     # back to the version before (run again to undo)
./scripts/update.sh status       # what's running, and what rollback goes back to
./scripts/update.sh --build      # build main here instead of downloading it
```

Before each switch it backs up the database to `/data/backups` in the volume (last 10
kept), and stops if the backup fails. After it, it waits for `/healthz` from the new
version; if that version crashes or doesn't answer within 90 seconds, it puts the old
one back by itself. Phones and the TV reconnect on their own.

No setup is needed beyond a Compose install (`install-ubuntu.sh` or `docker compose
up`). The image is public at `ghcr.io/atrenal/karaoke-party`; a push to `main` gets
its image a few minutes after it lands (shown with `d` in `update.sh list`). Commits
from before the update script, or without an image, can be built on the server with
`--build <commit>`. Backups, restoring one and the fine print are in
[DOCKER.md](DOCKER.md#updating-and-rolling-back).

To check an install at any time without touching the party:

```bash
docker run --rm karaoke-party node scripts/self-test.mjs
```

### Docker Compose

[`docker-compose.yml`](docker-compose.yml) builds the image and keeps the party in a
named volume:

```bash
docker compose up -d --build   # http://localhost:3967, /tv and /admin
```

The database lives in `/data` inside the container. Use a named volume, as the compose
file does. A host folder mounted there must be writable by uid 1001, or the server
can't open its database. Run one container per volume. See [DOCKER.md](DOCKER.md).

### Local development

Requires Node.js 24.

```bash
npm install
npm run dev          # http://localhost:3000, /tv and /admin
```

`npm run build && npm start` runs the production build the same way.

### Settings

All optional; see [`.env.example`](.env.example).

| Variable                    | What it does                                                                                                                                                   | Default                                       |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `PORT`                      | Port to listen on                                                                                                                                              | `3000`                                        |
| `KARAOKE_DB`                | SQLite file for guests, the queue, history and scores                                                                                                          | `data/karaoke.db`                             |
| `ADMIN_PIN_HASH`            | Host PIN fixed by the server owner (`npm run hash-pin` asks for it and prints the hash). Unset: the first host to open `/admin` picks it                       | _unset_                                       |
| `ROOM_CODE`                 | Fixed room code (4 letters, no I or O). Unset: a random code, kept in the database. The server prints it, with the TV and host links, when it starts           | random, then kept                             |
| `PUBLIC_URL`                | Address phones open, shown in the TV's QR code (like `http://192.168.1.50:3967`). Needed under Docker; outside it, a TV on `localhost` shows the Wi-Fi address | _unset_                                       |
| `PER_SINGER_LIMIT`          | Songs one singer may have waiting; 0 = no limit                                                                                                                | `0`                                           |
| `NEXT_SONG_DURATION`        | "Up next" splash, in ms; the host can change it                                                                                                                | `5000`                                        |
| `RATING_ANIMATION_DURATION` | Score screen, in ms; the host can change it                                                                                                                    | `6000`                                        |
| `YOUTUBE_API_KEY`           | YouTube Data API v3 key, to search YouTube by song name. Unset: guests paste links, or search through yt-dlp if the host switches on keyless search            | _unset_                                       |
| `YTDLP_PATH`                | yt-dlp for the opt-in video fallback and keyless search; empty turns both off                                                                                  | `yt-dlp`                                      |
| `KARAOKE_VIDEO_DIR`         | Where the fallback keeps fetched videos                                                                                                                        | `videos` next to the database                 |
| `VIDEO_CACHE_MB`            | Most space the fetched videos may take                                                                                                                         | `2048`                                        |
| `SONG_CATALOG`              | Song catalog file (`.tsv` or `.tsv.gz`, see [docs/SONG-CATALOG.md](docs/SONG-CATALOG.md)); empty turns it off                                                  | `songs.tsv` by the database, else the starter |
| `SONG_CATALOG_INDEX`        | Where the catalog's search index goes                                                                                                                          | `song-catalog.db` by the database             |

## Project structure

```
packages/
├── shared/      # The contract: schemas, events, rules (CONTRACT.md)
└── server/      # Party server: room engine, SQLite store, Socket.IO gateway, HTTP
src/
├── app/         # Next.js routes: / (phone), /tv, /admin, /api/config
├── party/       # Client side of the contract: connection, storage, helpers
└── components/  # phone/, tv/, admin/, host/ screens
e2e/             # Playwright + Gherkin acceptance tests (mock catalog)
__tests__/       # Vitest unit tests
```

## License

MIT — see [LICENSE](LICENSE).
