// One clock-offset sample: client send time, the server's clock in the reply, and
// the client receive time. Null when the server didn't answer.
import {
  estimateClockOffset,
  type Ack,
  type TimeSample,
} from "@karaoke/shared";
import type { PartyEnv } from "./types";

export const SYNC_EVERY_MS = 30_000;
const SAMPLES_KEPT = 12;
const FIRST_SAMPLES = 4;

type TimeSync = (payload: {
  clientSentAt: number;
}) => Promise<Ack<{ serverNow: number }>>;

export async function takeTimeSample(
  now: () => number,
  timeSync: TimeSync
): Promise<TimeSample | null> {
  const clientSentAt = now();
  const reply = await timeSync({ clientSentAt });
  if (!reply.ok) return null;
  return {
    clientSentAt,
    serverNow: reply.data.serverNow,
    clientReceivedAt: now(),
  };
}

type SyncOptions = {
  env: Pick<PartyEnv, "now" | "every">;
  timeSync: TimeSync;
  onOffset(offsetMs: number): void;
  /** Every SYNC_EVERY_MS, after the sample is asked for. */
  onTick(): void;
};

/**
 * A few samples on start, then one every SYNC_EVERY_MS. Keeps the latest
 * SAMPLES_KEPT and reports the offset they give.
 */
export class ClockSync {
  private readonly options: SyncOptions;
  private samples: TimeSample[] = [];
  private cancel: (() => void) | null = null;

  constructor(options: SyncOptions) {
    this.options = options;
  }

  start(): void {
    this.stop();
    void this.sample(FIRST_SAMPLES);
    this.cancel = this.options.env.every(SYNC_EVERY_MS, () => {
      void this.sample(1);
      this.options.onTick();
    });
  }

  stop(): void {
    this.cancel?.();
    this.cancel = null;
  }

  private async sample(count: number): Promise<void> {
    const { env, timeSync, onOffset } = this.options;
    for (let i = 0; i < count; i++) {
      const sample = await takeTimeSample(env.now, timeSync);
      if (!sample) return;
      this.samples = [...this.samples, sample].slice(-SAMPLES_KEPT);
      onOffset(estimateClockOffset(this.samples));
    }
  }
}
