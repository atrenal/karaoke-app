// Snapshot invariants. Zod checks shapes; these check that the parts agree with each
// other. The server is the authority, so they are not schema refines: the server's
// tests assert them on every snapshot, and clients may log violations in development.
import type { QueueView } from "./queue.ts";
import type { RoomSnapshot } from "./snapshot.ts";

type Check = [ok: boolean, message: string];

function phaseChecks(s: RoomSnapshot): Check[] {
  const { phase, clock, endsAt, currentItemId } = s.phase;
  const staged = phase === "bumper" || phase === "song" || phase === "score";
  return [
    [(phase === "song") === (clock !== null), "song phase ⇔ clock"],
    [staged === (s.currentItem !== null), "bumper/song/score ⇔ currentItem"],
    [
      (s.currentItem?.id ?? null) === currentItemId,
      "currentItemId matches currentItem.id",
    ],
    [
      phase === "score" ||
        s.currentItem === null ||
        s.currentItem.status === "on-stage",
      "the song on stage has status on-stage",
    ],
    [
      phase === "song" ? (endsAt === null) === (clock?.rate === 0) : true,
      "song endsAt is null exactly while paused",
    ],
    [
      phase === "bumper" || phase === "score" ? endsAt !== null : true,
      "bumper and score have endsAt",
    ],
    [
      phase === "lobby" || phase === "stopped" ? endsAt === null : true,
      "lobby and stopped have no endsAt",
    ],
    [
      s.skipVote === null ||
        (phase === "song" && s.skipVote.queueItemId === currentItemId),
      "a skip vote is only for the song being sung",
    ],
  ];
}

function viewerChecks(s: RoomSnapshot): Check[] {
  const { screen, tvRole, guestId } = s.you;
  return [
    [(screen === "tv") === (tvRole !== null), "tvRole only on TV screens"],
    [
      (screen === "phone") === (guestId !== null),
      "guestId exactly on phone screens",
    ],
    [
      s.queue.scope === "guest" || screen === "tv" || s.you.isHost,
      "only TV and host see the full queue",
    ],
  ];
}

function queueChecks(
  view: QueueView,
  window: number,
  currentId: string | null
): Check[] {
  if (view.scope === "full") {
    return [
      [
        view.items.every(i => i.status === "pending"),
        "queue items are all pending",
      ],
      [
        view.items.every(i => i.id !== currentId),
        "the current song is not in the queue",
      ],
    ];
  }
  const upcoming = new Set(view.upcoming.map(i => i.id));
  const hiddenCount = view.later.reduce((n, s) => n + s.songs, 0);
  const names = view.later.map(s => s.name);
  return [
    [view.upcoming.length <= window, "upcoming fits the coming-soon window"],
    [
      view.mine.every(m => !upcoming.has(m.item.id)),
      "mine never repeats upcoming",
    ],
    [
      view.mine.every(m => m.position > window && m.position <= view.total),
      "mine positions are past the window",
    ],
    [
      view.upcoming.length + view.mine.length + hiddenCount === view.total,
      "total counts every pending song once",
    ],
    [
      names.every((n, i) => i === 0 || names[i - 1].localeCompare(n) <= 0),
      "later is sorted by name",
    ],
  ];
}

function requestChecks(s: RoomSnapshot): Check[] {
  const queued = new Set(
    s.queue.scope === "full"
      ? s.queue.items.map(i => i.id)
      : s.queue.upcoming.map(i => i.id)
  );
  const { screen, guestId, isHost } = s.you;
  return [
    [
      s.rules.approvalRequired || s.requests.length === 0,
      "requests only while approval is on",
    ],
    [
      isHost ||
        (screen === "phone" && s.requests.every(r => r.guestId === guestId)) ||
        s.requests.length === 0,
      "a guest sees only their own requests",
    ],
    [
      s.requests.every(
        r => !queued.has(r.id) && r.id !== s.phase.currentItemId
      ),
      "a request is not in the queue",
    ],
  ];
}

function tvChecks(s: RoomSnapshot): Check[] {
  const { screen, tvRole, isHost } = s.you;
  const mine = s.tvs.filter(t => t.you);
  const numbers = new Set(s.tvs.map(t => t.number));
  return [
    [s.tvs.filter(t => t.role === "main").length <= 1, "at most one main TV"],
    [numbers.size === s.tvs.length, "TV numbers are unique"],
    [
      screen === "tv"
        ? mine.length === 1 && mine[0].role === tvRole
        : mine.length === 0,
      "a TV sees itself in tvs, with its own role",
    ],
    [isHost || s.tvs.length === mine.length, "only hosts see other TVs"],
    [isHost || s.hosts.length === 0, "only hosts see the host list"],
    [
      !isHost || s.hosts.filter(h => h.you).length <= 1,
      "a host is at most one entry in the host list",
    ],
  ];
}

/** Returns the broken invariants, empty when the snapshot is consistent. */
export function snapshotViolations(s: RoomSnapshot): string[] {
  return [
    ...phaseChecks(s),
    ...viewerChecks(s),
    ...queueChecks(s.queue, s.rules.comingSoonCount, s.phase.currentItemId),
    ...requestChecks(s),
    ...tvChecks(s),
  ]
    .filter(([ok]) => !ok)
    .map(([, message]) => message);
}
