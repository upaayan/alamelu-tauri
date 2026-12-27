// The sign-in helper against the pi installed on this machine, with made-up logins in a private folder, a fake model
// server and a pretend sign-in extension. Tests that need pi are skipped where it is not installed (CI).
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "external-pi-auth-")));
after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
const load = async (name) => {
  const outfile = path.join(tempRoot, `${name}.mjs`);
  await build({ entryPoints: [path.join(desktopDir, "electron", `${name}.ts`)], bundle: true, platform: "node", format: "esm", outfile, logLevel: "silent" });
  return import(pathToFileURL(outfile).href);
};
const { ExternalPiAuth, externalPiEntryPath, piAuthHelperCommand } = await load("external-pi-auth-bridge");
const { ExternalPiRuntimeSupervisor } = await load("external-pi-runtime-supervisor");

const piBin = (process.env.PATH ?? "").split(path.delimiter).map((dir) => path.join(dir, "pi")).find((file) => fs.existsSync(file));

test("finds pi's cli.js in npm's two layouts and behind Homebrew's wrapper script", () => {
  const npmRoot = "/Users/example/.nvm/versions/node/v24/lib/node_modules/@earendil-works/pi-coding-agent";
  assert.equal(externalPiEntryPath(`${npmRoot}/dist/cli.js`), `${npmRoot}/dist/cli.js`);
  assert.equal(externalPiEntryPath(`${npmRoot}/dist/bundle/cli.js`), `${npmRoot}/dist/bundle/cli.js`);
  const keg = fs.mkdtempSync(path.join(tempRoot, "keg-"));
  const root = path.join(keg, "libexec", "lib", "node_modules", "@earendil-works", "pi-coding-agent");
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "@earendil-works/pi-coding-agent" }));
  assert.equal(externalPiEntryPath(path.join(keg, "bin", "pi")), path.join(root, "dist", "bundle", "cli.js"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "something-else" }));
  for (const unknown of [path.join(keg, "bin", "pi"), "/usr/local/bin/pi", "/opt/pi/lib/cli.js"]) {
    assert.throws(() => externalPiEntryPath(unknown), /unsupported layout/);
  }
});

test("starts the helper inside WSL under pi's own Node, with the folder translated and no key in the arguments", async () => {
  const agentDir = String.raw`\\wsl.localhost\Ubuntu\home\ubuntu\.pi\agent`;
  const { command, args, env } = await piAuthHelperCommand({ piBin: String.raw`C:\Windows\System32\wsl.exe`, agentDir, workDir: "unused" });
  assert.equal(command, String.raw`C:\Windows\System32\wsl.exe`);
  assert.deepEqual(args.slice(0, 3), ["--exec", "bash", "-lic"]);
  assert.equal(env.PI_CODING_AGENT_DIR, agentDir);
  assert.match(env.WSLENV, /PI_CODING_AGENT_DIR\/p/);
  // Windows passes these through several programs: nothing in them may depend on a backslash.
  assert.ok(args.every((arg) => !arg.includes("\\")));
});

/** A private pi set-up: made-up logins, one provider that signs in both ways, and a server that counts requests. */
async function setUp(t, { status = 200, auth = {}, modelIds = ["dear", "cheap"] } = {}) {
  const root = fs.mkdtempSync(path.join(tempRoot, "pi-"));
  const agentDir = path.join(root, "agent");
  fs.mkdirSync(path.join(agentDir, "extensions"), { recursive: true });
  const requests = [];
  const server = http.createServer((request, response) => {
    request.resume().on("end", () => {
      const key = request.headers.authorization?.replace("Bearer ", "");
      requests.push(key);
      if (status !== 200) {
        response.writeHead(status, { "content-type": "application/json" });
        // Providers do repeat the key in their error text.
        response.end(JSON.stringify({ error: { message: `refused for ${key}`, code: status === 429 ? "insufficient_quota" : "invalid_api_key" } }));
        return;
      }
      const chunk = (delta, finish_reason = null) =>
        `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model: "m", choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(`${chunk({ role: "assistant", content: "OK" })}${chunk({}, "stop")}data: [DONE]\n\n`);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const models = modelIds.map((id) => ({
    id, name: id, reasoning: id === "thinker", input: ["text"], contextWindow: 8000, maxTokens: 100,
    cost: { input: id === "dear" ? 9 : 1, output: 1, cacheRead: 0, cacheWrite: 0 },
  }));
  fs.writeFileSync(path.join(agentDir, "extensions", "pretend.ts"), `
    export default (pi) => pi.registerProvider("pretend", {
      name: "Pretend", baseUrl: "http://127.0.0.1:${server.address().port}/v1", api: "openai-completions", apiKey: "$PRETEND_KEY_NOT_SET",
      models: ${JSON.stringify(models)},
      oauth: {
        name: "Pretend subscription", getApiKey: (login) => login.access, refreshToken: async (login) => login,
        login: async (ui) => {
          ui.onAuth({ url: "https://example.invalid/sign-in" });
          const code = await ui.onPrompt({ message: "Code from the page" });
          if (code === "bad") throw new Error("refused: " + code + " sk-made-up-secret");
          return { access: "access-" + code, refresh: "refresh-" + code, expires: Date.now() + 3600000 };
        },
      },
    });`);
  // Settings that ask for retries: one press of Test must still send one message.
  const settings = JSON.stringify({ retry: { enabled: true, maxRetries: 3, baseDelayMs: 20, provider: { maxRetries: 2 } } });
  fs.writeFileSync(path.join(agentDir, "settings.json"), settings);
  const authFile = path.join(agentDir, "auth.json");
  const other = { type: "api_key", key: "other-key", env: { ACCOUNT: "7" } };
  fs.writeFileSync(authFile, JSON.stringify({ openrouter: other, ...auth }), { mode: 0o600 });
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  const options = { piBin, agentDir, env: { HOME: home, PATH: process.env.PATH } };
  return {
    requests, options, home,
    auth: new ExternalPiAuth({ ...options, workDir: path.join(root, "work") }, "salt"),
    supervisor: new ExternalPiRuntimeSupervisor({ ...options, userDataDir: path.join(root, "user-data") }),
    saved: () => JSON.parse(fs.readFileSync(authFile, "utf8")),
    save: (logins) => fs.writeFileSync(authFile, JSON.stringify({ openrouter: other, ...logins })),
    /** Holds after every job: the other provider's login and pi's settings are untouched, and no thread was written. */
    assertPiUnharmed: () => {
      assert.deepEqual(JSON.parse(fs.readFileSync(authFile, "utf8")).openrouter, other);
      assert.equal(fs.readFileSync(path.join(agentDir, "settings.json"), "utf8"), settings);
      assert.equal(fs.existsSync(path.join(agentDir, "sessions")), false);
    },
  };
}
const key = (value) => ({ type: "api_key", key: value });

describe("pi's logins through the helper", { concurrency: 3, skip: piBin ? false : "pi is not installed here" }, () => {
  test("lists extension providers with their sign-in, and no key", async (t) => {
    const pi = await setUp(t, { auth: { pretend: key("made-up-key") } });
    const snapshot = await pi.auth.snapshot();
    const pretend = snapshot.providers.find((provider) => provider.id === "pretend");
    assert.equal(pretend.oauthName, "Pretend subscription");
    assert.equal(pretend.authStatus.configured, true);
    assert.deepEqual(snapshot.credentials.find((login) => login.providerId === "pretend"), { providerId: "pretend", type: "api_key" });
    assert.doesNotMatch(JSON.stringify(snapshot), /made-up-key|other-key/);
  });

  test("tells the thinking levels that pi has for each model", async (t) => {
    const pi = await setUp(t, { modelIds: ["plain", "thinker"] });
    const levels = (await pi.auth.snapshot()).models.filter((model) => model.providerId === "pretend").map((model) => [model.modelId, model.thinkingLevels]);
    assert.deepEqual(levels, [["plain", ["off"]], ["thinker", ["off", "minimal", "low", "medium", "high"]]]);
  });

  test("swaps a key for a subscription and back, asking which one, with no log-out in between", async (t) => {
    const pi = await setUp(t);
    const anthropic = (await pi.auth.snapshot()).providers.find((provider) => provider.id === "anthropic");
    assert.ok(anthropic.oauthName && anthropic.apiKeySetupSupported, "pi offers both ways for Anthropic");
    const asked = [];
    const callbacks = (method, answer) => ({
      onAuth: () => undefined,
      onSelect: async (prompt) => { asked.push(prompt.options.map((option) => option.label)); return method; },
      onPrompt: async (prompt) => { asked.push(prompt.secret === true ? "hidden" : "shown"); return answer; },
    });
    pi.save({ anthropic: { type: "oauth", access: "a", refresh: "r", expires: Date.now() + 3600000 } });
    assert.deepEqual(await pi.supervisor.login("anthropic", callbacks("api_key", "made-up-key")), { firstLogin: false });
    assert.deepEqual(asked, [["Subscription", "API key"], "hidden"]);
    assert.deepEqual([pi.saved().anthropic.type, pi.saved().anthropic.key], ["api_key", "made-up-key"]);
    pi.save({ pretend: key("made-up-key") });
    assert.deepEqual(await pi.supervisor.login("pretend", callbacks("oauth", "good")), { firstLogin: false });
    assert.deepEqual([pi.saved().pretend.type, pi.saved().pretend.refresh], ["oauth", "refresh-good"]);
    pi.assertPiUnharmed();
  });

  test("a cancelled or refused sign-in keeps the old login, and the provider's text stays out", async (t) => {
    const pi = await setUp(t, { auth: { pretend: key("old-key") } });
    const stop = new AbortController();
    await assert.rejects(
      pi.supervisor.login("pretend", { onAuth: () => undefined, onSelect: async () => "oauth", onPrompt: () => { stop.abort(); return new Promise(() => undefined); }, signal: stop.signal }),
      /Login cancelled/,
    );
    assert.deepEqual(pi.saved().pretend, key("old-key"));
    const error = await pi.supervisor
      .login("pretend", { onAuth: () => undefined, onSelect: async () => "oauth", onPrompt: async () => "bad" })
      .then(() => assert.fail("must not be saved"), (failure) => failure);
    assert.match(error.message, /Your earlier login is unchanged/);
    assert.doesNotMatch(error.message, /sk-made-up-secret|refused/);
    assert.deepEqual(pi.saved().pretend, key("old-key"));
    pi.assertPiUnharmed();
  });

  test("a login that pi saved but could not read back counts as saved", async (t) => {
    const pi = await setUp(t);
    const result = await pi.auth.login("anthropic", "api_key", {
      onAuth: () => undefined,
      onPrompt: async () => {
        // pi re-reads models.json after saving; a broken one makes only that second step fail.
        fs.writeFileSync(path.join(pi.options.agentDir, "models.json"), "{ broken");
        return "made-up-key";
      },
    });
    assert.equal(result.outcome, "saved");
    assert.equal(pi.saved().anthropic.key, "made-up-key");
  });

  test("log-out removes only that login", async (t) => {
    const pi = await setUp(t, { auth: { pretend: key("made-up-key") } });
    await pi.supervisor.logout("pretend");
    assert.equal(pi.saved().pretend, undefined);
    pi.assertPiUnharmed();
  });

  for (const [status, expected] of [
    [200, { working: true, model: "cheap" }],
    [401, { working: false, reason: "rejected", model: "cheap" }],
    [429, { working: false, reason: "limit", model: "cheap" }],
    [503, { working: false, reason: "network", model: "cheap" }],
  ]) {
    test(`one press of Test sends one message and reports ${status}`, async (t) => {
      const pi = await setUp(t, { status, auth: { pretend: key("made-up-key") } });
      const { testedAt, ...result } = await pi.supervisor.testProvider("pretend");
      assert.deepEqual(result, expected);
      assert.ok(Date.parse(testedAt));
      assert.deepEqual(pi.requests, ["made-up-key"]);
      pi.assertPiUnharmed();
    });
  }

  test("Test uses a provider's own auto model where there is one, as Cursor has", async (t) => {
    const pi = await setUp(t, { auth: { pretend: key("made-up-key") }, modelIds: ["cheap", "auto"] });
    assert.equal((await pi.supervisor.testProvider("pretend")).model, "auto");
  });

  test("a changed login goes back to not tested, also when it was changed outside the app", async (t) => {
    const pi = await setUp(t, { auth: { pretend: key("first-key") } });
    const shown = async () => {
      const workspace = { workspaceId: "w", path: pi.home };
      return (await pi.supervisor.getRuntimeSnapshot(workspace)).providers.find((provider) => provider.id === "pretend");
    };
    await pi.supervisor.testProvider("pretend");
    assert.equal((await shown()).test.working, true);
    pi.save({ pretend: key("second-key") });
    assert.equal((await shown()).test, undefined);
    await pi.supervisor.testProvider("pretend");
    await pi.supervisor.login("pretend", { onAuth: () => undefined, onSelect: async () => "oauth", onPrompt: async () => "good" });
    const provider = await shown();
    assert.deepEqual([provider.authSource, provider.test], ["oauth", undefined]);
  });
});
