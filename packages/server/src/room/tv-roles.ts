// Main and mirror TVs. A TV that joins while there is no main TV becomes main; any
// other is a mirror. If the main TV drops, nobody takes over on their own: after the
// grace period the room pauses, and a host can promote a mirror with tv-claim.
import type { Clock } from "./types.ts";

export type TvRole = "main" | "mirror";

export type TvRolesOptions = {
  clock: Clock;
  graceMs: number;
  /** Called when the grace period ends with still no main TV. */
  onOrphaned(): void;
  onChange(): void;
};

export class TvRoles {
  /** Socket id of the main TV, or null. */
  main: string | null = null;
  private readonly options: TvRolesOptions;
  private graceTimer: unknown = null;

  constructor(options: TvRolesOptions) {
    this.options = options;
  }

  roleOf(clientId: string): TvRole {
    return this.main === clientId ? "main" : "mirror";
  }

  joined(clientId: string): TvRole {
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
    if (this.main !== clientId) return;
    this.main = null;
    this.clearGrace();
    const { clock, graceMs } = this.options;
    this.graceTimer = clock.setTimeout(() => {
      this.graceTimer = null;
      if (this.main === null) this.options.onOrphaned();
    }, graceMs);
    this.options.onChange();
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
