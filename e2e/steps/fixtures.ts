import type { BrowserContext, Page } from "@playwright/test";
import { test as base, createBdd } from "playwright-bdd";
import { resetRoom } from "../support/party";

/** Named people each get their own browser context: their own guest, their own storage. */
export type People = { get(name: string): Promise<Page> };

export const test = base.extend<{ room: { code: string }; people: People }>({
  // Every scenario starts in an empty lobby; the room code comes with it.
  room: [
    async ({}, use) => {
      await use({ code: await resetRoom() });
    },
    { auto: true },
  ],
  people: async ({ browser }, use) => {
    const contexts: BrowserContext[] = [];
    const pages = new Map<string, Page>();
    await use({
      async get(name) {
        let page = pages.get(name);
        if (!page) {
          const context = await browser.newContext();
          contexts.push(context);
          page = await context.newPage();
          pages.set(name, page);
        }
        return page;
      },
    });
    for (const context of contexts) await context.close();
  },
});

export const { Given, When, Then } = createBdd(test);
