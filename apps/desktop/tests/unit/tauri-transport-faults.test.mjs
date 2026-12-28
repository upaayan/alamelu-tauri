import assert from "node:assert/strict";
import { build } from "esbuild";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The backend's own transport and stand-in for Electron, with a made-up main.ts behind them.
const electron = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../electron");
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "alamelu-transport-")));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const madeUpMain = `
  import { ipcMain, shell } from "electron";
  import { desktopIpc } from "../src/ipc";
  import os from "node:os";
  const now = Date.now;
  const folders = [{ id: "a", path: "/a" }, { id: "b", path: "/b" }, { id: "c", path: "/c" }];
  const answers = {
    [desktopIpc.stateRequest]: () => new Promise((resolve) => setTimeout(resolve, 200, "still here")),
    // Like the store: a folder that can't be opened leaves the one he was in and says why.
    [desktopIpc.addWorkspacePath]: (_event, folder) => folder === "/refused"
      ? { activeView: "threads", selectedWorkspaceId: "a", workspaces: folders, lastError: "refused" }
      : { activeView: "threads", selectedWorkspaceId: folder.slice(1), workspaces: folders, lastError: "a line of the thread shown there" },
    [desktopIpc.submitComposer]: (_event, _text, options = { deliverAs: "not said" }, target) => [options.deliverAs, target.sessionId],
    // Whatever was picked, he is in folder b by now.
    [desktopIpc.setActiveView]: () => ({ activeView: "new-thread", selectedWorkspaceId: "b", workspaces: folders }),
    [desktopIpc.openWorkspaceInFinder]: (_event, target) => {
      os.platform = () => "win32";
      return target.startsWith("http") ? shell.openExternal(target) : shell.openPath(target);
    },
    [desktopIpc.syncCurrentWorkspace]: () => {
      void Promise.reject(new Error("a refresh nobody waits for"));
      setTimeout(() => { throw new Error("an event nobody caught"); });
    },
  };
  // A store that takes its time: the clock is a minute on before the first request can be answered.
  if (process.env.SLOW) setTimeout(() => { Date.now = () => now() + 60_000; }, 50);
  setTimeout(() => {
    for (const channel of Object.values(desktopIpc)) ipcMain.handle(channel, answers[channel] ?? (() => null));
  }, 300);
`;
const file = path.join(root, "main.cjs");
await build({
  entryPoints: [path.join(electron, "tauri-backend-transport.ts")],
  outfile: file, bundle: true, platform: "node", format: "cjs", logLevel: "error",
  plugins: [{ name: "made-up-main", setup: ({ onResolve, onLoad }) => {
    onResolve({ filter: /^electron$/ }, () => ({ path: path.join(electron, "tauri-electron-shim.ts") }));
    onResolve({ filter: /^\.\/main\.js$/ }, () => ({ path: "main", namespace: "made-up" }));
    onLoad({ filter: /.*/, namespace: "made-up" }, () => ({ contents: madeUpMain, resolveDir: electron, loader: "ts" }));
  } }],
});

function start(t, env) {
  const child = spawn(process.execPath, [file], { env: { ...env, PATH: process.env.PATH, PI_CODING_AGENT_DIR: "\\\\wsl.localhost\\Ubuntu\\home\\me\\.pi\\agent" }, stdio: ["pipe", "pipe", "ignore"] });
  t.after(() => child.kill("SIGKILL"));
  const said = [];
  readline.createInterface({ input: child.stdout }).on("line", (line) => said.push(JSON.parse(line)));
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const hear = async (matches) => {
    for (const end = Date.now() + 5_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 10))) {
      const found = said.find(matches);
      if (found) return found;
    }
    throw new Error(`waited in vain; heard ${JSON.stringify(said)}`);
  };
  const ask = (channel, ...args) => {
    send({ type: "request", id: channel, channel, args });
    return hear((message) => message.type === "response" && message.id === channel);
  };
  return { said, send, hear, ask };
}

test("a start that takes over 30 s still becomes ready", async (t) => {
  const { said, hear } = start(t, { SLOW: "1" });
  await hear((message) => message.type === "ready" || message.type === "fatal");
  assert.deepEqual(said.map((message) => message.type), ["ready"]);
});

test("a folder picked during the start doesn't end the start", async (t) => {
  const { said, send, hear } = start(t);
  send({ type: "native-open-workspace", path: "/b" });
  await hear((message) => message.type === "ready");
  assert.deepEqual(said.map((message) => message.type), ["ready"]);
});

test("a failure in the background ends no request that is waiting", async (t) => {
  const { said, hear, ask } = start(t);
  await hear((message) => message.type === "ready");
  const waiting = ask("alamelu-pi:state-request");
  await ask("alamelu-pi:sync-current-workspace");
  assert.equal((await waiting).result, "still here");
  assert.deepEqual(said.filter((message) => message.type === "fatal"), []);
});

test("an argument left out in the middle counts as left out", async (t) => {
  const { hear, ask } = start(t);
  await hear((message) => message.type === "ready");
  assert.deepEqual((await ask("alamelu-pi:submit-composer", "text", undefined, { sessionId: "s" })).result, ["not said", "s"]);
});

test("Open Folder from the menu takes New Thread to the folder that could be opened, unless he has gone elsewhere", async (t) => {
  const { said, send, hear, ask } = start(t);
  await hear((message) => message.type === "ready");
  const picked = () => said.filter((message) => message.type === "event").map((message) => [message.channel, message.payload]);
  for (const folder of ["/refused", "/c"]) send({ type: "native-open-workspace", path: folder });
  await ask("alamelu-pi:state-request");
  assert.deepEqual(picked(), []);
  send({ type: "native-open-workspace", path: "/b" });
  await hear((message) => message.type === "event");
  assert.deepEqual(picked(), [["alamelu-pi:workspace-picked", "b"]]);
});

test("Windows gets a web address whole, and pi's folders under their Windows names", async (t) => {
  const { hear, send, ask } = start(t);
  await hear((message) => message.type === "ready");
  const channel = "alamelu-pi:open-workspace-in-finder";
  const address = "https://login.example/authorize?client_id=1&scope=a%20b&state=x%3Dy";
  const opened = ask(channel, address);
  const request = await hear((message) => message.type === "native-request");
  assert.deepEqual([request.method, request.url], ["open-external", address]);
  send({ type: "native-response", id: request.id, ok: true, result: "" });
  assert.equal((await opened).ok, true);

  for (const [folder, shown] of [
    ["/home/me/.pi/agent/skills/my skill", "\\\\wsl.localhost\\Ubuntu\\home\\me\\.pi\\agent\\skills\\my skill"],
    ["/mnt/c/Users/me/skills", "c:\\Users\\me\\skills"],
    ["D:\\skills", "D:\\skills"],
  ]) {
    send({ type: "request", id: folder, channel, args: [folder] });
    const answer = await hear((message) => message.type === "response" && message.id === folder);
    assert.equal(answer.error, `The folder ${shown} isn't there.`);
  }
});
