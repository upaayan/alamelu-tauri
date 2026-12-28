import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { SessionDriverEvent } from "@alamelu-pi/session-driver";
import { createSessionViaIpc, desktopShortcut, emitTestSessionEvent, getDesktopState, initGitRepo, type DesktopHarness } from "../helpers/electron-app";
import { launchWithSlowPi, openThread } from "../helpers/slow-pi";
import { desktopIpc } from "../../src/ipc";

test.setTimeout(120_000);

const box = (page: Page) => page.getByTestId("composer");
const stop = (page: Page) => page.getByRole("button", { name: "Stop run" });
const transcript = (page: Page) => page.getByTestId("transcript");
const dialog = (page: Page) => page.getByTestId("extension-dialog");

const send = async (page: Page, text: string) => {
  await box(page).fill(text);
  await box(page).press("Enter");
};

const threads = async (page: Page) => {
  const { workspaces } = await getDesktopState(page);
  return Object.fromEntries(workspaces.flatMap(({ id, sessions }) => sessions.map((session) => [session.title, { workspaceId: id, sessionId: session.id }])));
};

/** git takes its time: the lists of changed files wait until the returned function is called. */
async function holdLists({ electronApp }: DesktopHarness): Promise<() => Promise<void>> {
  await electronApp.evaluate(({ ipcMain }, channel) => {
    type Handler = (...args: unknown[]) => unknown;
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
    const list = handlers.get(channel)!;
    const gate = new Promise<void>((resolve) => Object.assign(globalThis, { __LET_LISTS_GO: resolve }));
    handlers.set(channel, async (...args) => {
      await gate;
      return list(...args);
    });
  }, desktopIpc.getChangedFiles);
  return () => electronApp.evaluate(() => (globalThis as unknown as { __LET_LISTS_GO: () => void }).__LET_LISTS_GO());
}

test("messages sent while pi starts go out once and in order, and Stop puts back into the box what pi never got", async () => {
  const app = await launchWithSlowPi("pi-delivery", { startMs: 1_200 });
  try {
    const { page, asked, answers } = app;
    await openThread(page, "Thread A");
    let release = () => {};
    answers.after = new Promise((resolve) => (release = resolve));
    await send(page, "first");
    await expect.poll(() => asked, { timeout: 20_000 }).toEqual(["own-1: first"]);
    await send(page, "second");
    await expect(transcript(page)).toContainText("second");
    await stop(page).click();
    await expect(box(page)).toHaveValue("second");
    await expect(transcript(page)).toContainText("first");
    await expect(transcript(page)).not.toContainText("second");
    await expect(transcript(page).getByText("Stopped by you")).toHaveCount(1);
    release();

    // The stopped pi is gone, so a new one starts first.
    await box(page).press("Enter");
    await expect(stop(page)).toBeVisible({ timeout: 1_000 });
    await send(page, "third");
    await expect.poll(() => asked, { timeout: 20_000 }).toEqual(["own-1: first", "own-1: second", "own-1: third"]);
    await expect(stop(page)).toHaveCount(0, { timeout: 20_000 });
    await expect(transcript(page).getByText("third", { exact: true })).toHaveCount(1);

    // Stopped before that pi is there: as if he had not sent it.
    await send(page, "fourth");
    await stop(page).click();
    await expect(box(page)).toHaveValue("fourth");
    await expect(stop(page)).toHaveCount(0);
    await expect(transcript(page)).not.toContainText("fourth");
    await expect(transcript(page).getByText("Stopped by you")).toHaveCount(1);
    await page.waitForTimeout(3_000);
    expect(asked).toHaveLength(3);
  } finally {
    await app.close();
  }
});

test("a question of pi keeps what he has typed, and goes with his answer, its time or the run", async () => {
  const app = await launchWithSlowPi("pi-questions", {
    extension: `export default (pi) => pi.registerCommand("ask", { description: "Asks", handler: async (time, ctx) => {
      const branch = await ctx.ui.input("Which branch?", "a name", time ? { timeout: Number(time) } : undefined);
      ctx.ui.notify("The branch is " + branch, "info");
    } });`,
  });
  try {
    const { page, harness } = app;
    await openThread(page, "Thread A");
    const { "Thread A": a, "Thread B": b } = await threads(page);
    const ask = (command: string) => page.evaluate((text) => void window.piApp!.submitComposer(text), command);

    await ask("/ask");
    await expect(dialog(page)).toBeVisible({ timeout: 20_000 });
    await dialog(page).getByRole("textbox").pressSequentially("release");
    // The state comes anew, and he looks at another thread.
    await emitTestSessionEvent(harness, { type: "assistantDelta", sessionRef: b!, timestamp: new Date().toISOString(), text: "Meanwhile" });
    await page.evaluate((ref) => window.piApp!.selectSession(ref), b!);
    await expect(dialog(page)).toHaveCount(0);
    await page.evaluate((ref) => window.piApp!.selectSession(ref), a!);
    await expect(dialog(page).getByRole("textbox")).toHaveValue("release");
    await dialog(page).getByRole("textbox").press("End");
    await dialog(page).getByRole("textbox").pressSequentially("/12");
    await dialog(page).getByRole("button", { name: "Submit" }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(transcript(page)).toContainText("The branch is release/12");
    await expect(stop(page)).toHaveCount(0);

    await ask("/ask 1500");
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toHaveCount(0, { timeout: 10_000 });
    await expect(transcript(page)).toContainText("The branch is undefined");

    await ask("/ask");
    await expect(dialog(page)).toBeVisible();
    await page.evaluate(() => window.piApp!.cancelCurrentRun());
    await expect(dialog(page)).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("his words show as he wrote them, a link opens in the browser, a stopped tool says so, and the changes follow the file", async () => {
  const app = await launchWithSlowPi("pi-transcript");
  try {
    const { page, harness, folders, answers } = app;
    // No real browser: what would open is noted.
    await harness.electronApp.evaluate(({ shell }) => {
      const opened: string[] = [];
      Object.assign(globalThis, { __OPENED: opened });
      shell.openExternal = async (url) => void opened.push(url);
    });
    await openThread(page, "Thread A");
    answers.text = "See [the page](https://example.com/page).";
    const words = "Rename __init__.py in C:\\Users\\new\n\n# no heading, *no* italics\n1. one";
    await send(page, words);
    await page.getByRole("link", { name: "the page" }).click({ timeout: 20_000 });
    await expect.poll(() => harness.electronApp.evaluate(() => (globalThis as { __OPENED?: string[] }).__OPENED)).toEqual(["https://example.com/page"]);
    expect(harness.electronApp.windows()).toHaveLength(1);
    const his = page.locator(".message__content--plain").last();
    expect(await his.evaluate((element) => element.textContent)).toBe(words);
    await expect(his).toHaveCSS("white-space", /^(pre-wrap|break-spaces)/);

    const { "Thread A": sessionRef } = await threads(page);
    const tell = (event: object) => emitTestSessionEvent(harness, { sessionRef, timestamp: new Date().toISOString(), ...event } as SessionDriverEvent);
    const file = join(folders[0]!, "new folder", "b.ts");
    await mkdir(join(folders[0]!, "new folder"));
    await writeFile(file, "const one = 1;\n");
    await tell({ type: "toolStarted", toolName: "write", callId: "w1", input: { file_path: file } });
    await tell({ type: "toolFinished", callId: "w1", success: true });
    await page.getByTestId("timeline-tool-view-in-diff").click();
    const changes = page.locator(".diff-panel");
    await expect(changes.locator('.diff-panel__file[data-file-path="new folder/b.ts"]')).toHaveClass(/diff-panel__file--selected/);
    await expect(changes.locator(".diff-inline")).toContainText("const one = 1;");
    await writeFile(file, "const one = 1;\nconst two = 2;\n");
    await changes.getByRole("button", { name: "Refresh" }).click();
    await expect(changes.locator(".diff-inline")).toContainText("const two = 2;");

    await tell({ type: "toolStarted", toolName: "bash", callId: "b1", input: { command: "sleep 100" } });
    await tell({ type: "runCancelled" });
    await expect(transcript(page).locator(".timeline-tool").last()).toContainText("interrupted");
  } finally {
    await app.close();
  }
});

test("the changes belong to the thread on screen, and his click counts more than a file asked for before", async () => {
  const app = await launchWithSlowPi("pi-changes");
  try {
    const { page, harness, folders } = app;
    await initGitRepo(folders[1]!);
    for (const [folder, name] of [[folders[0], "a.txt"], [folders[0], "b.txt"], [folders[1], "c.txt"]] as const) await writeFile(join(folder!, name), `in ${name}\n`);
    await createSessionViaIpc(page, folders[1]!, "Thread C");
    await openThread(page, "Thread A");
    const { "Thread A": sessionRef } = await threads(page);
    const tell = (event: object) => emitTestSessionEvent(harness, { sessionRef, timestamp: new Date().toISOString(), ...event } as SessionDriverEvent);
    await tell({ type: "toolStarted", toolName: "write", callId: "w1", input: { file_path: "a.txt" } });
    await tell({ type: "toolFinished", callId: "w1", success: true });
    await page.keyboard.press(desktopShortcut("D"));
    const row = (name: string) => page.locator(`.diff-panel__file[data-file-path="${name}"]`);
    await expect(row("b.txt")).toBeVisible();

    let release = await holdLists(harness);
    await page.getByTestId("timeline-tool-view-in-diff").click();
    await row("b.txt").locator(".diff-panel__file-name").click();
    await release();
    await expect(page.getByRole("button", { name: "Refresh" })).toBeEnabled();
    await expect(row("b.txt")).toHaveClass(/diff-panel__file--selected/);
    await expect(page.locator(".diff-panel .diff-inline")).toContainText("in b.txt");

    release = await holdLists(harness);
    await openThread(page, "Thread C");
    await expect(page.locator(".diff-panel")).toBeVisible();
    await expect(page.locator(".diff-panel__file")).toHaveCount(0);
    await release();
    await expect(row("c.txt")).toBeVisible();
    // Only this folder's files; its README isn't committed either.
    await expect(row("a.txt").or(row("b.txt"))).toHaveCount(0);
    await expect(page.locator(".diff-panel__file--selected")).toHaveCount(0);
  } finally {
    await app.close();
  }
});
