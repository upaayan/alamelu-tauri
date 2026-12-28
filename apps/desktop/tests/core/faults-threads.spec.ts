import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  getDesktopState, launchDesktop, makeUserDataDir, makeWorkspace, seedAgentDir, seedSessionFixture, selectSession,
} from "../helpers/electron-app";

const box = (page: Page) => page.getByTestId("composer");
const found = (page: Page) => page.locator(".search-panel-result-title");

async function search(page: Page, words: string) {
  await page.getByRole("button", { name: "Search chats", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search chats", exact: true }).fill(words);
}

test("Search chats says when there are more, and after a restart it still finds the words of an answer; the last words typed before quitting are there", async () => {
  test.setTimeout(120_000);
  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace("search-threads");
  await seedAgentDir(agentDir);
  const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  for (let index = 1; index <= 12; index += 1) {
    await seedSessionFixture(agentDir, workspacePath, `Plan ${index}.`, (session) => {
      session.appendMessage({ role: "user", content: "Which flower?", timestamp: Date.now() });
      session.appendMessage({
        role: "assistant", api: "openai-responses", provider: "openai", model: "gpt-5", content: [{ type: "text", text: index === 3 ? "A marigold." : "A rose." }],
        stopReason: "stop", usage, timestamp: Date.now(),
      });
    });
  }
  const launch = () => launchDesktop(userDataDir, {
    agentDir, initialWorkspaces: [workspacePath], scrubProviderEnv: true, testMode: "background", envOverrides: { PI_GUI_BRAND: "alpi", PI_GUI_DRIVER: "rpc" },
  });

  let harness = await launch();
  try {
    const page = await harness.firstWindow();
    await selectSession(page, "Plan 12.");
    await search(page, "plan");
    await expect(found(page)).toHaveCount(9);
    await expect(page.locator(".search-panel")).toContainText("9 of 12 shown.");
    await page.getByRole("searchbox", { name: "Search chats", exact: true }).fill("plan 3");
    await expect(page.locator(".search-panel")).not.toContainText("shown.");
    await found(page).click();
    await expect(page.getByTestId("transcript")).toContainText("A marigold.", { timeout: 30_000 });
    await selectSession(page, "Plan 12.");
    await box(page).fill("my last words");
  } finally {
    await harness.close();
  }

  harness = await launch();
  try {
    const page = await harness.firstWindow();
    await expect(page.locator(".topbar__session")).toHaveText("Plan 12.", { timeout: 30_000 });
    await expect(box(page)).toHaveValue("my last words");
    await search(page, "marigold");
    await expect(found(page)).toHaveText(["Plan 3."]);
    expect(Object.keys((await getDesktopState(page)).sessionCommandsBySession).length, "Plan 3 isn't open yet").toBeLessThanOrEqual(1);
  } finally {
    await harness.close();
  }
});
