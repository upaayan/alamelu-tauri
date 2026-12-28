import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, relative } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { askPi, launchDesktop, makeUserDataDir, makeWorkspace, openNewThread, pasteTinyPng, seedAgentDir, seedSessionFixture, type SeededSession } from "../helpers/electron-app";
import type { PiDesktopApi } from "../../src/ipc";

const preset = (name: string, provider: string, modelId: string, thinkingLevel: string) => ({ name, provider, modelId, thinkingLevel });

/**
 * Two made-up accounts on a local server: "first" with one model, "second" with "second-1", which pi takes 2 s to switch to, and
 * "plain-1", which can't think and is small. The server notes which account, model and level each message came with.
 */
async function setUp(name: string, options: { readonly presets?: readonly unknown[]; readonly fill?: (session: SeededSession) => void; readonly hold?: Promise<void> } = {}) {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", async () => {
      const { model, reasoning_effort: effort } = JSON.parse(body) as { model: string; reasoning_effort?: string };
      requests.push(`${request.headers.authorization?.replace("Bearer ", "")} ${model} ${effort ?? "no thinking"}`);
      await options.hold;
      const chunk = (delta: object, finish_reason: string | null) =>
        `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(`${chunk({ role: "assistant", content: "Fine." }, null)}${chunk({}, "stop")}data: [DONE]\n\n`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace(name);
  await seedAgentDir(agentDir, { withOpenAiAuth: false, withDefaultModel: false, enabledModels: [] });
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const model = (id: string, reasoning: boolean, contextWindow: number) => ({
    id, name: id, reasoning, input: ["text"], contextWindow, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  });
  await writeFile(join(agentDir, "models.json"), JSON.stringify({
    providers: {
      first: { baseUrl, api: "openai-completions", apiKey: "first-account", models: [model("first-1", true, 200_000)] },
      second: { baseUrl, api: "openai-completions", apiKey: "second-account", models: [model("second-1", true, 200_000), model("plain-1", false, 8_000)] },
    },
  }));
  const settings = JSON.stringify({ defaultProvider: "first", defaultModel: "first-1", defaultThinkingLevel: "low" });
  await writeFile(join(agentDir, "settings.json"), settings);
  await mkdir(join(agentDir, "extensions"), { recursive: true });
  await writeFile(join(agentDir, "extensions", "slow.ts"), `export default (pi) => pi.on("model_select", (event) =>
    event.model.id === "second-1" ? new Promise((resolve) => setTimeout(resolve, 2000)) : undefined);`);
  if (options.presets) await writeFile(join(userDataDir, "ui-state.json"), JSON.stringify({ version: 9, modelPresets: options.presets }));
  const file = await seedSessionFixture(agentDir, workspacePath, "Preset fixture", options.fill ?? ((session) => {
    session.appendModelChange("first", "first-1");
    session.appendMessage({ role: "user", content: "Hello", timestamp: Date.now() });
    session.appendMessage(answer);
  }));
  return {
    requests,
    launch: () => launchDesktop(userDataDir, {
      agentDir, initialWorkspaces: [workspacePath], scrubProviderEnv: true, testMode: "background", envOverrides: { PI_GUI_BRAND: "alpi", PI_GUI_DRIVER: "rpc" },
    }),
    /** Every file in pi's folder with what is in it. */
    piFiles: async () => {
      const files = (await readdir(agentDir, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
      return Promise.all(files.sort().map(async (file) => [relative(agentDir, file), await readFile(file, "utf8")]));
    },
    /** What pi itself says about the thread. */
    pi: () => askPi(agentDir, workspacePath, file),
    settingsUntouched: async () => (await readFile(join(agentDir, "settings.json"), "utf8")) === settings,
    close: () => server.close(),
  };
}

const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
const answer = {
  role: "assistant", api: "openai-completions", provider: "first", model: "first-1", content: [{ type: "text", text: "Hi." }], stopReason: "stop",
  usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 11, cost: zero }, timestamp: Date.now(),
};

const bar = (page: Page) => page.getByTestId("model-presets");
const chip = (page: Page, name: string) => bar(page).getByRole("button", { name, exact: true });
const saveButton = (page: Page) => chip(page, "Save as preset");
const names = (page: Page) => bar(page).locator(".model-presets__item").allTextContents();
const chosen = (page: Page) => page.locator(".model-selector__badge");

async function pickLevel(page: Page, from: string, to: string) {
  await chosen(page).getByText(from, { exact: true }).click();
  await page.locator(".model-selector__dropdown").getByRole("button", { name: new RegExp(`^${to}`) }).click();
}

async function openModelSettings(page: Page) {
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByRole("button", { name: "Models", exact: true }).click();
}

test("saves what a thread shows under a name, and one click sets account, model and level and sends nothing", async () => {
  test.setTimeout(150_000);
  const app = await setUp("preset-thread-workspace");
  let harness = await app.launch();
  try {
    let page = await harness.firstWindow();
    await expect(chosen(page)).toHaveText(["first · first-1", "low"]);
    const piFiles = await app.piFiles();

    const name = page.getByLabel("Preset name");
    await saveButton(page).click();
    await expect(name).toHaveValue("first-1 low");
    await name.press("Enter");
    await expect(chip(page, "first-1 low")).toHaveAttribute("aria-pressed", "true");
    await saveButton(page).click();
    await expect(name).toHaveValue("first-1 low");
    await name.press("Escape");

    await chosen(page).first().click();
    await page.locator(".model-selector__dropdown").getByRole("button", { name: /second-1/ }).click();
    await expect(chosen(page)).toHaveText(["second · second-1", "low"], { timeout: 15_000 });
    await pickLevel(page, "low", "High");
    await expect(chosen(page)).toHaveText(["second · second-1", "high"]);
    await saveButton(page).click();
    for (const [typed, reason] of [["FIRST-1 low", '"FIRST-1 low" exists already'], ["  ", "Give it a name"]] as const) {
      await name.fill(typed);
      await name.press("Enter");
      await expect(bar(page).getByRole("alert")).toHaveText(reason);
    }
    await name.fill("Big");
    await name.press("Enter");
    // The same settings under a second name.
    await saveButton(page).click();
    await name.fill("Big too");
    await name.press("Enter");
    await expect(chip(page, "Big too")).toBeVisible();
    expect(await names(page)).toEqual(["first-1 low", "Big", "Big too"]);

    const message = page.getByTestId("composer");
    await message.fill("My question");
    // An open field goes when another preset is clicked: its name was for this one.
    await saveButton(page).click();
    await expect(name).toHaveValue("second-1 high");
    await chip(page, "first-1 low").click();
    await expect(chosen(page)).toHaveText(["first · first-1", "low"]);
    await expect(name).toHaveCount(0);
    await expect(chip(page, "first-1 low")).toHaveAttribute("aria-pressed", "true");
    await expect(chip(page, "Big")).toHaveAttribute("aria-pressed", "false");

    await chip(page, "Big").click();
    await expect(chosen(page).first()).toHaveText("Switching…");
    await expect(page.getByTestId("send")).toBeDisabled();
    await message.press("Enter");
    await expect(chosen(page).first()).toHaveText("Switching…");
    await expect(chosen(page)).toHaveText(["second · second-1", "high"], { timeout: 15_000 });
    await expect(message).toHaveValue("My question");
    expect(app.requests).toEqual([]);

    await message.press("Enter");
    await expect.poll(() => app.requests).toEqual(["second-account second-1 high"]);
    await expect(page.getByTestId("transcript")).toContainText("Fine.");

    await harness.close();
    harness = await app.launch();
    page = await harness.firstWindow();
    await expect.poll(() => names(page)).toEqual(["first-1 low", "Big", "Big too"]);
    await expect(chip(page, "Big")).toHaveAttribute("aria-pressed", "true");
    expect(await app.settingsUntouched()).toBe(true);
    expect(await app.piFiles()).toEqual(piFiles);
  } finally {
    await harness.close();
    app.close();
  }
});

test("works in the new-thread window, where a model without thinking is saved as such, and rests during a reply", async () => {
  test.setTimeout(120_000);
  let release = () => undefined as void;
  const hold = new Promise<void>((resolve) => (release = resolve));
  const app = await setUp("preset-new-thread-workspace", { hold, presets: [preset("Big", "second", "second-1", "high")] });
  const harness = await app.launch();
  try {
    const page = await harness.firstWindow();
    await openNewThread(page);
    await expect(chosen(page)).toHaveText(["first · first-1", "low"]);

    await chosen(page).first().click();
    await page.locator(".model-selector__dropdown").getByRole("button", { name: /plain-1/ }).click();
    await saveButton(page).click();
    await expect(page.getByLabel("Preset name")).toHaveValue("plain-1 off");
    await page.getByLabel("Preset name").press("Enter");
    await expect(chip(page, "plain-1 off")).toHaveAttribute("aria-pressed", "true");

    await page.getByTestId("new-thread-composer").fill("Held question");
    await chip(page, "Big").click();
    await expect(chosen(page)).toHaveText(["second · second-1", "high"]);
    await expect(page.getByTestId("new-thread-composer")).toHaveValue("Held question");
    expect(app.requests).toEqual([]);
    await page.getByRole("button", { name: "Start thread" }).click();
    await expect.poll(() => app.requests[0], { timeout: 15_000 }).toBe("second-account second-1 high");

    await expect(page.getByTestId("composer")).toBeVisible();
    for (const button of ["Big", "plain-1 off", "Save as preset"]) await expect(chip(page, button)).toBeDisabled();
    release();
    for (const button of ["Big", "plain-1 off", "Save as preset"]) await expect(chip(page, button)).toBeEnabled();
    await chip(page, "plain-1 off").click();
    await expect(chosen(page)).toHaveText(["second · plain-1", "off"]);
    expect(await app.settingsUntouched()).toBe(true);
  } finally {
    release();
    await harness.close();
    app.close();
  }
});

test("is renamed, moved and deleted in Settings, and greyed with the reason while it can't be used", async () => {
  test.setTimeout(150_000);
  const app = await setUp("preset-settings-workspace", {
    presets: [
      preset("One", "first", "first-1", "low"), preset("Two", "second", "second-1", "high"), preset("Small", "second", "plain-1", "off"),
      preset("Wrong level", "second", "plain-1", "high"), preset("Away", "groq", "some-model", "low"),
    ],
    // Right after a compaction pi gives no context, so only the check on the click can see that this thread is too long for "plain-1".
    fill: (session) => {
      session.appendModelChange("first", "first-1");
      const kept = session.appendMessage({ role: "user", content: "long ".repeat(8_000), timestamp: Date.now() });
      session.appendMessage(answer);
      session.appendCompaction("Short", kept, 10_000);
    },
  });
  const harness = await app.launch();
  try {
    const page = await harness.firstWindow();
    await expect(chosen(page)).toHaveText(["first · first-1", "low"]);
    for (const [name, reason] of [["Wrong level", 'plain-1 has no thinking level "high"'], ["Away", /is not connected$/]] as const) {
      await expect(chip(page, name)).toHaveAttribute("aria-disabled", "true");
      await expect(chip(page, name)).toHaveAttribute("title", reason);
      await chip(page, name).click({ force: true });
    }
    await expect(chip(page, "Small")).toHaveAttribute("aria-disabled", "false");
    await chip(page, "Small").click();
    await expect(page.getByText(/too long for plain-1/).first()).toBeVisible();
    await expect(chosen(page)).toHaveText(["first · first-1", "low"]);

    await openModelSettings(page);
    const rows = page.getByTestId("settings-preset");
    await expect(rows).toHaveCount(5);
    await expect(rows.nth(3)).toContainText('plain-1 has no thinking level "high"');
    await page.getByLabel("Name of preset Two").fill("one");
    await page.getByLabel("Name of preset Two").press("Enter");
    await expect(rows.nth(1)).toContainText('"one" exists already');
    // Typed over and moved in one go.
    await page.getByLabel("Name of preset Two").fill("Big");
    await page.getByLabel("Move Two up").click();
    await page.getByLabel("Delete preset Away").click();
    await page.getByLabel("Delete preset Wrong level").click();

    await page.getByText("Edit enabled models").click();
    const second = page.getByRole("checkbox", { name: /second\/second-1/ });
    await second.click();
    await expect(second).not.toBeChecked();
    await page.getByRole("button", { name: "Back to app" }).click();
    await expect.poll(() => names(page)).toEqual(["Big", "One", "Small"]);
    await expect(chosen(page)).toHaveText(["first · first-1", "low"]);
    await expect(chip(page, "Big")).toHaveAttribute("title", "second-1 is switched off in Settings > Models");
    await chip(page, "Big").click({ force: true });
    await expect(chosen(page)).toHaveText(["first · first-1", "low"]);

    await openModelSettings(page);
    await page.getByText("Edit enabled models").click();
    await second.click();
    await expect(second).toBeChecked();
    await page.getByRole("button", { name: "Back to app" }).click();
    await expect(chip(page, "Big")).toHaveAttribute("aria-disabled", "false");
    await chip(page, "Big").click();
    await expect(chosen(page)).toHaveText(["second · second-1", "high"], { timeout: 15_000 });
    expect(app.requests).toEqual([]);
  } finally {
    await harness.close();
    app.close();
  }
});

test("shows the thinking level pi has after a model or level is picked by hand, and keeps the started message", async () => {
  test.setTimeout(120_000);
  const app = await setUp("level-workspace", {
    fill: (session) => {
      session.appendModelChange("first", "first-1");
      session.appendThinkingLevelChange("high");
      session.appendMessage({ role: "user", content: "Hello", timestamp: Date.now() });
      session.appendMessage(answer);
    },
  });
  const harness = await app.launch();
  try {
    const page = await harness.firstWindow();
    const message = page.getByTestId("composer");
    const pickModel = async (name: RegExp) => {
      await chosen(page).first().click();
      await page.locator(".model-selector__dropdown").getByRole("button", { name }).click();
    };
    await expect(chosen(page)).toHaveText(["first · first-1", "high"]);
    // pi goes back to its default level, "low", when the model changes.
    await pickModel(/second-1/);
    await expect(chosen(page)).toHaveText(["second · second-1", "low"], { timeout: 15_000 });
    expect(await app.pi()).toBe("second second-1 low");

    await message.fill("My question");
    await pasteTinyPng(page);
    await expect(page.locator(".composer-attachment")).toHaveCount(1);
    await pickLevel(page, "low", "High");
    await expect(chosen(page)).toHaveText(["second · second-1", "high"]);
    await expect(message).toHaveValue("My question");
    await expect(page.locator(".composer-attachment")).toHaveCount(1);
    expect(await app.pi()).toBe("second second-1 high");

    // A command that was saved with the thread doesn't take the message typed over it along; one still there is used up.
    const saved = () => page.evaluate(async () => (await (window as unknown as { piApp: PiDesktopApi }).piApp.getState()).composerDraft);
    await message.fill("/thinking");
    await expect.poll(saved).toBe("/thinking");
    await message.fill("My second question");
    await pickLevel(page, "high", "Low");
    await expect(chosen(page)).toHaveText(["second · second-1", "low"]);
    await expect(message).toHaveValue("My second question");
    await message.fill("/thinking");
    await expect.poll(saved).toBe("/thinking");
    await pickLevel(page, "low", "High");
    await expect(message).toHaveValue("");
    await expect(chosen(page)).toHaveText(["second · second-1", "high"]);

    await message.fill("/thinking medium");
    await message.press("Enter");
    await expect(chosen(page)).toHaveText(["second · second-1", "medium"]);
    await expect(message).toHaveValue("");

    // This model can't think, so nothing else is offered.
    await pickModel(/plain-1/);
    await expect(chosen(page)).toHaveText(["second · plain-1", "off"], { timeout: 15_000 });
    await chosen(page).getByText("off", { exact: true }).click();
    await expect(page.locator(".model-selector__dropdown .model-selector__item-label")).toHaveText(["Off"]);
    await page.keyboard.press("Escape");
    expect(await app.pi()).toBe("second plain-1 off");

    // Typed while pi still takes its two seconds over a sent /model: the next message stays.
    await message.fill("/model second:second-1");
    await expect.poll(saved).toBe("/model second:second-1");
    await page.getByTestId("send").click();
    await message.fill("My next question");
    await expect(chosen(page)).toHaveText(["second · second-1", "low"], { timeout: 15_000 });
    await expect(page.getByTestId("transcript").getByText("Model set to second:second-1")).toHaveCount(2);
    await expect(message).toHaveValue("My next question");
    await expect.poll(saved).toBe("My next question");
    expect(app.requests).toEqual([]);
    expect(await app.settingsUntouched()).toBe(true);
  } finally {
    await harness.close();
    app.close();
  }
});
