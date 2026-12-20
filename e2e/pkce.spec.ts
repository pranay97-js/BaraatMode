import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";

test.describe("Cognito PKCE Production Build Verification (Mocked IdP)", () => {
  test("Production Cognito build hides dev auth, fails closed without token, completes PKCE redirect/callback & sign-out", async ({ page }) => {
    // 1. Fail-closed without token: no dev-host header sent
    const authHeadersSeen: string[] = [];
    await page.route("**/staff/weddings/**", (route) => {
      const auth = route.request().headers()["authorization"];
      if (auth) authHeadersSeen.push(auth);
      route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ code: "UNAUTHORIZED", message: "Missing token" }) });
    });

    await page.goto("/host");
    await expect(page.getByText(/Cognito PKCE staff sign-in required/i)).toBeVisible({ timeout: 10000 });
    expect(authHeadersSeen.some((h) => h.includes("dev-host:"))).toBe(false);

    // 2. Navigate to /auth: local-dev role buttons are completely hidden
    await page.goto("/auth");
    await expect(page.getByRole("button", { name: /Continue as Wedding Host/i })).toBeHidden();
    const pkceBtn = page.getByRole("button", { name: /Sign in with Cognito PKCE/i });
    await expect(pkceBtn).toBeVisible();

    // 3. Intercept Cognito /oauth2/authorize & /oauth2/token + /logout
    let capturedChallenge = "";
    await page.route("**/oauth2/authorize*", async (route) => {
      const url = new URL(route.request().url());
      expect(url.searchParams.get("response_type")).toBe("code");
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      capturedChallenge = url.searchParams.get("code_challenge") ?? "";
      expect(capturedChallenge.length).toBeGreaterThan(20);
      const state = url.searchParams.get("state");
      const redirectUri = url.searchParams.get("redirect_uri")!;
      await route.fulfill({
        status: 302,
        headers: { Location: `${redirectUri}?code=mock-auth-code&state=${encodeURIComponent(state!)}` },
      });
    });

    await page.route("**/oauth2/token", async (route) => {
      const postData = new URLSearchParams(route.request().postData() ?? "");
      expect(postData.get("grant_type")).toBe("authorization_code");
      expect(postData.get("code")).toBe("mock-auth-code");
      const verifier = postData.get("code_verifier") ?? "";
      const expectedChallenge = createHash("sha256").update(verifier).digest("base64url");
      expect(expectedChallenge).toBe(capturedChallenge);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ access_token: "mock-pkce-access-token", token_type: "Bearer", expires_in: 3600 }),
      });
    });

    await pkceBtn.click();
    await expect(page).toHaveURL(/\/host$/, { timeout: 10000 });

    // Verify access token is stored in sessionStorage (and code/state stripped from URL)
    const storedToken = await page.evaluate(() => sessionStorage.getItem("baraat_staff_access_token"));
    expect(storedToken).toBe("mock-pkce-access-token");
    expect(authHeadersSeen).toContain("Bearer mock-pkce-access-token");

    // 4. Sign out clears sessionStorage & redirects to Cognito /logout with client_id and logout_uri
    let seenLogoutUrl = "";
    await page.route("**/logout*", (route) => {
      seenLogoutUrl = route.request().url();
      route.fulfill({ status: 200, contentType: "text/html", body: "<html><body>Logged out</body></html>" });
    });
    await page.goto("/auth");
    await page.getByRole("button", { name: /Sign out/i }).click();
    await expect.poll(() => seenLogoutUrl).toContain("/logout");
    const parsedLogout = new URL(seenLogoutUrl);
    expect(parsedLogout.searchParams.get("client_id")).toBe("mock-spa-client");
    expect(parsedLogout.searchParams.get("logout_uri")).toBe("http://localhost:5173/");
    const clearedToken = await page.evaluate(() => sessionStorage.getItem("baraat_staff_access_token"));
    expect(clearedToken).toBeNull();
  });
});
