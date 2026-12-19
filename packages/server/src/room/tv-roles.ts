// Main and mirror TVs. A TV that joins while there is no main TV becomes main; any
// other is a mirror. If the main TV drops, it has a grace period to come back (a
// Wi-Fi blip). After it, the mirror connected longest takes over, so a TV that was
// reloaded (and rejoined as a mirror before its old connection timed out) doesn't
// stay a silent mirror. With no TV left the room pauses. A host can make any TV
// main at any time with tv-claim, or remove one with kick-tv. Each TV gets a number (its on-screen label, the
// lowest one free) and a public id, so a host's screen can name it.
import { randomId, type TvScreen } from "@karaoke/shared";
import type { Clock } from "./types.ts";

export type TvRole = "main" | "mirror";

export type TvRolesOptions = {
  clock: Clock;
  graceMs: number;
  /** Called when the grace period ends with still no main TV. */
  onOrphaned(): void;
  /** Called when the grace period ends and a mirror became main. */
  onPromoted(): void;
  onChange(): void;
};

type ConnectedTv = { clientId: string; id: string; number: number };

export class TvRoles {
  /** Socket id of the main TV, or null. */
  main: string | null = null;
  /** Every connected TV, in the order they joined. */
  private readonly connected: ConnectedTv[] = [];
  private readonly options: TvRolesOptions;
  private graceTimer: unknown = null;

  constructor(options: TvRolesOptions) {
    this.options = options;
  }

  roleOf(clientId: string): TvRole {
    return this.main === clientId ? "main" : "mirror";
  }

  joined(clientId: string): TvRole {
    if (!this.connected.some(t => t.clientId === clientId)) {
      this.connected.push({
        clientId,
        id: `tv_${randomId(12)}`,
        number: this.freeNumber(),
      });
    }
    if (this.main === null) {
      this.main = clientId;
      this.clearGrace();
    }
    return this.roleOf(clientId);
  }

  /** Host-only takeover (checked by the gateway). */
  claim(clientId: string): void {
    this.main = clientId;
    this.clearGrace();
    this.options.onChange();
  }

  /** The socket of the TV with this public id, if it is connected. */
  clientOf(tvId: string): string | null {
    return this.connected.find(t => t.id === tvId)?.clientId ?? null;
  }

  /** Connected TVs by number, as viewerId sees them (its own one marked you). */
  list(viewerId: string): TvScreen[] {
    return this.connected
      .map(t => ({
        id: t.id,
        number: t.number,
        role: this.roleOf(t.clientId),
        you: t.clientId === viewerId,
      }))
      .sort((a, b) => a.number - b.number);
  }

  private freeNumber(): number {
    const taken = new Set(this.connected.map(t => t.number));
    let n = 1;
    while (taken.has(n)) n += 1;
    return n;
  }

  left(clientId: string): void {
    const at = this.connected.findIndex(t => t.clientId === clientId);
    if (at >= 0) this.connected.splice(at, 1);
    if (this.main !== clientId) return;
    this.main = null;
    this.clearGrace();
    const { clock, graceMs } = this.options;
    this.graceTimer = clock.setTimeout(() => {
      this.graceTimer = null;
      if (this.main === null) this.graceOver();
    }, graceMs);
    this.options.onChange();
  }

  /**
   * The host removed this TV: no grace period, since it won't be back. A mirror
   * takes over at once, or the room pauses.
   */
  kicked(clientId: string): void {
    const wasMain = this.main === clientId;
    const at = this.connected.findIndex(t => t.clientId === clientId);
    if (at >= 0) this.connected.splice(at, 1);
    if (!wasMain) return this.options.onChange();
    this.main = null;
    this.clearGrace();
    this.graceOver();
  }

  /** The TV's number, if it is connected. */
  numberOf(clientId: string): number | null {
    return this.connected.find(t => t.clientId === clientId)?.number ?? null;
  }

  /** The main TV didn't come back: a mirror takes over, or the room pauses. */
  private graceOver(): void {
    const next = this.connected[0];
    if (next === undefined) return this.options.onOrphaned();
    this.main = next.clientId;
    this.options.onPromoted();
  }

  dispose(): void {
    this.clearGrace();
  }

  private clearGrace(): void {
    if (this.graceTimer !== null)
      this.options.clock.clearTimeout(this.graceTimer);
    this.graceTimer = null;
  }
}
