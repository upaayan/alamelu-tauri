import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import {
  expandWorkspaceOfSession, getDesktopState, initGitRepo, launchDesktop, makeUserDataDir, makeWorkspace, seedAgentDir, seedSessionFixture, type DesktopHarness,
} from "./electron-app";

export interface SlowPiApp {
  readonly page: Page;
  readonly harness: DesktopHarness;
  readonly folders: readonly string[];
  /** What the made-up model was asked: "<model>: <his last message>". */
  readonly asked: string[];
  /** Until `after` ends, the model doesn't answer. It says "Done.", or `text`. */
  readonly answers: { after: Promise<void>; text?: string };
  close(): Promise<void>;
}

/**
 * The app with the real pi, two folders, and in the first one "Thread A" and "Thread B" on the model "own-1". The default is "usual-1".
 * The models live on a local server, there is a skill "status-report", `extension` is one more for pi. pi takes `startMs` to start, as it does on a laptop with extensions, and `modelMs` for a change of model.
 */
export async function launchWithSlowPi(name: string, options: { readonly startMs?: number; readonly modelMs?: number; readonly extension?: string } = {}): Promise<SlowPiApp> {
  const asked: string[] = [];
  const answers: SlowPiApp["answers"] = { after: Promise.resolve() };
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", async () => {
      const { model, messages } = JSON.parse(body) as { model: string; messages: { role: string; content: string | { text?: string }[] }[] };
      const content = messages.filter(({ role }) => role === "user").at(-1)?.content ?? "";
      asked.push(`${model}: ${typeof content === "string" ? content : content.map(({ text }) => text ?? "[picture]").join("")}`);
      await answers.after;
      const chunk = (delta: object, finish_reason: string | null) =>
        `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(`${chunk({ role: "assistant", content: answers.text ?? "Done." }, null)}${chunk({}, "stop")}data: [DONE]\n\n`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const folders = [await makeWorkspace(name), await makeWorkspace(`${name}-other`)] as const;
  await initGitRepo(folders[0]);
  await seedAgentDir(agentDir, { withOpenAiAuth: false, withDefaultModel: false, enabledModels: [] });
  await writeFile(join(agentDir, "models.json"), JSON.stringify({
    providers: {
      local: {
        baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, api: "openai-completions", apiKey: "local",
        models: ["usual-1", "own-1"].map((id) => ({
          id, name: id, reasoning: false, input: ["text", "image"], contextWindow: 200_000, maxTokens: 1000,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        })),
      },
    },
  }));
  await writeFile(join(agentDir, "settings.json"), JSON.stringify({ defaultProvider: "local", defaultModel: "usual-1", defaultThinkingLevel: "off" }));
  await mkdir(join(agentDir, "extensions"), { recursive: true });
  await writeFile(join(agentDir, "extensions", "slow.ts"), `const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export default (pi) => {
  pi.on("session_start", () => wait(${options.startMs ?? 0}));
  pi.on("model_select", () => wait(${options.modelMs ?? 0}));
};`);
  await mkdir(join(agentDir, "skills", "status-report"), { recursive: true });
  await writeFile(join(agentDir, "skills", "status-report", "SKILL.md"), "---\nname: status-report\ndescription: Use this skill to write a status report.\n---\n\n# Status report\n");
  if (options.extension) await writeFile(join(agentDir, "extensions", "test.ts"), options.extension);
  for (const title of ["Thread B", "Thread A"]) {
    await seedSessionFixture(agentDir, folders[0], title, (session) => {
      session.appendModelChange("local", "own-1");
      session.appendThinkingLevelChange("off");
      session.appendMessage({ role: "user", content: `Earlier question in ${title}`, timestamp: Date.now() });
      session.appendMessage({
        role: "assistant", api: "openai-completions", provider: "local", model: "own-1", content: [{ type: "text", text: "Earlier answer" }], stopReason: "stop",
        usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 11, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        timestamp: Date.now(),
      });
    });
  }
  const harness = await launchDesktop(userDataDir, {
    agentDir, initialWorkspaces: folders, scrubProviderEnv: true, testMode: "background", envOverrides: { PI_GUI_BRAND: "alpi", PI_GUI_DRIVER: "rpc" },
  });
  return {
    page: await harness.firstWindow(), harness, folders, asked, answers,
    close: async () => {
      await harness.close();
      server.closeAllConnections();
      server.close();
    },
  };
}

export async function clickThread(page: Page, title: string): Promise<void> {
  await expandWorkspaceOfSession(page, title);
  await page.locator(".session-row__select", { hasText: title }).click();
  await expect(page.locator(".topbar__session")).toHaveText(title);
}

/** Selects the thread and waits until pi has it. */
export async function openThread(page: Page, title: string): Promise<void> {
  await clickThread(page, title);
  await expect.poll(async () => {
    const { openingSessions, workspaces, selectedSessionId } = await getDesktopState(page);
    const thread = workspaces.flatMap(({ sessions }) => sessions).find(({ id }) => id === selectedSessionId);
    return thread?.title === title && Boolean(thread.config) && openingSessions.length === 0;
  }, { timeout: 30_000 }).toBe(true);
}
