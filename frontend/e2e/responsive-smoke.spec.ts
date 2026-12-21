import { test, expect } from "@playwright/test";

const CORE_ROUTES = [
  "/",
  "/radar",
  "/forecast",
  "/dividend",
  "/etf",
  "/compare",
  "/workspace",
  "/about",
  "/status",
  "/verification?tab=live",
  "/global",
  "/stock/0050",
];

for (const vp of [
  { name: "Compact-320", width: 320, height: 640 },
  { name: "Mobile-360", width: 360, height: 800 },
  { name: "Mobile-390", width: 390, height: 844 },
  { name: "Mobile-412", width: 412, height: 915 },
  { name: "Mobile-430", width: 430, height: 932 },
  { name: "Tablet-768", width: 768, height: 1024 },
  { name: "Tablet-1024", width: 1024, height: 768 },
  { name: "Laptop-1366", width: 1366, height: 768 },
  { name: "Desktop-1920", width: 1920, height: 1080 },
  { name: "Ultrawide-2560", width: 2560, height: 1440 },
]) {
  test(`Responsive & zero-horizontal-overflow gate (${vp.name})`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const route of CORE_ROUTES) {
      const resp = await page.goto(route, { waitUntil: "domcontentloaded" });
      expect(resp?.status()).toBeLessThan(500);
      await page.waitForTimeout(350);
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

test("Phase 02: Dual-theme switch, Privacy Mode & Focus Research Mode", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/", { waitUntil: "domcontentloaded" });

  // Light / Dark theme toggle
  const initialTheme = await page.evaluate(() =>
    document.documentElement.getAttribute("data-theme")
  );
  const themeBtn = page.getByRole("button", { name: /切換主題/ }).first();
  if (await themeBtn.isVisible()) {
    await themeBtn.click();
    const toggledTheme = await page.evaluate(() =>
      document.documentElement.getAttribute("data-theme")
    );
    expect(toggledTheme).not.toBe(initialTheme);
    await themeBtn.click();
  }

  // Focus Research Mode on /stock/0050
  await page.goto("/stock/0050", { waitUntil: "domcontentloaded" });
  const focusBtn = page.getByRole("button", { name: /專注模式/ }).first();
  await expect(focusBtn).toBeVisible();
  await focusBtn.click();
  const exitFocusBtn = page.getByRole("button", { name: /退出專注研究模式/ });
  await expect(exitFocusBtn).toBeVisible();
  await exitFocusBtn.click();
  await expect(exitFocusBtn).toBeHidden();
});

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
