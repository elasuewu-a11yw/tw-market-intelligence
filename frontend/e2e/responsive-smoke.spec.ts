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
  { name: "Tablet-768", width: 768, height: 1024 },
  { name: "Mobile-390", width: 390, height: 844 },
  { name: "Compact-320", width: 320, height: 640 },
]) {
  test(`Responsive & zero-horizontal-overflow gate (${vp.name})`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const route of CORE_ROUTES) {
      const resp = await page.goto(route, { waitUntil: "domcontentloaded" });
      expect(resp?.status()).toBeLessThan(500);
      await page.waitForTimeout(500);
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

test("P0 3.1: First-time visitor starts with empty personal portfolio and isolated demo mode", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/dividend", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("您的個人投資組合目前為空白")).toBeVisible();

  const storedBefore = await page.evaluate(() => window.localStorage.getItem("twmi_holdings_ledger"));
  expect(storedBefore).toBeNull();

  await page.getByRole("button", { name: /體驗示範投資組合/ }).first().click();
  await expect(page.getByText("【示範投資組合體驗中】")).toBeVisible();

  // Demo data must NEVER leak into personal localStorage ledger!
  const storedDuringDemo = await page.evaluate(() =>
    window.localStorage.getItem("twmi_holdings_ledger")
  );
  expect(storedDuringDemo).toBeNull();
});
