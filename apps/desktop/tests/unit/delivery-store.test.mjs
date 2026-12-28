// His messages and pi's questions on their way between the box and pi: the app's own store and driver with a made-up pi (store-bed.mjs).
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { computer, sleep, until } from "./store-bed.mjs";

const ref = (workspaceId, sessionId) => ({ workspaceId, sessionId });
const picture = { id: "p1", kind: "image", name: "p.png", mimeType: "image/png", data: "AAAA" };
const failedReply = { type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "503 busy" } };

/** One folder with two threads that both had a reply; the last one is on screen. `starting()` holds back every new pi until it is called again. */
async function twoThreads(mac = computer(), answers = {}) {
  let gate;
  let open;
  const folder = mac.folder("work");
  const app = await mac.start({
    answers: { ...answers, get_state: async (command, pi) => (await gate, answers.get_state?.(command, pi) ?? pi.usual(command)) },
  });
  await app.store.addWorkspace(folder);
  const [other, id] = [await app.make(folder, "Other"), await app.make(folder, "This")];
  for (const each of [other, id]) {
    await app.store.selectSession(ref(folder, each));
    await app.ask(each, "one", "answer one");
  }
  return {
    ...app, folder, other, id,
    holdStart: () => {
      gate = new Promise((resolve) => (open = resolve));
      return () => (gate = undefined, open());
    },
    got: (session = id) => app.pis.filter((pi) => pi.sessionId === session).flatMap((pi) => pi.asked)
      .filter(({ type }) => ["prompt", "steer", "follow_up"].includes(type)).map(({ message }) => message),
    box: () => [app.store.state.composerDraft, app.store.state.composerAttachments.map(({ name }) => name)],
    questions: (session = id) => app.store.state.sessionExtensionUiBySession[`${folder}:${session}`]?.pendingDialogs.map(({ requestId }) => requestId) ?? [],
  };
}

describe("between the box and pi", { concurrency: true }, () => {
  test("two messages sent while pi starts go out once and in order", async () => {
    const { store, id, thread, rows, got, holdStart, pi, box } = await twoThreads();
    const started = holdStart();
    const sends = [store.submitComposer("two")];
    await sleep(20);
    assert.equal(thread(id).status, "running");
    sends.push(store.submitComposer("three"));
    await sleep(20);
    assert.deepEqual(got(), ["one"]);
    assert.deepEqual(rows(id).slice(-3), ["two", "Working…", "three"]);
    started();
    await Promise.all(sends);
    pi(id).emit({ type: "queue_update", steering: [], followUp: ["three"] });
    pi(id).emit({ type: "queue_update", steering: [], followUp: [] });
    pi(id).reply("both done");
    await until(() => thread(id).status === "idle", "the end");
    await sleep(20);
    assert.deepEqual(got(), ["one", "two", "three"]);
    assert.deepEqual(rows(id).filter((row) => ["two", "three"].includes(row)), ["two", "three"]);
    assert.deepEqual([box(), store.state.lastError], [["", []], undefined]);
    await store.shutdown();
  });

  test("Stop while pi starts puts both messages and the picture into that thread's box, and pi gets nothing", async () => {
    const { store, folder, other, id, thread, rows, got, holdStart, box } = await twoThreads();
    const started = holdStart();
    await store.addComposerAttachments([picture]);
    const sends = [store.submitComposer("two")];
    await sleep(20);
    sends.push(store.submitComposer("three"));
    await sleep(20);
    await store.updateComposerDraft("typed since");
    await store.selectSession(ref(folder, other));
    await store.updateComposerDraft("of the other");
    await store.cancelCurrentRun(ref(folder, id));
    started();
    await Promise.all(sends);
    assert.deepEqual(box(), ["of the other", []]);
    await store.selectSession(ref(folder, id));
    assert.deepEqual(box(), ["two\n\nthree\n\ntyped since", ["p.png"]]);
    assert.equal(thread(id).status, "idle");
    assert.deepEqual(rows(id).filter((row) => ["two", "three"].includes(row) || /stopped|working/i.test(row)), []);
    assert.deepEqual(got(), ["one"]);
    await store.shutdown();
  });

  for (const [how, end] of [
    ["Stop", ({ store }) => store.cancelCurrentRun()],
    ["a failed reply", ({ pi, id }) => [failedReply, { type: "agent_settled" }].forEach((event) => pi(id).emit(event))],
    ["the end of its pi", ({ pi, id }) => pi(id).emit({ type: "rpc_transport_closed", reason: "stdout_end" })],
    ["quitting", ({ store }) => store.shutdown()],
  ]) {
    test(`${how} brings back what pi has not taken, once, also after a restart`, async () => {
      const mac = computer();
      const app = await twoThreads(mac);
      const { store, id, pi } = app;
      await store.submitComposer("a job");
      await store.submitComposer("taken", { deliverAs: "steer" });
      await store.addComposerAttachments([picture]);
      await store.submitComposer("waiting", { deliverAs: "followUp" });
      for (const steering of [["taken"], []]) pi(id).emit({ type: "queue_update", steering, followUp: ["waiting"] });
      await end(app);
      if (how !== "quitting") {
        await until(() => app.box()[0], "the text in the box");
        assert.deepEqual(app.box(), ["waiting", ["p.png"]]);
        await until(() => app.thread(id).status !== "running", "the end of the run");
        await store.shutdown();
      }
      const later = await mac.start();
      await until(() => later.store.state.composerAttachments.length > 0, "the picture after the restart");
      assert.deepEqual([later.store.state.composerDraft, later.store.state.composerAttachments.map(({ name }) => name)], ["waiting", ["p.png"]]);
      const saved = mac.savedRows(id).map((row) => row.text);
      assert.deepEqual([saved.includes("taken"), saved.includes("waiting")], [true, false]);
      await later.store.shutdown();
    });
  }

  test("a question goes with its time or its pi, only that one, and the next is shown before any model runs", async () => {
    const { store, folder, other, id, pi, thread, questions } = await twoThreads(undefined, {
      prompt: (command, client) => (command.message.startsWith("/") ? { disposition: "handled" } : client.usual(command)),
    });
    const ask = (session, requestId, more) => pi(session).emit({ type: "extension_ui_request", id: requestId, method: "confirm", title: requestId, message: "?", ...more });
    for (const session of [other, id]) await store.submitComposer("a job", undefined, ref(folder, session));
    ask(other, "stays");
    ask(id, "timed", { timeout: 60 });
    ask(id, "of the run");
    await until(() => questions().length === 2, "both questions");
    await until(() => questions().length === 1, "the end of the time");
    assert.deepEqual(questions(), ["of the run"]);
    pi(id).emit({ type: "rpc_transport_closed", reason: "stdout_end" });
    await until(() => questions().length === 0, "the question to go with its pi");
    await until(() => thread(id).status !== "running", "the end of the run");
    await store.submitComposer("/ask", undefined, ref(folder, id));
    ask(id, "new");
    await until(() => questions().length === 1, "the new question");
    assert.deepEqual([questions(), questions(other)], [["new"], ["stays"]]);
    await store.shutdown();
  });

  test("Refresh starts a new pi each time; a thread that asks keeps its pi, is named, and takes the change up with its next message", async () => {
    let commands = ["old"];
    const { store, folder, other, id, pi, pis, thread, questions } = await twoThreads(undefined, {
      // As pi does: what it read when it started.
      get_commands: (_command, client) => ({ commands: (client.commands ??= commands).map((name) => ({ name, source: "prompt" })) }),
    });
    const named = (session) => store.state.sessionCommandsBySession[`${folder}:${session}`].map(({ name }) => name);
    const count = (session) => pis.filter((client) => client.sessionId === session).length;
    await store.submitComposer("a job");
    pi(id).emit({ type: "extension_ui_request", id: "q", method: "confirm", title: "q", message: "?" });
    await until(() => questions().length === 1, "the question");
    const before = [count(other), count(id)];
    for (const name of ["new", "newer"]) {
      commands = [name];
      const state = await store.refreshRuntime(folder);
      assert.deepEqual(named(other), [name]);
      assert.match(state.lastError, /"This"/);
      assert.doesNotMatch(state.lastError, /"Other"/);
    }
    assert.deepEqual([count(other), count(id)], [before[0] + 2, before[1]]);
    assert.deepEqual(questions(), ["q"]);
    await store.respondToHostUiRequest(ref(folder, id), { requestId: "q", confirmed: true });
    pi(id).reply("done");
    await until(() => thread(id).status === "idle", "the end");
    await store.submitComposer("next");
    await until(() => named(id)[0] === "newer", "the new commands");
    await store.shutdown();
  });
});
