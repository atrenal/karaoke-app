# Testing

Every gate below runs in CI (`.github/workflows/ci.yml`) on every pull request,
stacked ones included. Use Node 24.

| Command                    | What it checks                                                          |
| -------------------------- | ----------------------------------------------------------------------- |
| `npm run lint:check`       | ESLint over `src/` and `packages/`                                      |
| `npm run format:check`     | Prettier                                                                |
| `npm run typecheck:shared` | The contract package compiles on its own                                |
| `npm run typecheck:server` | The party server compiles on its own                                    |
| `npm run test:shared-node` | The contract runs under plain Node (type stripping, no bundler)         |
| `npm run test:coverage`    | Unit tests with coverage (60% branches, 65% functions/lines/statements) |
| `npm run test:crap`        | CRAP score ≤ 15 per function and ≤ 300 lines per file (needs coverage)  |
| `npm run build`            | `next build`, which also typechecks the app and the e2e steps           |
| `npm run test:acceptance`  | The Gherkin acceptance suites in Playwright                             |

There is no pre-commit hook: CI runs all of these on every pull request.

## Unit tests

Vitest with Istanbul coverage. Tests live in `__tests__/`:

- `__tests__/shared/`: the contract (schemas, rules, invariants).
- `__tests__/party/`: the party server. Room tests drive a `Room` with a fake clock
  and an in-memory SQLite (`helpers.ts`). Socket tests start a real server and
  Socket.IO clients (`socket-harness.ts`), and fail if any snapshot breaks a contract
  invariant. `hardening.test.ts` covers atomic writes, a hand-damaged database and
  cross-site sockets.
- `__tests__/party-client/`: the phone, TV and admin screens against a fake
  connection (`mockParty.tsx`), plus the real client connection against a real
  server.

`vitest.setup.ts` stubs `fetch`; a test that needs the real one calls
`vi.unstubAllGlobals()`.

## Acceptance tests

Playwright with playwright-bdd. Features are in `e2e/features/`, steps in
`e2e/steps/`, helpers in `e2e/support/`.

```bash
npm run build
npx bddgen && npx playwright test             # every project
npx playwright test --project=phone           # one project
```

- Playwright starts its own server on port 3100 (`E2E_PORT`) with a fresh database
  in `.e2e/` and `KARAOKE_TIME_SCALE=0.2`, so bumper, score and grace timers run five
  times faster. In CI it runs the production build (`npm start`), locally the dev
  server.
- Songs come from the mock catalog: no media server or secrets.
- Each scenario starts from a reset room (`resetRoom()` in `e2e/support/party.ts`),
  and each named person gets their own browser context.
- Workers are 1 because the suites share one room.
- If your Chromium doesn't match the Playwright version, point
  `E2E_CHROMIUM_PATH` at another build.

## Smoke scripts

Both run against a server that is already up, with a fresh database.

- `node scripts/smoke-party.mjs`: pages, `/healthz`, `/api/config` and search, then
  a TV, a phone and a host through join → add → pause → skip.
- `node scripts/smoke-restart.mjs before|after <state.json>`: run `before`, restart
  the server on the same database, then run `after`; it checks the room code, PIN,
  guest and queue survived.

`BASE_URL` sets the server for both (default `http://localhost:3000`).
