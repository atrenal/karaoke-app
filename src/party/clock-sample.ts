// One clock-offset sample: client send time, the server's clock in the reply, and
// the client receive time. Null when the server didn't answer.
import type { Ack, TimeSample } from "@karaoke/shared";

export async function takeTimeSample(
  now: () => number,
  timeSync: (payload: {
    clientSentAt: number;
  }) => Promise<Ack<{ serverNow: number }>>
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
