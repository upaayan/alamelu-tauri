import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  createNamedThread, desktopShortcut, getDesktopState, launchDesktop, makeUserDataDir, makeWorkspace, openNewThread, openSidebarDestination,
  seedAgentDir,
} from "../helpers/electron-app";

test.setTimeout(120_000);

/** The app with one thread open, on pi's settings of its own. */
async function launch(name: string, prepare: (agentDir: string) => Promise<void> = async () => {}) {
  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace(name);
  await seedAgentDir(agentDir);
  await prepare(agentDir);
  const harness = await launchDesktop(userDataDir, { agentDir, initialWorkspaces: [workspacePath], testMode: "background" });
  const page = await harness.firstWindow();
  await createNamedThread(page, "Shell faults");
  return { harness, page, agentDir };
}

test("Settings keeps every tick, says why a save failed, and shows the level max", async () => {
  const { harness, page, agentDir } = await launch("settings-faults", async (agentDir) => {
    const settings = JSON.parse(await readFile(join(agentDir, "settings.json"), "utf8"));
    // New shows a level the model has, and gpt-5 has no "max".
    await writeFile(join(agentDir, "settings.json"), JSON.stringify({
      ...settings, defaultModel: "gpt-5.6-sol", enabledModels: [...settings.enabledModels, "openai/gpt-5.6-sol"], defaultThinkingLevel: "max",
    }));
  });
  try {
    await openNewThread(page);
    await expect(page.locator(".new-thread__hint .model-selector__badge").nth(1)).toHaveText("max");
    await page.locator(".session-row__select").first().click();

    await openSidebarDestination(page, "Settings");
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await expect(page.locator(".settings-pill--active", { hasText: /^Max$/ })).toBeVisible();

    await page.locator(".settings-disclosure__summary", { hasText: "Edit enabled models" }).click();
    const tick = (pattern: string) => page.locator("label.settings-toggle", { hasText: new RegExp(` · ${pattern}$`) }).locator("input");
    const quick = ["openai/gpt-4.1-mini", "openai/gpt-4.1"];
    // Both before the first is saved, which takes as long as pi needs to list its models.
    await page.evaluate((patterns) => {
      for (const pattern of patterns) {
        const row = [...document.querySelectorAll<HTMLElement>("label.settings-toggle--row")].find((entry) => entry.textContent?.endsWith(` · ${pattern}`));
        setTimeout(() => row?.querySelector("input")?.click(), 50 * patterns.indexOf(pattern));
      }
    }, quick);
    const saved = async () => {
      const { runtimeByWorkspace, selectedWorkspaceId } = await getDesktopState(page);
      return runtimeByWorkspace[selectedWorkspaceId]?.settings.enabledModelPatterns ?? [];
    };
    for (const pattern of quick) await expect(tick(pattern)).toBeChecked();
    await expect.poll(saved, { timeout: 30_000 }).toEqual(expect.arrayContaining(quick));
    for (const pattern of quick) await expect(tick(pattern)).toBeChecked();

    // pi's settings can't be written.
    await chmod(agentDir, 0o500);
    await tick(quick[0]!).click();
    await expect(page.getByTestId("secondary-surface-error")).toBeVisible({ timeout: 30_000 });
    await expect(tick(quick[0]!)).toBeChecked();
    await page.getByRole("button", { name: "General", exact: true }).click();
    await expect(page.getByTestId("secondary-surface-error")).toHaveCount(0);
  } finally {
    await chmod(agentDir, 0o700);
    await harness.close();
  }
});

test("the Extensions page lists what pi names, and Open folder opens it or says why not", async () => {
  const { harness, page } = await launch("extension-faults", async (agentDir) => {
    await mkdir(join(agentDir, "extensions"), { recursive: true });
    await writeFile(join(agentDir, "extensions", "greeter.ts"), 'export default (pi) => pi.registerCommand("greet", { description: "Says hello", handler: async () => {} });');
  });
  try {
    // No real Finder window: the first call fails, the next ones are noted.
    await harness.electronApp.evaluate(({ shell }) => {
      const opened: string[] = [];
      Object.assign(globalThis, { __OPENED: opened });
      let first = true;
      shell.openPath = async (folder) => {
        if (first) {
          first = false;
          throw new Error("The folder isn't there.");
        }
        opened.push(folder);
        return "";
      };
    });
    await openSidebarDestination(page, "Extensions");
    await expect(page.getByTestId("extensions-list")).toContainText("greeter", { timeout: 20_000 });
    const detail = page.locator(".skill-detail");
    await expect(detail).toContainText("greet");
    await expect(detail).not.toContainText("No tools");

    const open = page.getByRole("button", { name: "Open folder", exact: true });
    await open.click();
    await expect(page.getByTestId("secondary-surface-error")).toContainText("The folder isn't there.");
    await open.click();
    await expect(page.getByTestId("secondary-surface-error")).toHaveCount(0);
    await expect.poll(() => harness.electronApp.evaluate(() => (globalThis as { __OPENED?: string[] }).__OPENED?.[0] ?? "")).toMatch(/agent\/extensions$/);
  } finally {
    await harness.close();
  }
});

test("a terminal types nothing by itself, has the size it shows, and says when it can't do something", async () => {
  const { harness, page } = await launch("terminal-faults");
  try {
    const terminal = page.getByTestId("integrated-terminal");
    const screen = terminal.locator(".xterm-rows");
    const type = async (line: string) => {
      await terminal.locator(".xterm").click();
      await page.keyboard.type(line);
      await page.keyboard.press("Enter");
    };
    const rows = async (mark: string) => {
      await type(`echo "${mark}""=$(stty size | cut -d' ' -f1)"`);
      await expect(screen).toContainText(new RegExp(`${mark}=\\d+`), { timeout: 15_000 });
      return Number(new RegExp(`${mark}=(\\d+)`).exec(await screen.innerText())![1]);
    };
    await page.getByLabel("Toggle terminal").click();
    await expect(terminal.locator(".xterm")).toBeVisible();

    // A program asks what terminal this is and gets its answer. Shown again, the saved question must not be answered to the shell.
    await type(`printf '\\033[c'; IFS= read -r -s -d c answer; echo "ASK""ED"`);
    await expect(screen).toContainText("ASKED", { timeout: 15_000 });
    for (let time = 0; time < 2; time += 1) {
      await page.keyboard.press(desktopShortcut("J"));
      await expect(terminal).toHaveCount(0);
      await page.keyboard.press(desktopShortcut("J"));
      await expect(screen).toContainText("ASKED");
    }
    await type(`echo "CL""EAN"`);
    await expect(screen).toContainText("CLEAN", { timeout: 15_000 });
    await expect(screen).not.toContainText("not found");

    const low = await rows("first");
    await page.getByRole("button", { name: "New terminal" }).click();
    await expect(page.getByTestId("terminal-tab")).toHaveCount(2);
    await page.getByRole("button", { name: "Maximize terminal" }).click();
    await expect.poll(() => rows("second")).toBeGreaterThan(low);
    const high = await rows("same");
    await page.getByTestId("terminal-tab").first().click();
    await expect(screen).toContainText("CLEAN");
    expect(await rows("back")).toBe(high);

    const error = page.locator(".terminal-panel__error");
    for (let count = 3; count <= 8; count += 1) {
      await page.getByRole("button", { name: "New terminal" }).click();
      await expect(page.getByTestId("terminal-tab")).toHaveCount(count);
    }
    await page.getByRole("button", { name: "New terminal" }).click();
    await expect(error).toContainText("up to 8 terminal tabs");
    await page.getByTestId("terminal-tab").first().click();
    await expect(error).toHaveCount(0);

    await page.evaluate(() => window.piApp?.setIntegratedTerminalShell("/no/such/shell"));
    await page.getByRole("button", { name: "Restart terminal" }).click();
    await expect(error).toContainText("/no/such/shell");
    await type(`echo "STILL""HERE"`);
    await expect(screen).toContainText("STILLHERE", { timeout: 15_000 });
  } finally {
    await harness.close();
  }
});
