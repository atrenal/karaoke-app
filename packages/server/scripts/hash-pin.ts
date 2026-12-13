// Prints an ADMIN_PIN_HASH value for a PIN, so the plaintext PIN never has to live
// in the server's environment. The PIN is read from a prompt, or from stdin when
// piped, never from argv (which other users can see in `ps` and shell history):
//   npm run hash-pin
//   docker run --rm -it <image> node packages/server/scripts/hash-pin.ts
import { createInterface } from "node:readline/promises";
import { PinSchema } from "@karaoke/shared";
import { hashPin } from "../src/auth/secrets.ts";

async function readPin(): Promise<string> {
  if (process.stdin.isTTY) {
    const rl = createInterface({
      input: process.stdin,
      output: process.stderr,
    });
    const answer = await rl.question("Host PIN (4-8 digits): ");
    rl.close();
    return answer.trim();
  }
  let text = "";
  for await (const chunk of process.stdin) text += String(chunk);
  return text.trim();
}

if (process.argv.length > 2) {
  console.error("Don't pass the PIN as an argument; type it at the prompt.");
  process.exit(1);
}
const pin = await readPin();
if (!PinSchema.safeParse(pin).success) {
  console.error("The PIN must be 4-8 digits.");
  process.exit(1);
}
console.log(await hashPin(pin));
