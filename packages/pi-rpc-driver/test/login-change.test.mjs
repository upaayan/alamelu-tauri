// Login changes while threads are open, against the pi installed on this machine, a fake model server and made-up
// keys. Skipped where pi is not installed (CI). Nothing here touches the real HOME or the real pi settings.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { createPiRpcDriver, spawnPiRpcClient } from "../dist/index.js";

const piBin = (process.env.PATH ?? "").split(path.delimiter).map((dir) => path.join(dir, "pi")).find((file) => fs.existsSync(file));
const model = (id) => ({
  id, name: id, reasoning: true, input: ["text"], contextWindow: id.startsWith("two") ? 6000 : 8000, maxTokens: 100,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
});

/** A private pi set-up and a server that notes the model and key of every request. */
async function setUp(t, { auth, outsideKeyFor = [], respond } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-login-change-")));
  const dirs = Object.fromEntries(["agent", "sessions", "user-data", "workspace", "home"].map((name) => [name, path.join(root, name)]));
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
  const requests = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", async () => {
      const sent = { model: JSON.parse(body).model, key: request.headers.authorization?.replace("Bearer ", "") };
      requests.push(sent);
      await respond?.(sent);
      response.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (delta, finish) => `data: ${JSON.stringify({
        id: "1", object: "chat.completion.chunk", model: sent.model, choices: [{ index: 0, delta, finish_reason: finish ?? null }],
        ...(finish ? { usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 } } : {}),
      })}\n\n`;
      response.end(`${chunk({ role: "assistant", content: "OK" })}${chunk({}, "stop")}data: [DONE]\n\n`);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  const provider = (id) => ({
    baseUrl, api: "openai-completions", apiKey: outsideKeyFor.includes(id) ? "outside-key" : `$NOT_SET_${id.toUpperCase()}`,
    models: [model(`${id}-small`), model(`${id}-large`)],
  });
  fs.writeFileSync(path.join(dirs.agent, "models.json"), JSON.stringify({ providers: { one: provider("one"), two: provider("two") } }));
  fs.writeFileSync(path.join(dirs.agent, "settings.json"), JSON.stringify({ defaultProvider: "one", defaultModel: "one-small" }));
  const saveLogins = (keys) => fs.writeFileSync(
    path.join(dirs.agent, "auth.json"),
    JSON.stringify(Object.fromEntries(Object.entries(keys).map(([id, key]) => [id, { type: "api_key", key }]))),
    { mode: 0o600 },
  );
  saveLogins(auth);
  const env = { PATH: process.env.PATH, HOME: dirs.home };
  const driver = createPiRpcDriver({
    piBin, agentDir: dirs.agent, sessionDir: dirs.sessions, userDataDir: dirs["user-data"], labWorkspace: dirs.workspace,
    allowRealPiState: true, allowProductionUserData: true, allowRealWorkspace: true,
    rpcClientFactory: ({ workspace, sessionId }) => spawnPiRpcClient({
      piBin, cwd: workspace.path, agentDir: dirs.agent, sessionDir: dirs.sessions, noExtensions: true, env, ...(sessionId ? { sessionId } : {}),
    }),
  });
  const workspace = { workspaceId: dirs.workspace, path: dirs.workspace };
  const open = [];
  t.after(async () => {
    await Promise.all(open.map((ref) => driver.closeSession(ref)));
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  /** Tracks one thread: its latest snapshot, and sends that wait for the run to end. */
  const follow = (first) => {
    open.push(first.ref);
    const thread = { ref: first.ref, snapshot: first, failures: [] };
    let settled = () => undefined;
    driver.subscribe(first.ref, (event) => {
      if (event.snapshot) thread.snapshot = event.snapshot;
      if (event.type === "runFailed") thread.failures.push(event.error.message);
      if (event.type === "runCompleted" || event.type === "runFailed") settled();
    });
    thread.send = async (text) => {
      const done = new Promise((resolve) => (settled = resolve));
      await driver.sendUserMessage(first.ref, { text });
      await done;
    };
    return thread;
  };
  return {
    driver, requests, saveLogins, dirs,
    create: async (options) => follow(await driver.createSession(workspace, options)),
    reopen: async (ref) => follow(await driver.openSession(ref)),
  };
}

describe("login changes with threads open", { concurrency: 3, skip: piBin ? false : "pi is not installed here" }, () => {
  test("a thread with nothing sent keeps its chosen model and thinking level, and uses the new key", async (t) => {
    const app = await setUp(t, { auth: { one: "old-key" } });
    const thread = await app.create({ initialModel: { provider: "one", modelId: "one-large" }, initialThinkingLevel: "high" });
    app.saveLogins({ one: "new-key" });
    await app.driver.applyLoginChange({ providerId: "one", loggedOut: false });
    await thread.send("hello");
    assert.deepEqual(app.requests, [{ model: "one-large", key: "new-key" }]);
    assert.deepEqual(thread.snapshot.config, { provider: "one", modelId: "one-large", thinkingLevel: "high" });
  });

  test("a used thread takes up a changed key and a newly connected provider", async (t) => {
    const app = await setUp(t, { auth: { one: "old-key" } });
    const thread = await app.create();
    await thread.send("first");
    app.saveLogins({ one: "new-key", two: "two-key" });
    await app.driver.applyLoginChange({ providerId: "two", loggedOut: false });
    await thread.send("second");
    await app.driver.setSessionModel(thread.ref, { provider: "two", modelId: "two-small" });
    await thread.send("third");
    assert.deepEqual(app.requests, [
      { model: "one-small", key: "old-key" }, { model: "one-small", key: "new-key" }, { model: "two-small", key: "two-key" },
    ]);
    assert.deepEqual(thread.failures, []);
  });

  test("a reply in progress is finished by the same pi, and the next message uses the new key", async (t) => {
    let release;
    let arrived;
    const started = new Promise((resolve) => (arrived = resolve));
    const held = new Promise((resolve) => (release = resolve));
    const app = await setUp(t, { auth: { one: "old-key" }, respond: async () => { arrived(); await held; } });
    const thread = await app.create();
    const reply = thread.send("first");
    await started;
    app.saveLogins({ one: "new-key" });
    await app.driver.applyLoginChange({ providerId: "one", loggedOut: false });
    assert.equal(thread.snapshot.status, "running");
    release();
    await reply;
    assert.deepEqual(thread.failures, []);
    await thread.send("second");
    assert.deepEqual(app.requests.map((request) => request.key), ["old-key", "new-key"]);
  });

  test("a logged-out provider never moves the thread to another model, and connecting it again brings it back", async (t) => {
    const app = await setUp(t, { auth: { one: "one-key", two: "two-key" } });
    const thread = await app.create({ initialModel: { provider: "two", modelId: "two-large" } });
    await thread.send("first");
    app.saveLogins({ one: "one-key" });
    await app.driver.applyLoginChange({ providerId: "two", loggedOut: true });
    await assert.rejects(app.driver.sendUserMessage(thread.ref, { text: "second" }), /two\/two-large isn't available\. Reconnect two/);
    await assert.rejects(app.driver.compactSession(thread.ref), /isn't available/);
    assert.equal(app.requests.length, 1);
    assert.equal(thread.snapshot.config.modelUnavailable, true);
    assert.equal(thread.snapshot.config.modelId, "two-large");

    app.saveLogins({ one: "one-key", two: "two-new-key" });
    await app.driver.applyLoginChange({ providerId: "two", loggedOut: false });
    assert.equal(thread.snapshot.config.modelUnavailable, undefined);
    await thread.send("third");
    assert.deepEqual(app.requests.at(-1), { model: "two-large", key: "two-new-key" });
  });

  test("a log-out done outside the app is noticed before the next message and when a thread is opened", async (t) => {
    const app = await setUp(t, { auth: { one: "one-key", two: "two-key" } });
    const thread = await app.create({ initialModel: { provider: "two", modelId: "two-small" } });
    await thread.send("first");
    assert.deepEqual((await app.driver.getSessionUsage(thread.ref)).context, { tokens: 10, window: 6000 });
    app.saveLogins({ one: "one-key" });
    await assert.rejects(app.driver.sendUserMessage(thread.ref, { text: "second" }), /two\/two-small isn't available/);
    assert.equal(thread.snapshot.config.modelUnavailable, true);
    await app.driver.closeSession(thread.ref);
    const reopened = await app.reopen(thread.ref);
    assert.deepEqual([reopened.snapshot.config.provider, reopened.snapshot.config.modelUnavailable], ["two", true]);
    const usage = await app.driver.getSessionUsage(thread.ref);
    assert.deepEqual([usage.input, usage.output, usage.context], [7, 3, undefined], "pi would measure against the other model's window");
    await app.driver.setSessionModel(thread.ref, { provider: "one", modelId: "one-small" });
    await reopened.send("third");
    assert.deepEqual(app.requests, [{ model: "two-small", key: "two-key" }, { model: "one-small", key: "one-key" }]);
  });

  test("a thread last answered by another model does not slip back to the one chosen before it", async (t) => {
    const app = await setUp(t, { auth: { one: "one-key", two: "two-key" } });
    const thread = await app.create({ initialModel: { provider: "two", modelId: "two-small" } });
    await thread.send("first");
    await app.driver.closeSession(thread.ref);
    const file = path.join(app.dirs.sessions, fs.readdirSync(app.dirs.sessions).find((name) => name.includes(thread.ref.sessionId)));
    // The file now says: "one" was chosen, "two" answered. With "two" logged out, pi opens the thread on its default, "one".
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").split("\n").map((line) => {
      const entry = line && JSON.parse(line);
      return entry?.type === "model_change" ? JSON.stringify({ ...entry, provider: "one", modelId: "one-small" }) : line;
    }).join("\n"));
    app.saveLogins({ one: "one-key" });
    const reopened = await app.reopen(thread.ref);
    assert.deepEqual(
      [reopened.snapshot.config.provider, reopened.snapshot.config.modelId, reopened.snapshot.config.modelUnavailable],
      ["two", "two-small", true],
    );
    await assert.rejects(app.driver.sendUserMessage(thread.ref, { text: "second" }), /isn't available/);
    assert.equal(app.requests.length, 1);
  });

  test("closing a thread waits until pi has saved a subscription it is renewing", async (t) => {
    const app = await setUp(t, { auth: {} });
    const extension = path.join(app.dirs.agent, "slow-renewal.ts");
    const marker = path.join(app.dirs.home, "renewing");
    // The old refresh token is spent as soon as the renewal starts, as with a real subscription.
    fs.writeFileSync(extension, `
      import fs from "node:fs";
      export default (pi) => pi.registerProvider("slow", {
        name: "Slow", baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", models: [${JSON.stringify(model("slow-small"))}],
        oauth: {
          name: "Slow", login: async () => { throw new Error("unused"); }, getApiKey: (login) => login.access,
          refreshToken: async (login) => {
            fs.writeFileSync(${JSON.stringify(marker)}, "");
            await new Promise((resolve) => setTimeout(resolve, 4000));
            return { ...login, access: "new-access", refresh: "new-refresh", expires: Date.now() + 3600000 };
          },
        },
      });`);
    const authFile = path.join(app.dirs.agent, "auth.json");
    fs.writeFileSync(authFile, JSON.stringify({ slow: { type: "oauth", access: "old-access", refresh: "old-refresh", expires: 1 } }), { mode: 0o600 });
    const client = spawnPiRpcClient({
      piBin, cwd: app.dirs.workspace, agentDir: app.dirs.agent, sessionDir: app.dirs.sessions, noExtensions: false, extensionPaths: [extension],
      provider: "slow", model: "slow-small", env: { PATH: process.env.PATH, HOME: app.dirs.home },
    });
    client.sendCommand({ type: "prompt", message: "hello" }).catch(() => undefined);
    while (!fs.existsSync(marker)) await new Promise((resolve) => setTimeout(resolve, 50));
    const startedAt = Date.now();
    await client.close();
    assert.equal(JSON.parse(fs.readFileSync(authFile, "utf8")).slow.refresh, "new-refresh");
    assert.ok(Date.now() - startedAt < 10_000, "it returns when pi has ended, not when the kill delay is over");
  });

  test("after a log-out, a key set outside pi's logins is used only once the model is picked again", async (t) => {
    const app = await setUp(t, { auth: { two: "two-key" }, outsideKeyFor: ["two"] });
    const thread = await app.create({ initialModel: { provider: "two", modelId: "two-small" } });
    await thread.send("first");
    app.saveLogins({});
    await app.driver.applyLoginChange({ providerId: "two", loggedOut: true });
    await assert.rejects(app.driver.sendUserMessage(thread.ref, { text: "second" }), /isn't available/);
    await app.driver.setSessionModel(thread.ref, { provider: "two", modelId: "two-small" });
    await thread.send("third");
    assert.deepEqual(app.requests.map((request) => request.key), ["two-key", "outside-key"]);
  });
});

describe("the thinking level pi has", { concurrency: 3, skip: piBin ? false : "pi is not installed here" }, () => {
  /** What a second pi says about the same thread. */
  const askPi = async (app, ref) => {
    const client = spawnPiRpcClient({
      piBin, cwd: app.dirs.workspace, agentDir: app.dirs.agent, sessionDir: app.dirs.sessions, sessionId: ref.sessionId, noExtensions: true,
      env: { PATH: process.env.PATH, HOME: app.dirs.home },
    });
    const { data } = await client.sendCommand({ type: "get_state" }, "ask");
    await client.close();
    return { provider: data.model.provider, modelId: data.model.id, thinkingLevel: data.thinkingLevel };
  };

  test("a new thread, another model and a level the model doesn't have show what pi uses, and pi's settings stay", async (t) => {
    const app = await setUp(t, { auth: { one: "one-key", two: "two-key" } });
    const settingsFile = path.join(app.dirs.agent, "settings.json");
    const before = JSON.stringify({ defaultProvider: "one", defaultModel: "one-small", defaultThinkingLevel: "medium" });
    fs.writeFileSync(settingsFile, before);
    // These models have no "xhigh": pi takes "high".
    const thread = await app.create({ initialModel: { provider: "one", modelId: "one-large" }, initialThinkingLevel: "xhigh" });
    assert.deepEqual(thread.snapshot.config, { provider: "one", modelId: "one-large", thinkingLevel: "high" });
    await thread.send("hello");
    assert.deepEqual(thread.snapshot.config, await askPi(app, thread.ref));

    const low = await app.driver.setSessionThinkingLevel(thread.ref, "low");
    assert.equal(low.thinkingLevel, "low");
    const switched = await app.driver.setSessionModel(thread.ref, { provider: "two", modelId: "two-small" });
    assert.equal(switched.thinkingLevel, "medium", "pi goes back to its default level when the model changes");
    assert.deepEqual(switched, thread.snapshot.config);
    assert.deepEqual(switched, await askPi(app, thread.ref));

    await app.driver.setSessionThinkingLevel(thread.ref, "low");
    const unknown = await app.driver.setSessionThinkingLevel(thread.ref, "xhigh");
    assert.deepEqual(unknown, { provider: "two", modelId: "two-small", thinkingLevel: "high" });
    assert.deepEqual(unknown, thread.snapshot.config);
    assert.deepEqual(unknown, await askPi(app, thread.ref));
    assert.equal(fs.readFileSync(settingsFile, "utf8"), before);
  });
});

test("a level pi doesn't tell is not guessed: the new model stays, without a level", async () => {
  let tells = true;
  const client = {
    onEvent: () => () => undefined,
    close: () => undefined,
    sendCommand: async (command) => ({
      success: command.type !== "get_state" || tells,
      data: { sessionId: "level-not-told", model: { provider: "one", id: "one-small" }, thinkingLevel: "low" },
    }),
  };
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-level-")));
  const driver = createPiRpcDriver({
    piBin: "/usr/local/bin/pi", agentDir: dir, sessionDir: path.join(dir, "sessions"), userDataDir: dir, labWorkspace: dir,
    allowRealPiState: true, allowProductionUserData: true, allowRealWorkspace: true, rpcClientFactory: () => client,
  });
  const { ref } = await driver.createSession({ workspaceId: dir, path: dir });
  let config;
  driver.subscribe(ref, (event) => (config = event.snapshot?.config ?? config));
  tells = false;
  assert.deepEqual(await driver.setSessionModel(ref, { provider: "two", modelId: "two-small" }), { provider: "two", modelId: "two-small" });
  assert.deepEqual(config, { provider: "two", modelId: "two-small" });
  // And what it does tell counts, whatever was asked for.
  tells = true;
  assert.deepEqual(await driver.setSessionModel(ref, { provider: "two", modelId: "two-small" }), { provider: "one", modelId: "one-small", thinkingLevel: "low" });
  fs.rmSync(dir, { recursive: true });
});

test("a message pi refuses while he is stopping it ends as his stop, not as a failure", async () => {
  let refuse;
  const client = {
    onEvent: () => () => undefined,
    close: () => undefined,
    sendCommand: async (command) => {
      if (command.type === "prompt") return new Promise((resolve) => (refuse = () => resolve({ success: false, error: "No API key found for one." })));
      if (command.type === "abort") {
        refuse();
        await new Promise((resolve) => setImmediate(resolve));
      }
      return { success: true, data: { sessionId: "refused-while-stopping" } };
    },
  };
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-stop-")));
  const driver = createPiRpcDriver({
    piBin: "/usr/local/bin/pi", agentDir: dir, sessionDir: path.join(dir, "sessions"), userDataDir: dir, labWorkspace: dir,
    allowRealPiState: true, allowProductionUserData: true, allowRealWorkspace: true, rpcClientFactory: () => client,
  });
  const { ref } = await driver.createSession({ workspaceId: dir, path: dir });
  const ends = [];
  driver.subscribe(ref, ({ type }) => /^run(Failed|Cancelled|Completed)$/.test(type) && ends.push(type));
  await driver.sendUserMessage(ref, { text: "Hello" });
  await driver.cancelCurrentRun(ref);
  assert.deepEqual(ends, ["runCancelled"]);
  fs.rmSync(dir, { recursive: true });
});

test("a thread asked for again while it is being opened gets one pi, and a failed opening can be tried again", async () => {
  let started = 0;
  let fails = false;
  const client = {
    onEvent: () => () => undefined,
    close: () => undefined,
    sendCommand: async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return fails ? { success: false, error: "pi did not start" } : { success: true, data: { sessionId: "clicked-twice" } };
    },
  };
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-open-")));
  const driver = createPiRpcDriver({
    piBin: "/usr/local/bin/pi", agentDir: dir, sessionDir: path.join(dir, "sessions"), userDataDir: dir, labWorkspace: dir,
    allowRealPiState: true, allowProductionUserData: true, allowRealWorkspace: true, rpcClientFactory: () => (started += 1, client),
  });
  const ref = { workspaceId: dir, sessionId: "clicked-twice" };
  const openThrice = () => Promise.allSettled([1, 2, 3].map(() => driver.openSession(ref)));
  fails = true;
  assert.deepEqual((await openThrice()).map(({ reason }) => reason?.message), Array(3).fill("pi did not start"));
  assert.equal(started, 1);
  fails = false;
  const opened = await openThrice();
  assert.deepEqual(opened.map(({ value }) => value === opened[0].value && value?.ref.sessionId), Array(3).fill("clicked-twice"));
  assert.equal(started, 2);
  await driver.openSession(ref);
  assert.equal(started, 2);
  fs.rmSync(dir, { recursive: true });
});
