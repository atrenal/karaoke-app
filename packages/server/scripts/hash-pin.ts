// Prints an ADMIN_PIN_HASH value for a PIN, so the plaintext PIN never has to live
// in the server's environment:  node packages/server/scripts/hash-pin.ts 4821
import { PinSchema } from "@karaoke/shared";
import { hashPin } from "../src/auth/secrets.ts";

const pin = process.argv[2] ?? "";
if (!PinSchema.safeParse(pin).success) {
  console.error("Usage: npm run hash-pin -- <4-8 digit PIN>");
  process.exit(1);
}
console.log(hashPin(pin));
