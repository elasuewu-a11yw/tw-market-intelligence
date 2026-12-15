import { test, expect } from "@playwright/test";

const CORE_ROUTES = [
  "/",
  "/radar",
  "/forecast",
  "/dividend",
  "/status",
  "/verification?tab=live",
  "/global",
  "/stock/0050",
];

for (const vp of [
  { name: "Desktop-1440", width: 1440, height: 900 },
  { name: "Mobile-390", width: 390, height: 844 },
]) {
  test(`Responsive & zero-horizontal-overflow gate (${vp.name})`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const route of CORE_ROUTES) {
      const resp = await page.goto(route, { waitUntil: "domcontentloaded" });
      expect(resp?.status()).toBeLessThan(500);
      await page.waitForTimeout(600);
      const overflowPx = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(
        overflowPx,
        `Route ${route} at ${vp.width}px overflowed horizontally by ${overflowPx}px`
      ).toBeLessThanOrEqual(2);
    }
  });
}
