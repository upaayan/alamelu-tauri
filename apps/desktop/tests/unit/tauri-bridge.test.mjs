import assert from "node:assert/strict";
import { build } from "esbuild";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The window's side of the bridge, with a made-up shell and backend behind invoke().
const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src");
const { outputFiles } = await build({
  entryPoints: [path.join(source, "tauri-bridge.ts")],
  bundle: true, format: "cjs", write: false, logLevel: "error",
  plugins: [{ name: "made-up-shell", setup: ({ onResolve, onLoad }) => {
    onResolve({ filter: /^@tauri-apps\/api\// }, ({ path: name }) => ({ path: name, namespace: "made-up" }));
    onLoad({ filter: /.*/, namespace: "made-up" }, () => ({ contents: "export const invoke = (...args) => globalThis.invoke(...args); export const listen = async () => () => undefined;" }));
  } }],
});

/** One start of the window. `saved` is what stays on the computer between starts, `backend` answers its channels. */
async function openWindow({ saved = new Map(), system = "light", backend = {} } = {}) {
  let mode = "system";
  const asked = [];
  globalThis.invoke = async (command, args) => {
    if (command === "native_set_theme_mode") return (mode = args.mode);
    if (command === "native_get_theme_mode") return mode;
    if (command === "native_get_resolved_theme") return mode === "system" ? system : mode;
    if (command === "native_pick_workspace") return "/picked";
    if (command === "native_open_external") return asked.push(args.url);
    if (command !== "backend_invoke") return null;
    asked.push([args.channel, ...args.args]);
    return backend[args.channel]?.(...args.args) ?? {};
  };
  const classes = new Set();
  globalThis.document = { documentElement: { classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } } };
  globalThis.window = { localStorage: { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) } };
  const bridge = { exports: {} };
  new Function("module", "exports", outputFiles[0].text)(bridge, bridge.exports);
  await bridge.exports.installTauriBridge();
  asked.length = 0;
  return { api: globalThis.window.piApp, asked, dark: () => classes.has("dark") };
}

test("Light, Dark or System is remembered, and System goes on following the system", async () => {
  const saved = new Map();
  const first = await openWindow({ saved });
  assert.equal(await first.api.getThemeMode(), "system");
  await first.api.setThemeMode("dark");
  const second = await openWindow({ saved });
  assert.equal(await second.api.getThemeMode(), "dark");
  assert.equal(second.dark(), true);
  await second.api.setThemeMode("system");
  const third = await openWindow({ saved, system: "dark" });
  assert.equal(await third.api.getThemeMode(), "system");
  assert.equal(third.dark(), true);
});

test("Open Folder stops where the folder can't be opened, or where he has gone to another one", async () => {
  const state = (selectedWorkspaceId, lastError) => ({ activeView: "threads", selectedWorkspaceId, lastError, workspaces: [{ id: "a", path: "/a" }, { id: "b", path: "/picked" }] });
  for (const [added, goesOn, shown = state("b")] of [
    [state("a", "refused"), false],
    [state("b"), true],
    [state("b", "a line of the thread shown there"), true],
    [state("a"), false],
    [state("b"), true, state("a")],
  ]) {
    const { api, asked } = await openWindow({ backend: { "alamelu-pi:add-workspace-path": () => added, "alamelu-pi:set-active-view": () => shown } });
    const picked = [];
    api.onWorkspacePicked((id) => picked.push(id));
    const answer = await api.pickWorkspace();
    assert.deepEqual(picked, goesOn && shown.selectedWorkspaceId === "b" ? ["b"] : []);
    assert.equal(asked.length, goesOn ? 2 : 1);
    if (!goesOn) assert.equal(answer, added);
  }
});

test("what is meant for a thread names it", async () => {
  const { api, asked } = await openWindow();
  const thread = { workspaceId: "w", sessionId: "s" };
  await api.submitComposer("hi", { deliverAs: "steer" }, thread);
  await api.updateComposerDraft("text", thread);
  await api.addComposerAttachments([], thread);
  await api.removeComposerAttachment("id", thread);
  await api.cancelCurrentRun(thread);
  assert.deepEqual(asked.map((call) => call.filter(Boolean).at(-1)), Array(5).fill(thread));
});

test("a link goes to the browser whole", async () => {
  const { api, asked } = await openWindow();
  const address = "https://example.com/a?b=1&c=%3D#d";
  await api.openExternal(address);
  assert.deepEqual(asked, [address]);
});
