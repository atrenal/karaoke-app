import { expect } from "@playwright/test";
import { addSong, joinParty, openQueue, queueRow } from "../support/phone";
import { Given, Then, When } from "./fixtures";

// ---- Joining ----

Given("I open the phone page without a session", async ({ page }) => {
  await page.goto("/");
});

Given("I open the join link from the TV", async ({ page, room }) => {
  await page.goto(`/?room=${room.code}`);
});

Given("I have joined the party as {string}", async ({ page, room }, name) => {
  await joinParty(page, name, room.code);
});

Then("I see the join form", async ({ page }) => {
  await expect(page.getByTestId("user-setup")).toBeVisible();
  await expect(page.getByTestId("username-input")).toBeVisible();
  await expect(page.getByTestId("room-code-input")).toBeVisible();
});

Then("the join button is disabled", async ({ page }) => {
  await expect(page.getByTestId("join-session-button")).toBeDisabled();
});

Then("the room code is filled in", async ({ page, room }) => {
  await expect(page.getByTestId("room-code-input")).toHaveValue(room.code);
});

When(
  "I join as {string} with the room code {string}",
  async ({ page }, name, code) => {
    await page.getByTestId("username-input").fill(name);
    await page.getByTestId("room-code-input").fill(code);
    await page.getByTestId("join-session-button").click();
  }
);

Then("I see the join error {string}", async ({ page }, message) => {
  await expect(page.getByTestId("setup-error")).toContainText(message);
  await expect(page.getByTestId("user-setup")).toBeVisible();
});

Then("I am connected as {string}", async ({ page }, name) => {
  await expect(page.getByTestId("connection-status")).toHaveText(
    `Connected as 🎤 ${name}`
  );
});

When(
  "I change my profile to {string} with the icon {string}",
  async ({ page }, name, icon) => {
    await page.getByTestId("edit-profile-button").click();
    await page.getByTestId("profile-name-input").fill(name);
    await page.getByRole("button", { name: `Icon ${icon}` }).click();
    await page.getByTestId("profile-save-button").click();
    await expect(page.getByTestId("profile-editor")).toBeHidden();
  }
);

Then(
  "I am connected as {string} with the icon {string}",
  async ({ page }, name, icon) => {
    await expect(page.getByTestId("connection-status")).toHaveText(
      `Connected as ${icon} ${name}`
    );
  }
);

When("I reload the page", async ({ page }) => {
  await page.reload();
});

Then("I am still in the party", async ({ page }) => {
  await expect(page.getByTestId("search-content")).toBeVisible();
  await expect(page.getByTestId("user-setup")).toBeHidden();
});

// ---- Finding songs ----

Then("I see the artists in the catalog", async ({ page }) => {
  await expect(
    page.getByTestId("artist-item").filter({ hasText: "Soundcheck" })
  ).toBeVisible();
  expect(await page.getByTestId("artist-item").count()).toBeGreaterThan(3);
});

When("I open the artist {string}", async ({ page }, artist) => {
  await page.getByTestId("artist-item").filter({ hasText: artist }).click();
});

Then("I see the song {string}", async ({ page }, title) => {
  await expect(
    page.getByTestId("artist-songs").getByTestId("song-title")
  ).toContainText([title]);
});

When("I go back to the artists", async ({ page }) => {
  await page.getByTestId("back-button").click();
});

When("I search for {string}", async ({ page }, query) => {
  await page.getByTestId("search-input").fill(query);
});

Then("the search results include {string}", async ({ page }, title) => {
  await expect(
    page.getByTestId("search-results").getByTestId("song-title")
  ).toContainText([title]);
});

Then("I see no search results", async ({ page }) => {
  await expect(page.getByTestId("no-results")).toBeVisible();
});

// ---- Queueing ----

When("I add {string} to the queue", async ({ page }, title) => {
  await addSong(page, title);
});

When(
  "I add {string} and it is confirmed as number {int}",
  async ({ page }, title, position) => {
    const text = await addSong(page, title);
    expect(text).toContain(`${title} is number ${position}`);
  }
);

When("I open the queue tab", async ({ page }) => {
  await openQueue(page);
});

Then("my queue is empty", async ({ page }) => {
  await expect(page.getByTestId("empty-queue")).toBeVisible();
});

Then("I see {string} on stage", async ({ page }, title) => {
  await expect(page.getByTestId("now-playing")).toContainText(title);
});

Then("my queue lists {string}", async ({ page }, title) => {
  await expect(queueRow(page, title)).toBeVisible();
});

When("I remove {string} from the queue", async ({ page }, title) => {
  await queueRow(page, title).getByTestId("remove-song-button").click();
});

Then("my queue no longer lists {string}", async ({ page }, title) => {
  await expect(queueRow(page, title)).toHaveCount(0);
});

// ---- My Songs ----

When("I open My Songs", async ({ page }) => {
  await page.getByTestId("my-songs-tab").click();
});

const SECTIONS: Record<string, string> = {
  "Recently added": "history-section",
  Favourites: "favorites-section",
};

Then(
  "My Songs lists {string} under {string}",
  async ({ page }, title, section) => {
    await expect(page.getByTestId(SECTIONS[section])).toContainText(title);
  }
);

When("I mark {string} as a favourite", async ({ page }, title) => {
  await page
    .getByTestId("song-history-item")
    .filter({ hasText: title })
    .getByTestId("favorite-button")
    .click();
});

When("I queue {string} again from My Songs", async ({ page }, title) => {
  await page
    .getByTestId("song-history-item")
    .filter({ hasText: title })
    .getByTestId("requeue-button")
    .click();
  const dialog = page.getByTestId("confirmation-dialog");
  await expect(dialog).toContainText("Added to the queue!");
  await dialog.getByRole("button", { name: "Close" }).click();
});
