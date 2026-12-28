// How a thread's messages are loaded, saved and searched: the app's own store with a made-up pi (store-bed.mjs) and a disk that is slow or fails.
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { afterEach, test } from "node:test";
import { computer, sleep, until } from "./store-bed.mjs";

const ref = (workspaceId, sessionId) => ({ workspaceId, sessionId });
const original = { ...fs.promises };
/** Puts `replacement` in the place of one call to the disk, until the test ends. */
const disk = (name, replacement) => {
  fs.promises[name] = replacement;
  syncBuiltinESMExports();
};
afterEach(() => {
  Object.assign(fs.promises, original);
  syncBuiltinESMExports();
});
const held = () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  return { gate, release };
};

/** The thread's messages as pi keeps them itself. */
function pisFile(mac, id, question, answer) {
  const message = (role, text) => JSON.stringify({ type: "message", id: role, message: { role, content: [{ type: "text", text }], ...(role === "assistant" ? { provider: "p1", model: "m1" } : {}) } });
  fs.writeFileSync(path.join(mac.file("sessions"), `2026_${id}.jsonl`), [message("user", question), message("assistant", answer)].join("\n"));
}

/** One thread with one answer, saved and closed. */
async function savedThread() {
  const mac = computer();
  const folder = mac.folder("work");
  const app = await mac.start();
  await app.store.addWorkspace(folder);
  const id = await app.make(folder, "One");
  await app.ask(id, "old question", "old answer");
  await app.store.shutdown();
  const file = path.join(mac.file("transcripts"), `${encodeURIComponent(`${folder}:${id}`)}.json`);
  return { mac, folder, id, file, texts: () => mac.savedRows(id).map((row) => row.text).filter(Boolean) };
}

test("a slow reading of the saved messages never takes away newer ones", async () => {
  const { mac, id, file, texts } = await savedThread();
  const app = await mac.start({ initialize: false });
  const late = held();
  let readings = 0;
  disk("readFile", async (name, ...rest) => {
    const text = await original.readFile(name, ...rest);
    if (name === file && ++readings > 1) await late.gate;
    return text;
  });
  const shown = [app.store.initialize(), app.store.getSelectedTranscript()];
  await until(() => app.store.sessionState.sessionSubscriptions.size > 0, "the thread to open");
  await app.ask(id, "new question", "new answer");
  late.release();
  await Promise.all(shown);
  await sleep(20);
  await app.store.shutdown();
  assert.deepEqual(texts(), ["old question", "old answer", "new question", "new answer"]);
});

test("quitting waits for the last save, whichever began first, and a save that fails leaves the file as it was", async () => {
  const { mac, id, texts } = await savedThread();
  const app = await mac.start();
  await until(() => app.store.sessionState.sessionSubscriptions.size > 0, "the thread to open");
  const slow = held();
  let began;
  disk("writeFile", async (name, data, ...rest) => {
    if (String(name).includes("transcripts") && String(data).includes("answer one") && !began) {
      began = true;
      await slow.gate;
    }
    return original.writeFile(name, data, ...rest);
  });
  await app.ask(id, "question one", "answer one");
  await until(() => began, "the first save");
  await app.ask(id, "question two", "answer two");
  let isOver = false;
  const quit = app.store.shutdown().then(() => (isOver = true));
  await sleep(100);
  assert.equal(isOver, false);
  slow.release();
  await quit;
  assert.deepEqual(texts(), ["old question", "old answer", "question one", "answer one", "question two", "answer two"]);
  await sleep(300);
  assert.equal(texts().at(-1), "answer two");

  const again = await mac.start();
  await until(() => again.store.sessionState.sessionSubscriptions.size > 0, "the thread to open again");
  disk("writeFile", async (name, data, ...rest) => {
    if (!String(name).includes("transcripts")) return original.writeFile(name, data, ...rest);
    await original.writeFile(name, String(data).slice(0, 40), ...rest);
    throw new Error("disk is full");
  });
  await again.ask(id, "question three", "answer three");
  await assert.rejects(() => again.store.shutdown(), /disk is full/);
  assert.equal(texts().at(-1), "answer two");
  assert.deepEqual(fs.readdirSync(mac.file("transcripts")).filter((name) => name.endsWith(".tmp")), []);
});

test("saved messages the disk won't give stay as they are, their thread says so, and his next click tries again", async () => {
  const { mac, folder, id, file, texts } = await savedThread();
  const whole = fs.readFileSync(file, "utf8");
  disk("readFile", async (name, ...rest) => {
    if (name === file) throw Object.assign(new Error("EIO: i/o error, read"), { code: "EIO" });
    return original.readFile(name, ...rest);
  });
  const app = await mac.start();
  await until(() => app.store.state.lastError, "the red line");
  assert.match(app.store.state.lastError, /saved messages can't be read/);
  const state = await app.store.submitComposer("my next question");
  assert.equal(state.composerDraft, "my next question", "nothing is sent, and his text stays");
  await app.store.updateComposerDraft("");
  await app.store.flushPersistence();
  assert.equal(fs.readFileSync(file, "utf8"), whole);

  disk("readFile", original.readFile);
  assert.equal((await app.store.selectSession(ref(folder, id))).lastError, undefined);
  assert.deepEqual(app.rows(id).slice(0, 2), ["old question", "old answer"]);
  await app.store.shutdown();
  assert.deepEqual(texts(), ["old question", "old answer"]);
});

test("damaged saved messages are read again from pi's own file, the damaged file is kept, and the thread goes on", async () => {
  const cases = [
    ["its end is missing", (whole) => whole.slice(0, -4), /damaged.*pi's own file/],
    ["another format", () => '{"version":3,"rows":[]}', /damaged.*pi's own file/],
    ["pi has nothing either", (whole) => whole.slice(0, -4), /damaged.*pi has none/, false],
    ["nothing is in it", () => "", undefined],
  ];
  await Promise.all(cases.map(async ([how, damage, line, inPi = true]) => {
    const { mac, id, file, texts } = await savedThread();
    const content = damage(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, content);
    if (inPi) pisFile(mac, id, "old question", "old answer");
    const kept = () => fs.readdirSync(path.dirname(file)).filter((name) => name.includes(".damaged-"));
    const old = inPi ? ["old question", "old answer"] : [];

    let app = await mac.start();
    await until(() => app.store.sessionState.sessionSubscriptions.size > 0, "the thread to open");
    assert.deepEqual(app.rows(id), old, how);
    if (line) assert.match(app.store.state.lastError ?? "", line, how);
    else assert.equal(app.store.state.lastError, undefined, how);
    assert.match(app.thread(id).preview, /old answer/, how);
    assert.deepEqual(kept().map((name) => fs.readFileSync(path.join(path.dirname(file), name), "utf8")), line ? [content] : [], how);

    await app.ask(id, "new question", "new answer");
    assert.equal(app.store.state.lastError, undefined, "his next message settles the line");
    await app.store.shutdown();
    assert.deepEqual(texts(), [...old, "new question", "new answer"], how);

    app = await mac.start();
    await until(() => app.store.sessionState.sessionSubscriptions.size > 0, "the thread to open again");
    assert.equal(app.store.state.lastError, undefined);
    assert.equal(kept().length, line ? 1 : 0);
    await app.store.shutdown();
  }));
});

test("the search finds the answer pi was writing in another thread when he quit", async () => {
  const { mac, folder, id } = await savedThread();
  let app = await mac.start();
  await until(() => app.store.sessionState.sessionSubscriptions.size > 0, "the thread to open");
  await app.store.submitComposer("new question");
  app.pi(id).emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "with marigold" } });
  await app.make(folder, "Another");
  await app.store.shutdown();
  app = await mac.start();
  assert.match(app.thread(id).preview, /marigold/);
  await app.store.shutdown();
});

test("the search finds the last answers after a restart too, also of an earlier version's threads, without starting pi", async () => {
  const mac = computer();
  const folder = mac.folder("work");
  let app = await mac.start();
  await app.store.addWorkspace(folder);
  const ids = [];
  for (const [title, answer] of [["Long", `one ${"-".repeat(1500)} marigold`], ["Earlier", "with saffron"], ["Only pi has it", "with cardamom"], ["Damaged", "with fennel"], ["On screen", "with pepper"]]) {
    ids.push(await app.make(folder, title));
    await app.ask(ids.at(-1), "question", answer);
  }
  const [long, earlier, piOnly, damaged] = ids;
  await app.store.shutdown();

  // As the version before leaves it: no last answers in the list, at most an old line; and of two threads only pi has the messages.
  const list = mac.catalog();
  for (const session of list.sessions) {
    if (session.sessionRef.sessionId === long) continue;
    delete session.lastAnswer;
    session.previewSnippet = "an old line";
  }
  fs.writeFileSync(mac.file("catalogs.json"), JSON.stringify(list));
  const saved = (id) => path.join(mac.file("transcripts"), `${encodeURIComponent(`${folder}:${id}`)}.json`);
  fs.renameSync(saved(piOnly), mac.file("moved.json"));
  pisFile(mac, piOnly, "question", "with cardamom");
  fs.writeFileSync(saved(damaged), '{"version":2,"transcr');
  pisFile(mac, damaged, "question", "with fennel");

  for (const words of ["read from the disk", "saved since then"]) {
    app = await mac.start();
    assert.match(app.thread(long).preview, /marigold$/);
    if (words === "saved since then") assert.match(app.thread(earlier).preview, /saffron/);
    await until(() => /saffron/.test(app.thread(earlier).preview) && /cardamom/.test(app.thread(piOnly).preview) && /fennel/.test(app.thread(damaged).preview), words);
    assert.ok(app.pis.length <= 1, "at most the thread on screen has a pi");
    await app.store.shutdown();
  }
});
