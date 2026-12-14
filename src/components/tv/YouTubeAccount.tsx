"use client";

/** Google's sign-in, then YouTube. The TV's browser keeps the sign-in for months. */
export const YOUTUBE_SIGN_IN_URL =
  "https://accounts.google.com/ServiceLogin?service=youtube&continue=" +
  encodeURIComponent("https://www.youtube.com/");
/** Shows which account is signed in and whether it has Premium. */
export const YOUTUBE_ACCOUNT_URL = "https://www.youtube.com/paid_memberships";

const BUTTON =
  "w-full rounded-lg bg-gray-800 py-3 font-semibold hover:bg-gray-700 focus:ring-2 focus:ring-purple-400";

/**
 * In the TV's host panel: sign this browser in to YouTube once, so a Premium
 * account plays the party's videos without ads. Opens in a new tab; closing it
 * comes back to the party.
 */
export function YouTubeAccount({
  open = (url: string, target: string) => void window.open(url, target),
}: {
  open?: (url: string, target: string) => void;
}) {
  return (
    <section data-testid="youtube-account" className="space-y-2">
      <h3 className="font-semibold">YouTube on this TV</h3>
      <p className="text-sm text-gray-400">
        Sign in once with a YouTube Premium account to play songs without ads.
        This browser stays signed in. Close the new tab to come back here.
      </p>
      <button
        type="button"
        data-testid="youtube-sign-in"
        onClick={() => open(YOUTUBE_SIGN_IN_URL, "_blank")}
        className={BUTTON}
      >
        Sign in to YouTube
      </button>
      <button
        type="button"
        data-testid="youtube-check-account"
        onClick={() => open(YOUTUBE_ACCOUNT_URL, "_blank")}
        className={BUTTON}
      >
        Check which account and Premium
      </button>
    </section>
  );
}
