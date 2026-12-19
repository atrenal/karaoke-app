// Host queue controls and party settings: the phone's host link, play next, drag
// to reorder, the guest list, the gap between songs and ending the party.
import { expect, type Page } from "@playwright/test";
import { addSong } from "../support/phone";
import { Then, When, type People } from "./fixtures";

const hostPage = (people: People) => people.get("Host");

function hostRow(page: Page, title: string) {
  return page.getByTestId("admin-queue-item").filter({ hasText: title });
}

When("{string} opens the host link", async ({ people }, name) => {
  await (await people.get(name)).getByTestId("host-link").click();
});

Then("{string} is asked for the host PIN", async ({ people }, name) => {
  const page = await people.get(name);
  await expect(page).toHaveURL(/\/admin\?room=[A-Z]{4}/);
  await expect(page.getByTestId("admin-unlock")).toBeVisible();
  await expect(page.getByTestId("admin-interface")).toBeHidden();
});

When("the host plays {string} next", async ({ people }, title) => {
  await hostRow(await hostPage(people), title)
    .getByTestId("play-next-button")
    .click();
});

When("the host drags {string} to the top", async ({ people }, title) => {
  const page = await hostPage(people);
  const handle = hostRow(page, title).getByTestId("drag-handle");
  const from = (await handle.boundingBox())!;
  const top = (await page
    .getByTestId("admin-queue-item")
    .first()
    .boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, top.y + 2, { steps: 8 });
  await page.mouse.up();
});

Then(
  "the guest list shows {string} with {int} song(s) waiting",
  async ({ people }, name, count) => {
    // Online guests come first; earlier scenarios' guests are offline.
    const row = (await hostPage(people))
      .getByTestId("guest-row")
      .filter({ hasText: name })
      .first();
    await expect(row).toContainText(
      `${count} ${count === 1 ? "song" : "songs"} waiting`
    );
  }
);

const SECONDS: Record<string, string> = { Skip: "0" };

When(
  "the host sets the up next screen to {string}",
  async ({ people }, choice) => {
    const select = (await hostPage(people)).getByTestId("bumper-seconds");
    await select.selectOption(SECONDS[choice] ?? choice);
    await expect(select).toHaveValue(SECONDS[choice] ?? choice);
  }
);

When("the host reloads the host page", async ({ people }) => {
  const page = await hostPage(people);
  await page.reload();
  await expect(page.getByTestId("admin-interface")).toBeVisible();
});

Then("the up next screen is set to {string}", async ({ people }, choice) => {
  await expect(
    (await hostPage(people)).getByTestId("bumper-seconds")
  ).toHaveValue(SECONDS[choice] ?? choice);
});

Then(
  "the TV's host controls show the scrubber and {string} waiting",
  async ({ people }, title) => {
    const panel = (await people.get("TV")).getByTestId("host-controls");
    await expect(panel.getByTestId("seek-slider")).toBeVisible({
      timeout: 30_000,
    });
    await expect(panel.getByTestId("admin-queue-item")).toContainText([title]);
    await expect(panel.getByTestId("song-gap")).toBeVisible();
  }
);

When("the host ends the party with a new room code", async ({ people }) => {
  const page = await hostPage(people);
  await page.getByTestId("end-party-button").click();
  await expect(page.getByTestId("new-room-code")).toBeChecked();
  await page.getByTestId("confirm-end-party").click();
});

Then("{string} sees that the party's over", async ({ people }, name) => {
  await expect(
    (await people.get(name)).getByTestId("status-ended")
  ).toBeVisible();
});

Then("the host page shows a new room code", async ({ people, room }) => {
  const page = await hostPage(people);
  await expect(page.getByTestId("end-party-result")).toContainText("room code");
  await expect(page.getByTestId("room-code")).not.toHaveText(room.code);
  await expect(page.getByTestId("guest-list-empty")).toBeVisible();
});

When("the host turns on song approval", async ({ people }) => {
  const toggle = (await hostPage(people)).getByTestId("approval-toggle");
  await toggle.click();
  await expect(toggle).toBeChecked();
});

When("{string} asks for {string}", async ({ people }, name, title) => {
  await addSong(await people.get(name), title, "Sent to the host");
});

Then(
  "{string} sees {string} waiting for approval",
  async ({ people }, name, title) => {
    const page = await people.get(name);
    await page.getByTestId("queue-tab").click();
    await expect(
      page.getByTestId("my-request").filter({ hasText: title })
    ).toContainText("Waiting for the host to approve");
  }
);

When("the host approves {string}", async ({ people }, title) => {
  await (await hostPage(people))
    .getByTestId("song-request")
    .filter({ hasText: title })
    .getByTestId("approve-song-button")
    .click();
});

When("the host turns on the soundboard", async ({ people }) => {
  const toggle = (await hostPage(people)).getByTestId("soundboard-toggle");
  await toggle.click();
  await expect(toggle).toBeChecked();
});

Then("{string} has no soundboard", async ({ people }, name) => {
  const page = await people.get(name);
  await expect(page.getByTestId("search-content")).toBeVisible();
  await expect(page.getByTestId("soundboard")).toBeHidden();
});

When("{string} plays the {string} sound", async ({ people }, name, sound) => {
  const page = await people.get(name);
  await page
    .getByTestId("soundboard")
    .getByRole("button", { name: new RegExp(sound) })
    .click();
});

Then(
  "the TV shows {string} played by {string}",
  async ({ people }, sound, name) => {
    const tv = await people.get("TV");
    await expect(tv.getByTestId("tv-sound-chip")).toContainText(
      `${sound} · ${name}`
    );
  }
);

When("the host disconnects TV {int}", async ({ people }, number) => {
  const row = (await hostPage(people)).locator(
    `[data-testid="tv-row"][data-tv-number="${number}"]`
  );
  const kick = row.getByTestId("tv-kick");
  await kick.click();
  await expect(kick).toHaveAttribute("data-armed", "true");
  await kick.click();
});

Then("the TV says the host disconnected it", async ({ people }) => {
  await expect(
    (await people.get("TV")).getByTestId("status-tv-removed")
  ).toBeVisible();
});

When("the host announces {string}", async ({ people }, text) => {
  const page = await hostPage(people);
  await page.getByTestId("announce-input").fill(text);
  await page.getByTestId("announce-button").click();
});

Then("the TV shows the announcement {string}", async ({ people }, text) => {
  await expect(
    (await people.get("TV")).getByTestId("tv-announcement")
  ).toContainText(text);
});

When("the host closes the queue", async ({ people }) => {
  const toggle = (await hostPage(people)).getByTestId("queue-lock-toggle");
  await toggle.click();
  await expect(toggle).toBeChecked();
});

Then("{string} sees that the queue is closed", async ({ people }, name) => {
  await expect(
    (await people.get(name)).getByTestId("queue-locked-banner")
  ).toBeVisible();
});
