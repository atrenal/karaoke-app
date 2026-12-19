// Music between songs: the host's party-wide switch for the main TV's DJ groove in
// the gaps (score, "next up", a video fetch, a while in the lobby). The TV makes
// the music; the server only keeps the switch. Stored, on by default.
import { ok, type Ack } from "@karaoke/shared";
import type { Room } from "./core.ts";
import { META_KEYS } from "./types.ts";

export function setGapMusic(room: Room, on: boolean): Ack<null> {
  room.state.gapMusic = on;
  room.deps.store.saveMeta(META_KEYS.gapMusic, String(on));
  room.changed();
  return ok(null);
}
