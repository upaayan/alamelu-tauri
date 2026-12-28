import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  askPi, getDesktopState, launchDesktop, makeUserDataDir, makeWorkspace, seedAgentDir, seedSessionFixture, type SeededSession,
} from "../helpers/electron-app";
import type { PiDesktopApi } from "../../src/ipc";

/** 8 by 8 pixels: pi leaves it as it is. */
const PICTURE = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAbElEQVR42hXNQRUAUQhCUZOYhCQmeUlIQhISzR+XXA7ODDtouIHBQ4YOM8suWm5h8ZKl+0CskDiBsIioHhx76LiDw0eO3oN/4FVf+J8h0PduzBqZ8x/bxNQPwgaFy192SGgelC0q13/CJaXlA+odUoEVKnyAAAAAAElFTkSuQmCC";
const CARRY_ON = "Please carry on from where this stopped.";
const NO_CREDIT = [403, "You have run out of credits or need a Grok subscription."] as const;
const LOGIN_ENDED = [401, "Auth context expired."] as const;

/**
 * Refuses the level "high" when it is asked for; the one pi picks itself after a model change is "low". Takes a second over big-1 and
 * first-2, and goes on from cursor's shared-1 to another model.
 */
const HINDER = `import { AgentSession } from "@earendil-works/pi-coding-agent";
export default (pi) => {
  pi.on("model_select", async ({ model }, ctx) => {
    if (["big-1", "first-2"].includes(model.id)) await new Promise((resolve) => setTimeout(resolve, 1_000));
    if (model.provider === "cursor" && model.id === "shared-1") await pi.setModel(ctx.modelRegistry.find("second", "pay-1"));
  });
  const set = AgentSession.prototype.setThinkingLevel;
  AgentSession.prototype.setThinkingLevel = function (level, options) {
    if (level === "high") throw new Error("The test refuses this level");
    return set.call(this, level, options);
  };
};`;
/** pi looks at its logins again before each message, so it refuses the message itself when one is gone. */
const LOOK_AGAIN = `export default (pi) => pi.on("input", async (_event, ctx) => {
  await ctx.modelRegistry.refresh({ allowNetwork: false });
});`;

/**
 * Three made-up accounts on a local server: "first", whose login is in pi's login file; "cursor", a flat plan with the same model
 * and more; "second", which may charge per use. `fails` says which account answers with an error. The server notes every request.
 */
async function setUp(name: string, options: { readonly extension?: string; readonly fill?: (session: SeededSession) => void } = {}) {
  const requests: { readonly to: string; readonly body: string }[] = [];
  const fails = new Map<string, readonly [status: number, text: string]>();
  const answers: { after: Promise<void> } = { after: Promise.resolve() };
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", async () => {
      const { model, reasoning_effort: effort } = JSON.parse(body) as { model: string; reasoning_effort?: string };
      const account = request.headers.authorization?.replace("Bearer ", "") ?? "";
      requests.push({ to: `${account} ${model} ${effort ?? "no thinking"}`, body });
      await answers.after;
      const failure = fails.get(account);
      if (failure) {
        response.writeHead(failure[0], { "content-type": "application/json" });
        response.end(JSON.stringify({ error: { message: failure[1] } }));
        return;
      }
      const chunk = (delta: object, finish_reason: string | null) =>
        `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(`${chunk({ role: "assistant", content: "Done." }, null)}${chunk({}, "stop")}data: [DONE]\n\n`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace(name);
  await seedAgentDir(agentDir, { withOpenAiAuth: false, withDefaultModel: false, enabledModels: [] });
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const model = (id: string, contextWindow = 200_000, reasoning = true) => ({
    id, name: id, reasoning, input: ["text", "image"], contextWindow, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  });
  await writeFile(join(agentDir, "models.json"), JSON.stringify({
    providers: {
      first: { baseUrl, api: "openai-completions", apiKey: "$NOT_SET_FIRST", models: [model("shared-1"), model("first-2")] },
      cursor: { baseUrl, api: "openai-completions", apiKey: "flat", models: [model("shared-1"), model("big-1"), model("small-1", 8_000), model("plain-1", 200_000, false)] },
      second: { baseUrl, api: "openai-completions", apiKey: "per-use", models: [model("pay-1")] },
    },
  }));
  const loginFile = join(agentDir, "auth.json");
  await writeFile(loginFile, JSON.stringify({ first: { type: "api_key", key: "first" } }), { mode: 0o600 });
  const settingsFile = join(agentDir, "settings.json");
  await writeFile(settingsFile, JSON.stringify({ defaultProvider: "first", defaultModel: "shared-1", defaultThinkingLevel: "low", compaction: { keepRecentTokens: 100 } }));
  if (options.extension) {
    await mkdir(join(agentDir, "extensions"), { recursive: true });
    await writeFile(join(agentDir, "extensions", "test.ts"), options.extension);
  }
  const preset = (name: string, provider: string, modelId: string, thinkingLevel: string) => ({ name, provider, modelId, thinkingLevel });
  await writeFile(join(userDataDir, "ui-state.json"), JSON.stringify({
    version: 9,
    modelPresets: [
      preset("Same", "first", "shared-1", "high"), preset("Neighbour", "first", "first-2", "low"), preset("Big", "cursor", "big-1", "high"),
      preset("Twin", "cursor", "shared-1", "low"), preset("Wrong level", "cursor", "plain-1", "high"),
    ],
  }));
  const fill = options.fill ?? ((session: SeededSession) => {
    session.appendModelChange("first", "shared-1");
    // Without it pi itself writes one when it opens the thread.
    session.appendThinkingLevelChange("low");
    session.appendMessage({ role: "user", content: "Earlier question", timestamp: Date.now() });
    session.appendMessage({
      role: "assistant", api: "openai-completions", provider: "first", model: "shared-1", content: [{ type: "text", text: "Earlier answer" }], stopReason: "stop",
      usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 11, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, timestamp: Date.now(),
    });
  });
  const otherFile = await seedSessionFixture(agentDir, workspacePath, "Other thread", fill);
  const file = await seedSessionFixture(agentDir, workspacePath, "Failing thread", fill);
  return {
    requests, fails, answers, loginFile,
    launch: () => launchDesktop(userDataDir, {
      agentDir, initialWorkspaces: [workspacePath], scrubProviderEnv: true, testMode: "background", envOverrides: { PI_GUI_BRAND: "alpi", PI_GUI_DRIVER: "rpc" },
    }),
    untouched: () => Promise.all([settingsFile, otherFile].map((path) => readFile(path, "utf8"))),
    pi: () => askPi(agentDir, workspacePath, file),
    close: () => server.close(),
  };
}

const offer = (page: Page) => page.getByTestId("continue-offer");
const choice = (page: Page, name: string) => offer(page).getByRole("button", { name, exact: true });
const box = (page: Page) => page.getByTestId("composer");
const chosen = (page: Page) => page.locator(".composer__status .model-selector__badge");
const occurrences = (text: string, part: string) => text.split(part).length - 1;

async function open(page: Page, thread: string) {
  const title = page.locator(".session-header__title, h1").first();
  if ((await title.textContent()) !== thread) {
    const row = page.locator(".session-row", { hasText: thread });
    // Folders are folded when the app starts.
    if ((await row.count()) === 0) await page.locator(".workspace-row__select").first().click();
    await row.locator(".session-row__select").click();
  }
  await expect(title).toHaveText(thread);
  // Its commands come from pi, so with them pi has the thread.
  await expect.poll(async () => {
    const state = await getDesktopState(page);
    return Object.keys(state.sessionCommandsBySession).some((key) => key.endsWith(state.selectedSessionId));
  }, { timeout: 20_000 }).toBe(true);
}

async function threadConfig(page: Page, thread: string) {
  const { workspaces } = await getDesktopState(page);
  return workspaces.flatMap(({ sessions }) => sessions).find(({ title }) => title === thread)?.config ?? {};
}

/** The strip hides during a compaction, so the state tells whether it would come back. */
const rememberedOffers = async (page: Page) => Object.keys((await getDesktopState(page)).failedRunBySession).length;

async function addPicture(page: Page) {
  await page.evaluate((data) => (window as unknown as { piApp: { addComposerAttachments(list: unknown[]): Promise<unknown> } }).piApp.addComposerAttachments([
    { id: "picture", kind: "image", name: "picture.png", mimeType: "image/png", data },
  ]), PICTURE);
  await expect(page.locator(".composer-attachment")).toHaveCount(1);
}

async function send(page: Page, text: string) {
  await box(page).fill(text);
  await expect(page.getByTestId("send")).toBeEnabled();
  await box(page).press("Enter");
}

async function pickOther(page: Page, name: string) {
  await choice(page, "Another model…").click();
  await offer(page).locator(".model-selector__dropdown").getByRole("button", { name }).click();
}

test("after a used-up limit one click goes on with a preset, and the box, pi's settings and the other thread stay as they are", async () => {
  test.setTimeout(150_000);
  const app = await setUp("continue-limit-workspace");
  let harness = await app.launch();
  try {
    let page = await harness.firstWindow();
    await open(page, "Failing thread");
    const before = await app.untouched();
    app.fails.set("first", NO_CREDIT);
    await send(page, "My question");
    await expect(offer(page)).toBeVisible({ timeout: 20_000 });
    // The model that failed is left out on its account, not on the other one.
    expect(await offer(page).locator("button").allTextContents()).toEqual(["Neighbour", "Big", "Twin", "Wrong level", "Another model…"]);
    await expect(choice(page, "Wrong level")).toHaveAttribute("title", 'plain-1 has no thinking level "high"');
    await choice(page, "Wrong level").click({ force: true });
    await choice(page, "Another model…").click();
    const listed = await offer(page).locator(".model-selector__item-label").allTextContents();
    expect(listed).toEqual(expect.arrayContaining(["first · first-2", "cursor · shared-1", "second · pay-1"]));
    expect(listed).not.toContain("first · shared-1");
    await page.keyboard.press("Escape");

    await box(page).fill("For later");
    await addPicture(page);
    await open(page, "Other thread");
    await expect(offer(page)).toHaveCount(0);
    await open(page, "Failing thread");
    await expect(offer(page)).toBeVisible();
    expect(app.requests).toHaveLength(1);

    await choice(page, "Big").dblclick();
    await expect.poll(() => app.requests.length, { timeout: 20_000 }).toBe(2);
    await expect(page.getByTestId("transcript")).toContainText("Done.");
    await expect(page.getByTestId("transcript")).toContainText(CARRY_ON);
    await expect(offer(page)).toHaveCount(0);
    await expect(chosen(page)).toHaveText(["cursor · big-1", "high"]);
    expect(await app.pi()).toBe("cursor big-1 high");
    const { to, body } = app.requests[1]!;
    expect(to).toBe("flat big-1 high");
    for (const part of ["Earlier question", "Earlier answer", "My question", CARRY_ON]) expect(occurrences(body, part)).toBe(1);
    for (const part of ["For later", "image_url"]) expect(body).not.toContain(part);
    await expect(box(page)).toHaveValue("For later");
    await expect(page.locator(".composer-attachment")).toHaveCount(1);
    expect(await app.untouched()).toEqual(before);

    // It ends with a model picked by hand, with a message of his, and with the app.
    app.fails.set("flat", NO_CREDIT);
    await box(page).press("Enter");
    await expect(offer(page)).toBeVisible({ timeout: 20_000 });
    await chosen(page).first().click();
    await page.locator(".composer__status .model-selector__dropdown").getByRole("button", { name: "first · first-2" }).click();
    await expect(chosen(page).first()).toHaveText("first · first-2");
    await expect(offer(page)).toHaveCount(0);
    await send(page, "Fails again");
    await expect(offer(page)).toBeVisible({ timeout: 20_000 });
    app.fails.clear();
    await send(page, "Works again");
    await expect(page.getByTestId("transcript").getByText("Done.")).toHaveCount(2, { timeout: 20_000 });
    await expect(offer(page)).toHaveCount(0);
    app.fails.set("first", [404, "The model first-2 does not exist or your team does not have access to it."]);
    await send(page, "Another kind of failure");
    await expect(page.getByTestId("composer-error-banner")).toBeVisible({ timeout: 20_000 });
    await expect(offer(page)).toHaveCount(0);
    app.fails.set("first", NO_CREDIT);
    await send(page, "The last one");
    await expect(offer(page)).toBeVisible({ timeout: 20_000 });
    const sent = app.requests.length;
    await harness.close();
    harness = await app.launch();
    page = await harness.firstWindow();
    await open(page, "Failing thread");
    await expect(page.getByTestId("transcript")).toContainText("The last one");
    await expect(offer(page)).toHaveCount(0);
    expect(app.requests).toHaveLength(sent);
  } finally {
    await harness.close();
    app.close();
  }
});

test("after a failed login nothing on that account is offered, and a model that may charge per use is asked about first", async () => {
  test.setTimeout(120_000);
  const app = await setUp("continue-login-workspace");
  const harness = await app.launch();
  try {
    const page = await harness.firstWindow();
    await open(page, "Failing thread");
    app.fails.set("first", LOGIN_ENDED);
    await send(page, "My question");
    await expect(offer(page)).toBeVisible({ timeout: 20_000 });
    expect(await offer(page).locator("button").allTextContents()).toEqual(["Big", "Twin", "Wrong level", "Another model…"]);
    await choice(page, "Another model…").click();
    expect((await offer(page).locator(".model-selector__item-label").allTextContents()).filter((label) => label.startsWith("first"))).toEqual([]);
    await page.keyboard.press("Escape");

    await pickOther(page, "second · pay-1");
    await expect(offer(page)).toContainText("pay-1 on second may charge per use. Continue with it?");
    await choice(page, "No").click();
    await expect(choice(page, "Big")).toBeVisible();
    await expect(chosen(page).first()).toHaveText("first · shared-1");
    expect(app.requests).toHaveLength(1);
    await pickOther(page, "second · pay-1");
    await choice(page, "Yes, continue").click();
    await expect.poll(() => app.requests.length, { timeout: 20_000 }).toBe(2);
    expect(app.requests[1]!.to).toBe("per-use pay-1 low");
    expect(occurrences(app.requests[1]!.body, "My question")).toBe(1);
    expect(occurrences(app.requests[1]!.body, CARRY_ON)).toBe(1);
    await expect(chosen(page)).toHaveText(["second · pay-1", "low"]);
  } finally {
    await harness.close();
    app.close();
  }
});

test("a message pi refused for lack of a login is sent again as it was, once, with its picture", async () => {
  test.setTimeout(120_000);
  const app = await setUp("continue-refused-workspace", { extension: LOOK_AGAIN });
  const harness = await app.launch();
  try {
    const page = await harness.firstWindow();
    await open(page, "Failing thread");
    await addPicture(page);
    await box(page).fill("Look at this");
    await expect(page.getByTestId("send")).toBeEnabled();
    await rm(app.loginFile);
    await box(page).press("Enter");
    await expect(offer(page)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("composer-error-banner")).toContainText("No API key found for first");
    expect(app.requests).toEqual([]);
    await box(page).fill("For later");
    await choice(page, "Big").click();
    await expect(page.getByTestId("transcript")).toContainText("Done.", { timeout: 20_000 });
    expect(app.requests.map(({ to }) => to)).toEqual(["flat big-1 high"]);
    const { body } = app.requests[0]!;
    expect(occurrences(body, "Look at this")).toBe(1);
    expect(occurrences(body, `data:image/png;base64,${PICTURE}`)).toBe(1);
    for (const part of [CARRY_ON, "For later"]) expect(body).not.toContain(part);
    await expect(page.locator(".timeline-item--user", { hasText: "Look at this" })).toHaveCount(1);
    await expect(box(page)).toHaveValue("For later");
    await expect(offer(page)).toHaveCount(0);
  } finally {
    await harness.close();
    app.close();
  }
});

test("sends nothing when the switch is refused or only half done, and shows what pi has", async () => {
  test.setTimeout(120_000);
  const app = await setUp("continue-half-workspace", {
    extension: HINDER,
    fill: (session) => {
      session.appendModelChange("first", "shared-1");
      session.appendMessage({ role: "user", content: "long ".repeat(8_000), timestamp: Date.now() });
    },
  });
  const harness = await app.launch();
  try {
    const page = await harness.firstWindow();
    await open(page, "Failing thread");
    app.fails.set("first", NO_CREDIT);
    await send(page, "My question");
    await expect(offer(page)).toBeVisible({ timeout: 20_000 });
    await pickOther(page, "cursor · small-1");
    await expect(page.getByTestId("composer-error-banner")).toContainText("too long for small-1", { timeout: 20_000 });
    await expect(chosen(page)).toHaveText(["first · shared-1", "low"]);
    await expect(choice(page, "Big")).toBeEnabled();

    // He looks at another thread meanwhile: this one's error doesn't show there.
    const banner = page.getByTestId("composer-error-banner");
    await choice(page, "Big").click();
    await open(page, "Other thread");
    await expect.poll(async () => (await threadConfig(page, "Failing thread")).modelId, { timeout: 20_000 }).toBe("big-1");
    await page.waitForTimeout(500);
    await expect(banner).toHaveCount(0);
    await open(page, "Failing thread");
    await expect(offer(page)).toBeVisible();
    await expect(chosen(page)).toHaveText(["cursor · big-1", "low"]);
    expect(await app.pi()).toBe("cursor big-1 low");

    // An extension of pi goes on to another model.
    await choice(page, "Twin").click();
    await expect(banner).toContainText("pi now uses second:pay-1, thinking low, not what you picked. Nothing was sent.", { timeout: 20_000 });
    await expect(chosen(page)).toHaveText(["second · pay-1", "low"]);
    expect(await app.pi()).toBe("second pay-1 low");

    // Picked by hand, the same half-done switch ends the offer.
    await expect(choice(page, "Big")).toBeEnabled();
    await page.getByTestId("model-presets").getByRole("button", { name: "Big", exact: true }).click();
    await expect(banner).toContainText("The test refuses this level", { timeout: 20_000 });
    await expect(chosen(page)).toHaveText(["cursor · big-1", "low"]);
    await expect(offer(page)).toHaveCount(0);
    expect(app.requests).toHaveLength(1);

    // A pick by hand and the offer keep each other out while one of them is under way: the message goes only to the model he clicked.
    app.fails.set("flat", NO_CREDIT);
    await send(page, "Fails again");
    await expect(offer(page)).toBeVisible({ timeout: 20_000 });
    app.fails.clear();
    const answers = await page.evaluate(async () => {
      const { piApp } = window as unknown as { piApp: PiDesktopApi };
      const { selectedWorkspaceId: workspace, selectedSessionId: thread } = await piApp.getState();
      const together = async (...calls: (() => Promise<{ lastError?: string }>)[]) => (await Promise.all(calls.map((call) => call()))).map(({ lastError }) => lastError);
      const level = await together(
        () => piApp.setSessionThinkingLevel(workspace, thread, "low"),
        () => piApp.continueWithModel(workspace, thread, "first", "first-2"),
      );
      const model = await together(
        () => piApp.continueWithModel(workspace, thread, "first", "first-2"),
        () => piApp.setSessionModel(workspace, thread, "second", "pay-1"),
      );
      return [level[1], model[1]];
    });
    expect(answers).toEqual([expect.stringContaining("pi is still taking your last pick"), expect.stringContaining("This thread is just going on with another model.")]);
    await expect(page.getByTestId("transcript")).toContainText("Done.", { timeout: 20_000 });
    expect(app.requests.map(({ to }) => to)).toEqual(["first shared-1 low", "flat big-1 low", "first first-2 low"]);
    await expect(chosen(page)).toHaveText(["first · first-2", "low"]);
    await expect(banner).toHaveCount(0);

    // A pick that ends when he is in another thread leaves the command typed there alone.
    await open(page, "Other thread");
    await box(page).fill("/model");
    await expect.poll(async () => (await getDesktopState(page)).composerDraft).toBe("/model");
    await open(page, "Failing thread");
    await box(page).fill("/model");
    await chosen(page).first().click();
    await page.locator(".composer__status .model-selector__dropdown").getByRole("button", { name: "cursor · big-1" }).click();
    await open(page, "Other thread");
    await expect.poll(async () => (await threadConfig(page, "Failing thread")).modelId, { timeout: 20_000 }).toBe("big-1");
    await page.waitForTimeout(500);
    await expect(box(page)).toHaveValue("/model");
  } finally {
    await harness.close();
    app.close();
  }
});

test("a message that waits for the thread to be compacted ends the offer too", async () => {
  test.setTimeout(120_000);
  const app = await setUp("continue-queue-workspace");
  const harness = await app.launch();
  try {
    const page = await harness.firstWindow();
    await open(page, "Failing thread");
    app.fails.set("first", NO_CREDIT);
    await send(page, "long ".repeat(500));
    await expect(offer(page)).toBeVisible({ timeout: 20_000 });
    app.fails.clear();
    let answer = () => {};
    app.answers.after = new Promise((resolve) => (answer = resolve));
    await send(page, "/compact");
    await expect.poll(() => app.requests.length, { timeout: 20_000 }).toBe(2);
    expect(await rememberedOffers(page)).toBe(1);
    await send(page, "Waits its turn");
    await expect.poll(() => rememberedOffers(page)).toBe(0);
    expect(app.requests).toHaveLength(2);
    answer();
    await expect.poll(() => app.requests.filter(({ body }) => body.includes("Waits its turn")).length, { timeout: 20_000 }).toBe(1);
    expect(app.requests.at(-1)!.to).toBe("first shared-1 low");
  } finally {
    await harness.close();
    app.close();
  }
});

test("a thread clicked while the app is still opening it gets one pi, and a message sent at once arrives once", async () => {
  test.setTimeout(120_000);
  const starts = join(await makeUserDataDir(), "starts.txt");
  const app = await setUp("clicked-twice-workspace", {
    // Notes every pi that opens a thread, and lets it take its time.
    extension: `import { appendFileSync } from "node:fs";
      export default (pi) => pi.on("session_start", async (_event, ctx) => {
        appendFileSync(${JSON.stringify(starts)}, ctx.sessionManager.getSessionId() + "\\n");
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      });`,
  });
  const harness = await app.launch();
  try {
    const page = await harness.firstWindow();
    const thread = await page.evaluate(async () => {
      const { piApp } = window as unknown as { piApp: PiDesktopApi };
      const { selectedWorkspaceId: workspaceId, selectedSessionId: sessionId } = await piApp.getState();
      void piApp.selectSession({ workspaceId, sessionId });
      setTimeout(() => void piApp.selectSession({ workspaceId, sessionId }), 300);
      return sessionId;
    });
    expect(thread).not.toBe("");
    await box(page).fill("Hello");
    await expect.poll(async () => (await getDesktopState(page)).runtimeByWorkspace).not.toEqual({});
    // Until pi has the thread, the message is safe in the box.
    expect((await getDesktopState(page)).openingSessions).toHaveLength(1);
    await expect(page.getByTestId("send")).toBeDisabled();
    await box(page).press("Enter");
    await expect(box(page)).toHaveValue("Hello");
    await send(page, "Hello");
    await expect(page.getByTestId("transcript")).toContainText("Done.", { timeout: 20_000 });
    await page.waitForTimeout(1_500);
    expect(app.requests).toHaveLength(1);
    await expect(box(page)).toHaveValue("");
    await expect(page.locator(".timeline-item--user", { hasText: "Hello" })).toHaveCount(1);
    expect((await readFile(starts, "utf8")).split("\n").filter((id) => id === thread)).toHaveLength(1);
  } finally {
    await harness.close();
    app.close();
  }
});

test("a refused /model comes back whole, only into its own thread and an empty box", async () => {
  test.setTimeout(120_000);
  const app = await setUp("refused-command-workspace", {
    extension: `import { AgentSession } from "@earendil-works/pi-coding-agent";
      export default () => {
        const set = AgentSession.prototype.setModel;
        AgentSession.prototype.setModel = async function (model, options) {
          if (model.id !== "big-1") return set.call(this, model, options);
          await new Promise((resolve) => setTimeout(resolve, 1_500));
          throw new Error("The test refuses this model");
        };
      };`,
  });
  const harness = await app.launch();
  try {
    const page = await harness.firstWindow();
    await open(page, "Failing thread");
    const banner = page.getByTestId("composer-error-banner");
    const saved = async () => (await getDesktopState(page)).composerDraft;
    const command = async (text: string) => {
      await box(page).fill(text);
      await page.getByTestId("send").click();
    };
    // Refused at once, with only the first piece saved.
    await box(page).fill("/model");
    await expect.poll(saved).toBe("/model");
    await command("/model cursor:nothing-1");
    await expect(box(page)).toHaveValue("/model cursor:nothing-1");
    // The reason stays with it.
    await page.waitForTimeout(700);
    await expect(banner).toContainText("Model not found: cursor/nothing-1");
    // Refused later, when the emptied box is saved.
    await command("/model cursor:big-1");
    await expect.poll(saved).toBe("");
    await expect(banner).toContainText("The test refuses this model");
    await expect(box(page)).toHaveValue("/model cursor:big-1");
    await page.waitForTimeout(700);
    await expect(banner).toContainText("The test refuses this model");
    // He has typed on, or gone to another thread.
    await box(page).fill("My question");
    await expect.poll(saved).toBe("My question");
    await command("/model cursor:big-1");
    await box(page).fill("My question");
    await page.waitForTimeout(2_000);
    await expect(box(page)).toHaveValue("My question");
    expect(await saved()).toBe("My question");
    await command(" /model cursor:big-1");
    await open(page, "Other thread");
    await page.waitForTimeout(2_000);
    await expect(box(page)).toHaveValue("");
    await expect(banner).toHaveCount(0);
    await open(page, "Failing thread");
    await expect(box(page)).toHaveValue(" /model cursor:big-1");
    expect(app.requests).toEqual([]);
  } finally {
    await harness.close();
    app.close();
  }
});
