import { expect, type Page } from "@playwright/test";
import { HOST_PIN, openHost } from "../support/party";
import { addSong, joinParty, openQueue, queueRow } from "../support/phone";
import { Given, Then, When, type People } from "./fixtures";

const SONG_TIMEOUT = 60_000;

const tv = (people: People) => people.get("TV");
const hostPage = (people: People) => people.get("Host");

// ---- Guests ----

Given("{string} has joined the party", async ({ people, room }, name) => {
  await joinParty(await people.get(name), name, room.code);
});

When("{string} adds {string} to the queue", async ({ people }, name, title) => {
  await addSong(await people.get(name), title);
});

When(
  "{string} tries to add {string} to the queue",
  async ({ people }, name, title) => {
    const page = await people.get(name);
    await page.getByTestId("search-tab").click();
    await page.getByTestId("search-input").fill(title);
    await page
      .getByTestId("search-results")
      .getByTestId("song-item")
      .filter({ hasText: title })
      .first()
      .getByTestId("add-song-button")
      .click();
  }
);

Then("{string} is told {string}", async ({ people }, name, text) => {
  await expect(
    (await people.get(name)).getByTestId("confirmation-dialog")
  ).toContainText(text);
});

Then("{string} sees {string} on stage", async ({ people }, name, title) => {
  const page = await people.get(name);
  await openQueue(page);
  await expect(page.getByTestId("now-playing")).toContainText(title, {
    timeout: SONG_TIMEOUT,
  });
});

Then("{string} sees {string} waiting", async ({ people }, name, title) => {
  const page = await people.get(name);
  await openQueue(page);
  await expect(queueRow(page, title)).toBeVisible();
});

Then(
  "{string} sees the waiting songs by {string}",
  async ({ people }, name, singers) => {
    const page = await people.get(name);
    await openQueue(page);
    const expected = singers.split(",").map((s: string) => s.trim());
    await expect(page.getByTestId("added-by")).toHaveCount(expected.length);
    const shown = await page.getByTestId("added-by").allTextContents();
    expect(shown.map(s => s.replace(/^\S+\s+/, "").split(" · ")[0])).toEqual(
      expected
    );
  }
);

Then("{string} sees the song paused", async ({ people }, name) => {
  const page = await people.get(name);
  await openQueue(page);
  await expect(page.getByTestId("now-playing")).toContainText("Paused");
});

When("{string} cheers {string}", async ({ people }, name, emoji) => {
  const page = await people.get(name);
  await page.getByRole("button", { name: `Cheer ${emoji}` }).click();
  await page.getByRole("button", { name: `Cheer ${emoji}` }).click();
});

When(
  "{string} cheers {string} {int} times in a row",
  async ({ people }, name, emoji, times: number) => {
    const button = (await people.get(name)).getByRole("button", {
      name: `Cheer ${emoji}`,
    });
    for (let i = 0; i < times; i++) await button.click();
  }
);

When(
  "{string} cheers {string} from the full-screen cheer page",
  async ({ people }, name, emoji) => {
    const page = await people.get(name);
    await page.getByTestId("cheer-page-open").click();
    const cheerPage = page.getByTestId("cheer-page");
    await cheerPage.getByRole("button", { name: `Cheer ${emoji}` }).click();
    await cheerPage.getByRole("button", { name: `Cheer ${emoji}` }).click();
    await cheerPage.getByTestId("cheer-page-close").click();
    await expect(cheerPage).toBeHidden();
  }
);

When("{string} votes to skip", async ({ people }, name) => {
  const page = await people.get(name);
  // The skip vote is on the Queue tab, away from the cheer buttons.
  await page.getByTestId("queue-tab").click();
  await page.getByTestId("vote-skip-button").click();
  await expect(page.getByTestId("vote-skip-button")).toHaveText(
    "You voted to skip"
  );
});

Then("{string} can't vote to skip", async ({ people }, name) => {
  const page = await people.get(name);
  await expect(page.getByTestId("cheer-pad")).toContainText("You're on!");
  await page.getByTestId("queue-tab").click();
  await expect(page.getByTestId("now-playing")).toBeVisible();
  await expect(page.getByTestId("vote-skip-button")).toHaveCount(0);
});

// ---- TV ----

Given("the TV is open", async ({ people, room }) => {
  const page = await tv(people);
  await page.goto(`/tv?room=${room.code}`);
  await expect(page.getByTestId("tv-interface")).toBeVisible();
});

Then("the TV shows the lobby", async ({ people }) => {
  await expect((await tv(people)).getByTestId("waiting-screen")).toBeVisible({
    timeout: 30_000,
  });
});

Then(
  "the TV lobby shows the room code and QR code",
  async ({ people, room }) => {
    const page = await tv(people);
    await expect(page.getByTestId("room-code")).toHaveText(room.code);
    await expect(page.getByTestId("qr-code")).toBeVisible();
  }
);

Then("the TV lobby lists {string}", async ({ people }, name) => {
  await expect((await tv(people)).getByTestId("lobby-guests")).toContainText(
    name
  );
});

Then("the TV is connected", async ({ people }) => {
  await expect((await tv(people)).getByTestId("connection-status")).toHaveText(
    "Connected"
  );
});

/** The bumper is short at the test time scale, so either screen counts. */
Then("the TV shows {string} coming up", async ({ people }, title) => {
  const page = await tv(people);
  await expect(
    page
      .getByTestId("next-song-title")
      .filter({ hasText: title })
      .or(page.getByTestId("current-song-title").filter({ hasText: title }))
  ).toBeVisible({ timeout: 30_000 });
});

Then("the TV shows the {string} countdown", async ({ people }, title) => {
  const page = await tv(people);
  await expect(page.getByTestId("next-song-title")).toHaveText(title);
  await expect(page.getByTestId("countdown-timer")).toHaveText(/^\d+$/);
});

Then("the TV is playing {string}", async ({ people }, title) => {
  await expect((await tv(people)).getByTestId("current-song-title")).toHaveText(
    title,
    { timeout: 30_000 }
  );
});

Then("the TV shows the lyrics and progress", async ({ people }) => {
  const page = await tv(people);
  await expect(page.getByTestId("lyrics-display")).toBeVisible();
  await expect(page.getByTestId("current-lyric")).toBeVisible();
  await expect(page.getByTestId("playback-progress")).toBeVisible();
});

Then("the TV playback time moves past {string}", async ({ people }, time) => {
  const current = (await tv(people)).getByTestId("playback-current-time");
  await expect(current).not.toHaveText(time, { timeout: 15_000 });
});

Then("the TV playback time is at least {string}", async ({ people }, time) => {
  const seconds = (t: string) => {
    const [m, s] = t.split(":").map(Number);
    return m * 60 + s;
  };
  const current = (await tv(people)).getByTestId("playback-current-time");
  await expect
    .poll(async () => seconds((await current.textContent()) ?? "0:00"), {
      timeout: 15_000,
    })
    .toBeGreaterThanOrEqual(seconds(time));
});

Then("the TV shows the video placeholder", async ({ people }) => {
  await expect((await tv(people)).getByTestId("video-placeholder")).toBeVisible(
    { timeout: 30_000 }
  );
});

Then("the TV shows the song as paused", async ({ people }) => {
  await expect(
    (await tv(people)).getByTestId("paused-indicator")
  ).toBeVisible();
});

Then("the TV shows the song as playing", async ({ people }) => {
  await expect((await tv(people)).getByTestId("paused-indicator")).toBeHidden();
});

Then("the TV shows the score", async ({ people }) => {
  const page = await tv(people);
  await expect(page.getByTestId("rating-animation")).toBeVisible({
    timeout: SONG_TIMEOUT,
  });
  await expect(page.getByTestId("performance-rating")).toHaveText(
    /^[A-F][+-]?$/
  );
});

Then("the TV shows a {string} cheer", async ({ people }, emoji) => {
  await expect(
    (await tv(people)).getByTestId("cheer-floater").filter({ hasText: emoji })
  ).not.toHaveCount(0, { timeout: 15_000 });
});

Then("the TV blows up into the hype blast", async ({ people }) => {
  await expect((await tv(people)).getByTestId("hype-blast")).toBeVisible({
    timeout: 15_000,
  });
});

Then("the TV counts a skip vote", async ({ people }) => {
  await expect((await tv(people)).getByTestId("tv-skip-votes")).toContainText(
    "Skip votes: 1 of"
  );
});

Then("the TV shows the stopped screen", async ({ people }) => {
  await expect((await tv(people)).getByTestId("stopped-screen")).toBeVisible();
});

When("I press {string} on the TV", async ({ people }, key) => {
  await (await tv(people)).keyboard.press(key);
});

Then("the TV shows the host controls", async ({ people }) => {
  await expect((await tv(people)).getByTestId("host-controls")).toBeVisible();
});

Then("the TV hides the host controls", async ({ people }) => {
  await expect((await tv(people)).getByTestId("host-controls")).toBeHidden();
});

When("I unlock the TV's host controls", async ({ people }) => {
  await unlock(await tv(people));
  await expect(
    (await tv(people)).getByTestId("playback-controls")
  ).toBeVisible();
});

When("I press pause in the TV's host controls", async ({ people }) => {
  const page = await tv(people);
  await expect(page.getByTestId("play-pause-button")).toHaveText("Pause");
  await page.getByTestId("play-pause-button").click();
});

// ---- Host page ----

async function unlock(page: Page, pin = HOST_PIN) {
  await page.getByTestId("pin-input").fill(pin);
  await page.getByTestId("unlock-button").click();
}

Given("the host page is open", async ({ people, room }) => {
  const page = await hostPage(people);
  await page.goto(`/admin?room=${room.code}`);
  await expect(page.getByTestId("admin-unlock")).toBeVisible();
});

Given("the host has unlocked the host page", async ({ people, room }) => {
  const page = await hostPage(people);
  await page.goto(`/admin?room=${room.code}`);
  await unlock(page);
  await expect(page.getByTestId("admin-interface")).toBeVisible();
});

Given("the TV is opened without its room code", async ({ people }) => {
  const page = await tv(people);
  await page.goto("/tv");
  await expect(page.getByTestId("screen-setup")).toBeVisible();
});

When("the TV is given the room code", async ({ people, room }) => {
  const page = await tv(people);
  await page.getByTestId("room-code-input").fill(room.code.toLowerCase());
  await page.getByTestId("room-code-button").click();
});

Then("the TV address keeps the room code", async ({ people, room }) => {
  const page = await tv(people);
  await expect(page).toHaveURL(new RegExp(`[?&]room=${room.code}`));
});

Then("the host page asks for the host PIN", async ({ people }) => {
  await expect(
    (await hostPage(people)).getByTestId("host-unlock")
  ).toContainText("Enter the host PIN");
});

When("the host enters the PIN {string}", async ({ people }, pin) => {
  await unlock(await hostPage(people), pin);
});

When("the host enters the right PIN", async ({ people }) => {
  await unlock(await hostPage(people));
});

Then("the host page shows the PIN error {string}", async ({ people }, text) => {
  await expect((await hostPage(people)).getByTestId("pin-error")).toContainText(
    text
  );
});

Then("the host page shows its tabs", async ({ people }) => {
  const page = await hostPage(people);
  for (const tab of ["playback", "queue", "status"]) {
    await expect(page.getByTestId(`admin-tab-${tab}`)).toBeVisible();
  }
});

const TABS: Record<string, string> = {
  Playback: "admin-tab-playback",
  Queue: "admin-tab-queue",
  Party: "admin-tab-status",
  "TVs & hosts": "admin-tab-screens",
};

When("the host opens the {string} tab", async ({ people }, tab) => {
  await (await hostPage(people)).getByTestId(TABS[tab]).click();
});

Then(
  "the party status shows the room code and {int} song(s) waiting",
  async ({ people, room }, count) => {
    const page = await hostPage(people);
    await expect(page.getByTestId("room-code")).toHaveText(room.code);
    await expect(page.getByTestId("queue-count")).toHaveText(String(count));
    await expect(page.getByTestId("user-count")).toContainText(" of ");
  }
);

Then("the host queue is empty", async ({ people }) => {
  await expect(
    (await hostPage(people)).getByTestId("admin-queue-empty")
  ).toBeVisible();
});

Then("the host queue lists {string}", async ({ people }, titles) => {
  const rows = (await hostPage(people)).getByTestId("admin-queue-item");
  const expected = titles.split(",").map((t: string) => t.trim());
  await expect(rows).toHaveCount(expected.length);
  for (const [i, title] of expected.entries()) {
    await expect(rows.nth(i)).toContainText(title);
  }
});

function hostRow(page: Page, title: string) {
  return page.getByTestId("admin-queue-item").filter({ hasText: title });
}

When("the host moves {string} up", async ({ people }, title) => {
  await hostRow(await hostPage(people), title)
    .getByTestId("move-up-button")
    .click();
});

When("the host moves {string} down", async ({ people }, title) => {
  await hostRow(await hostPage(people), title)
    .getByTestId("move-down-button")
    .click();
});

When("the host removes {string}", async ({ people }, title) => {
  await hostRow(await hostPage(people), title)
    .getByTestId("admin-remove-song")
    .click();
});

Then(
  "the host page shows {string} as {string}",
  async ({ people }, title, status) => {
    const page = await hostPage(people);
    await expect(page.getByTestId("playback-status")).toHaveText(status, {
      timeout: 30_000,
    });
    await expect(page.getByTestId("current-song-title")).toContainText(title);
  }
);

Then("the host page shows {string}", async ({ people }, status) => {
  await expect(
    (await hostPage(people)).getByTestId("playback-status")
  ).toHaveText(status, { timeout: 30_000 });
});

const BUTTONS: Record<string, string> = {
  pause: "play-pause-button",
  play: "play-pause-button",
  restart: "restart-song-button",
  skip: "skip-button",
  stop: "emergency-stop-button",
  mute: "mute-button",
};

When("the host presses {word}", async ({ people }, button) => {
  const page = await hostPage(people);
  if (button === "pause" || button === "play") {
    await expect(page.getByTestId("play-pause-button")).toContainText(
      button === "pause" ? "Pause" : "Play"
    );
  }
  await page.getByTestId(BUTTONS[button]).click();
});

When("the host seeks to the end of the song", async ({ people }) => {
  const slider = (await hostPage(people)).getByTestId("seek-slider");
  await slider.focus();
  await slider.press("End");
});

When("the host seeks to {string}", async ({ people }, time) => {
  const [m, s] = time.split(":").map(Number);
  const slider = (await hostPage(people)).getByTestId("seek-slider");
  await slider.fill(String(m * 60 + s));
  // The slider commits on key-up or pointer-up, like a person letting go.
  await slider.press("Shift");
});

When("the host turns the volume down to half", async ({ people }) => {
  const slider = (await hostPage(people)).getByTestId("volume-slider");
  await slider.focus();
  for (let i = 0; i < 10; i++) await slider.press("ArrowLeft");
});

Then("the host page shows the volume at half", async ({ people }) => {
  await expect(
    (await hostPage(people)).getByTestId("volume-slider")
  ).toHaveValue("0.5");
});

Then("the host page shows the TV as muted", async ({ people }) => {
  await expect(
    (await hostPage(people)).getByTestId("mute-button")
  ).toHaveAttribute("aria-pressed", "true");
});

// ---- Host over the socket (for flows that aren't about the host page) ----

When("the host skips the song", async () => {
  const host = await openHost();
  try {
    const reply = await host.act("skip");
    expect(reply.ok, reply.message).toBe(true);
  } finally {
    host.close();
  }
});
