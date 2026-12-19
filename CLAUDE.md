# Karaoke Party

A karaoke party app. Guests queue songs from a phone web UI, the TV shows who's up, the lyrics and the score, and a host runs playback from `/admin` (or the TV's H panel). Guests also browse a song catalog (a text list of popular songs; picking one searches YouTube for a karaoke video). Songs come from a built-in mock catalog and from YouTube (pasted links, or search by name with `YOUTUBE_API_KEY`), played in YouTube's embedded player on the TV; the Jellyfin layer has been removed.

## Architecture

- **One Node 24 process** (`packages/server/src/main.ts`) serves the Next.js 16 app (App Router), the party's HTTP routes and Socket.IO. `npm run dev` / `npm start` both run it; Node strips the TypeScript types natively (no build step for the server).
- **The server owns the room** (`packages/server/src/room/`): queue with fair rotation and a per-singer limit, phases `lobby → bumper → song → score` (plus `stopped`), and the playback clock. Clients send intents and get acks; what they show comes from versioned, per-recipient snapshots.
- **State lives in SQLite** (`KARAOKE_DB`, default `data/karaoke.db`): guests, queue, host sessions, idempotency cache, history and scores survive a restart.
- **The contract** (`packages/shared`) is zod schemas, event names, rules and invariants shared by server and clients. `packages/shared/CONTRACT.md` is the reference; read it before changing events, snapshots or rules.
- **Clients** (`src/party/`) wrap the contract: `PartyConnection` joins with stored guest/host tokens, takes the `resync` ack as the baseline, applies only newer snapshots, adds an `actionId` to every intent, syncs the clock, and reloads once on a contract-version mismatch.

## Key Paths

| Area                                     | Path                                                                                                    |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Entry point (Next + HTTP + Socket.IO)    | `packages/server/src/main.ts`                                                                           |
| Room engine (phases, clock, queue)       | `packages/server/src/room/`                                                                             |
| Socket gateway, handlers, action cache   | `packages/server/src/net/`                                                                              |
| SQLite store and migrations              | `packages/server/src/store/`                                                                            |
| Host PIN and tokens                      | `packages/server/src/auth/`                                                                             |
| Mock catalog                             | `packages/server/src/catalog/mock.ts`                                                                   |
| YouTube source, cache and guarded search | `packages/server/src/catalog/youtube*.ts`, `remote-search.ts`                                           |
| Song catalog (index, search, builder)    | `packages/server/src/catalog/songlist*.ts`, `scripts/song-catalog/`, `catalog/`, `docs/SONG-CATALOG.md` |
| YouTube player on the TV                 | `src/components/tv/YouTubeLayer.tsx`, `src/party/youtube.ts`                                            |
| Demo song (audio, timed lyrics)          | `public/demo/`, `src/party/demoSong.ts`, `src/components/tv/DemoAudio.tsx`                              |
| Ubuntu install, `karaoke.sh`, self-test  | `scripts/install-ubuntu.sh`, `karaoke.sh`, `scripts/self-test.mjs`                                      |
| Windows start (double-click)             | `start-windows.cmd`, `scripts/start-windows.ps1`                                                        |
| User guides (hosting, Windows, internet) | `docs/` (screenshots in `docs/images/`)                                                                 |
| HTTP routes (`/healthz`, catalog search) | `packages/server/src/http/`                                                                             |
| Log report ("Copy logs")                 | `packages/server/src/diagnostics/`, `src/party/logs.ts`, `log-report.ts`                                |
| Contract: schemas, events, rules         | `packages/shared/src/`, `CONTRACT.md`                                                                   |
| Client connection, storage, helpers      | `src/party/`                                                                                            |
| Phone screens (`/`)                      | `src/components/phone/`                                                                                 |
| TV screens (`/tv`)                       | `src/components/tv/`                                                                                    |
| Host page (`/admin`) and host controls   | `src/components/admin/`, `src/components/host/`                                                         |
| E2E features (Gherkin) and steps         | `e2e/features/`, `e2e/steps/`, `e2e/support/`                                                           |
| Unit tests                               | `__tests__/` (`party/` server, `party-client/` client, `shared/` contract)                              |

## Conventions

- `packages/*` are ESM and run under native type stripping: erasable syntax only, explicit `.ts` import extensions, `as const` objects instead of enums.
- `src/` (Next) uses the `@/` alias without extensions.
- Keep existing `data-testid`s when a screen changes; e2e steps rely on them.
- Files stay under 300 lines and functions under CRAP 15 (`npm run test:crap`).

## Environment

Everything is optional (see `.env.example`): `PORT`, `KARAOKE_DB`, `ADMIN_PIN_HASH` (from `npm run hash-pin`, which prompts for the PIN), `ROOM_CODE` (pins the room code; the TV and admin screens join with `?room=` or a host token), `PER_SINGER_LIMIT`, `NEXT_SONG_DURATION`, `RATING_ANIMATION_DURATION`, `YOUTUBE_API_KEY` (search YouTube by name; links work without it), `SONG_CATALOG` / `SONG_CATALOG_INDEX` (the song catalog file and its search index; see `docs/SONG-CATALOG.md`). `KARAOKE_TIME_SCALE` multiplies bumper, score and grace timers (`0.2` makes them five times shorter); tests use it to run fast.

## Commands

```bash
npm run dev             # Party server + Next dev (HMR)
npm run build           # Production build of the web app
npm start               # Production server
npm run party:server    # Party server without the web app
npm test                # Unit tests (vitest)
npm run test:coverage   # Unit tests with Istanbul coverage
npm run test:crap       # CRAP score check (threshold 15) and file length (300)
npm run test:acceptance # bddgen + Playwright
npm run typecheck:shared && npm run typecheck:server
npm run lint:check      # ESLint
npm run format:check    # Prettier
```

## Testing

### Unit tests

- Vitest + @testing-library/react + jsdom; Istanbul coverage thresholds 60% branches, 65% functions/lines/statements.
- `vitest.setup.ts` stubs `fetch`; tests that need the real one call `vi.unstubAllGlobals()`.
- `__tests__/party/socket-harness.ts` starts a real party server on an in-memory database with a fake clock, and fails the test if any snapshot breaks a contract invariant. Client tests (`__tests__/party-client/`) run `PartyConnection` against it, and render screens with `mockParty.tsx` and the snapshot builders in `fixtures.ts`.

### E2E / acceptance tests

- Playwright + playwright-bdd. Projects `phone`, `party`, `tv` and `host` group the features; all share `e2e/steps/*.ts`.
- `playwright.config.ts` starts the server on port 3100 with a fresh `.e2e/karaoke.db` and `KARAOKE_TIME_SCALE=0.2` (`npm start` in CI, `npm run dev` locally). No media server or secrets.
- Every scenario shares the server's one room, so the suite runs on one worker. The auto fixture `room` empties the room before each scenario (host socket: stop, then skip until the queue is empty) and provides `room.code`. The first scenario sets the host PIN (`HOST_PIN` in `e2e/support/party.ts`).
- Named people (`"Alice"`, `"TV"`, `"Host"`) each get their own browser context through the `people` fixture.
- Fair rotation never moves a song ahead of the first five pending ones (contract lock-in), so small-party scenarios play in the order songs were added.
- The bumper is short at the test time scale: assert "coming up" with `next-song-title.or(current-song-title)`.
- To use a local Chromium instead of Playwright's download, set `E2E_CHROMIUM_PATH`.

### CI

- `.github/workflows/ci.yml` runs on PRs to `main` and pushes to `main`:
  - `test`: lint, format, typechecks, shared contract under plain Node, unit tests with coverage, CRAP, build, then a smoke of `npm start` (`scripts/smoke-party.mjs`).
  - `docker`: builds and boots the image, runs the same smoke against it, then the in-image self-test (`node scripts/self-test.mjs`).
  - `e2e`: every Playwright project against the production build.
- Docker publishing (`docker-publish.yml`) only runs on pushes to `main`.
- `update-script.yml` runs `scripts/test-update.sh` (update, rollback and failure paths of `scripts/update.sh` against a local registry with stand-in images) when the scripts or `docker-compose.yml` change. It replaces the local `karaoke-party` container and volume, so outside CI it needs `KARAOKE_TEST_UPDATE=yes` and refuses to run where a party is installed.

## Pre-commit

There are no git hooks. Run `npm run format:check`, `npm run lint:check`, `npm test` and `npm run build` before committing; CI runs them on every PR.
