import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { footerLinks, supportLabel } from "./monetization-page.mjs";

// npm run test:browser with Playwright Chromium or CHROMIUM_EXECUTABLE_PATH.
test("support and footer links are visible and actionable on desktop and mobile", async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, javaScriptEnabled: false });
  await page.goto(new URL("../index.html", import.meta.url).href);
  assert.ok(await page.locator('link[rel="stylesheet"]').evaluate((link) => link.sheet !== null), "Stylesheet loaded");
  assert.equal(await page.locator('a[href*="steampowered.com" i]').count(), 0);

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const [name, href] of [[supportLabel, "support.html"], ...footerLinks]) {
      const section = page.locator(name === supportLabel ? "main" : "footer nav");
      const link = section.getByRole("link", { name, exact: true });
      const description = name + " at " + width + "px";
      assert.equal(await link.count(), 1, description);
      assert.equal(await link.getAttribute("href"), href, description);
      assert.ok(await link.isVisible(), description);
      assert.ok(await link.evaluate((el) => el.checkVisibility({ opacityProperty: true })), description);
      // Exercise hit testing and scrolling without following any links.
      await link.click({ trial: true, timeout: 3000 });
    }
  }
});
