# Karaoke Party

Karaoke for a room full of friends. Guests queue songs from their phones, the TV
shows who's up and the lyrics, and a host keeps things moving. One container, no
external services.

> **Status: mid-rewrite.** Songs come from a small built-in mock catalog
> (placeholder lyrics, no audio) until the first real source lands.

## Run it

```bash
docker volume create karaoke-data
docker run -d --name karaoke -p 3000:3000 -v karaoke-data:/data <image>
```

- Phone: `http://<host>:3000/`
- TV: `http://<host>:3000/tv?room=CODE`
- Host controls: `http://<host>:3000/admin?room=CODE`

The server prints the room code and both links when it starts (`docker logs karaoke`).
Without the code, `/tv` and `/admin` ask for it, or for the host PIN instead.

The first person to open `/admin` chooses the host PIN. To fix it in advance, make a
hash (`docker run --rm -it <image> node packages/server/scripts/hash-pin.ts`) and pass
it as `ADMIN_PIN_HASH`.

## Settings

| Variable                    | Default            |
| --------------------------- | ------------------ |
| `ADMIN_PIN_HASH`            | _unset_            |
| `ROOM_CODE`                 | random, then kept  |
| `PER_SINGER_LIMIT`          | `3`                |
| `NEXT_SONG_DURATION`        | `15000` (ms)       |
| `RATING_ANIMATION_DURATION` | `15000` (ms)       |
| `KARAOKE_DB`                | `/data/karaoke.db` |

## Data

Everything the party knows lives in SQLite under `/data`. Use a named volume. A host
folder mounted there must be writable by uid 1001. Run one container per volume.

The image has a `HEALTHCHECK` on `/healthz` and stops cleanly on SIGTERM.
