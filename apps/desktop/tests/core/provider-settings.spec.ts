import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import {
  getDesktopState,
  desktopShortcut,
  launchDesktop,
  makeUserDataDir,
  makeWorkspace,
  seedAgentDir,
  startThreadFromSurface,
  stubNextOpenDialog,
  waitForWorkspaceByPath,
} from "../helpers/electron-app";

async function openProviders(window: Page) {
  await window.keyboard.press(desktopShortcut(","));
  await window.getByRole("button", { name: "Providers", exact: true }).click();
  await expect(window.locator(".view-header__title")).toHaveText("Providers");
}

function section(window: Page, title: string) {
  return window.locator(".settings-section", {
    has: window.locator(".settings-section__title", { hasText: title }),
  });
}

function providerRow(window: Page, sectionTitle: string, name: RegExp) {
  return section(window, sectionTitle)
    .locator(".settings-row", { has: window.locator(".settings-row__title", { hasText: name }) })
    .first();
}

function buttonsOf(row: ReturnType<typeof providerRow>) {
  return row.getByRole("button").allTextContents();
}

/** Answers pi's question for a key in the sign-in dialog, after choosing the key when pi offers both ways. */
async function enterApiKey(window: Page, key: string, choose = true) {
  const dialog = window.getByTestId("provider-login-dialog");
  if (choose) await dialog.getByRole("button", { name: "API key", exact: true }).click();
  const input = dialog.getByLabel("Provider login response");
  await expect(input).toHaveAttribute("type", "password");
  await input.fill(key);
  await dialog.getByRole("button", { name: "Continue" }).click();
  return dialog;
}

test("settings lets the user save an API key for a built-in provider", async () => {
  test.setTimeout(60_000);
  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace("provider-settings-api-key-workspace");
  await seedAgentDir(agentDir, {
    withOpenAiAuth: false,
    withDefaultModel: false,
    enabledModels: ["openai/gpt-5", "openai/gpt-4o"],
  });

  const harness = await launchDesktop(userDataDir, {
    agentDir,
    initialWorkspaces: [workspacePath],
    scrubProviderEnv: true,
    testMode: "background",
  });

  try {
    const window = await harness.firstWindow();
    await waitForWorkspaceByPath(window, workspacePath);
    await window.keyboard.press(desktopShortcut(","));
    await expect(window.getByTestId("settings-surface")).toBeVisible();
    await window.getByRole("button", { name: "Providers", exact: true }).click();
    await expect(window.locator(".view-header__title")).toHaveText("Providers");

    const allProviders = window.locator(".settings-section", {
      has: window.locator(".settings-section__title", { hasText: "All providers" }),
    });
    await allProviders.locator(".settings-disclosure__summary").click();
    const openAiRow = allProviders.locator(".settings-row", {
      has: window.locator(".settings-row__title", { hasText: /^openai$/i }),
    });
    await expect(openAiRow).toContainText("API key");
    await openAiRow.getByRole("button", { name: "Connect" }).click();
    await expect(await enterApiKey(window, "test-openai-key")).toHaveCount(0);

    const connectedProviders = window.locator(".settings-section", {
      has: window.locator(".settings-section__title", { hasText: "Configured" }),
    });
    await expect(connectedProviders).toContainText(/openai/i);
    await expect(connectedProviders).toContainText("API key");
    await expect(connectedProviders.getByRole("button", { name: "Change Auth" })).toBeVisible();

    await window.getByRole("button", { name: "Models", exact: true }).click();
    const enabledModels = window.locator(".settings-section", {
      has: window.locator(".settings-section__title", { hasText: "Enabled models" }),
    });
    await expect(enabledModels).toContainText("openai/gpt-5");
    await expect(enabledModels).toContainText("openai/gpt-4o");
  } finally {
    await harness.close();
  }
});

test("Alamelu Pi's thin external runtime saves an API key through installed Pi", async () => {
  test.setTimeout(60_000);
  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace("provider-settings-external-api-key-workspace");
  await seedAgentDir(agentDir, {
    withOpenAiAuth: false,
    withDefaultModel: false,
    enabledModels: ["openai/gpt-5"],
  });

  const harness = await launchDesktop(userDataDir, {
    agentDir,
    initialWorkspaces: [workspacePath],
    scrubProviderEnv: true,
    testMode: "background",
    envOverrides: {
      PI_GUI_BRAND: "alpi",
      PI_GUI_DRIVER: "rpc",
    },
  });

  try {
    const window = await harness.firstWindow();
    await waitForWorkspaceByPath(window, workspacePath);
    await window.keyboard.press(desktopShortcut(","));
    await window.getByRole("button", { name: "Providers", exact: true }).click();

    const allProviders = window.locator(".settings-section", {
      has: window.locator(".settings-section__title", { hasText: "All providers" }),
    });
    await allProviders.locator(".settings-disclosure__summary").click();
    const openAiRow = allProviders.locator(".settings-row", {
      has: window.locator(".settings-row__title", { hasText: /^openai$/i }),
    });
    await openAiRow.getByRole("button", { name: "Connect" }).click();
    await expect(await enterApiKey(window, "test-external-openai-key")).toHaveCount(0);

    const connectedProviders = window.locator(".settings-section", {
      has: window.locator(".settings-section__title", { hasText: "Configured" }),
    });
    const connectedOpenAiRow = connectedProviders.locator(".settings-row", {
      has: window.locator(".settings-row__title", { hasText: /^openai$/i }),
    });
    await expect(connectedOpenAiRow).toContainText("API key");
    await expect(connectedOpenAiRow.getByRole("button", { name: "Change Auth" })).toBeVisible();
  } finally {
    await harness.close();
  }
});

test("Alamelu Pi exposes subscription and API-key choices when installed Pi supports both", async () => {
  test.setTimeout(60_000);
  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace("provider-settings-external-auth-method-workspace");
  await seedAgentDir(agentDir, {
    withOpenAiAuth: false,
    withDefaultModel: false,
  });

  const harness = await launchDesktop(userDataDir, {
    agentDir,
    initialWorkspaces: [workspacePath],
    scrubProviderEnv: true,
    testMode: "background",
    envOverrides: {
      PI_GUI_BRAND: "alpi",
      PI_GUI_DRIVER: "rpc",
    },
  });

  try {
    const window = await harness.firstWindow();
    await waitForWorkspaceByPath(window, workspacePath);
    await window.keyboard.press(desktopShortcut(","));
    await window.getByRole("button", { name: "Providers", exact: true }).click();

    const allProviders = window.locator(".settings-section", {
      has: window.locator(".settings-section__title", { hasText: "All providers" }),
    });
    await allProviders.locator(".settings-disclosure__summary").click();
    const anthropicRow = allProviders.locator(".settings-row", {
      has: window.locator(".settings-row__title", { hasText: /anthropic/i }),
    }).first();
    await expect(anthropicRow).toContainText("Subscription or API key");
    await anthropicRow.getByRole("button", { name: "Connect" }).click();
    await expect(window.getByTestId("provider-login-dialog").getByRole("button", { name: "Subscription", exact: true })).toBeVisible();
    await expect(await enterApiKey(window, "test-external-anthropic-key")).toHaveCount(0);

    const connectedProviders = window.locator(".settings-section", {
      has: window.locator(".settings-section__title", { hasText: "Configured" }),
    });
    const connectedAnthropicRow = connectedProviders.locator(".settings-row", {
      has: window.locator(".settings-row__title", { hasText: /anthropic/i }),
    }).first();
    await expect(connectedAnthropicRow).toContainText("API key");
    await expect(connectedAnthropicRow.getByRole("button", { name: "Change Auth" })).toBeVisible();
  } finally {
    await harness.close();
  }
});

test("settings shows environment-configured providers as managed externally", async () => {
  test.setTimeout(60_000);
  const previousOpenAiKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-openai-env-key";

  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace("provider-settings-env-workspace");
  await seedAgentDir(agentDir, {
    withOpenAiAuth: false,
    withDefaultModel: false,
    enabledModels: ["openai/gpt-5"],
  });

  const harness = await launchDesktop(userDataDir, {
    agentDir,
    initialWorkspaces: [workspacePath],
    testMode: "background",
    envOverrides: {
      PI_GUI_BRAND: "alpi",
      PI_GUI_DRIVER: "rpc",
    },
  });

  try {
    const window = await harness.firstWindow();
    await waitForWorkspaceByPath(window, workspacePath);
    await window.keyboard.press(desktopShortcut(","));
    await expect(window.getByTestId("settings-surface")).toBeVisible();
    await window.getByRole("button", { name: "Providers", exact: true }).click();
    await expect(window.locator(".view-header__title")).toHaveText("Providers");

    const connectedProviders = window.locator(".settings-section", {
      has: window.locator(".settings-section__title", { hasText: "Configured" }),
    });
    const openAiRow = connectedProviders.locator(".settings-row", {
      has: window.locator(".settings-row__title", { hasText: /^openai$/i }),
    });
    await expect(openAiRow).toContainText("Environment variable · not tested");
    expect(await buttonsOf(openAiRow)).toEqual(["Test", "Connect"]);
  } finally {
    await harness.close();
    if (previousOpenAiKey === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = previousOpenAiKey;
    }
  }
});

test("settings keeps models.json provider overrides in the external-config state", async () => {
  test.setTimeout(60_000);
  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace("provider-settings-models-json-workspace");
  await seedAgentDir(agentDir, {
    withOpenAiAuth: false,
    withDefaultModel: false,
    enabledModels: ["openai/gpt-5"],
  });
  await writeFile(
    join(agentDir, "models.json"),
    `${JSON.stringify(
      {
        providers: {
          openai: {
            apiKey: "test-openai-models-json-key",
            baseUrl: "https://api.openai.com/v1",
          },
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  const harness = await launchDesktop(userDataDir, {
    agentDir,
    initialWorkspaces: [workspacePath],
    scrubProviderEnv: true,
    testMode: "background",
    envOverrides: {
      PI_GUI_BRAND: "alpi",
      PI_GUI_DRIVER: "rpc",
    },
  });

  try {
    const window = await harness.firstWindow();
    await waitForWorkspaceByPath(window, workspacePath);
    await window.keyboard.press(desktopShortcut(","));
    await expect(window.getByTestId("settings-surface")).toBeVisible();
    await window.getByRole("button", { name: "Providers", exact: true }).click();
    await expect(window.locator(".view-header__title")).toHaveText("Providers");

    const connectedProviders = window.locator(".settings-section", {
      has: window.locator(".settings-section__title", { hasText: "Configured" }),
    });
    const openAiRow = connectedProviders.locator(".settings-row", {
      has: window.locator(".settings-row__title", { hasText: /^openai$/i }),
    });
    await expect(openAiRow).toContainText("Configured externally · not tested");
    expect(await buttonsOf(openAiRow)).toEqual(["Test", "Connect"]);
  } finally {
    await harness.close();
  }
});

// DISABLED on 2026-11-07, off by design: Alamelu Pi always has the "Others" (No Repository) workspace
// (alpi_sidebar_no_repository_plan.md §2, commit 04f0de2), so the "no folders yet" empty state this test
// starts from can never appear. The always-present Others workspace is checked by new-thread-composer.spec.ts.
test.skip("opening the first workspace from the empty state hydrates provider and model settings without refresh", async () => {
  test.setTimeout(60_000);
  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace("provider-settings-first-workspace");
  await seedAgentDir(agentDir, {
    enabledModels: ["openai/gpt-5", "openai/gpt-4o"],
  });

  const harness = await launchDesktop(userDataDir, {
    agentDir,
    scrubProviderEnv: true,
    testMode: "background",
  });

  try {
    const window = await harness.firstWindow();
    const emptyState = window.getByTestId("empty-state");
    await expect(emptyState).toBeVisible();

    await stubNextOpenDialog(harness, [workspacePath]);
    await emptyState.getByRole("button", { name: "Open first folder" }).click();

    await expect(emptyState).toHaveCount(0);
    await expect(window.getByTestId("workspace-list")).toContainText("provider-settings-first-workspace");
    await expect(window.getByTestId("new-thread-composer")).toBeVisible();

    await window.keyboard.press(desktopShortcut(","));
    const settingsSurface = window.getByTestId("settings-surface");
    await expect(settingsSurface).toBeVisible();
    await expect(settingsSurface.getByRole("button", { name: "Refresh", exact: true })).toHaveCount(0);

    await window.getByRole("button", { name: "Providers", exact: true }).click();
    await expect(window.locator(".view-header__title")).toHaveText("Providers");

    const connectedProviders = window.locator(".settings-section", {
      has: window.locator(".settings-section__title", { hasText: "Configured" }),
    });
    await expect(connectedProviders).toContainText("openai");
    await expect(connectedProviders).toContainText("API key");

    await window.getByRole("button", { name: "Models", exact: true }).click();
    await expect(window.locator(".view-header__title")).toHaveText("Models");

    const enabledModels = window.locator(".settings-section", {
      has: window.locator(".settings-section__title", { hasText: "Enabled models" }),
    });
    await expect(enabledModels).toContainText("openai/gpt-5");
    await expect(enabledModels).toContainText("openai/gpt-4o");
  } finally {
    await harness.close();
  }
});

test("provider login dialog completes a mocked browser OAuth flow from Settings", async () => {
  test.setTimeout(60_000);
  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace("provider-settings-login-browser-workspace");
  await seedAgentDir(agentDir, {
    withOpenAiAuth: false,
    withDefaultModel: false,
  });

  const harness = await launchDesktop(userDataDir, {
    agentDir,
    initialWorkspaces: [workspacePath],
    scrubProviderEnv: true,
    testMode: "background",
    envOverrides: {
      PI_APP_TEST_PROVIDER_LOGIN_FLOW: "1",
    },
  });

  try {
    const window = await harness.firstWindow();
    await window.keyboard.press(desktopShortcut(","));
    await window.getByRole("button", { name: "Providers", exact: true }).click();

    const signInProviders = window.locator(".settings-section", {
      has: window.locator(".settings-section__title", { hasText: "Sign in" }),
    });
    const providerRow = signInProviders.locator(".settings-row").filter({ hasText: /anthropic/i }).first();
    await expect(providerRow.getByRole("button", { name: "Connect" })).toBeVisible();
    await providerRow.getByRole("button", { name: "Connect" }).click();

    const dialog = window.getByTestId("provider-login-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Browser login" }).click();

    await expect(providerRow.getByRole("button", { name: "Signing in..." })).toBeVisible();
    await expect(dialog.getByText("Paste the redirect URL or code below")).toBeVisible();
    await expect(dialog).toContainText("https://example.invalid/oauth");
    await dialog.getByLabel("Redirect URL or code").fill("https://localhost/callback?code=test-code");
    await dialog.getByRole("button", { name: "Continue" }).click();

    await expect(dialog.getByText("Confirm test provider login")).toBeVisible();
    await dialog.getByLabel("Provider login response").fill("ok");
    await dialog.getByRole("button", { name: "Continue" }).click();

    await expect(dialog).toHaveCount(0);
    await expect(providerRow.getByRole("button", { name: "Connect" })).toBeVisible();
  } finally {
    await harness.close();
  }
});

test("provider login dialog shows device code and cancels without live auth", async () => {
  test.setTimeout(60_000);
  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace("provider-settings-login-device-workspace");
  await seedAgentDir(agentDir, {
    withOpenAiAuth: false,
    withDefaultModel: false,
  });

  const harness = await launchDesktop(userDataDir, {
    agentDir,
    initialWorkspaces: [workspacePath],
    scrubProviderEnv: true,
    testMode: "background",
    envOverrides: {
      PI_APP_TEST_PROVIDER_LOGIN_FLOW: "1",
    },
  });

  try {
    const window = await harness.firstWindow();
    await window.keyboard.press(desktopShortcut(","));
    await window.getByRole("button", { name: "Providers", exact: true }).click();

    const signInProviders = window.locator(".settings-section", {
      has: window.locator(".settings-section__title", { hasText: "Sign in" }),
    });
    const providerRow = signInProviders.locator(".settings-row").filter({ hasText: /openai|chatgpt|codex/i }).first();
    await expect(providerRow.getByRole("button", { name: "Connect" })).toBeVisible();
    await providerRow.getByRole("button", { name: "Connect" }).click();

    const dialog = window.getByTestId("provider-login-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Device code login" }).click();

    await expect(dialog.getByTestId("provider-login-device-code")).toHaveText("TEST-CODE");
    await expect(dialog).toContainText("https://example.invalid/device");
    await dialog.getByRole("button", { name: "Cancel" }).click();

    await expect(dialog).toHaveCount(0);
    await expect(providerRow.getByRole("button", { name: "Connect" })).toBeVisible();
  } finally {
    await harness.close();
  }
});

// ---- One Connect / Change Auth for every provider, honest status, and no silent model change (27 Dec 2026) ----

const ALPI_RPC = { PI_GUI_BRAND: "alpi", PI_GUI_DRIVER: "rpc" };

/** A fake model server and a pretend provider, added by an extension, that signs in by subscription only. */
async function seedPretendProviders(agentDir: string, logins: Record<string, string>) {
  const requests: { model: string; key: string | undefined }[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const model = JSON.parse(body).model as string;
      const key = request.headers.authorization?.replace("Bearer ", "");
      requests.push({ model, key });
      if (key === "bad-key") {
        response.writeHead(401, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: { message: `refused for ${key}` } }));
        return;
      }
      const chunk = (delta: object, finish_reason: string | null = null) =>
        `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(`${chunk({ role: "assistant", content: "OK" })}${chunk({}, "stop")}data: [DONE]\n\n`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const models = (id: string) => [{
    id, name: id, reasoning: false, input: ["text"], contextWindow: 200_000, maxTokens: 1000,
    cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
  }];
  await mkdir(join(agentDir, "extensions"), { recursive: true });
  await writeFile(join(agentDir, "extensions", "pretend.ts"), `
    export default (pi) => pi.registerProvider("pretend", {
      name: "Pretend", baseUrl: ${JSON.stringify(baseUrl)}, api: "openai-completions", models: ${JSON.stringify(models("pretend-1"))},
      oauth: {
        name: "Pretend subscription", getApiKey: (login) => login.access, refreshToken: async (login) => login,
        login: async (ui) => {
          const code = await ui.onPrompt({ message: "Code from the page" });
          return { access: code, refresh: "refresh", expires: Date.now() + 3600000 };
        },
      },
    });`, "utf8");
  await writeFile(join(agentDir, "models.json"), JSON.stringify({
    providers: { steady: { baseUrl, api: "openai-completions", apiKey: "steady-key", models: models("steady-1") } },
  }), "utf8");
  await writeFile(join(agentDir, "auth.json"), JSON.stringify(Object.fromEntries(
    Object.entries(logins).map(([id, key]) => [id, id === "pretend"
      ? { type: "oauth", access: key, refresh: "refresh", expires: Date.now() + 3_600_000 }
      : { type: "api_key", key }]),
  )), { encoding: "utf8", mode: 0o600 });
  return {
    requests,
    close: () => server.close(),
    savedLogin: async (id: string) => JSON.parse(await readFile(join(agentDir, "auth.json"), "utf8"))[id],
  };
}

test("every provider has the same buttons, and Change Auth swaps a login without logging out", async () => {
  test.setTimeout(90_000);
  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace("provider-change-auth-workspace");
  await seedAgentDir(agentDir, { withOpenAiAuth: false, withDefaultModel: false, enabledModels: [] });
  const pretend = await seedPretendProviders(agentDir, { anthropic: "first-key" });
  const harness = await launchDesktop(userDataDir, {
    agentDir, initialWorkspaces: [workspacePath], scrubProviderEnv: true, testMode: "background", envOverrides: ALPI_RPC,
  });
  try {
    const window = await harness.firstWindow();
    await waitForWorkspaceByPath(window, workspacePath);
    await openProviders(window);
    await section(window, "All providers").locator(".settings-disclosure__summary").click();
    const dialog = window.getByTestId("provider-login-dialog");

    // Not connected yet: subscription only (an extension's provider), key only, both.
    for (const name of [/^pretend subscription$/i, /^groq$/i, /^openai$/i]) {
      expect(await buttonsOf(providerRow(window, "All providers", name))).toEqual(["Connect"]);
    }
    const anthropic = providerRow(window, "Configured", /anthropic/i);
    await expect(anthropic).toContainText("API key · saved, not tested");
    expect(await buttonsOf(anthropic)).toEqual(["Test", "Change Auth", "Log out"]);

    // Cancelled half-way: the old key stays.
    await anthropic.getByRole("button", { name: "Change Auth" }).click();
    await dialog.getByRole("button", { name: "API key", exact: true }).click();
    await expect(dialog.getByLabel("Provider login response")).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    expect((await pretend.savedLogin("anthropic")).key).toBe("first-key");

    await anthropic.getByRole("button", { name: "Change Auth" }).click();
    await expect(await enterApiKey(window, "second-key")).toHaveCount(0);
    expect((await pretend.savedLogin("anthropic")).key).toBe("second-key");

    // The extension's sign-in runs in the same dialog, with pi's own question.
    await providerRow(window, "All providers", /^pretend subscription$/i).getByRole("button", { name: "Connect" }).click();
    await expect(dialog).toContainText("Code from the page");
    await dialog.getByLabel("Provider login response").fill("good-code");
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(providerRow(window, "Configured", /pretend/i)).toContainText("Subscription · saved, not tested");

    // A key followed by a plain question: the key is hidden, and gone from the box when the next question comes.
    await providerRow(window, "All providers", /^cloudflare workers ai$/i).getByRole("button", { name: "Connect" }).click();
    await enterApiKey(window, "cloudflare-key", false);
    const next = dialog.getByLabel("Provider login response");
    await expect(next).toHaveAttribute("type", "text");
    await expect(next).toHaveValue("");
    await next.fill("my-account");
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog).toHaveCount(0);
    expect(JSON.stringify(await pretend.savedLogin("cloudflare-workers-ai"))).toContain("my-account");
  } finally {
    pretend.close();
    await harness.close();
  }
});

test("Test sends one message only when pressed, and a changed login is not tested again until it is", async () => {
  test.setTimeout(90_000);
  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace("provider-test-button-workspace");
  await seedAgentDir(agentDir, { withOpenAiAuth: false, withDefaultModel: false, enabledModels: [] });
  const pretend = await seedPretendProviders(agentDir, { pretend: "bad-key" });
  const harness = await launchDesktop(userDataDir, {
    agentDir, initialWorkspaces: [workspacePath], scrubProviderEnv: true, testMode: "background", envOverrides: ALPI_RPC,
  });
  try {
    const window = await harness.firstWindow();
    await waitForWorkspaceByPath(window, workspacePath);
    await openProviders(window);
    const row = providerRow(window, "Configured", /pretend/i);
    await expect(row).toContainText("saved, not tested");
    expect(pretend.requests).toEqual([]);

    await row.getByRole("button", { name: "Test" }).click();
    await expect(row).toContainText("not working: login rejected", { timeout: 30_000 });
    expect(pretend.requests).toHaveLength(1);

    await row.getByRole("button", { name: "Change Auth" }).click();
    const dialog = window.getByTestId("provider-login-dialog");
    await dialog.getByLabel("Provider login response").fill("good-key");
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toContainText("saved, not tested");
    expect(pretend.requests).toHaveLength(1);

    await row.getByRole("button", { name: "Test" }).click();
    await expect(row).toContainText(/working, tested \d\d:\d\d/, { timeout: 30_000 });
    await expect(row).not.toContainText("not working");
    expect(pretend.requests).toHaveLength(2);
  } finally {
    pretend.close();
    await harness.close();
  }
});

test("with per-repository models, Test and a first Connect leave the repository's own choices alone", async () => {
  test.setTimeout(90_000);
  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace("provider-per-repo-workspace");
  await seedAgentDir(agentDir, { withOpenAiAuth: false, withDefaultModel: false, enabledModels: ["openai/gpt-5"] });
  const pretend = await seedPretendProviders(agentDir, { pretend: "good-key" });
  const projectSettings = join(workspacePath, ".pi", "settings.json");
  await mkdir(join(workspacePath, ".pi"), { recursive: true });
  await writeFile(projectSettings, JSON.stringify({ defaultProvider: "steady", defaultModel: "steady-1", enabledModels: ["steady/steady-1"] }), "utf8");
  await writeFile(join(userDataDir, "ui-state.json"), JSON.stringify({ modelSettingsScopeMode: "per-repo" }), "utf8");
  const harness = await launchDesktop(userDataDir, {
    agentDir, initialWorkspaces: [workspacePath], scrubProviderEnv: true, testMode: "background", envOverrides: ALPI_RPC,
  });
  try {
    const window = await harness.firstWindow();
    const workspace = await waitForWorkspaceByPath(window, workspacePath);
    const shown = async () => (await getDesktopState(window)).runtimeByWorkspace[workspace.id]!.settings;
    expect((await shown()).enabledModelPatterns).toEqual(["steady/steady-1"]);
    await openProviders(window);

    const row = providerRow(window, "Configured", /pretend/i);
    await row.getByRole("button", { name: "Test" }).click();
    await expect(row).toContainText(/working, tested/, { timeout: 30_000 });
    expect(await shown()).toMatchObject({ defaultProvider: "steady", defaultModelId: "steady-1", enabledModelPatterns: ["steady/steady-1"] });

    await section(window, "All providers").locator(".settings-disclosure__summary").click();
    await providerRow(window, "All providers", /^groq$/i).getByRole("button", { name: "Connect" }).click();
    await enterApiKey(window, "groq-key", false);
    await expect(window.getByTestId("provider-login-dialog")).toHaveCount(0);
    const enabled = JSON.parse(await readFile(projectSettings, "utf8")).enabledModels as string[];
    expect(enabled[0]).toBe("steady/steady-1");
    expect(enabled.slice(1).length).toBeGreaterThan(0);
    expect(enabled.slice(1).every((pattern) => pattern.startsWith("groq/"))).toBe(true);
  } finally {
    pretend.close();
    await harness.close();
  }
});

test("logging out a thread's provider keeps its model and the written message, and sends nothing", async () => {
  test.setTimeout(120_000);
  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace("provider-logged-out-thread-workspace");
  await seedAgentDir(agentDir, { withOpenAiAuth: false, withDefaultModel: false, enabledModels: [] });
  const pretend = await seedPretendProviders(agentDir, { pretend: "good-key" });
  await writeFile(join(agentDir, "settings.json"), JSON.stringify({ defaultProvider: "pretend", defaultModel: "pretend-1" }), "utf8");
  const harness = await launchDesktop(userDataDir, {
    agentDir, initialWorkspaces: [workspacePath], scrubProviderEnv: true, testMode: "background", envOverrides: ALPI_RPC,
  });
  // Starts with a slash, as a path does; only a typed /model is used up by a pick.
  const draft = "/tmp/notes.txt is the file I mean";
  try {
    const window = await harness.firstWindow();
    await waitForWorkspaceByPath(window, workspacePath);
    await startThreadFromSurface(window, { prompt: "first message" });
    await expect.poll(() => pretend.requests.length).toBe(1);
    await expect(window.getByTestId("transcript")).toContainText("OK");
    const composer = window.getByTestId("composer");
    await composer.fill(draft);

    await openProviders(window);
    await providerRow(window, "Configured", /pretend/i).getByRole("button", { name: "Log out" }).click();
    await expect(providerRow(window, "Configured", /pretend/i)).toHaveCount(0);
    await window.getByRole("button", { name: "Back to app" }).click();

    const notice = window.getByTestId("model-onboarding-notice");
    await expect(notice).toContainText("pretend/pretend-1 isn't available");
    await expect(notice).toContainText("or pick another model");
    await expect(notice.getByRole("button", { name: "Open Settings > Providers" })).toBeVisible();
    await expect(composer).toHaveValue(draft);
    await expect(window.getByTestId("send")).toBeDisabled();
    await composer.press("Enter");
    await expect(composer).toHaveValue(draft);
    expect(pretend.requests).toHaveLength(1);

    await window.locator(".composer__bar .model-selector__badge").first().click();
    await window.locator(".composer__bar .model-selector__dropdown").first().getByText("steady-1").first().click();
    // Only the older reminder is left: the saved default is the logged-out model.
    await expect(notice).toContainText("Default model unavailable");
    await expect(composer).toHaveValue(draft);
    await window.getByTestId("send").click();
    await expect.poll(() => pretend.requests.length).toBe(2);
    expect(pretend.requests[1]).toEqual({ model: "steady-1", key: "steady-key" });
  } finally {
    pretend.close();
    await harness.close();
  }
});
