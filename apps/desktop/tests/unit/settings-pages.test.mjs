import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { load, show } from "./made-up-react.mjs";

// The pages themselves, drawn once for a Mac and once for Windows (where the bridge says "linux").
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { outputFiles } = await build({
  stdin: {
    contents: `
      import { createElement } from "react";
      import { renderToStaticMarkup } from "react-dom/server";
      import { SettingsGeneralSection } from "./settings-general-section";
      import { SettingsNotificationsSection } from "./settings-notifications-section";
      import { ExtensionsView } from "./extensions-view";
      const pages = { SettingsGeneralSection, SettingsNotificationsSection, ExtensionsView };
      export const draw = (page, props) => renderToStaticMarkup(createElement(pages[page], props)).replace(/<[^>]+>/g, "|").replace(/&#x27;|&quot;/g, "'").replace(/&gt;/g, ">");`,
    resolveDir: path.join(desktop, "src"), loader: "ts",
  },
  bundle: true, platform: "node", format: "cjs", write: false, logLevel: "error", jsx: "automatic", define: { "import.meta.url": JSON.stringify(import.meta.url) },
});
const pages = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(createRequire(path.join(desktop, "package.json")), pages, pages.exports);
const { draw } = pages.exports;
const on = (platform, page, props) => {
  globalThis.window = { piApp: { platform } };
  return draw(page, props);
};

test("the shortcuts are those of the computer", () => {
  const props = { modelSettingsScopeMode: "app-global", integratedTerminalShell: "" };
  assert.match(on("darwin", "SettingsGeneralSection", props), /Cmd\+Shift\+O/);
  const windows = on("linux", "SettingsGeneralSection", props);
  assert.match(windows, /Ctrl\+Shift\+O/);
  assert.doesNotMatch(windows, /Cmd/);
});

test("the notification page speaks of the system it runs on", () => {
  const props = { notificationPreferences: {}, notificationPermissionStatus: "granted", notificationPermissionPending: false };
  assert.match(on("darwin", "SettingsNotificationsSection", props), /macOS notification access/);
  const windows = on("linux", "SettingsNotificationsSection", props);
  assert.match(windows, /Settings > System > Notifications/);
  assert.match(windows, /Background completion/);
  assert.doesNotMatch(windows, /macOS|Enabled/);
});

test("the Extensions page shows what pi names and claims nothing about the rest", () => {
  const extension = {
    path: "/x/hello/index.ts", displayName: "hello", enabled: true, sourceInfo: { source: "local", scope: "user", origin: "top-level" },
    commands: ["say-hello"], tools: [], flags: [], shortcuts: [], diagnostics: [],
  };
  const props = { workspace: { id: "w", name: "w" }, runtime: { extensions: [extension] } };
  const page = on("darwin", "ExtensionsView", props);
  assert.match(page, /say-hello/);
  assert.doesNotMatch(page, /No tools|No flags|No shortcuts|No diagnostics/);
  const empty = on("darwin", "ExtensionsView", { ...props, runtime: { extensions: [] } });
  assert.match(empty, /once a thread of this folder is open/);
  assert.doesNotMatch(empty, /Refresh runtime/);
});

test("each tick of a model goes to the store with the click, together with the ones before it", async () => {
  const { SettingsModelsSection } = await load("settings-models-section.tsx");
  const model = (modelId) => ({ providerId: "p", modelId, label: modelId, providerName: "P", available: true });
  const runtime = (...enabledModelPatterns) => ({ models: ["one", "two", "three"].map(model), settings: { enabledModelPatterns } });
  const saves = [];
  const props = {
    runtime: runtime("p/one"), presets: [],
    onSetScopedModelPatterns: (patterns) => new Promise((resolve) => saves.push({ patterns, resolve })),
  };
  const page = show(SettingsModelsSection, props);
  const boxes = () => page.find(({ type, props: { type: kind } }) => type === "input" && kind === "checkbox").slice(0, 3).map((box) => box.props);
  boxes()[1].onChange({ target: { checked: true } });
  boxes()[2].onChange({ target: { checked: true } });
  assert.deepEqual(saves.map(({ patterns }) => patterns), [["p/one", "p/two"], ["p/one", "p/two", "p/three"]]);
  assert.deepEqual(boxes().map(({ checked }) => checked), [true, true, true]);
  for (const { resolve } of saves) resolve();
  await new Promise(setImmediate);
  page.draw({ ...props, runtime: runtime("p/two") });
  assert.deepEqual(boxes().map(({ checked }) => checked), [false, true, false]);
});
