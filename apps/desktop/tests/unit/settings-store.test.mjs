// The settings that are saved in the window's file, in a repository's .pi/settings.json and in pi's own settings.json.
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import test from "node:test";
import { computer, loadApp, until } from "./store-bed.mjs";

/** Until undone, a call of fs goes through `instead` first. */
function change(name, instead) {
  const real = fs.promises[name];
  fs.promises[name] = async (...args) => (await instead(...args), real(...args));
  syncBuiltinESMExports();
  return () => {
    fs.promises[name] = real;
    syncBuiltinESMExports();
  };
}
/** The first write to a file waits until it is let go. */
function holdWrite(file) {
  let release, begun;
  const [gate, started] = [new Promise((resolve) => (release = resolve)), new Promise((resolve) => (begun = resolve))];
  const undo = change("writeFile", async (target) => {
    if (!begun || !String(target).startsWith(file)) return;
    begun();
    begun = undefined;
    await gate;
  });
  return { started, release: () => (undo(), release()) };
}
async function repository(mac, saved) {
  const folder = mac.folder("work");
  const file = path.join(folder, ".pi", "settings.json");
  if (saved) {
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, typeof saved === "string" ? saved : JSON.stringify(saved));
  }
  const app = await mac.start();
  await app.store.addWorkspace(folder);
  await app.store.setModelSettingsScopeMode("per-repo");
  return { ...app, folder, file, read: () => JSON.parse(fs.readFileSync(file, "utf8")), ticked: () => app.store.state.runtimeByWorkspace[folder].settings.enabledModelPatterns };
}

/** pi's own settings, kept in `forAll` as they stand in its file. */
function keepForAll({ runtimeSupervisor }, forAll) {
  const set = (change) => async (workspace, value) => (Object.assign(forAll, change(value)), runtimeSupervisor.getRuntimeSnapshot(workspace));
  Object.assign(runtimeSupervisor, {
    getGlobalModelSettings: async () => {
      const { enabledModels: enabledModelPatterns, defaultModel: defaultModelId, ...rest } = forAll;
      return { enabledModelPatterns, defaultModelId, ...rest };
    },
    setScopedModelPatterns: set((patterns) => ({ enabledModels: [...patterns] })),
    setDefaultModel: set(({ provider, modelId }) => ({ defaultProvider: provider, defaultModel: modelId })),
    setDefaultThinkingLevel: set((defaultThinkingLevel) => ({ defaultThinkingLevel })),
  });
}

test("a setting that can't be saved stays as it was, and the page says why", async () => {
  const mac = computer();
  const { store } = await mac.start();
  const preset = (name) => [{ name, provider: "p", modelId: "one", thinkingLevel: "low" }];
  const settings = [
    ["integratedTerminalShell", (value) => store.setIntegratedTerminalShell(value), "/bin/zsh", "/bin/bash"],
    ["enableTransparency", (value) => store.setEnableTransparency(value), true, false],
    ["notificationPreferences", (value) => store.setNotificationPreferences(value), { backgroundCompletion: false, backgroundFailure: true, attentionNeeded: true }, { backgroundFailure: false }],
    ["modelPresets", (value) => store.setModelPresets(value), preset("A"), preset("B")],
    ["modelSettingsScopeMode", (value) => store.setModelSettingsScopeMode(value), "per-repo", "app-global"],
  ];
  for (const [, set, good] of settings) await set(good);
  const before = Object.fromEntries(settings.map(([name]) => [name, store.state[name]]));
  const undo = change("rename", (_from, to) => {
    if (to === mac.file("ui-state.json")) throw Object.assign(new Error("the disk is full"), { code: "ENOSPC" });
  });
  for (const [name, set, , refused] of settings) {
    const state = await set(refused);
    assert.deepEqual([name, state[name], state.lastError], [name, before[name], "the disk is full"]);
  }
  undo();
  await store.shutdown();
  for (const [name] of settings) assert.deepEqual(mac.uiState()[name], before[name]);
  // Nothing is written over a file that could not be read at the start, so no setting may look saved then.
  fs.writeFileSync(mac.file("ui-state.json"), "{");
  const damaged = (await mac.start()).store;
  const state = await damaged.setIntegratedTerminalShell("/bin/bash");
  assert.deepEqual([state.integratedTerminalShell, Boolean(state.lastError)], ["", true]);
  await damaged.shutdown();
});

test("ticks show before they are saved, stay with their repository and leave the other settings alone", async () => {
  const mac = computer();
  const { store, driver, folder, file, read, ticked } = await repository(mac, { key: "his own", enabledModels: ["p/one"], defaultThinkingLevel: "low" });
  const forAll = [];
  driver.runtimeSupervisor.setScopedModelPatterns = async (_workspace, patterns) => (forAll.push(patterns), driver.runtimeSupervisor.getRuntimeSnapshot(_workspace));
  const write = holdWrite(file);
  const saves = [store.setScopedModelPatterns(folder, ["p/one", "p/two"], "per-repo")];
  await write.started;
  // He leaves the page and comes back: it is drawn from the store.
  await store.setActiveView("threads");
  assert.deepEqual(ticked(), ["p/one", "p/two"]);
  saves.push(store.setScopedModelPatterns(folder, [...ticked(), "p/three"], "per-repo"));
  await until(() => ticked().length === 3, "the second tick to show");
  saves.push(store.setDefaultThinkingLevel(folder, "high", "per-repo"));
  await store.refreshState();
  assert.deepEqual(ticked(), ["p/one", "p/two", "p/three"]);
  await store.setModelSettingsScopeMode("app-global");
  write.release();
  await Promise.all(saves);
  assert.deepEqual(read(), { key: "his own", enabledModels: ["p/one", "p/two", "p/three"], defaultThinkingLevel: "high" });
  assert.deepEqual(forAll, []);
  await store.shutdown();
});

test("ticks, the default model and the default level belong to the scope their page showed, also while the other one is being saved", async () => {
  const chosenFor = (name) => ({ enabledModels: [`${name}/one`, `${name}/two`], defaultProvider: name, defaultModel: "one", defaultThinkingLevel: name === "his" ? "high" : "low" });
  for (const [shown, chosen] of [["per-repo", "app-global"], ["app-global", "per-repo"]]) {
    const mac = computer();
    const { store, driver, folder, read } = await repository(mac, chosenFor("repository"));
    const forAll = chosenFor("global");
    keepForAll(driver, forAll);
    await store.setModelSettingsScopeMode("app-global");
    await store.setModelSettingsScopeMode(shown);
    let begun, release;
    const [started, gate] = [new Promise((resolve) => (begun = resolve)), new Promise((resolve) => (release = resolve))];
    const undo = change("rename", async (_from, to) => {
      if (to === mac.file("ui-state.json")) await (begun(), gate);
    });
    const saves = [store.setModelSettingsScopeMode(chosen)];
    await started;
    saves.push(
      store.setScopedModelPatterns(folder, ["his/one", "his/two"], shown),
      store.setDefaultModel(folder, "his", "one", shown),
      store.setDefaultThinkingLevel(folder, "high", shown),
    );
    release();
    await Promise.all(saves);
    undo();
    await store.refreshState();
    const [his, others] = shown === "per-repo" ? [read(), forAll] : [forAll, read()];
    assert.deepEqual({ shown, his, others }, { shown, his: chosenFor("his"), others: chosenFor(shown === "per-repo" ? "global" : "repository") });
    await store.shutdown();
  }
});

test("his last click on the scope counts, also while the one before is being saved", async () => {
  for (const [first, last] of [["per-repo", "app-global"], ["app-global", "per-repo"]]) {
    const mac = computer();
    const { store } = await repository(mac);
    await store.setModelSettingsScopeMode(last);
    let begun, release;
    const [started, gate] = [new Promise((resolve) => (begun = resolve)), new Promise((resolve) => (release = resolve))];
    const undo = change("rename", async (_from, to) => {
      if (to === mac.file("ui-state.json")) await (begun(), gate);
    });
    const clicks = [store.setModelSettingsScopeMode(first)];
    await started;
    clicks.push(store.setModelSettingsScopeMode(last));
    release();
    await Promise.all(clicks);
    undo();
    await store.shutdown();
    assert.deepEqual([store.state.modelSettingsScopeMode, mac.uiState().modelSettingsScopeMode], [last, last]);
  }
});

test("every state that goes out while the scope changes has the models of the scope it names", async () => {
  const mac = computer();
  const { store, driver, folder, make, pi } = await repository(mac, { enabledModels: ["repo/one"] });
  keepForAll(driver, { enabledModels: ["global/only"] });
  await store.setModelSettingsScopeMode("app-global");
  const id = await make(folder, "Working");
  await store.submitComposer("a long question");
  await store.setActiveView("settings");
  const list = (state) => (state.modelSettingsScopeMode === "per-repo" ? state.runtimeByWorkspace[folder].settings : state.globalModelSettings).enabledModelPatterns;
  let shown = [];
  store.subscribe((state) => shown.push([state.modelSettingsScopeMode, ...list(state)]));
  for (const [chosen, saved] of [["per-repo", false], ["per-repo", true], ["app-global", false], ["app-global", true]]) {
    shown = [];
    let begun, release;
    const [started, gate] = [new Promise((resolve) => (begun = resolve)), new Promise((resolve) => (release = resolve))];
    const undo = change("rename", async (_from, to) => {
      if (to !== mac.file("ui-state.json")) return;
      await (begun(), gate);
      if (!saved) throw Object.assign(new Error("the disk is full"), { code: "ENOSPC" });
    });
    // A refresh has read the models of the scope before, and ends after the change.
    let calls = 0, goOn;
    const waiting = new Promise((resolve) => (goOn = resolve));
    driver.listWorkspaces = async () => (++calls === 2 && (await waiting), Object.getPrototypeOf(driver).listWorkspaces.call(driver));
    const refresh = store.refreshState();
    await until(() => calls === 2, "the refresh to have read the models");
    const changing = store.setModelSettingsScopeMode(chosen);
    await started;
    // And pi goes on answering.
    const before = shown.length;
    pi(id).emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "work in progress " } });
    await until(() => shown.length > before, "a state with pi's words");
    release();
    if (saved) await until(() => store.state.modelSettingsScopeMode === chosen, "the change");
    else await changing;
    undo();
    goOn();
    await refresh;
    const last = await changing;
    const other = chosen === "per-repo" ? "app-global" : "per-repo";
    assert.deepEqual([last.modelSettingsScopeMode, last.lastError], saved ? [chosen, undefined] : [other, "the disk is full"]);
    for (const [scope, ...models] of shown) assert.deepEqual([scope, ...models], [scope, scope === "per-repo" ? "repo/one" : "global/only"]);
  }
  await store.shutdown();
});

test("only a missing settings file of a repository counts as empty", async () => {
  const damaged = '{"key":"his own","defaultThinkingLevel":"high"';
  for (const content of [damaged, "[]"]) {
    const { store, folder, file, ticked } = await repository(computer(), content);
    for (const edit of [() => store.setScopedModelPatterns(folder, ["p/four"], "per-repo"), () => store.setDefaultThinkingLevel(folder, "low", "per-repo"), () => store.setDefaultModel(folder, "p", "four", "per-repo")]) {
      assert.match((await edit()).lastError, /\.pi\/settings\.json/);
      assert.equal(fs.readFileSync(file, "utf8"), content);
    }
    assert.deepEqual(ticked(), []);
    await store.shutdown();
  }
  const { store, folder, read } = await repository(computer());
  assert.equal((await store.setScopedModelPatterns(folder, ["p/four"], "per-repo")).lastError, undefined);
  assert.deepEqual(read(), { enabledModels: ["p/four"] });
  await store.shutdown();
});

test("ticks for all repositories show at once too, and go back when they can't be saved", async () => {
  const mac = computer();
  let saved = ["p/one"], answer;
  const { store } = await mac.start({ runtime: {
    getGlobalModelSettings: async () => ({ enabledModelPatterns: saved }),
    setScopedModelPatterns: () => new Promise((_resolve, reject) => (answer = reject)),
  } });
  const folder = mac.folder("work");
  await store.addWorkspace(folder);
  const save = store.setScopedModelPatterns(folder, ["p/one", "p/two"], "app-global");
  await until(() => answer, "the save");
  assert.deepEqual(store.state.globalModelSettings.enabledModelPatterns, ["p/one", "p/two"]);
  answer(new Error("the disk is full"));
  const state = await save;
  assert.deepEqual([state.globalModelSettings.enabledModelPatterns, state.lastError], [["p/one"], "the disk is full"]);
  await store.shutdown();
});

test("two changes of pi's own settings at once are both kept", async () => {
  const { ExternalPiRuntimeSupervisor } = await loadApp();
  const agentDir = computer().folder("agent");
  const file = path.join(agentDir, "settings.json");
  fs.writeFileSync(file, '{"theme":"his own"}');
  const supervisor = new ExternalPiRuntimeSupervisor({ piBin: "unused", agentDir, userDataDir: agentDir });
  supervisor.buildSnapshot = async () => undefined;
  const write = holdWrite(file);
  const saves = [supervisor.setScopedModelPatterns({}, ["p/one"])];
  await write.started;
  saves.push(supervisor.setDefaultThinkingLevel({}, "high"));
  write.release();
  await Promise.all(saves);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { theme: "his own", enabledModels: ["p/one"], defaultThinkingLevel: "high" });
});

test("a settings file that can't be written whole stays as it was; a saved one keeps its link and permissions", { skip: process.platform === "win32" }, async () => {
  const his = { theme: "his own", enabledModels: ["p/one"], defaultThinkingLevel: "high" };
  const mac = computer();
  const { store, folder, file } = await repository(mac, his);
  const { ExternalPiRuntimeSupervisor } = await loadApp();
  const agentDir = mac.folder("agent");
  const supervisor = new ExternalPiRuntimeSupervisor({ piBin: "unused", agentDir, userDataDir: agentDir });
  supervisor.buildSnapshot = async () => undefined;
  for (const [settings, tick] of [
    [file, async (patterns) => (await store.setScopedModelPatterns(folder, patterns, "per-repo")).lastError],
    [path.join(agentDir, "settings.json"), (patterns) => supervisor.setScopedModelPatterns({}, patterns).then(() => undefined, (error) => error.message)],
  ]) {
    const kept = path.join(mac.folder("dotfiles"), `${path.basename(path.dirname(settings))}.json`);
    fs.writeFileSync(kept, JSON.stringify(his));
    fs.chmodSync(kept, 0o664);
    fs.rmSync(settings, { force: true });
    fs.symlinkSync(kept, settings);
    const undo = change("writeFile", (target, text) => {
      if (!String(target).startsWith(settings) && !String(target).startsWith(kept)) return;
      fs.writeFileSync(target, String(text).slice(0, 16));
      throw new Error("the disk is full");
    });
    assert.equal(await tick(["p/one", "p/two"]), "the disk is full");
    undo();
    assert.deepEqual(JSON.parse(fs.readFileSync(settings, "utf8")), his);
    assert.equal(await tick(["p/one", "p/two"]), undefined);
    assert.equal(fs.readlinkSync(settings), kept);
    assert.deepEqual(JSON.parse(fs.readFileSync(kept, "utf8")), { ...his, enabledModels: ["p/one", "p/two"] });
    assert.equal(fs.statSync(kept).mode & 0o777, 0o664);
    for (const at of [settings, kept]) assert.deepEqual(fs.readdirSync(path.dirname(at)).filter((name) => name.endsWith(".tmp")), []);
  }
  await store.shutdown();
});
