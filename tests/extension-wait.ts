import type { Page } from "playwright";
import { setTimeout } from "node:timers/promises";

// Await the actual async Chrome API result on each poll.
export async function waitForExtension(
  page: Page,
  check: () => Promise<boolean>,
) {
  const deadline = Date.now() + 8000;
  while (!(await page.evaluate(check))) {
    if (Date.now() >= deadline)
      throw Error("Extension check timed out: " + check);
    await setTimeout(50);
  }
}
