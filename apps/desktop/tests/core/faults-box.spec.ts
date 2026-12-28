import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { desktopShortcut, getDesktopState, openNewThread, pasteTinyPng } from "../helpers/electron-app";
import { clickThread, launchWithSlowPi, openThread, type SlowPiApp } from "../helpers/slow-pi";

test.setTimeout(120_000);

/** 8 by 8 pixels: pi leaves it as it is. The helpers' own picture is one it can't read. */
const PICTURE = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAbElEQVR42hXNQRUAUQhCUZOYhCQmeUlIQhISzR+XXA7ODDtouIHBQ4YOM8suWm5h8ZKl+0CskDiBsIioHhx76LiDw0eO3oN/4FVf+J8h0PduzBqZ8x/bxNQPwgaFy192SGgelC0q13/CJaXlA+odUoEVKnyAAAAAAElFTkSuQmCC";

const box = (page: Page) => page.getByTestId("composer");
const newBox = (page: Page) => page.getByTestId("new-thread-composer");
const stop = (page: Page) => page.getByRole("button", { name: "Stop run" });
const chips = (page: Page) => page.locator(".composer-attachment__name");
const redLine = (page: Page) => page.getByTestId("composer-error-banner");
const badge = (page: Page) => page.locator(".composer__status .model-selector__badge").first();

/** The model doesn't answer until the returned function is called. */
function holdAnswers({ answers }: SlowPiApp): () => void {
  let release = () => {};
  answers.after = new Promise((resolve) => (release = resolve));
  return release;
}

const thread = async (page: Page, title: string) => {
  const { workspaces } = await getDesktopState(page);
  const workspace = workspaces.find(({ sessions }) => sessions.some((session) => session.title === title))!;
  return { workspaceId: workspace.id, sessionId: workspace.sessions.find((session) => session.title === title)!.id };
};

/** Every picture takes this long to read from now on, as a big one does. */
const readSlowly = (page: Page, ms: number) => page.evaluate((delay) => {
  const read = FileReader.prototype.readAsDataURL;
  FileReader.prototype.readAsDataURL = function (blob) {
    setTimeout(() => read.call(this, blob), delay);
  };
}, ms);

/** As the native file window and the native drop hand files over. */
const dropNatively = (page: Page) => page.evaluate(() => {
  window.dispatchEvent(new CustomEvent("alamelu-native-attachments", {
    detail: Promise.resolve({
      attachments: [{ id: crypto.randomUUID(), kind: "file", name: "good.txt", mimeType: "text/plain", fsPath: "/tmp/good.txt" }],
      refused: ["photo.png is larger than 10 MB."],
    }),
  }));
});

test("what he types after sending stays in its thread's box, and an Enter too many stops nothing", async () => {
  const app = await launchWithSlowPi("box-typing", { startMs: 1_200 });
  try {
    const { page, asked } = app;
    await openThread(page, "Thread A");
    const release = holdAnswers(app);
    await box(page).fill("first");
    await box(page).press("Enter");
    // Busy from the Enter on, although pi may still have to start.
    await expect(stop(page)).toBeVisible({ timeout: 1_000 });
    await box(page).press("Enter");
    await box(page).pressSequentially("and the next words", { delay: 40 });
    await expect.poll(() => asked, { timeout: 20_000 }).toEqual(["own-1: first"]);
    await expect(box(page)).toHaveValue("and the next words");

    // The words are B's now; A's answer must not touch them, and A keeps its own.
    await clickThread(page, "Thread B");
    await box(page).pressSequentially("words for B", { delay: 40 });
    release();
    await expect.poll(async () => (await getDesktopState(page)).workspaces.flatMap(({ sessions }) => sessions).find(({ title }) => title === "Thread A")?.status, { timeout: 20_000 }).toBe("idle");
    await expect(box(page)).toHaveValue("words for B");
    await openThread(page, "Thread A");
    await expect(page.getByTestId("transcript")).toContainText("Done.");
    await expect(box(page)).toHaveValue("and the next words");

    // Archived right after the last key, and brought back.
    const target = await thread(page, "Thread A");
    await box(page).fill("last words");
    await page.evaluate((ref) => window.piApp!.archiveSession(ref), target);
    await page.evaluate((ref) => window.piApp!.unarchiveSession(ref), target);
    await clickThread(page, "Thread B");
    await expect(box(page)).toHaveValue("words for B");
    await openThread(page, "Thread A");
    await expect(box(page)).toHaveValue("last words");

    // Stop gives the waiting message back.
    const letGo = holdAnswers(app);
    await box(page).fill("a long job");
    await box(page).press("Enter");
    await expect.poll(() => asked.at(-1), { timeout: 20_000 }).toBe("own-1: a long job");
    await box(page).fill("then this");
    await box(page).press("Enter");
    await expect(box(page)).toHaveValue("");
    await stop(page).click();
    await expect(box(page)).toHaveValue("then this", { timeout: 10_000 });
    await expect(page.getByTestId("transcript").getByText("then this")).toHaveCount(0);
    letGo();
  } finally {
    await app.close();
  }
});

test("the new-thread box keeps its text and files until they are sent, and sends them once", async () => {
  const app = await launchWithSlowPi("box-new", { startMs: 1_500 });
  try {
    const { page, asked } = app;
    await openThread(page, "Thread A");
    await openNewThread(page);
    // Not the skill whose name merely contains it.
    await newBox(page).pressSequentially("/status");
    await expect(page.locator(".slash-menu")).toContainText("status-report");
    await newBox(page).press("Enter");
    await expect(redLine(page)).toContainText("/status is only available inside an existing session.");
    await expect(newBox(page)).toHaveValue("/status");
    await newBox(page).fill("");

    // A picture that is still being read is a draft too, and keeps the model picked for it when the folder changes.
    await page.locator(".new-thread__hint .model-selector__badge").first().click();
    await page.locator(".model-selector__dropdown").getByRole("button", { name: "own-1" }).click();
    await readSlowly(page, 1_000);
    await pasteTinyPng(page, "plan.png", "new-thread-composer", PICTURE);
    await page.locator(".new-thread__workspace").selectOption({ label: "box-new-other" });
    await expect(chips(page)).toHaveText(["plan.png"]);
    await newBox(page).fill("Write the plan");
    await clickThread(page, "Thread B");
    await openNewThread(page);
    await page.locator(".new-thread__workspace").selectOption({ label: "box-new-other" });
    await expect(newBox(page)).toHaveValue("Write the plan");
    await expect(chips(page)).toHaveText(["plan.png"]);

    const threads = async () => (await getDesktopState(page)).workspaces.flatMap(({ sessions }) => sessions).length;
    const before = await threads();
    await newBox(page).press("Enter");
    await expect(newBox(page)).toHaveAttribute("readonly", "");
    await expect(page.getByRole("button", { name: "Attach files" })).toBeDisabled();
    await newBox(page).press("Enter");
    await expect.poll(() => asked, { timeout: 20_000 }).toEqual(["own-1: Write the plan[picture]"]);
    expect(await threads()).toBe(before + 1);
    await openNewThread(page);
    await expect(newBox(page)).toHaveValue("");
    await expect(chips(page)).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("Send waits for a picked model and for a picture, which stays with its thread; a refused file is named", async () => {
  const app = await launchWithSlowPi("box-held", { startMs: 1_000, modelMs: 1_000 });
  try {
    const { page, asked } = app;
    // Until pi has opened the thread, the default is not shown as its model.
    await clickThread(page, "Thread A");
    await expect(badge(page)).toHaveText("Opening…");
    await openThread(page, "Thread A");
    await expect(badge(page)).toContainText("own-1");

    const send = page.getByTestId("send");
    await box(page).fill("which model are you");
    await badge(page).click();
    await page.locator(".model-selector__dropdown").getByRole("button", { name: "usual-1" }).click();
    await expect(send).toBeDisabled();
    await box(page).press("Enter");
    await expect(box(page)).toHaveValue("which model are you");
    await expect(send).toBeEnabled({ timeout: 15_000 });
    await box(page).press("Enter");
    await expect.poll(() => asked, { timeout: 20_000 }).toEqual(["usual-1: which model are you"]);
    await expect(page.getByTestId("transcript")).toContainText("Done.", { timeout: 20_000 });

    await readSlowly(page, 1_000);
    await box(page).fill("what is this");
    await pasteTinyPng(page, "shot.png", "composer", PICTURE);
    await box(page).press("Enter");
    await expect(send).toBeDisabled();
    await clickThread(page, "Thread B");
    await page.waitForTimeout(1_500);
    await expect(chips(page)).toHaveCount(0);
    await openThread(page, "Thread A");
    await expect(chips(page)).toHaveText(["shot.png"]);
    await expect(box(page)).toHaveValue("what is this");
    await box(page).press("Enter");
    await expect.poll(() => asked.at(-1), { timeout: 20_000 }).toBe("usual-1: what is this[picture]");
    await expect(chips(page)).toHaveCount(0);

    // The refusal stays when a picture read at the same time is done after it.
    await pasteTinyPng(page, "slow.png", "composer", PICTURE);
    await dropNatively(page);
    await expect(chips(page)).toHaveText(["good.txt", "slow.png"]);
    await expect(redLine(page)).toContainText("photo.png is larger than 10 MB.");
    await openNewThread(page);
    await dropNatively(page);
    await expect(chips(page)).toHaveText(["good.txt"]);
    await expect(redLine(page)).toContainText("photo.png is larger than 10 MB.");
  } finally {
    await app.close();
  }
});

test("slash, @, Escape, Shift+Enter, Ctrl+F and the find bar do what they do elsewhere", async () => {
  const app = await launchWithSlowPi("box-keys");
  try {
    const { page, asked, folders } = app;
    await openThread(page, "Thread A");
    const slashMenu = page.getByTestId("slash-menu");
    await box(page).pressSequentially("set it to n/a");
    await expect(slashMenu).toHaveCount(0);
    await box(page).press("Enter");
    await expect.poll(() => asked, { timeout: 20_000 }).toEqual(["own-1: set it to n/a"]);
    await expect(page.getByTestId("transcript")).toContainText("Done.", { timeout: 20_000 });

    await box(page).pressSequentially("/comp");
    await expect(slashMenu).toBeVisible();
    await box(page).press("Shift+Enter");
    await expect(box(page)).toHaveValue("/comp\n");
    await box(page).fill("");
    await box(page).pressSequentially("/model");
    await expect(page.getByTestId("slash-options-menu").or(slashMenu)).toBeVisible();
    await box(page).press("Escape");
    await expect(page.getByTestId("slash-options-menu").or(slashMenu)).toHaveCount(0);
    await box(page).fill("");
    await box(page).pressSequentially("/mod");
    await box(page).press("Enter");
    await page.getByTestId("slash-options-menu").getByRole("button", { name: "usual-1" }).click();
    await expect(badge(page)).toContainText("usual-1");
    await expect(box(page)).toHaveValue("");

    // Files as they are now, not as they were when the thread was opened.
    await box(page).fill("");
    await writeFile(join(folders[0]!, "café.txt"), "x");
    await box(page).pressSequentially("@caf");
    await expect(page.locator(".mention-menu__filename")).toHaveText(["café.txt"]);
    await box(page).fill("");

    const findBar = page.getByTestId("thread-search-bar");
    if (process.platform === "darwin") {
      await box(page).press("Control+f");
      await expect(findBar).toHaveCount(0);
    }
    await page.keyboard.press(desktopShortcut("F"));
    await page.getByPlaceholder("Search thread...").fill("Earlier");
    await expect(page.locator("mark")).not.toHaveCount(0);
    await clickThread(page, "Thread B");
    await expect(findBar).toHaveCount(0);
    await expect(page.locator("mark")).toHaveCount(0);
    await page.keyboard.press(desktopShortcut("F"));
    await expect(page.getByPlaceholder("Search thread...")).toHaveValue("");
  } finally {
    await app.close();
  }
});
