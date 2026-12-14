// What a guest does on the phone page, shared by the single- and multi-user steps.
import { expect, type Page } from "@playwright/test";

export async function joinParty(page: Page, name: string, roomCode: string) {
  await page.goto(`/?room=${roomCode}`);
  await page.getByTestId("username-input").fill(name);
  await expect(page.getByTestId("room-code-input")).toHaveValue(roomCode);
  await page.getByTestId("join-session-button").click();
  await expect(page.getByTestId("search-content")).toBeVisible();
  await expect(page.getByTestId("connection-status")).toContainText(name);
}

/** Searches for the title, taps add, and returns the confirmation text. */
export async function addSong(
  page: Page,
  title: string,
  expected = "Added to the queue!"
): Promise<string> {
  await page.getByTestId("search-tab").click();
  await page.getByTestId("search-input").fill(title);
  const row = page
    .getByTestId("search-results")
    .getByTestId("song-item")
    .filter({ hasText: title })
    .first();
  await row.getByTestId("add-song-button").click();
  const dialog = page.getByTestId("confirmation-dialog");
  await expect(dialog).toContainText(expected);
  const text = (await dialog.textContent()) ?? "";
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  return text;
}

export async function openQueue(page: Page) {
  await page.getByTestId("queue-tab").click();
  await expect(page.getByTestId("queue-content")).toBeVisible();
}

/** The song on stage, then the waiting songs, as the phone shows them. */
export function queueRow(page: Page, title: string) {
  return page.getByTestId("queue-item").filter({ hasText: title });
}
