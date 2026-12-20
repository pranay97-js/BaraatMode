import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

const winCachedChrome = join(
  homedir(),
  "AppData",
  "Local",
  "ms-playwright",
  "chromium_headless_shell-1234",
  "chrome-headless-shell-win64",
  "chrome-headless-shell.exe",
);
const explicitExec = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
const executablePath =
  explicitExec || (process.platform === "win32" && existsSync(winCachedChrome) ? winCachedChrome : undefined);

export default defineConfig({
  testDir: ".",
  timeout: 45000,
  retries: 0,
  use: {
    baseURL: "http://localhost:5173",
    headless: true,
    viewport: { width: 1440, height: 900 },
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
});
