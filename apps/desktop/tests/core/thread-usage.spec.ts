import { appendFile, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { launchDesktop, makeUserDataDir, makeWorkspace, seedAgentDir, seedSessionFixture, type SeededSession } from "../helpers/electron-app";

type Usage = readonly [input: number, output: number, cacheRead?: number, cacheWrite?: number, cost?: number];

const usage = ([input, output, cacheRead = 0, cacheWrite = 0, cost = 0]: Usage) => ({
  input, output, cacheRead, cacheWrite, totalTokens: input + output + cacheRead + cacheWrite,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
});

/** Two made-up providers on a local server: "steady" has a price and a window of 200k, "free" has no price and 100k. */
async function setUp(name: string, answers: (question: string) => Usage | Promise<Usage>, fill: (session: SeededSession) => void) {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", async () => {
      const { model, messages } = JSON.parse(body) as { model: string; messages: { content: unknown }[] };
      requests.push(model);
      const [prompt, completion] = await answers(JSON.stringify(messages.at(-1)?.content));
      const chunk = (delta: object, finish_reason: string | null, more = {}) =>
        `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model, choices: [{ index: 0, delta, finish_reason }], ...more })}\n\n`;
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(`${chunk({ role: "assistant", content: "Fine." }, null)}${chunk({}, "stop", {
        usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion },
      })}data: [DONE]\n\n`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace(name);
  await seedAgentDir(agentDir, { withOpenAiAuth: false, withDefaultModel: false, enabledModels: [] });
  const provider = (id: string, contextWindow: number, price: number) => ({
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, api: "openai-completions", apiKey: "made-up",
    models: [{ id: `${id}-1`, name: `${id}-1`, reasoning: false, input: ["text"], contextWindow, maxTokens: 1000, cost: { input: price, output: price, cacheRead: 0, cacheWrite: 0 } }],
  });
  await writeFile(join(agentDir, "models.json"), JSON.stringify({ providers: { steady: provider("steady", 200_000, 1), free: provider("free", 100_000, 0) } }));
  await writeFile(join(agentDir, "settings.json"), JSON.stringify({ defaultProvider: "steady", defaultModel: "steady-1", compaction: { keepRecentTokens: 100 } }));
  await seedSessionFixture(agentDir, workspacePath, "Usage fixture", fill);
  const launch = () => launchDesktop(userDataDir, {
    agentDir, initialWorkspaces: [workspacePath], scrubProviderEnv: true, testMode: "background", envOverrides: { PI_GUI_BRAND: "alpi", PI_GUI_DRIVER: "rpc" },
  });
  const sessionsDir = join(userDataDir, "sessions");
  const threadFile = async () => join(sessionsDir, (await readdir(sessionsDir, { recursive: true })).find((name) => name.endsWith(".jsonl"))!);
  return { launch, requests, threadFile, close: () => server.close() };
}

async function chooseModel(page: Page, name: RegExp) {
  await page.locator(".composer__bar .model-selector__badge").first().click();
  await page.locator(".composer__bar .model-selector__dropdown").getByRole("button", { name }).click();
}

const line = (page: Page) => page.getByTestId("thread-usage");
const say = (content: string) => ({ role: "user", content, timestamp: Date.now() });
const answer = (provider: string, used: Usage, content: unknown = [{ type: "text", text: "Fine." }], stopReason = "stop") => ({
  role: "assistant", api: "openai-completions", provider, model: `${provider}-1`, content, stopReason, usage: usage(used), timestamp: Date.now(),
});

test("a thread shows its context, tokens and cost, and by model on a click, and keeps up without asking a model", async () => {
  test.setTimeout(120_000);
  const app = await setUp("usage-workspace", () => [40_000, 2_000], (session) => {
    session.appendModelChange("steady", "steady-1");
    session.appendMessage(say("Read it"));
    session.appendMessage(answer("steady", [1_000, 200, 300, 0, 0.25], [{ type: "toolCall", id: "call", name: "read", arguments: {} }], "toolUse"));
    session.appendMessage({ role: "toolResult", toolCallId: "call", toolName: "read", content: [{ type: "text", text: "text" }], isError: false, timestamp: Date.now() });
    const kept = session.appendMessage(answer("steady", [20_000, 1_000, 24_000, 500, 0.2]));
    session.appendCompaction("Short", kept, 45_500, undefined, false, usage([900, 100, 0, 0, 0.01]));
    session.appendModelChange("free", "free-1");
    session.appendMessage(say("And now?"));
    session.appendMessage(answer("free", [35_000, 1_000, 2_000]));
  });
  let harness = await app.launch();
  try {
    let page = await harness.firstWindow();
    await expect(line(page)).toHaveText("Context 38k / 100k (38%) · 86k tokens in all · about $0.46 + no price");

    await line(page).click();
    const details = page.getByTestId("thread-usage-details");
    await expect(details.locator("dl")).toHaveText("Context38,000 of 100,000 tokens (38%)Input56,900Output2,300Cache read26,300Cache write500");
    await expect(details.locator("tbody tr")).toHaveText([
      "steady/steady-1147,000about $0.45",
      "free/free-1138,000no price",
      "Tools and summaries1,000about $0.01",
    ]);
    await page.keyboard.press("Escape");
    await expect(details).toHaveCount(0);
    expect(app.requests).toEqual([]);

    await page.getByTestId("composer").fill("Go on");
    await page.getByTestId("send").click();
    await expect(line(page)).toHaveText("Context 42k / 100k (42%) · 128k tokens in all · about $0.46 + no price");

    await chooseModel(page, /steady-1/);
    const last = "Context 42k / 200k (21%) · 128k tokens in all · about $0.46 + no price";
    await expect(line(page)).toHaveText(last);

    await harness.close();
    harness = await app.launch();
    page = await harness.firstWindow();
    await expect(line(page)).toHaveText(last);
    expect(app.requests).toEqual(["free-1"]);
  } finally {
    await harness.close();
    app.close();
  }
});

test("in the middle of a run a compaction makes the context unknown until the next reply", async () => {
  test.setTimeout(90_000);
  let release = () => undefined as void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const app = await setUp("usage-compaction-workspace", async (question) => {
    if (!question.includes("Held question")) return [5_000, 1_000];
    await held;
    return [8_000, 1_000];
  }, (session) => {
    session.appendModelChange("free", "free-1");
    for (const [index, used] of ([[1_000, 0], [89_000, 0]] as const).entries()) {
      session.appendMessage(say(`Question ${index} ${"long ".repeat(400)}`));
      session.appendMessage(answer("free", used, [{ type: "text", text: `Answer ${index} ${"long ".repeat(400)}` }]));
    }
  });
  const harness = await app.launch();
  try {
    const page = await harness.firstWindow();
    await expect(line(page)).toHaveText("Context 89k / 100k (89%) · 90k tokens in all · no price");
    await page.getByTestId("composer").fill("Held question");
    await page.getByTestId("send").click();
    // pi wrote the summary in two requests of 6k.
    await expect(line(page)).toHaveText(/^Context known after the next reply · 102k tokens in all · no price$/);
    await line(page).click();
    await expect(page.getByTestId("thread-usage-details")).toContainText("Contextknown after the next reply");
    await expect(page.locator(".chat-header__status")).toContainText("Working");
    release();
    await expect(line(page)).toHaveText("Context 9k / 100k (9%) · 111k tokens in all · no price");
  } finally {
    release();
    await harness.close();
    app.close();
  }
});

test("old figures go when pi's totals and its file differ, and new ones come with the next reply", async () => {
  test.setTimeout(90_000);
  const app = await setUp("usage-differs-workspace", () => [40_000, 2_000], (session) => {
    session.appendModelChange("free", "free-1");
    session.appendMessage(say("Hello"));
    session.appendMessage(answer("free", [9_000, 1_000]));
  });
  const harness = await app.launch();
  try {
    const page = await harness.firstWindow();
    await expect(line(page)).toHaveText("Context 10k / 100k (10%) · 10k tokens in all · no price");

    const file = await app.threadFile();
    const stray = `${JSON.stringify({ type: "usage", id: "stray", provider: "free", model: "free-1", usage: usage([5, 0]) })}\n`;
    await appendFile(file, stray);
    await chooseModel(page, /steady-1/);
    await expect(line(page)).toHaveCount(0);

    await writeFile(file, (await readFile(file, "utf8")).replace(stray, ""));
    await page.getByTestId("composer").fill("Go on");
    await page.getByTestId("send").click();
    await expect(line(page)).toHaveText("Context 42k / 200k (21%) · 52k tokens in all · about $0.04 + no price");
  } finally {
    await harness.close();
    app.close();
  }
});
