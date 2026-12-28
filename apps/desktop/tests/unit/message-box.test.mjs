// What becomes of the message box: every text and picture is in its own thread's box, in the thread, or with pi, never nowhere and never twice.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { listWorkspaceFiles } from "../../electron/app-store-files.ts";
import { computer, sleep, until } from "./store-bed.mjs";

const picture = (id) => ({ id, kind: "image", name: `${id}.png`, mimeType: "image/png", data: "aGk=" });
const ref = (workspaceId, sessionId) => ({ workspaceId, sessionId });

/** Two threads of one folder, B on screen. */
async function twoThreads(options) {
  const mac = computer();
  const folder = mac.folder("work");
  const app = await mac.start(options);
  await app.store.addWorkspace(folder);
  const [a, b] = [await app.make(folder, "A"), await app.make(folder, "B")];
  const boxOf = (id) => [
    app.store.sessionState.composerDraftsBySession.get(`${folder}:${id}`) ?? "",
    (app.store.sessionState.composerAttachmentsBySession.get(`${folder}:${id}`) ?? []).map(({ name }) => name),
  ];
  return { ...app, mac, folder, a, b, A: ref(folder, a), B: ref(folder, b), boxOf };
}

/** The app started again: in A's box wait a text and a picture, saved by the start before, and B is on screen. `file` holds the picture. */
async function savedPicture() {
  const { mac, store, folder, a, A } = await twoThreads();
  await store.addComposerAttachments([picture("one")], A);
  await store.updateComposerDraft("look at my picture", A);
  await store.shutdown();
  const app = await mac.start();
  await until(() => app.store.sessionState.sessionSubscriptions.size > 0, "B to open");
  const shown = () => [app.store.state.composerDraft, app.store.state.composerAttachments.map(({ name }) => name)];
  const images = () => (app.pi(a)?.asked ?? []).filter(({ message }) => message).map((sent) => sent.images?.length ?? 0);
  return { ...app, a, A, shown, images, file: path.join(mac.file("attachments"), `${encodeURIComponent(`${folder}:${a}`)}.json`) };
}

describe("the message box", { concurrency: true }, () => {
  test("a refused message goes back before what he has written since, with its picture, and only its own row leaves", async () => {
    let refuse;
    const app = await twoThreads({ answers: { prompt: () => new Promise((resolve) => (refuse = () => resolve({ error: "No API key found for p1" }))) } });
    await app.store.addComposerAttachments([picture("one")], app.A);
    const sending = app.store.submitComposer("look at this", undefined, app.A);
    await until(() => refuse, "the prompt");
    assert.deepEqual(app.boxOf(app.a), ["", []]);
    assert.deepEqual(app.rows(app.a).filter((text) => text === "look at this").length, 1);
    await app.store.updateComposerDraft("and one more thing", app.A);
    await app.store.addComposerAttachments([picture("two")], app.A);
    refuse();
    await sending;
    await until(() => app.boxOf(app.a)[0] !== "and one more thing", "the refused message");
    assert.deepEqual(app.boxOf(app.a), ["look at this\n\nand one more thing", ["one.png", "two.png"]]);
    assert.equal(app.rows(app.a).includes("look at this"), false);
    assert.deepEqual([app.boxOf(app.b), app.store.state.composerDraft, app.store.state.lastError], [["", []], "", undefined], "B is on screen and has nothing to do with it");
    await app.store.shutdown();
  });

  test("a sent picture is gone from the box, also while that is still being saved", async () => {
    const app = await twoThreads();
    const { attachmentStore } = app.store;
    await app.store.addComposerAttachments([picture("one")], app.A);
    let saved;
    const write = attachmentStore.write.bind(attachmentStore);
    attachmentStore.write = async (...args) => (await new Promise((resolve) => (saved = resolve)), write(...args));
    const sending = app.store.submitComposer("look at this", undefined, app.A);
    await until(() => saved, "the save");
    await app.store.selectSession(app.A);
    await app.store.selectSession(app.B);
    assert.deepEqual(app.boxOf(app.a), ["", []]);
    attachmentStore.write = write;
    saved();
    await sending;
    await app.store.submitComposer("and now", undefined, app.A);
    assert.deepEqual(app.pi(app.a).asked.filter(({ message }) => message).map(({ images }) => images?.length ?? 0), [1, 0]);
    await app.store.shutdown();
  });

  test("a thread is open only when its saved pictures are read, and what he adds meanwhile joins them", async () => {
    const app = await savedPicture();
    const { attachmentStore } = app.store;
    const read = attachmentStore.read.bind(attachmentStore);
    let found;
    attachmentStore.read = async (key) => (await new Promise((resolve) => (found = resolve)), read(key));
    const opening = app.store.selectSession(app.A);
    await until(() => found, "the reading");
    const adding = app.store.addComposerAttachments([picture("two")], app.A);
    await sleep(30);
    assert.deepEqual([app.store.state.openingSessions.length, app.pi(app.a)], [1, undefined]);
    found();
    await Promise.all([opening, adding]);
    assert.deepEqual([app.store.state.openingSessions, app.shown()], [[], ["look at my picture", ["one.png", "two.png"]]]);
    await app.store.submitComposer("look at my picture", undefined, app.A);
    assert.deepEqual(app.images(), [2]);
    await app.store.shutdown();
  });

  test("pictures the disk won't give stay as they are, their thread says so, and nothing goes out without them", async () => {
    const app = await savedPicture();
    const { attachmentStore } = app.store;
    const read = attachmentStore.read.bind(attachmentStore);
    const saved = readFileSync(app.file, "utf8");
    attachmentStore.read = async () => { throw Object.assign(new Error("EBUSY: resource busy or locked, read"), { code: "EBUSY" }); };
    await app.store.selectSession(app.A);
    const send = (attachmentIds) => app.store.submitComposer("look at my picture", { attachmentIds, seen: app.store.sessionState.draftChangeCount }, app.A);
    for (const tryIt of [() => undefined, () => send([]), () => app.store.addComposerAttachments([picture("two")], app.A), () => app.store.removeComposerAttachment("one", app.A)]) {
      await tryIt();
      assert.match(app.store.state.lastError, /saved attachments can't be read/);
      assert.deepEqual([app.shown(), app.store.state.openingSessions, app.images()], [["look at my picture", []], [], []]);
    }
    assert.equal(readFileSync(app.file, "utf8"), saved);
    // The disk gives them again: he sees them before they go.
    attachmentStore.read = read;
    await send([]);
    assert.match(app.store.state.lastError, /Nothing was sent/);
    assert.deepEqual([app.shown(), app.images()], [["look at my picture", ["one.png"]], []]);
    await send(["one"]);
    assert.deepEqual([app.shown(), app.images(), app.store.state.lastError], [["", []], [1], undefined]);
    await app.store.shutdown();
  });

  test("a damaged file of saved pictures is kept aside, and the thread goes on", async () => {
    await Promise.all(['[{"id":"one","kind":"ima', '{"version":2}'].map(async (damaged) => {
      const app = await savedPicture();
      writeFileSync(app.file, damaged);
      await app.store.selectSession(app.A);
      assert.match(app.store.state.lastError, /saved attachments were damaged/);
      const kept = readdirSync(path.dirname(app.file)).filter((name) => name.includes(".damaged-"));
      assert.deepEqual(kept.map((name) => readFileSync(path.join(path.dirname(app.file), name), "utf8")), [damaged]);
      await app.store.submitComposer("look at my picture", undefined, app.A);
      assert.deepEqual(app.images(), [0]);
      await app.store.shutdown();
    }));
  });

  test("a message or a skill sent while pi answers waits its turn, and the answer stays whole", async () => {
    const command = (name, source) => ({ name, source, sourceInfo: { path: `/x/${name}`, source: "user", scope: "user", origin: "top-level" } });
    const app = await twoThreads({ answers: { get_commands: () => ({ commands: [command("skill:notes", "skill"), command("fast", "extension")] }) } });
    await app.store.submitComposer("a long job", undefined, app.A);
    const pi = app.pi(app.a);
    const write = (delta) => pi.emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta } });
    write("one ");
    await app.store.submitComposer("/skill:notes write it down", undefined, app.A);
    write("two ");
    // Typed at the same moment, before the window has seen that the thread works.
    await Promise.all([app.store.submitComposer("and this", undefined, app.A), app.store.submitComposer("and that", undefined, app.A)]);
    assert.deepEqual(pi.prompts, ["a long job"]);
    assert.deepEqual(pi.asked.filter(({ type }) => type === "follow_up").map(({ message }) => message), ["/skill:notes write it down", "and this", "and that"]);
    // pi can't queue the command of an extension: it comes back, and nothing else is touched.
    const rows = app.rows(app.a);
    await app.store.submitComposer("/fast", undefined, app.A);
    assert.deepEqual([app.boxOf(app.a)[0], app.rows(app.a)], ["/fast", rows]);
    write("three");
    await until(() => app.rows(app.a).some((text) => text?.includes("three")), "the whole answer");
    assert.deepEqual(app.rows(app.a).filter((text) => /one|two|three/.test(text ?? "")), ["one two three"]);
    await app.store.shutdown();
  });

  test("nothing goes out while a model is on its way, and a typed /model is checked like a picked one", async () => {
    let done;
    const answers = { set_model: () => new Promise((resolve) => (done = () => resolve({ provider: "p1", id: "m2" }))) };
    const loggedOut = async (workspace) => ({
      workspace, skills: [], extensions: [], settings: { enabledModelPatterns: [], enableSkillCommands: true }, models: [],
      providers: [{ id: "p3", name: "Third", hasAuth: false }],
    });
    const app = await twoThreads({ answers, runtime: { getRuntimeSnapshot: loggedOut, refreshRuntime: loggedOut } });
    const picking = app.store.setSessionModel(app.A, "p1", "m2");
    await until(() => done, "the model change");
    await app.store.submitComposer("with the new model", undefined, app.A);
    assert.deepEqual([app.pi(app.a).prompts, app.boxOf(app.a)[0]], [[], "with the new model"]);
    assert.match(app.store.sessionState.sessionErrorsBySession.get(`${app.folder}:${app.a}`).headline, /Nothing was sent/);
    done();
    await picking;
    await app.store.setSessionModel(app.B, "p3", "m3");
    const picked = app.store.state.lastError;
    assert.match(picked, /p3/i);
    await app.store.submitComposer("/model p3:m3", undefined, app.B);
    assert.deepEqual([app.store.state.lastError, app.store.state.composerDraft], [picked, "/model p3:m3"]);
    assert.deepEqual(app.pi(app.b).asked.filter(({ type }) => type === "set_model"), []);
    await app.store.shutdown();
  });

  test("a refused command comes back before new words, also when pi says no only after it has taken it", async () => {
    let answer;
    const app = await twoThreads({ answers: { compact: () => new Promise((resolve) => (answer = resolve)) } });
    const compact = app.driver.compactSession.bind(app.driver);
    app.driver.compactSession = () => sleep(20).then(() => { throw new Error("Nothing to compact"); });
    const refused = app.store.submitComposer("/compact keep all code", undefined, app.B);
    await app.store.updateComposerDraft("new words", app.B);
    await refused;
    assert.deepEqual([app.store.state.composerDraft, app.store.state.lastError], ["/compact keep all code\n\nnew words", "Nothing to compact"]);

    // One without words of his only goes into an empty box, whether the new words were saved before the refusal or after it.
    await app.store.updateComposerDraft("", app.B);
    let seen = app.store.sessionState.draftChangeCount;
    const bare = app.store.submitComposer("/thinking", { seen }, app.B);
    await app.store.updateComposerDraft("new words", app.B, seen);
    await bare;
    assert.deepEqual([app.store.state.composerDraft, app.store.state.lastError], ["new words", "Choose a reasoning level from the slash menu before sending /thinking."]);
    seen = app.store.sessionState.draftChangeCount;
    await app.store.submitComposer("/model", { seen }, app.B);
    assert.equal(app.store.state.composerDraft, "/model");
    await app.store.updateComposerDraft("new words", app.B, seen);
    assert.equal(app.store.state.composerDraft, "new words");

    app.driver.compactSession = compact;
    const pi = () => app.pi(app.a);
    /** What stands in A's box after a /compact that ends like this. */
    const after = async (end, command = "/compact keep all code") => {
      answer = undefined;
      await app.store.submitComposer(command, undefined, app.A);
      await until(() => answer, "the command at pi");
      await app.store.updateComposerDraft("new words", app.A);
      end();
      await until(() => app.thread(app.a).status !== "running" && !app.store.sessionState.typedCompactions.size, "the end");
      return app.boxOf(app.a)[0];
    };
    const ended = (rest) => {
      pi().emit({ type: "compaction_start", reason: "manual" });
      pi().emit({ type: "compaction_end", reason: "manual", aborted: false, willRetry: false, ...rest });
      answer(rest.result ? {} : { error: "Nothing to compact" });
    };
    const both = "/compact keep all code\n\nnew words";
    assert.equal(await after(() => ended({ errorMessage: "Compaction failed: Nothing to compact" })), both);
    assert.equal(await after(() => ended({ errorMessage: "Compaction failed: Nothing to compact" }), "/compact"), "new words", "no words of his");
    assert.equal(await after(() => answer({ error: "No model selected" })), both, "before it has begun");
    assert.equal(await after(() => ended({ result: { tokensBefore: 800 } })), "new words", "done");
    assert.equal(await after(() => ended({ aborted: true })), "new words", "stopped by him");
    assert.equal(app.store.state.composerDraft, "new words", "B is on screen and keeps its own");
    await app.store.shutdown();
  });

  test("what came back and the window has not seen yet stays, whatever the window sends in the meantime", async () => {
    const app = await twoThreads();
    const [send, sent] = [app.driver.sendUserMessage.bind(app.driver), []];
    app.driver.sendUserMessage = async () => { throw new Error("pi is not there"); };
    await app.store.addComposerAttachments([picture("one")], app.A);
    const seen = 0;
    await app.store.submitComposer("lost", { attachmentIds: ["one"], seen }, app.A);
    // A late edit, and then an Enter: both were written before the refusal was on screen.
    await app.store.updateComposerDraft("later", app.A, seen);
    assert.deepEqual(app.boxOf(app.a), ["lost\n\nlater", ["one.png"]]);
    app.driver.sendUserMessage = (sessionRef, message) => (sent.push([message.text, message.attachments.length]), send(sessionRef, message));
    await app.store.submitComposer("later", { attachmentIds: [], seen }, app.A);
    assert.deepEqual([sent, app.boxOf(app.a)], [[["later", 0]], ["lost", ["one.png"]]]);
    // The window is told whose words they are, however many there are, until it has them.
    const [change] = app.store.state.composerDraftChanges;
    assert.deepEqual(app.store.state.composerDraftChanges, [{ id: change.id, sessionKey: `${app.folder}:${app.a}`, text: "lost" }]);
    await app.store.updateComposerDraft("lost, but shorter", app.A, change.id);
    assert.deepEqual([app.boxOf(app.a)[0], app.store.state.composerDraftChanges], ["lost, but shorter", []]);
    app.driver.sendUserMessage = async () => { throw new Error("pi is not there"); };
    await Promise.all(["1", "2", "3", "4"].map((text) => app.store.submitComposer(text, { attachmentIds: [], seen }, app.B)));
    assert.deepEqual([app.store.state.composerDraftChanges.length, app.boxOf(app.b)[0].split("\n\n").sort()], [4, ["1", "2", "3", "4"]]);
    await app.store.shutdown();
  });

  test("while a thread is made ready for a message, the next ones and a picked model wait behind it", async () => {
    let model = { provider: "p1", id: "m1" };
    const got = [];
    const app = await twoThreads({ answers: {
      get_state: (_command, { sessionId }) => ({ sessionId, model, thinkingLevel: "medium" }),
      set_model: ({ provider, modelId }) => (model = { provider, id: modelId }),
      prompt: (command, pi) => (got.push([command.message, model.id]), pi.usual(command)),
    } });
    await app.store.archiveSession(app.B);
    await app.store.selectSession(app.B);
    let ready;
    const unarchive = app.driver.unarchiveSession.bind(app.driver);
    app.driver.unarchiveSession = async (sessionRef) => (await new Promise((resolve) => (ready ??= resolve)), unarchive(sessionRef));
    const all = [
      app.store.submitComposer("first", undefined, app.B),
      app.store.submitComposer("/tmp/review.ts please check this", undefined, app.B),
      app.store.submitComposer("third", undefined, app.B),
      until(() => ready, "the first one").then(() => app.store.setSessionModel(app.B, "p2", "m2")),
    ];
    await until(() => ready, "the first one");
    await sleep(20);
    assert.deepEqual([got, model.id], [[], "m1"]);
    app.driver.unarchiveSession = unarchive;
    ready();
    await Promise.all(all);
    const queued = app.pi(app.b).asked.filter(({ type }) => type === "follow_up").map(({ message }) => message);
    assert.deepEqual([got, queued], [[["first", "m1"]], ["/tmp/review.ts please check this", "third"]]);
    await app.store.shutdown();
  });

  test("a red line stays when something that began before it ends well", async () => {
    const app = await twoThreads();
    let done;
    app.driver.renameSession = () => new Promise((resolve) => (done = resolve));
    const renaming = app.store.submitComposer("/name New name", undefined, app.B);
    await until(() => done, "the new name");
    app.driver.sendUserMessage = async () => { throw new Error("pi is not there"); };
    await app.store.submitComposer("a question", undefined, app.B);
    done();
    await renaming;
    assert.equal(app.store.state.lastError, "pi is not there");
    // The pick clears the line it finds, not the one that says why nothing went out meanwhile.
    app.driver.setSessionModel = () => new Promise((resolve) => (done = () => resolve({ provider: "p2", modelId: "m2", thinkingLevel: "high" })));
    done = undefined;
    const picking = app.store.setSessionModel(app.B, "p2", "m2");
    await until(() => done, "the model");
    assert.equal(app.store.sessionState.sessionErrorsBySession.size, 0);
    await app.store.submitComposer("too early", undefined, app.B);
    done();
    await picking;
    assert.match(app.store.state.lastError, /Nothing was sent/);
    await app.store.shutdown();
  });

  test("Continue with another model sends the refused message once, and leaves the rest in the box", async () => {
    let model = { provider: "p1", id: "m1" };
    const answers = {
      prompt: () => ({ error: "No API key found for p1" }),
      get_state: (_command, { sessionId }) => ({ sessionId, model, thinkingLevel: "medium" }),
      set_model: ({ provider, modelId }) => (model = { provider, id: modelId }),
    };
    const app = await twoThreads({ answers });
    await app.store.addComposerAttachments([picture("one")], app.B);
    await app.store.submitComposer("look at this", undefined, app.B);
    await until(() => app.store.state.composerDraft === "look at this", "the refused message");
    const seen = app.store.state.composerDraftChanges.at(-1).id;
    await app.store.updateComposerDraft("look at this\n\n  and another thought", app.B, seen);
    delete answers.prompt;
    await app.store.continueWithModel(app.B, "p2", "m2");
    assert.deepEqual(app.pi(app.b).prompts, ["look at this"]);
    assert.deepEqual(app.boxOf(app.b), ["  and another thought", []]);
    // Typed before the window saw that the message has left the box.
    await app.store.updateComposerDraft("look at this\n\n  and another thought, longer", app.B, seen);
    assert.equal(app.boxOf(app.b)[0], "  and another thought, longer");
    assert.equal(app.rows(app.b).filter((text) => text === "look at this").length, 1);
    await app.store.shutdown();
  });
});

test("the files offered after @: as they are named and as they are now", async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "alamelu-files-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const git = (...args) => execFileSync("git", ["-C", folder, ...args]);
  git("init", "-q");
  mkdirSync(path.join(folder, "docs"));
  for (const name of ["café.txt", "gone.txt", "docs/two words.md"]) writeFileSync(path.join(folder, name), "x");
  git("add", ".");
  assert.deepEqual(await listWorkspaceFiles(folder), ["café.txt", "docs/two words.md", "gone.txt"]);
  rmSync(path.join(folder, "gone.txt"));
  writeFileSync(path.join(folder, "new.txt"), "x");
  assert.deepEqual(await listWorkspaceFiles(folder), ["café.txt", "docs/two words.md", "new.txt"]);
});
