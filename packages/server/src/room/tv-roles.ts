// Main and mirror TVs. A TV that joins while there is no main TV becomes main; any
// other is a mirror. If the main TV drops, it has a grace period to come back (a
// Wi-Fi blip). After it, the mirror connected longest takes over, so a TV that was
// reloaded (and rejoined as a mirror before its old connection timed out) doesn't
// stay a silent mirror. With no TV left the room pauses. A host can promote a
// mirror at any time with tv-claim.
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

export class TvRoles {
  /** Socket id of the main TV, or null. */
  main: string | null = null;
  /** Every connected TV, in the order they joined. */
  private readonly connected: string[] = [];
  private readonly options: TvRolesOptions;
  private graceTimer: unknown = null;

  constructor(options: TvRolesOptions) {
    this.options = options;
  }

  roleOf(clientId: string): TvRole {
    return this.main === clientId ? "main" : "mirror";
  }

  joined(clientId: string): TvRole {
    if (!this.connected.includes(clientId)) this.connected.push(clientId);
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

  left(clientId: string): void {
    const at = this.connected.indexOf(clientId);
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

  /** The main TV didn't come back: a mirror takes over, or the room pauses. */
  private graceOver(): void {
    const next = this.connected[0];
    if (next === undefined) return this.options.onOrphaned();
    this.main = next;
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
