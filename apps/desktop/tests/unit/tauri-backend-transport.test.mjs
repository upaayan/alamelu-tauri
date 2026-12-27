import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const backendDir = path.join(desktopDir, "out", "tauri-backend");

function findPi() {
  const explicit = process.env.PI_GUI_PI_BIN;
  if (explicit && fs.existsSync(explicit)) return explicit;
  const candidates = (process.env.PATH ?? "")
    .split(path.delimiter)
    .map((entry) => path.join(entry, "pi"));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return fs.realpathSync(candidate);
  }
  throw new Error("Pi executable is required for the Tauri backend test");
}

test("backend becomes ready, correlates concurrent calls, and shuts down", { timeout: 60_000 }, async () => {
  assert.ok(fs.existsSync(path.join(backendDir, "main.cjs")), "build the Tauri backend first");
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "alamelu-tauri-backend-"));
  const child = spawn(process.execPath, [path.join(backendDir, "main.cjs")], {
    cwd: backendDir,
    env: {
      ...process.env,
      ALAMELU_TAURI_BACKEND_DIR: backendDir,
      ALAMELU_TAURI_RESOURCES: backendDir,
      PI_APP_TEST_MODE: "background",
      PI_APP_USER_DATA_DIR: userData,
      PI_GUI_BRAND: "alpi",
      PI_GUI_PI_BIN: findPi(),
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const errors = [];
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => errors.push(chunk));

  const messages = [];
  const waiters = new Set();
  const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on("line", (line) => {
    const message = JSON.parse(line);
    messages.push(message);
    for (const resolve of waiters) resolve();
  });

  async function waitFor(predicate, label) {
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      const match = messages.find(predicate);
      if (match) return match;
      await new Promise((resolve) => {
        const wake = () => {
          waiters.delete(wake);
          resolve();
        };
        waiters.add(wake);
        setTimeout(wake, 100);
      });
    }
    throw new Error(`${label} timed out\n${errors.join("")}`);
  }

  try {
    const ready = await waitFor((message) => message.type === "ready", "backend readiness");
    assert.ok(ready.handlers > 50);

    child.stdin.write(
      `${JSON.stringify({ type: "request", id: "ping", channel: "app:ping", args: [] })}\n`,
    );
    child.stdin.write(
      `${JSON.stringify({
        type: "request",
        id: "state",
        channel: "alamelu-pi:state-request",
        args: [],
      })}\n`,
    );

    const [ping, state] = await Promise.all([
      waitFor((message) => message.type === "response" && message.id === "ping", "ping"),
      waitFor((message) => message.type === "response" && message.id === "state", "state"),
    ]);
    assert.equal(ping.ok, true);
    assert.equal(ping.result, "pi desktop ready");
    assert.equal(state.ok, true);
    assert.ok(Array.isArray(state.result.workspaces));

    child.stdin.write(`${JSON.stringify({ type: "shutdown" })}\n`);
    const exitCode = await new Promise((resolve) => child.once("exit", resolve));
    assert.equal(exitCode, 0);
  } finally {
    if (child.exitCode === null) child.kill("SIGTERM");
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

// The app holds the backend's input and output. Both vanish when it is killed or crashes.
const waysToGo = {
  "the app is gone": (child) => {
    child.stdout.destroy();
    child.stdin.end();
  },
  "the app asks twice and is then gone": (child) => {
    child.stdin.write('{"type":"shutdown"}\n{"type":"shutdown"}\n');
    child.stdin.end();
  },
};
for (const [name, go] of Object.entries(waysToGo)) {
  test(`backend and pi end by themselves when ${name}, and pi first saves the login it is renewing`, { timeout: 60_000, skip: process.platform === "win32" }, async (t) => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "alamelu-tauri-gone-")));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const dirs = Object.fromEntries(["agent", "home", "work", "state", "sessions"].map((entry) => [entry, path.join(root, entry)]));
    for (const dir of [...Object.values(dirs), path.join(dirs.agent, "extensions")]) fs.mkdirSync(dir);
    const renewing = path.join(root, "renewing");
    const login = path.join(dirs.agent, "auth.json");
    const saveLogin = (expires) =>
      fs.writeFileSync(login, JSON.stringify({ slow: { type: "oauth", access: "old", refresh: "old", expires } }), { mode: 0o600 });
    // A pretend subscription whose renewal takes 3 s, longer than a plain quit waits.
    fs.writeFileSync(path.join(dirs.agent, "extensions", "slow.ts"), `import fs from "node:fs";
      export default (pi) => pi.registerProvider("slow", {
        name: "Slow", baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions",
        models: [{ id: "slow-1", name: "slow-1", reasoning: false, input: ["text"], contextWindow: 8000, maxTokens: 100, cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } }],
        oauth: {
          name: "Slow", login: async () => { throw new Error("not used"); }, getApiKey: (saved) => saved.access,
          refreshToken: async () => {
            fs.writeFileSync(${JSON.stringify(renewing)}, String(process.pid));
            await new Promise((resolve) => setTimeout(resolve, 3000));
            return { access: "new", refresh: "new", expires: Date.now() + 3600000 };
          },
        },
      });`);
    fs.writeFileSync(path.join(dirs.agent, "settings.json"), JSON.stringify({ defaultProvider: "slow", defaultModel: "slow-1" }));
    saveLogin(Date.now() + 3_600_000);

    const child = spawn(process.execPath, [path.join(backendDir, "main.cjs")], {
      cwd: backendDir,
      env: {
        PATH: process.env.PATH, HOME: dirs.home, TMPDIR: os.tmpdir(), ALAMELU_TAURI_BACKEND_DIR: backendDir, ALAMELU_TAURI_RESOURCES: backendDir,
        PI_APP_TEST_MODE: "background", PI_APP_INITIAL_WORKSPACES: dirs.work, PI_APP_USER_DATA_DIR: dirs.state, PI_CODING_AGENT_SESSION_DIR: dirs.sessions,
        PI_CODING_AGENT_DIR: dirs.agent, PI_GUI_BRAND: "alpi", PI_GUI_PI_BIN: findPi(),
      },
      stdio: ["pipe", "pipe", "ignore"],
    });
    t.after(() => child.exitCode === null && child.kill("SIGKILL"));
    const answers = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    const next = (matches) => new Promise((resolve) => {
      const look = (line) => {
        const message = JSON.parse(line);
        if (!matches(message)) return;
        answers.off("line", look);
        resolve(message);
      };
      answers.on("line", look);
    });
    const ask = async (channel, ...args) => {
      const answer = next((message) => message.type === "response" && message.id === channel);
      child.stdin.write(`${JSON.stringify({ type: "request", id: channel, channel, args })}\n`);
      return (await answer).result;
    };
    await next((message) => message.type === "ready");
    const { workspaces } = await ask("alamelu-pi:state-request");
    await ask("alamelu-pi:create-session", { workspaceId: workspaces.find((entry) => entry.path === dirs.work).id, title: "Open thread" });
    saveLogin(1);
    void ask("alamelu-pi:submit-composer", "hello");
    while (!fs.existsSync(renewing) || !fs.readFileSync(renewing, "utf8")) await new Promise((resolve) => setTimeout(resolve, 50));
    const pi = Number(fs.readFileSync(renewing, "utf8"));

    const ended = new Promise((resolve) => child.once("exit", resolve));
    go(child);
    assert.equal(await ended, 0);
    assert.equal(JSON.parse(fs.readFileSync(login, "utf8")).slow.refresh, "new", "the renewed login is saved");
    assert.throws(() => process.kill(pi, 0), { code: "ESRCH" }, "pi has ended");
  });
}
