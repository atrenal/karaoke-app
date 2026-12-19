// Runs under plain Node 24 (`npm run test:shared-node`), no bundler or loader:
// proves the package imports by name with native type stripping, as the server will.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CLIENT_EVENT_SCHEMAS,
  CONTRACT_VERSION,
  RoomCodeSchema,
  newActionId,
  votesNeeded,
} from "@karaoke/shared";

test("imports the contract by package name", () => {
  assert.equal(CONTRACT_VERSION, 18);
  assert.ok(Object.keys(CLIENT_EVENT_SCHEMAS).includes("add-song"));
});

test("zod schemas and rules run", () => {
  assert.equal(RoomCodeSchema.safeParse("KRAZ").success, true);
  assert.equal(RoomCodeSchema.safeParse("KR0O").success, false);
  assert.match(newActionId(), /^[A-Za-z0-9_-]{16}$/);
  assert.equal(votesNeeded(2), 1);
});
