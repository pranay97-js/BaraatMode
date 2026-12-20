import { expect, test } from "@playwright/test";

test.describe("Baraat Mode Stitch E2E Suite", () => {
  test("Entry -> Host Seed -> Floorplan -> Return Timeline (API-driven + failed replay) -> Replay 409", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Baraat Mode")).toBeVisible();
    await expect(page.getByText("Host Command Center")).toBeVisible();

    await page.getByRole("link", { name: /Host Command Center/i }).click();
    await expect(page).toHaveURL(/\/host/);
    await expect(page.getByText("Simulation mode · No external messages sent")).toBeVisible();

    await page.getByRole("button", { name: /Reset/i }).first().click();
    await expect(page.getByText("12 households")).toBeVisible({ timeout: 10000 });

    await page.getByRole("link", { name: /Hall & Seating/i }).click();
    await expect(page).toHaveURL(/\/host\/hall/);
    await expect(page.locator("svg[aria-label='Interactive Wedding Hall Floorplan']")).toBeVisible();

    // Return Timelines: verified from live backend replay
    await page.getByRole("link", { name: /Return Timelines/i }).click();
    await expect(page).toHaveURL(/\/host\/timelines/);
    await page.getByRole("button", { name: /22:15 Departure/i }).click();
    await expect(page.getByText(/21:25/).first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(/-10m OVERLAP/)).toBeVisible();

    await page.getByRole("button", { name: /22:45 Departure/i }).click();
    await expect(page.getByText(/21:55/).first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(/\+20m MARGIN/)).toBeVisible();

    // Failed replay must preserve prior confirmed +20m timeline and surface alert
    await page.route("**/replay", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "Simulated replay failure" }),
      })
    );
    await page.getByRole("button", { name: /22:15 Departure/i }).click();
    await expect(page.getByRole("alert")).toContainText("preserved prior confirmed timeline");
    await expect(page.getByText(/\+20m MARGIN/)).toBeVisible();
    await page.unroute("**/replay");

    // Chaos Replay 409 check
    await page.getByRole("link", { name: /Scenario Replay/i }).click();
    await expect(page).toHaveURL(/\/host\/replay/);
    await page.getByRole("button", { name: "Execute Scenario" }).nth(4).click();
    await expect(page.getByText(/STALE_PROPOSAL_CONFLICT/)).toBeVisible({ timeout: 10000 });
  });

  test("Independent fresh DB: Gate Usher + Guest dirty-edit preservation + timed RSVP save + Host publish -> Dinner Pass", async ({ browser }) => {
    // 1. Host seeds independently on fresh DB and creates H1 invite
    const hostContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const hostPage = await hostContext.newPage();
    await hostPage.goto("/host");
    await hostPage.getByRole("button", { name: /Reset|Seed/i }).first().click();
    await expect(hostPage.getByText("12 households")).toBeVisible({ timeout: 10000 });

    await hostPage.getByRole("link", { name: /Households/i }).click();
    await expect(hostPage.locator("table tbody tr").first()).toBeVisible({ timeout: 10000 });
    await hostPage.getByRole("button", { name: /Invite/i }).first().click();
    const shareCode = hostPage.locator("code", { hasText: "/g#" }).first();
    await expect(shareCode).toBeVisible({ timeout: 10000 });
    const shareUrl = (await shareCode.innerText()).trim();
    expect(shareUrl).toContain("/g#");

    // 2. Gate Usher isolated context (390px mobile)
    const gateContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const gatePage = await gateContext.newPage();
    await gatePage.goto("/gate");
    await expect(gatePage.getByText("Gate Usher Check-In")).toBeVisible();
    await expect(gatePage.getByText(/Host conflict reasons hidden/i)).toBeVisible();

    // 3. Guest isolated mobile context (375px): #fragment strip, dirty form preservation on focus refresh, timed RSVP save
    const guestContext = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const guestPage = await guestContext.newPage();
    await guestPage.goto(shareUrl);
    await expect(guestPage).toHaveURL(/\/g$/);
    await expect(guestPage.getByText("Aarav & Meera")).toBeVisible({ timeout: 10000 });

    await guestPage.getByRole("button", { name: "5-Step RSVP", exact: true }).click();
    await guestPage.getByRole("button", { name: /Jump to step 4: Return Groups/i }).click();
    const returnAInput = guestPage.getByLabel(/Subgroup A Return/i);
    await returnAInput.fill("2026-12-19T22:45:00+05:30");

    // Trigger focus refresh mid-edit and verify unsaved edit is preserved
    const meRefresh = guestPage.waitForResponse((r) => r.url().includes("/guest/me") && r.status() === 200);
    await guestPage.evaluate(() => window.dispatchEvent(new Event("focus")));
    await meRefresh;
    await expect(returnAInput).toHaveValue("2026-12-19T22:45:00+05:30");
    await expect(guestPage.getByText(/unsaved RSVP edits are preserved/i)).toBeVisible();

    // Complete Step 5 & save timed RSVP (must succeed HTTP 200)
    await guestPage.getByRole("button", { name: /Jump to step 5: Confirm/i }).click();
    const saveRes = guestPage.waitForResponse((r) => r.url().includes("/guest/rsvp") && r.status() === 200);
    await guestPage.getByRole("button", { name: /Confirm & Save RSVP/i }).click();
    await saveRes;
    await expect(guestPage.getByText(/Live Dinner Pass/i)).toBeVisible();

    // 4. Host generates and publishes proposal; Guest refreshes and sees exact wave + table assignment
    await hostPage.getByRole("link", { name: /Proposals/i }).click();
    await hostPage.getByRole("button", { name: /Generate Candidate Proposal/i }).click();
    const publishBtn = hostPage.getByRole("button", { name: /Approve & Publish/i });
    await expect(publishBtn).toBeVisible({ timeout: 10000 });
    await publishBtn.click();
    await expect(hostPage.getByText(/Published .* atomically/i)).toBeVisible({ timeout: 10000 });

    await guestPage.getByRole("button", { name: /Refresh/i }).click();
    await expect(guestPage.getByText(/W[12] • Table T\d+/i)).toBeVisible({ timeout: 10000 });
    await expect(guestPage.getByText(/4 guests/i).first()).toBeVisible();

    // Network loss & reload recovery preserves last confirmed pass, then recovers
    await guestPage.route("**/guest/me*", (route) => route.abort("failed"));
    await guestPage.getByRole("button", { name: /Refresh/i }).click();
    await expect(guestPage.getByText(/showing last confirmed itinerary/i)).toBeVisible({ timeout: 10000 });
    await expect(guestPage.getByText(/W[12] • Table T\d+/i)).toBeVisible();
    await guestPage.unroute("**/guest/me*");
    await guestPage.reload();
    await expect(guestPage.getByText("Aarav & Meera")).toBeVisible({ timeout: 10000 });

    await gateContext.close();
    await hostContext.close();
    await guestContext.close();
  });
});


test.describe("Phase 05 Responsive & Accessibility QA", () => {
  test("360px mobile, 768px tablet, and 1440px desktop zero horizontal overflow + populated screenshots + keyboard", async ({ browser }) => {
    // Seed & publish first so all screenshots capture populated operational data
    const setupCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const setupPage = await setupCtx.newPage();
    await setupPage.goto("/host");
    await setupPage.getByRole("button", { name: /Reset|Seed/i }).first().click();
    await expect(setupPage.getByText("12 households")).toBeVisible({ timeout: 10000 });
    await setupPage.getByRole("link", { name: /Proposals/i }).first().click();
    await setupPage.getByRole("button", { name: /Generate Candidate Proposal/i }).click();
    const pub = setupPage.getByRole("button", { name: /Approve & Publish/i });
    await expect(pub).toBeVisible({ timeout: 10000 });
    await pub.click();
    await expect(setupPage.getByText(/Published .* atomically/i)).toBeVisible({ timeout: 10000 });
    await setupCtx.close();

    const viewports = [
      { name: "desktop-1440", width: 1440, height: 900 },
      { name: "tablet-768", width: 768, height: 1024 },
      { name: "mobile-360", width: 360, height: 800 },
    ];

    for (const vp of viewports) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await ctx.newPage();

      await page.goto("/");
      await expect(page.getByText("Baraat Mode")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2)).toBe(false);
      if (vp.name === "desktop-1440") {
        await page.screenshot({ path: "docs/screenshots/entry-desktop.png" });
      }

      await page.goto("/host");
      await expect(page.getByText("Simulation mode · No external messages sent")).toBeVisible();
      await expect(page.getByText("12 households")).toBeVisible({ timeout: 10000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2)).toBe(false);
      if (vp.name === "tablet-768") {
        await page.screenshot({ path: "docs/screenshots/host-tablet.png" });
      }

      await page.goto("/host/hall");
      await expect(page.locator("svg[aria-label='Interactive Wedding Hall Floorplan']")).toBeVisible();
      await expect(page.getByText("T0").first()).toBeVisible({ timeout: 10000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2)).toBe(false);
      if (vp.name === "desktop-1440") {
        await page.screenshot({ path: "docs/screenshots/host-hall-desktop.png" });
        // Keyboard toggle to List view & back
        const listBtn = page.getByRole("button", { name: "List view" });
        await listBtn.focus();
        await page.keyboard.press("Enter");
        await expect(page.locator("svg[aria-label='Interactive Wedding Hall Floorplan']")).toBeHidden();
        await expect(page.getByText("T0").first()).toBeVisible();
      }

      await page.goto("/gate");
      await expect(page.getByText("Gate Usher Check-In")).toBeVisible();
      await expect(page.getByText(/Demo family 1/i).first()).toBeVisible({ timeout: 10000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2)).toBe(false);
      if (vp.name === "mobile-360") {
        await page.screenshot({ path: "docs/screenshots/gate-mobile-360.png" });
      }

      await ctx.close();
    }
  });
});
