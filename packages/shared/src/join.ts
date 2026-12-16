// Where phones open the app. The TV's QR code and join link use it, so they show an
// address phones on the same Wi-Fi can reach, not localhost or a Docker-internal one.
import { z } from "zod";

/** GET: the join address for the TV page that asks (the server reads its Host header). */
export const JOIN_ADDRESS_PATH = "/api/join-address";

export const JoinAddressSchema = z.object({
  /**
   * Origin phones should open, like http://192.168.1.50:3967: PUBLIC_URL when the
   * server has one, or this computer's Wi-Fi address when the TV page was opened on
   * localhost outside Docker. Null means the TV page's own address is the one to use.
   */
  baseUrl: z.string().url().nullable(),
  /**
   * False when the TV page's own address can't be opened from a phone (localhost, or
   * the container's internal address under Docker). With no baseUrl either, the TV
   * says how to fix it.
   */
  pageReachable: z.boolean(),
});
export type JoinAddress = z.infer<typeof JoinAddressSchema>;
