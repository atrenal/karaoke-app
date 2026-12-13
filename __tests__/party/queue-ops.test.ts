// @vitest-environment node
import { describe, expect, it } from "vitest";
import { fairInsertionIndex, type QueueItem } from "@karaoke/shared";
import {
  insertPending,
  movePending,
} from "../../packages/server/src/room/queue-ops.ts";
import { SHORT } from "./helpers.ts";

const item = (
  id: string,
  guestId: string,
  status: QueueItem["status"] = "pending"
): QueueItem => ({
  id: `q_${id.padEnd(8, "0")}`,
  track: SHORT,
  guestId,
  singer: { name: guestId, avatarEmoji: "🎤", color: "#9333ea" },
  addedAt: 0,
  status,
});
const order = (queue: QueueItem[]) => queue.map(i => i.guestId).join("");

describe("fairInsertionIndex on server queue items", () => {
  it("appends to an empty queue", () => {
    expect(fairInsertionIndex([], "a", 0)).toBe(0);
  });

  it("puts a new singer at the end of round one", () => {
    const q = [item("1", "a"), item("2", "b"), item("3", "a")];
    expect(fairInsertionIndex(q, "c", 0)).toBe(2);
  });

  it("treats the singer on stage as having had their round-one turn", () => {
    const q = [item("0", "a", "on-stage"), item("1", "b"), item("2", "a")];
    expect(fairInsertionIndex(q, "c", 0)).toBe(1);
  });

  it("lets every other singer go once before a repeat singer", () => {
    const q = [item("1", "a"), item("2", "b"), item("3", "c")];
    expect(fairInsertionIndex(q, "a", 0)).toBe(3);
    const q2 = [item("1", "a"), item("2", "b"), item("3", "c"), item("4", "b")];
    expect(fairInsertionIndex(q2, "a", 0)).toBe(3);
  });

  it("never jumps ahead of the songs already shown as coming soon", () => {
    const q = ["a", "a", "a", "b", "b", "b"].map((g, i) => item(String(i), g));
    expect(fairInsertionIndex(q, "c", 0)).toBe(1);
    expect(fairInsertionIndex(q, "c", 5)).toBe(5);
    expect(fairInsertionIndex(q.slice(0, 2), "c", 5)).toBe(2);
  });
});

describe("insertPending and movePending", () => {
  const stage = item("0", "s", "on-stage");
  const q = [stage, item("1", "a"), item("2", "b"), item("3", "c")];

  it("inserts among pending songs, keeping the stage first", () => {
    expect(order(insertPending(q, item("9", "x"), 0))).toBe("sxabc");
    expect(order(insertPending(q.slice(1), item("9", "x"), 3))).toBe("abcx");
  });

  it("moves before another song or to the end", () => {
    expect(order(movePending(q, q[3].id, q[1].id)!)).toBe("scab");
    expect(order(movePending(q, q[1].id, null)!)).toBe("sbca");
    expect(order(movePending(q.slice(1), q[1].id, null)!)).toBe("bca");
  });

  it("refuses unknown ids, the stage item and moving before itself", () => {
    expect(movePending(q, "q_missing0", null)).toBeNull();
    expect(movePending(q, q[1].id, "q_missing0")).toBeNull();
    expect(movePending(q, q[1].id, q[1].id)).toBeNull();
    expect(movePending(q, stage.id, null)).toBeNull();
  });
});
