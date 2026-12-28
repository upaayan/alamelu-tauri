// Threads, folders and what is saved of them, against the app's own store and driver with a made-up pi (store-bed.mjs).
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { describe, test } from "node:test";
import { computer, loadApp, sleep, until } from "./store-bed.mjs";

const ref = (workspaceId, sessionId) => ({ workspaceId, sessionId });
/** An answer that waits until the test lets it go. */
function held(data) {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  return { answer: async () => (await gate, data), release };
}
/** What the disk refuses: "readFile <path>" or "rename <path>". */
const refused = new Set();
/** The same, only the next time, and for everything that begins like this. */
const refusedOnce = new Set();
for (const [name, pathAt, code] of [["readFile", 0, "EIO"], ["rename", 1, "EPERM"]]) {
  const original = fs.promises[name];
  fs.promises[name] = async (...args) => {
    const what = `${name} ${args[pathAt]}`;
    const once = [...refusedOnce].find((start) => what.startsWith(start));
    if (refusedOnce.delete(once) || refused.has(what)) throw Object.assign(new Error("the disk says no"), { code });
    return original(...args);
  };
}
syncBuiltinESMExports();
/** Two folders with a thread and a draft each, B on screen: the files as version 0.1 of December 2026 has written them. */
function savedBefore(mac) {
  const [a, b] = [mac.folder("a"), mac.folder("b")];
  const at = "2026-12-28T15:43:52.134Z";
  const keys = { a: `${a}:alpha`, b: `${b}:beta` };
  const ui = {
    version: 9, selectedWorkspaceId: b, selectedSessionId: "beta", activeView: "threads",
    composerDraft: "private B", composerDraftsBySession: { [keys.a]: "private A", [keys.b]: "private B" },
    extensionCommandCompatibilityByWorkspace: {},
    notificationPreferences: { backgroundCompletion: false, backgroundFailure: true, attentionNeeded: true },
    integratedTerminalShell: "/bin/zsh", lastViewedAtBySession: { [keys.a]: at, [keys.b]: at }, workspaceOrder: [b, a],
    modelSettingsScopeMode: "app-global", enableTransparency: false,
  };
  const folder = (id, displayName, sortOrder) => ({ workspaceId: id, path: id, displayName, lastOpenedAt: at, sortOrder });
  const thread = (id, sessionId, title) => ({ sessionRef: ref(id, sessionId), workspaceId: id, title, updatedAt: at, status: "idle" });
  const catalog = {
    version: 2, workspaces: [folder(a, "a", 0), folder(b, "b", 1)], sessions: [thread(a, "alpha", "Alpha"), thread(b, "beta", "Beta")],
    worktrees: [a, b].map((id) => ({ worktreeId: id, workspaceId: id, path: id, displayName: path.basename(id), kind: "primary", status: "ready", createdAt: at, updatedAt: at })),
    sessionFiles: {},
  };
  const save = (name, data) => fs.writeFileSync(mac.file(name), typeof data === "string" ? data : `${JSON.stringify(data, null, 2)}\n`);
  save("ui-state.json", ui);
  save("catalogs.json", catalog);
  return { a, b, keys, ui, catalog, save };
}

describe("threads and what is saved", { concurrency: true }, () => {
  test("after a quit in the middle of two answers both threads take a message, and the one not opened keeps its history", async () => {
    const mac = computer();
    const folder = mac.folder("work");
    let app = await mac.start();
    await app.store.addWorkspace(folder);
    const [one, two] = [await app.make(folder, "One"), await app.make(folder, "Two")];
    for (const id of [one, two]) {
      await app.store.selectSession(ref(folder, id));
      await app.ask(id, `question ${id}`, `answer ${id}`);
      await app.store.submitComposer("a long job");
    }
    await app.store.shutdown();

    app = await mac.start();
    await until(() => app.store.sessionState.sessionSubscriptions.size > 0, "the thread on screen to open");
    assert.deepEqual([app.onScreen(), app.thread(one).status, app.thread(two).status], ["Two", "idle", "idle"]);
    assert.equal((await app.store.submitComposer("go on")).lastError, undefined);
    assert.deepEqual(app.pi(two).prompts, ["go on"]);
    await app.store.shutdown();
    assert.ok(mac.savedRows(one).some((row) => row.text === `answer ${one}`), "the unopened thread's saved history is whole");
  });

  test("a failed start keeps folders, threads and settings, and says why", async () => {
    const mac = computer();
    const [first, second] = [mac.folder("first"), mac.folder("second")];
    let app = await mac.start();
    for (const folder of [first, second]) await app.store.addWorkspace(folder);
    const id = await app.make(second, "Tax");
    await app.store.reorderWorkspaces([second, first]);
    await app.store.setNotificationPreferences({ backgroundCompletion: false });
    await app.store.setIntegratedTerminalShell("/bin/zsh");
    await app.store.setModelSettingsScopeMode("per-repo");
    await app.store.setSidebarCollapsed(true);
    await app.store.shutdown();
    const kept = ({ workspaceOrder, notificationPreferences, integratedTerminalShell, modelSettingsScopeMode, sidebarCollapsed, selectedSessionId }) =>
      ({ workspaceOrder, notificationPreferences, integratedTerminalShell, modelSettingsScopeMode, sidebarCollapsed, selectedSessionId });
    const before = kept(mac.uiState());
    assert.equal(before.selectedSessionId, id);

    const failing = async () => { throw new Error("pi --list-models failed: Command failed"); };
    app = await mac.start({ runtime: { getRuntimeSnapshot: failing } });
    await until(() => app.store.state.lastError, "the reason on screen");
    assert.match(app.store.state.lastError, /list-models/);
    assert.equal(app.thread(id)?.title, "Tax");
    await app.store.shutdown();
    assert.deepEqual(kept(mac.uiState()), before, "after a failed model list");

    // Whatever else goes wrong at the start: nothing is saved over what was there.
    fs.renameSync(mac.file("catalogs.json"), mac.file("catalogs.good"));
    fs.writeFileSync(mac.file("catalogs.json"), "{ half a fi");
    app = await mac.start();
    assert.ok(app.store.state.lastError);
    await app.store.setSidebarCollapsed(false);
    await app.store.shutdown();
    assert.deepEqual(kept(mac.uiState()), before, "after an unreadable thread list");
    assert.equal(fs.readFileSync(mac.file("catalogs.json"), "utf8"), "{ half a fi");
  });

  test("a thread that can't be opened says so itself, until it opens; the others work", async () => {
    const mac = computer();
    const folder = mac.folder("work");
    let app = await mac.start();
    await app.store.addWorkspace(folder);
    const [good, stale] = [await app.make(folder, "Good"), await app.make(folder, "Stale")];
    await app.store.shutdown();

    let broken = true;
    app = await mac.start({ answers: { get_state: async (command, pi) => (broken && pi.sessionId === stale ? { error: "its file is broken" } : pi.usual(command)) } });
    await until(() => app.store.state.lastError === "its file is broken", "the thread's own line");
    const state = await app.store.selectSession(ref(folder, good));
    assert.deepEqual([state.lastError, (await app.store.submitComposer("hello")).lastError, app.pi(good).prompts], [undefined, undefined, ["hello"]]);
    assert.equal((await app.store.selectSession(ref(folder, stale))).lastError, "its file is broken");
    broken = false;
    assert.equal((await app.store.selectSession(ref(folder, stale))).lastError, undefined);

    // A new thread that is there but can't be taken up keeps his first message, in its own box.
    app.driver.openSession = async () => { throw new Error("pi is gone"); };
    await app.store.startThread({ rootWorkspaceId: folder, environment: "local", prompt: "my plan" });
    await until(() => app.store.state.composerDraft, "the message in the box");
    assert.deepEqual([app.store.state.composerDraft, app.store.state.lastError], ["my plan", "pi is gone"]);
    assert.ok(![good, stale].includes(app.store.state.selectedSessionId));
    await app.store.shutdown();
  });

  test("two owners of one thread list see each other's changes; the Mac's two lists stay apart", async () => {
    const mac = computer();
    const file = mac.file("catalogs.json");
    const { JsonCatalogStore } = await loadApp();
    const [driver, window, other] = [file, file, mac.file("other.json")].map((catalogFilePath) => new JsonCatalogStore({ catalogFilePath }));
    const folder = { workspaceId: "/w", path: "/w", displayName: "w", lastOpenedAt: "2026-01-01", sortOrder: 0 };
    const entry = (sessionId) => ({ sessionRef: ref("/w", sessionId), workspaceId: "/w", title: sessionId, updatedAt: "2026-01-01", status: "idle" });
    await driver.workspaces.upsertWorkspace(folder);
    await window.worktrees.listWorktrees();
    await driver.sessions.upsertSession(entry("new"));
    await window.worktrees.replaceWorkspaceWorktrees("/w", []);
    await window.worktrees.upsertWorktree({ worktreeId: "/w", workspaceId: "/w", path: "/w", displayName: "w", kind: "primary", status: "ready", createdAt: "", updatedAt: "" });
    assert.deepEqual(mac.catalog().sessions.map((session) => session.title), ["new"]);
    assert.deepEqual((await other.sessions.listSessions()).sessions, []);
  });

  test("a save that ends in the middle leaves the old thread list in place", async () => {
    const mac = computer();
    const { JsonCatalogStore } = await loadApp();
    const file = mac.file("own.json");
    const store = new JsonCatalogStore({ catalogFilePath: file });
    const folder = (name) => ({ workspaceId: name, path: name, displayName: name, lastOpenedAt: "", sortOrder: 0 });
    await store.workspaces.upsertWorkspace(folder("/old"));
    refused.add(`rename ${file}`);
    await assert.rejects(store.workspaces.upsertWorkspace(folder("/new")), /the disk says no/);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).workspaces.map((entry) => entry.path), ["/old"]);
  });

  test("what the version before has saved loads as it is, and a draft stays with its thread", async () => {
    const mac = computer();
    const { a, b, keys, ui, catalog, save } = savedBefore(mac);
    const drafts = () => mac.uiState().composerDraftsBySession;
    // Opened to the end, so that nothing is saved any more after the quit.
    const start = async () => {
      const started = await mac.start();
      await until(() => started.store.sessionState.sessionSubscriptions.size > 0, "the thread to open");
      return started;
    };
    let app = await start();
    const { state } = app.store;
    assert.deepEqual([app.onScreen(), state.composerDraft, state.lastError, state.workspaceOrder, state.integratedTerminalShell, state.notificationPreferences.backgroundCompletion],
      ["Beta", "private B", undefined, [b, a], "/bin/zsh", false]);
    await app.store.shutdown();
    assert.deepEqual(drafts(), ui.composerDraftsBySession);

    // The app ended after B was removed and before the window's own save: he lands in A.
    save("ui-state.json", ui);
    save("catalogs.json", { ...catalog, workspaces: catalog.workspaces.slice(0, 1) });
    app = await start();
    assert.deepEqual([app.onScreen(), app.store.state.composerDraft], ["Alpha", "private A"]);
    await app.store.shutdown();
    assert.equal(drafts()[keys.a], "private A");

    // Older files have one draft only, that of the thread on screen.
    const single = { version: 2, selectedWorkspaceId: b, selectedSessionId: "beta", composerDraft: "private B" };
    for (const [workspaces, title, draft] of [[catalog.workspaces, "Beta", "private B"], [catalog.workspaces.slice(0, 1), "Alpha", ""]]) {
      save("ui-state.json", single);
      save("catalogs.json", { ...catalog, workspaces });
      app = await start();
      assert.deepEqual([app.onScreen(), app.store.state.composerDraft], [title, draft]);
      await app.store.shutdown();
    }
  });

  test("a window state that can't be read or replaced stays as it is", async () => {
    for (const kind of ["damaged", "empty", "unreadable"]) {
      const mac = computer();
      const { a, ui, save } = savedBefore(mac);
      const file = mac.file("ui-state.json");
      if (kind === "damaged") save("ui-state.json", JSON.stringify(ui).slice(0, -1));
      if (kind === "empty") save("ui-state.json", "");
      const before = fs.readFileSync(file, "utf8");
      if (kind === "unreadable") refused.add(`readFile ${file}`);
      const app = await mac.start();
      assert.match(app.store.state.lastError, /ui-state\.json/, kind);
      assert.deepEqual([app.thread("alpha").title, app.thread("beta").title], ["Alpha", "Beta"], "the start goes on");
      await app.store.selectSession(ref(a, "alpha"));
      assert.equal((await app.store.submitComposer("hello")).lastError, undefined);
      await app.store.updateComposerDraft("something new");
      await app.store.setSidebarCollapsed(true);
      await app.store.shutdown();
      assert.equal(fs.readFileSync(file, "utf8"), before, kind);
    }

    const mac = computer();
    const { ui } = savedBefore(mac);
    const file = mac.file("ui-state.json");
    let app = await mac.start();
    refused.add(`rename ${file}`);
    await app.store.setSidebarCollapsed(true).catch(() => undefined);
    assert.deepEqual(mac.uiState().composerDraftsBySession, ui.composerDraftsBySession);
    assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((name) => /^ui-state\.json\..*\.tmp$/.test(name)), []);
    refused.delete(`rename ${file}`);
    await app.store.shutdown();
    assert.equal(mac.uiState().sidebarCollapsed, true);
  });

  test("a removal that could not be saved stays undone, also after the next save", async () => {
    const mac = computer();
    const { a, b } = savedBefore(mac);
    const app = await mac.start();
    const file = mac.file("catalogs.json");
    refused.add(`rename ${file}`);
    assert.match((await app.store.removeWorkspace(a)).lastError, /the disk says no/);
    refused.delete(`rename ${file}`);
    const state = await app.store.renameWorkspace(b, "renamed");
    const names = ["a", "renamed"];
    assert.deepEqual([state.workspaces.map(({ name }) => name).sort(), mac.catalog().workspaces.map((entry) => entry.displayName).sort()], [names, names]);
    await app.store.shutdown();
  });

  test("a thread list with a damaged part is not taken for an empty one", async () => {
    for (const list of ["workspaces", "sessions", "worktrees", "sessionFiles"]) {
      const mac = computer();
      const { catalog, save } = savedBefore(mac);
      save("catalogs.json", { ...catalog, [list]: list === "sessionFiles" ? "gone" : { ...catalog[list] } });
      const before = fs.readFileSync(mac.file("catalogs.json"), "utf8");
      const app = await mac.start();
      assert.match(app.store.state.lastError, /catalogs\.json/, list);
      await app.store.addWorkspace(mac.folder("new"));
      await app.store.shutdown();
      assert.equal(fs.readFileSync(mac.file("catalogs.json"), "utf8"), before, list);
    }
    // The first format had no worktrees and no files of threads.
    const mac = computer();
    const { catalog, save } = savedBefore(mac);
    save("catalogs.json", { version: 1, workspaces: catalog.workspaces, sessions: catalog.sessions });
    const app = await mac.start();
    assert.deepEqual([app.store.state.lastError, app.onScreen(), app.thread("alpha").title], [undefined, "Beta", "Alpha"]);
    await app.store.shutdown();
  });

  test("his last click counts: after archiving, after starting a thread, and for a run that ends meanwhile", async () => {
    const mac = computer();
    const [folder, elsewhere] = [mac.folder("work"), mac.folder("elsewhere")];
    let app = await mac.start();
    for (const added of [folder, elsewhere]) await app.store.addWorkspace(added);
    const ids = { Busy: await app.make(elsewhere, "Busy") };
    for (const name of ["Clicked", "Next", "Shown"]) {
      ids[name] = await app.make(folder, name);
      await sleep(3);
    }
    await app.store.shutdown();

    const slow = held();
    let slowOnce = false;
    const answers = { get_state: async (command, pi) => { if (slowOnce) { slowOnce = false; await slow.answer(); } return pi.usual(command); } };
    app = await mac.start({ answers });
    await app.store.selectSession(ref(folder, ids.Clicked));
    await app.store.selectSession(ref(elsewhere, ids.Busy));
    await app.store.submitComposer("a job");
    await app.store.selectSession(ref(folder, ids.Shown));

    // The next thread in line has to be opened first.
    slowOnce = true;
    const archiving = app.store.archiveSession(ref(folder, ids.Shown));
    await until(() => !slowOnce, "the next thread to be opened");
    app.pi(ids.Busy).reply("done");
    await until(() => app.thread(ids.Busy).status === "idle", "the end of the job");
    await app.store.selectSession(ref(folder, ids.Clicked));
    await app.store.updateComposerDraft("half a sentence");
    slow.release();
    await archiving;
    assert.deepEqual([app.onScreen(), app.store.state.composerDraft, app.thread(ids.Busy).status, Boolean(app.thread(ids.Shown).archivedAt)], ["Clicked", "half a sentence", "idle", true]);
    await app.store.selectSession(ref(elsewhere, ids.Busy));
    assert.equal((await app.store.submitComposer("one more")).lastError, undefined);

    // A thread he starts, or a folder he clicks on, while the archiving is still under way.
    for (const go of [() => app.make(elsewhere, "New"), () => app.store.selectWorkspace(elsewhere)]) {
      await app.store.selectSession(ref(folder, ids.Clicked));
      const listed = held();
      const { listSessions } = app.driver;
      app.driver.listSessions = async (...args) => { app.driver.listSessions = listSessions; await listed.answer(); return listSessions.apply(app.driver, args); };
      const archived = app.store.archiveSession(ref(folder, ids.Clicked));
      await until(() => app.driver.listSessions === listSessions, "the refresh after the archiving");
      await go();
      const there = app.store.state.selectedSessionId;
      listed.release();
      await archived;
      assert.deepEqual([app.store.state.selectedWorkspaceId, app.store.state.selectedSessionId], [elsewhere, there]);
      await app.store.unarchiveSession(ref(folder, ids.Clicked));
    }

    // A new thread that takes its time, and he goes back to another one.
    await app.store.selectSession(ref(folder, ids.Clicked));
    await app.store.setActiveView("new-thread");
    const start = held();
    const original = app.driver.createSession.bind(app.driver);
    app.driver.createSession = async (...args) => { await start.answer(); return original(...args); };
    const starting = app.store.startThread({ rootWorkspaceId: folder, environment: "local", prompt: "long job" });
    await sleep(20);
    await app.store.selectSession(ref(folder, ids.Clicked));
    await app.store.updateComposerDraft("half a sentence more");
    start.release();
    await starting;
    assert.deepEqual([app.onScreen(), app.store.state.activeView, app.store.state.composerDraft], ["Clicked", "threads", "half a sentence more"]);
    await until(() => app.pis.at(-1).prompts.length, "the first message to reach the new thread");
    const started = app.pis.at(-1);
    assert.deepEqual(started.prompts, ["long job"]);
    started.reply("its answer");
    await until(() => app.rows(started.sessionId).includes("its answer"), "the answer in the thread he has left");
    await app.store.shutdown();
  });

  test("a thread archived while it opens stays archived, and archiving the last one shows the empty page", async () => {
    const mac = computer();
    const folder = mac.folder("work");
    let app = await mac.start();
    await app.store.addWorkspace(folder);
    const [one, two] = [await app.make(folder, "One"), await app.make(folder, "Two")];
    await app.store.shutdown();

    const slow = held();
    app = await mac.start({ answers: { get_state: async (command, pi) => { if (pi.sessionId === one) await slow.answer(); return pi.usual(command); } } });
    const opening = app.store.selectSession(ref(folder, one));
    await until(() => app.pi(one), "the thread to be opened");
    const archiving = app.store.archiveSession(ref(folder, one));
    await sleep(20);
    slow.release();
    await Promise.all([opening, archiving]);
    assert.ok(app.thread(one).archivedAt);
    assert.ok(mac.catalog().sessions.find((entry) => entry.sessionRef.sessionId === one).archivedAt);

    await app.store.archiveSession(ref(folder, two));
    assert.deepEqual([app.store.state.selectedWorkspaceId, app.store.state.selectedSessionId], [folder, ""]);
    // Opened on purpose, an archived thread still shows.
    await app.store.selectSession(ref(folder, one));
    assert.equal(app.onScreen(), "One");
    await app.store.shutdown();
  });

  test("archiving, renaming and bringing back leave him on the page he is on", async () => {
    const mac = computer();
    const folder = mac.folder("work");
    const app = await mac.start();
    await app.store.addWorkspace(folder);
    const [one] = [await app.make(folder, "One"), await app.make(folder, "Two")];
    await app.store.setActiveView("new-thread");
    await app.store.renameSession(ref(folder, one), "Uno");
    await app.store.archiveSession(ref(folder, one));
    await app.store.unarchiveSession(ref(folder, one));
    assert.deepEqual([app.store.state.activeView, app.thread(one).title, app.thread(one).archivedAt], ["new-thread", "Uno", undefined]);
    await app.store.shutdown();
  });

  test("a removed folder takes nothing else with it, ends its pi, and comes back with its threads", async () => {
    const mac = computer();
    const [a, b, c] = ["a", "b", "c"].map((name) => mac.folder(name));
    let app = await mac.start();
    for (const folder of [a, b, c]) await app.store.addWorkspace(folder);
    const first = await app.make(a, "In a");
    await app.store.updateComposerDraft("two paragraphs");
    const [named, old] = [await app.make(c, "Named"), await app.make(c, "Old")];
    await app.store.archiveSession(ref(c, old));
    await app.store.updateComposerDraft("waiting in c");
    const here = await app.make(b, "In b");

    await app.store.selectSession(ref(c, named));
    await app.store.submitComposer("a job");
    await app.store.updateComposerDraft("waiting in c");
    await app.store.selectSession(ref(b, here));
    let state = await app.store.removeWorkspace(c);
    assert.ok(state.workspaces.some((workspace) => workspace.id === c), "not while a thread in it works");
    assert.match(state.lastError, /Named/);
    assert.equal(app.pi(named).closed, false);

    app.pi(named).reply("done");
    await until(() => app.thread(named).status === "idle", "the end of the job");
    state = await app.store.removeWorkspace(c);
    assert.deepEqual([state.workspaces.some((workspace) => workspace.id === c), app.onScreen()], [false, "In b"]);
    assert.equal(app.pi(named).closed, true);
    assert.equal(mac.uiState().composerDraftsBySession[`${a}:${first}`], "two paragraphs");
    await app.store.shutdown();

    app = await mac.start();
    assert.equal(app.thread(named), undefined);
    await app.store.addWorkspace(c);
    assert.deepEqual([app.thread(named).title, Boolean(app.thread(old).archivedAt)], ["Named", true]);
    state = await app.store.selectSession(ref(c, named));
    assert.equal(state.composerDraft, "waiting in c");

    // The folder he is in: the thread he lands in keeps its text.
    state = await app.store.removeWorkspace(c);
    assert.deepEqual([app.onScreen(), state.composerDraft], ["In a", "two paragraphs"]);
    await app.store.shutdown();
  });

  test("a thread that is just being made counts as work in its folder, and none is made in a folder that goes", async () => {
    const mac = computer();
    const answers = {};
    const app = await mac.start({ answers });
    const [a, b] = [mac.folder("a"), mac.folder("b")];
    for (const folder of [a, b]) await app.store.addWorkspace(folder);
    const other = await app.make(b, "Other");
    const starts = [
      () => app.store.startThread({ rootWorkspaceId: a, environment: "local", prompt: "task in A" }),
      () => app.store.createSession({ workspaceId: a, title: "By hand" }),
    ];
    for (const start of starts) {
      const slow = held();
      let asked = false;
      answers.get_state = async (command, pi) => { if (pi.workspace.workspaceId === a) { asked = true; await slow.answer(); } return pi.usual(command); };
      const starting = start();
      await until(() => asked, "pi to start");
      const state = await app.store.removeWorkspace(a);
      assert.ok(state.workspaces.some((workspace) => workspace.id === a));
      assert.match(state.lastError, /Not removed/);
      await app.store.selectSession(ref(b, other));
      slow.release();
      await starting;
    }
    const [started, byHand] = app.pis.filter((pi) => pi.workspace.workspaceId === a);
    await until(() => started.prompts.length, "the message to reach pi");
    assert.match((await app.store.removeWorkspace(a)).lastError, /Not removed/, "now it works");
    started.reply("done");
    await until(() => app.thread(started.sessionId).status === "idle", "the answer");

    // The other way round: the folder is on its way out.
    const going = held();
    const { removeWorkspace } = app.driver;
    app.driver.removeWorkspace = async (id) => { await going.answer(); return removeWorkspace.call(app.driver, id); };
    const removing = app.store.removeWorkspace(a);
    await until(() => started.closed, "its pi to end");
    const count = app.pis.length;
    for (const start of starts) assert.match((await start()).lastError, /being removed/);
    await app.store.selectSession(ref(a, started.sessionId));
    await app.store.submitComposer("one more");
    await app.store.selectSession(ref(a, byHand.sessionId));
    going.release();
    assert.ok(!(await removing).workspaces.some((workspace) => workspace.id === a));
    assert.equal(app.pis.length, count, "no pi starts there any more");
    assert.deepEqual(app.pis.filter((pi) => pi.workspace.workspaceId === a && !pi.closed), []);

    // Once the folder is back, a thread he had clicked on meanwhile opens as any other, and what he wrote in one is in its box.
    await app.store.addWorkspace(a);
    const back = await app.store.selectSession(ref(a, byHand.sessionId));
    assert.deepEqual([app.onScreen(), back.lastError, back.openingSessions], ["By hand", undefined, []]);
    await app.store.submitComposer("here again");
    assert.deepEqual(app.pi(byHand.sessionId).prompts, ["here again"]);
    assert.equal((await app.store.selectSession(ref(a, started.sessionId))).composerDraft, "one more");
    await app.store.shutdown();
  });

  test("quitting ends every pi and keeps what came back from it, also when the disk refuses a save", async () => {
    const quit = async (name, refusals) => {
      const mac = computer();
      const folder = mac.folder("work");
      const app = await mac.start();
      await app.store.addWorkspace(folder);
      const id = await app.make(folder, "One");
      await app.ask(id, "first", "done");
      await app.store.flushPersistence();
      await app.store.submitComposer("a job");
      await app.store.addComposerAttachments([{ id: "p1", kind: "image", name: "p.png", mimeType: "image/png", data: "AAAA" }]);
      await app.store.submitComposer("waiting");
      await app.store.updateComposerDraft("newer");
      const start = `rename ${mac.file(name)}`;
      refusals.add(start);
      const reason = await app.store.shutdown().then(() => undefined, (error) => error.message);
      assert.equal(app.pi(id).closed, true, name);
      return { mac, id, folder, reason, wasRefused: !refusals.has(start) };
    };
    await Promise.all(["transcripts", "attachments", "ui-state.json"].map(async (name) => {
      const { mac, id, folder, reason, wasRefused } = await quit(name, refusedOnce);
      assert.deepEqual([reason, wasRefused], [undefined, true], name);
      const app = await mac.start();
      await until(() => app.store.sessionState.sessionSubscriptions.has(`${folder}:${id}`), "the thread to open");
      const { composerDraft, composerAttachments } = app.store.state;
      assert.deepEqual([composerDraft, composerAttachments.map((picture) => picture.name)], ["waiting\n\nnewer", ["p.png"]], name);
      assert.ok(app.rows(id).includes("a job") && !app.rows(id).includes("waiting"), name);
      await app.store.shutdown();
    }));

    // The thread list is saved with each change; one that was refused a while ago is not lost either.
    const other = computer();
    const app = await other.start();
    await app.store.addWorkspace(other.folder("work"));
    const talk = await app.make(other.folder("work"), "Talk");
    await app.store.submitComposer("hello");
    const file = other.file("catalogs.json");
    refused.add(`rename ${file}`);
    app.pi(talk).reply("about violet");
    await until(() => app.thread(talk).status === "idle", "the answer");
    await sleep(50);
    refused.delete(`rename ${file}`);
    await app.store.shutdown();
    const [{ status, updatedAt, lastAnswer }] = other.catalog().sessions;
    assert.deepEqual([status, updatedAt, lastAnswer], ["idle", app.thread(talk).updatedAt, "about violet"]);

    // What can't be saved at all is told, and holds up nothing else.
    const { mac, id, folder, reason } = await quit("ui-state.json", refused);
    assert.match(reason, /the disk says no/);
    assert.ok(!mac.savedRows(id).some((row) => row.text === "waiting"));
    assert.match(fs.readFileSync(mac.file(path.join("attachments", `${encodeURIComponent(`${folder}:${id}`)}.json`)), "utf8"), /p\.png/);
  });

  test("archiving ends the pi of a thread at rest, and of a busy one as soon as it is", async () => {
    const mac = computer();
    const folder = mac.folder("work");
    const answers = {};
    const app = await mac.start({ answers });
    await app.store.addWorkspace(folder);
    const names = ["Rest", "Busy", "Asking", "Back", "Shown"];
    const ids = {};
    for (const name of names) ids[name] = await app.make(folder, name);
    const pi = Object.fromEntries(names.map((name) => [name, app.pi(ids[name])]));
    for (const name of ["Busy", "Asking", "Back"]) {
      await app.store.selectSession(ref(folder, ids[name]));
      await app.store.submitComposer("a job");
    }
    pi.Asking.emit({ type: "extension_ui_request", id: "q1", method: "confirm", title: "Push?", message: "git push" });
    await app.store.selectSession(ref(folder, ids.Shown));
    for (const name of ["Rest", "Busy", "Asking", "Back"]) await app.store.archiveSession(ref(folder, ids[name]));
    await until(() => pi.Rest.closed, "the idle pi to end");
    assert.deepEqual([pi.Busy.closed, pi.Asking.closed, pi.Back.closed, pi.Shown.closed], [false, false, false, false]);

    await app.store.unarchiveSession(ref(folder, ids.Back));
    pi.Busy.reply("done");
    pi.Back.reply("done");
    await until(() => pi.Busy.closed, "the pi of the finished run to end");
    await sleep(50);
    assert.deepEqual([pi.Asking.closed, pi.Back.closed], [false, false]);

    // Archived while pi takes another model: its pi ends with that, also when pi says no.
    for (const answer of [{ error: "model refused" }, undefined]) {
      const name = answer ? "Refused" : "Changed";
      ids[name] = await app.make(folder, name);
      const slow = held(answer);
      answers.set_model = slow.answer;
      const changing = app.store.setSessionModel(ref(folder, ids[name]), "p1", "m2");
      await until(() => app.pi(ids[name]).asked.some((command) => command.type === "set_model"), "pi to be asked");
      await app.store.selectSession(ref(folder, ids.Shown));
      await app.store.archiveSession(ref(folder, ids[name]));
      await sleep(20);
      assert.equal(app.pi(ids[name]).closed, false);
      slow.release();
      await changing;
      await until(() => app.pi(ids[name]).closed, `the pi of ${name} to end`);
    }

    // He opens an archived thread to read it: its pi stays while it is on screen, and ends when he goes on.
    await app.store.selectSession(ref(folder, ids.Rest));
    assert.equal(app.pi(ids.Rest).closed, false);
    await app.store.selectSession(ref(folder, ids.Shown));
    await until(() => app.pi(ids.Rest).closed, "the pi of the archived thread he has left to end");
    // And writing in it brings it back.
    await app.store.selectSession(ref(folder, ids.Rest));
    await app.store.submitComposer("again");
    assert.deepEqual([app.pi(ids.Rest).prompts, app.thread(ids.Rest).archivedAt], [["again"], undefined]);
    await app.store.shutdown();
  });

  test("a list of commands pi can't give is no failed message, reaches nobody else and keeps the last list", async () => {
    const lost = [];
    const note = (error) => lost.push(error);
    process.on("unhandledRejection", note);
    const mac = computer();
    const folder = mac.folder("work");
    let fail = false;
    const commands = [{ name: "skill:review", source: "skill", sourceInfo: { path: "/s/review.md", source: "user" } }];
    const app = await mac.start({ answers: { get_commands: async () => { if (fail) throw new Error("RPC command timed out: get_commands"); return { commands }; } } });
    await app.store.addWorkspace(folder);
    const id = await app.make(folder, "One");
    fail = true;
    const state = await app.store.submitComposer("hello");
    assert.deepEqual([state.lastError, state.composerDraft], [undefined, ""]);
    app.pi(id).reply("hi");
    await until(() => app.thread(id).status === "idle", "the answer");
    await sleep(50);
    process.off("unhandledRejection", note);
    assert.deepEqual(lost.filter((error) => /get_commands/.test(error)), []);
    assert.deepEqual(app.store.state.sessionCommandsBySession[`${folder}:${id}`].map((entry) => entry.name), ["skill:review"]);
    await app.store.shutdown();
  });

  test("a red line belongs to its thread, with its own explanation, until he deals with it there", async () => {
    const mac = computer();
    const folder = mac.folder("work");
    const app = await mac.start({ answers: { set_session_name: (command) => (command.name === "Refused" ? { error: "disk is full" } : undefined) } });
    await app.store.addWorkspace(folder);
    const [a, b] = [await app.make(folder, "A"), await app.make(folder, "B")];
    const fail = (id, errorMessage) => {
      app.pi(id).emit({ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage } });
      app.pi(id).emit({ type: "agent_settled" });
      return until(() => app.thread(id).status === "failed", "the failure");
    };
    for (const id of [a, b]) {
      await app.store.selectSession(ref(folder, id));
      await app.store.submitComposer("a job");
    }
    await fail(b, "429 Usage limit reached for 5 hour.");
    const line = ({ lastError, lastErrorDetail } = app.store.state) => [lastError, lastErrorDetail];
    const ofB = line();
    assert.ok(ofB[0]);
    await fail(a, "400 request (412000 tokens) exceeds the available context size (32768 tokens), try increasing it");
    assert.deepEqual(line(), ofB, "another thread's failure changes nothing here");

    await app.store.setSidebarCollapsed(true);
    await app.store.setActiveView("settings");
    await app.store.setActiveView("threads");
    await app.store.renameSession(ref(folder, a), "A2");
    await app.store.reorderWorkspaces([folder]);
    assert.deepEqual(line(), ofB, "still there after things that have nothing to do with it");

    const ofA = line(await app.store.selectSession(ref(folder, a)));
    assert.ok(ofA[0] && ofA[0] !== ofB[0], "the other thread shows its own when he opens it");
    assert.deepEqual(line(await app.store.selectSession(ref(folder, b))), ofB);
    // Archiving it ends its pi, and settles nothing.
    await app.store.archiveSession(ref(folder, a));
    await until(() => app.pi(a).closed, "its pi to end");
    await app.store.unarchiveSession(ref(folder, a));
    assert.deepEqual(line(await app.store.selectSession(ref(folder, a))), ofA);
    await app.store.selectSession(ref(folder, b));

    await app.store.updateComposerDraft("I try again");
    await app.store.renameSession(ref(folder, a), "A3");
    assert.deepEqual(line(), [undefined, undefined], "gone when he writes, and it stays gone");

    // What he does to another thread in the list: he reads it where he is, with that thread's name, and it stays with that thread.
    assert.equal((await app.store.renameSession(ref(folder, a), "Refused")).lastError, '"A3": disk is full');
    assert.equal((await app.store.setActiveView("threads")).lastError, undefined);
    assert.equal((await app.store.selectSession(ref(folder, a))).lastError, "disk is full");
    assert.equal((await app.store.renameSession(ref(folder, a), "A4")).lastError, undefined);
    await app.store.shutdown();
  });

  test("a thread's name, time and place change only for a reason", async () => {
    const mac = computer();
    const folder = mac.folder("work");
    let app = await mac.start();
    await app.store.addWorkspace(folder);
    const [old, recent] = [await app.make(folder, "Old"), await app.make(folder, "Recent")];
    for (const id of [old, recent]) {
      await app.store.selectSession(ref(folder, id));
      await app.ask(id, "hello", "hi");
    }
    await app.store.shutdown();

    // This pi knows no name for the thread, as with one named before its first message.
    const names = {};
    app = await mac.start({ answers: { get_state: (command, pi) => ({ ...pi.usual(command), sessionName: names[pi.sessionId] }) } });
    for (const id of [old, recent]) await app.store.selectSession(ref(folder, id));
    const times = () => [old, recent].map((id) => [app.thread(id).updatedAt, app.thread(id).hasUnseenUpdate]);
    const before = times();
    await app.store.renameSession(ref(folder, old), "Older");
    await app.store.refreshRuntime(folder);
    await app.driver.applyLoginChange({ providerId: "p1", loggedOut: true });
    await app.driver.applyLoginChange({ providerId: "p1", loggedOut: false });
    await sleep(50);
    assert.deepEqual(times(), before);
    assert.deepEqual([app.thread(old).title, app.thread(recent).title], ["Older", "Recent"]);
    const told = [];
    app.store.subscribeToSessionEvents((event) => void (event.type === "runCompleted" && told.push(event.snapshot.title)));
    await app.ask(recent, "again", "a word like indigo");
    await until(() => told.length, "the news of the answer");
    assert.deepEqual([app.thread(recent).title, told], ["Recent", ["Recent"]]);
    assert.ok(app.thread(recent).updatedAt > before[1][0]);
    names[recent] = "A real new name";
    await app.store.refreshRuntime(folder);
    assert.equal(app.thread(recent).title, "A real new name");
    await app.store.shutdown();

    // After a restart its last answer can still be searched, before it is opened.
    app = await mac.start();
    await app.store.selectSession(ref(folder, old));
    assert.match(app.thread(recent).preview, /indigo/);
    await app.store.shutdown();
  });

  test("another thread shows with its own waiting messages from the first moment", async () => {
    const mac = computer();
    const folder = mac.folder("work");
    const app = await mac.start();
    await app.store.addWorkspace(folder);
    const [b, a] = [await app.make(folder, "B"), await app.make(folder, "A")];
    await app.store.submitComposer("a job");
    await app.store.submitComposer("and then this", { deliverAs: "followUp" });
    assert.equal(app.store.state.queuedComposerMessages.length, 1);
    const seen = [];
    app.store.subscribe((state) => state.selectedSessionId === b && seen.push(state.queuedComposerMessages.length));
    await app.store.selectSession(ref(folder, b));
    assert.deepEqual([...new Set(seen)], [0]);
    assert.equal((await app.store.selectSession(ref(folder, a))).queuedComposerMessages.length, 1);
    await app.store.shutdown();
  });

  test("a question waits for him: when he leaves, during Refresh, and until it ends", async () => {
    const mac = computer();
    const folder = mac.folder("work");
    const app = await mac.start();
    await app.store.addWorkspace(folder);
    const [other, asking] = [await app.make(folder, "Other"), await app.make(folder, "Asking")];
    await app.store.submitComposer("a job");
    for (const id of ["q1", "q2"]) app.pi(asking).emit({ type: "extension_ui_request", id, method: "confirm", title: id, message: "git push" });
    const open = () => app.store.state.sessionExtensionUiBySession[`${folder}:${asking}`]?.pendingDialogs.map((dialog) => dialog.requestId) ?? [];
    await until(() => open().length === 2, "the questions");
    await app.store.selectSession(ref(folder, other));
    await app.store.setActiveView("skills");
    await app.store.refreshRuntime(folder);
    assert.deepEqual(open(), ["q1", "q2"]);
    const answered = () => app.pi(asking).asked.filter((command) => command.type === "extension_ui_response");
    assert.deepEqual(answered(), [], "nobody answers for him");
    await app.store.emitTestSessionEvent({ type: "hostUiRequestClosed", sessionRef: ref(folder, asking), timestamp: new Date().toISOString(), requestId: "q1" });
    assert.deepEqual(open(), ["q2"]);
    await app.store.respondToHostUiRequest(ref(folder, asking), { requestId: "q2", confirmed: true });
    assert.deepEqual([open(), answered().length], [[], 1]);
    await app.store.shutdown();
  });

  test("a switch in Settings shows its new value in every folder at once, also while a thread works", async () => {
    const mac = computer();
    const [a, b] = [mac.folder("a"), mac.folder("b")];
    const app = await mac.start();
    for (const folder of [a, b]) await app.store.addWorkspace(folder);
    await app.make(a, "Works");
    await app.store.submitComposer("a job");
    const shown = (state, name) => [a, b].map((folder) => state.runtimeByWorkspace[folder].settings[name]);
    assert.deepEqual(shown(await app.store.setAutoCompaction(a, false), "autoCompactionEnabled"), [false, false]);
    assert.deepEqual(shown(await app.store.setEnableSkillCommands(a, false), "enableSkillCommands"), [false, false]);
    assert.deepEqual(shown(await app.store.selectWorkspace(b), "autoCompactionEnabled"), [false, false]);
    await app.store.shutdown();
  });

  test("the pages for skills and extensions show what pi names in its commands, and find their files", async () => {
    const mac = computer();
    const folder = mac.folder("work");
    const command = (name, source, path, more = {}) => ({ name, source, sourceInfo: { path, source: "auto", scope: "user", origin: "top-level", ...more } });
    const commands = [
      command("skill:review", "skill", "/s/review/SKILL.md"),
      command("plan", "extension", "/e/plan/index.ts"),
      command("plan-off", "extension", "/e/plan/index.ts"),
      command("mcp", "extension", "/npm/pi-mcp/src/index.ts", { origin: "package", source: "npm:pi-mcp" }),
    ];
    let now = commands;
    const app = await mac.start({ answers: { get_commands: async () => ({ commands: now }) } });
    await app.store.addWorkspace(folder);
    const id = await app.make(folder, "One");
    const { skills, extensions } = app.store.state.runtimeByWorkspace[folder];
    assert.deepEqual(skills.map(({ name }) => name), ["review"]);
    assert.deepEqual(extensions.map((entry) => [entry.displayName, entry.commands]), [["plan", ["plan", "plan-off"]], ["pi-mcp", ["mcp"]]]);
    assert.equal(app.store.getSkillFilePath(folder, "/s/review/SKILL.md"), "/s/review/SKILL.md");
    assert.equal(app.store.getExtensionFilePath(folder, "/e/plan/index.ts"), "/e/plan/index.ts");
    assert.equal(app.store.getExtensionFilePath(folder, "/etc/passwd"), undefined);

    // Once pi names none, none is shown.
    await app.store.submitComposer("hello");
    now = [];
    app.pi(id).reply("hi");
    const shown = () => app.store.state.runtimeByWorkspace[folder];
    await until(() => shown().skills.length + shown().extensions.length === 0, "both pages to be empty");
    await app.store.shutdown();
  });

  test("text and messages go to the thread they were written in", async () => {
    const mac = computer();
    const folder = mac.folder("work");
    const app = await mac.start();
    await app.store.addWorkspace(folder);
    const [a, b] = [await app.make(folder, "A"), await app.make(folder, "B")];
    // The window was still showing A when he pressed the key.
    await app.store.updateComposerDraft("for A", ref(folder, a));
    assert.equal(app.store.state.composerDraft, "");
    await app.store.submitComposer("answer for A", undefined, ref(folder, a));
    assert.deepEqual([app.pi(a).prompts, app.pi(b).prompts, app.onScreen()], [["answer for A"], [], "B"]);
    await app.store.cancelCurrentRun(ref(folder, a));
    assert.equal(app.pi(a).asked.some((command) => command.type === "abort"), true);
    await app.store.shutdown();
  });
});
