// Whether the TV's browser lets the page play sound on its own. Browsers block
// sound until someone clicks or presses a key, unless the site is allowed to
// autoplay (a site setting, or a kiosk flag): then the TV starts with sound.

type PolicyNavigator = Navigator & {
  getAutoplayPolicy?: (
    type: "mediaelement" | "audiocontext"
  ) => "allowed" | "allowed-muted" | "disallowed";
};

/** How long a sound check waits for the browser before calling it blocked. */
const RESUME_WAIT_MS = 300;

/**
 * True if this page may play sound without a click. Asks the browser where it
 * can tell (Firefox); elsewhere, a silent audio context that starts running means
 * yes. Never throws.
 */
export async function soundAutoplayAllowed(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const nav = navigator as PolicyNavigator;
  if (typeof nav.getAutoplayPolicy === "function") {
    return nav.getAutoplayPolicy("mediaelement") === "allowed";
  }
  const Context = window.AudioContext;
  if (typeof Context !== "function") return false;
  let context: AudioContext | null = null;
  try {
    context = new Context();
    if (context.state !== "running") {
      const wait = new Promise(r => setTimeout(r, RESUME_WAIT_MS));
      await Promise.race([context.resume(), wait]);
    }
    return context.state === "running";
  } catch {
    return false;
  } finally {
    void context?.close().catch(() => {});
  }
}
