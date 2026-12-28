import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test, { mock } from "node:test";
import { createPiRpcDriver, RpcClient } from "../dist/index.js";

const tick = () => new Promise((resolve) => setImmediate(resolve));
const settle = async () => {
  for (let i = 0; i < 5; i += 1) await tick();
};
const ok = (id, command, data) => ({ type: "response", id, command, success: true, ...(data ? { data } : {}) });

/** One pi. `answer` may hold a command back or say no; everything else is accepted at once. */
class Child {
  commands = [];
  listeners = new Set();
  closed = false;
  constructor(answer) {
    this.answer = answer;
  }
  onEvent(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  close() {
    this.closed = true;
  }
  emit(...events) {
    for (const event of events) for (const listener of [...this.listeners]) listener(event);
  }
  async sendCommand(command, id) {
    this.commands.push(command);
    const own = await this.answer?.(command, this, id);
    if (own) return own;
    return ok(id, command.type, command.type === "get_state" ? { sessionId: "s1", sessionName: "One" } : undefined);
  }
  /** What he typed that reached this pi, in order. */
  get got() {
    return this.commands.filter((entry) => ["prompt", "steer", "follow_up"].includes(entry.type)).map((entry) => `${entry.type} ${entry.message}`);
  }
}

async function open(answer, firstClient) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-delivery-"));
  const dirs = { agentDir: path.join(root, "agent"), sessionDir: path.join(root, "sessions"), userDataDir: path.join(root, "user-data"), labWorkspace: path.join(root, "workspace") };
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
  const pis = [];
  const events = [];
  const driver = createPiRpcDriver({
    piBin: "pi",
    ...dirs,
    allowRealPiState: true,
    allowProductionUserData: true,
    allowRealWorkspace: true,
    rpcClientFactory: () => {
      if (firstClient && !pis.length) return pis.push(new Child()) && firstClient();
      const child = new Child((...args) => answer?.(...args, pis));
      pis.push(child);
      return child;
    },
  });
  const { ref } = await driver.createSession({ workspaceId: "ws", path: dirs.labWorkspace });
  driver.subscribe(ref, (event) => events.push(event));
  return {
    driver,
    ref,
    pis,
    events,
    dirs,
    send: (text, more = {}) => driver.sendUserMessage(ref, { id: text, text, ...more }),
    status: () => events.filter((event) => event.snapshot).at(-1)?.snapshot.status,
    types: () => events.map((event) => event.type),
    of: (type) => events.filter((event) => event.type === type),
    returned: () => events.filter((event) => event.type === "messagesReturned").flatMap((event) => event.messages.map((message) => message.text)),
  };
}

const answerOf = (text, stopReason = "stop") => [
  { type: "message_update", assistantMessageEvent: { type: "text_delta", delta: text } },
  { type: "message_end", message: { role: "assistant", stopReason, ...(stopReason === "error" ? { errorMessage: `${text} failed` } : {}) } },
];
const reply = (text) => [{ type: "agent_start" }, ...answerOf(text), { type: "agent_settled" }];

/** A thread with one finished reply: its next message starts a new pi, which waits for `ready()`. */
async function usedThread(answer) {
  let hold = false;
  let ready = () => undefined;
  const thread = await open(async (command, child, id, pis) => {
    if (hold && command.type === "get_state" && child !== pis[0]) await new Promise((resolve) => (ready = resolve));
    return answer?.(command, child, id, pis);
  });
  await thread.send("one");
  thread.pis[0].emit(...reply("answer one"));
  thread.events.length = 0;
  hold = true;
  return {
    ...thread,
    ready: async () => {
      hold = false;
      ready();
      await settle();
    },
  };
}

const question = (id, more = {}) => ({ type: "extension_ui_request", id, method: "input", title: "Which branch?", ...more });
const picture = { kind: "image", mimeType: "image/png", data: "AAAA", name: "p.png" };

test("a thread is busy from the send on, and what comes while pi starts goes out after it, once and in order", async () => {
  const { send, ready, pis, status, events } = await usedThread();
  const first = send("two");
  assert.equal(status(), "running");
  const reserved = events.at(-1);
  assert.equal(reserved.snapshot.runningRunId, undefined);
  assert.ok(reserved.runId, "the event names the run to come");
  await send("three", { deliverAs: "followUp" });
  await send("four", { deliverAs: "steer", attachments: [picture] });
  await assert.rejects(() => send("not a follow-up"), /already running/);
  assert.deepEqual(events.at(-1).snapshot.queuedMessages.map((message) => message.text), ["three", "four"]);
  await ready();
  await first;
  assert.equal(pis.length, 2);
  assert.deepEqual(pis[1].got, ["prompt two", "follow_up three", "steer four"]);
  assert.equal(pis[1].commands.at(-1).images.length, 1);
  assert.equal(events.at(-1).snapshot.runningRunId, reserved.runId);
});

test("Stop while pi starts: nothing is written, both messages come back, and the next one goes as usual", async () => {
  const { driver, ref, send, ready, pis, status, types, returned } = await usedThread();
  const first = send("two");
  await send("three", { deliverAs: "followUp", attachments: [picture] });
  await tick();
  await driver.cancelCurrentRun(ref);
  assert.equal(status(), "idle");
  assert.deepEqual(returned(), ["two", "three"]);
  assert.equal(types().includes("runCancelled"), false, "nothing ran yet");
  await ready();
  await first;
  assert.deepEqual(pis.flatMap((pi) => pi.got), ["prompt one"]);
  await send("four");
  assert.deepEqual(pis.at(-1).got, ["prompt four"]);
});

test("a model picked before the send is still set, one picked after it waits its turn and is refused", async () => {
  const { driver, ref, send, ready, pis } = await usedThread();
  const before = driver.setSessionModel(ref, { provider: "p", modelId: "before" });
  const message = send("two");
  const after = driver.setSessionModel(ref, { provider: "p", modelId: "after" }).then(() => "set", (error) => error.message);
  await ready();
  await before;
  await message;
  assert.match(await after, /is running/);
  assert.deepEqual(pis[1].commands.filter((command) => ["set_model", "prompt"].includes(command.type)).map((command) => command.modelId ?? command.message), ["before", "two"]);
});

test("if pi can't be started the send says so, the messages behind it come back, and the thread is free", async () => {
  let broken = true;
  const { send, ready, pis, status, returned, of } = await usedThread((command, child, id, all) => {
    if (broken && child !== all[0]) throw new Error("no pi");
    return undefined;
  });
  const first = send("two").then(() => "sent", (error) => error.message);
  await send("three", { deliverAs: "followUp" });
  await ready();
  assert.equal(await first, "no pi");
  assert.deepEqual(returned(), ["three"]);
  assert.equal(status(), "idle");
  assert.equal(of("runCompleted").length + of("runFailed").length + of("runCancelled").length, 0);
  broken = false;
  await send("two");
  assert.deepEqual(pis.at(-1).got, ["prompt two"]);
});

for (const [how, end, terminal] of [
  ["Stop", ({ driver, ref }) => driver.cancelCurrentRun(ref), "runCancelled"],
  ["a crash", ({ pis }) => pis[0].emit({ type: "rpc_transport_closed", reason: "stdout_end" }), "runFailed"],
  ["a failed reply", ({ pis }) => pis[0].emit(...answerOf("x", "error"), { type: "agent_settled" }), "runFailed"],
]) {
  test(`${how} gives back only what pi hasn't taken, with its picture, before the run ends`, async () => {
    const thread = await open();
    await thread.send("one");
    thread.pis[0].emit({ type: "agent_start" });
    await thread.send("taken", { deliverAs: "steer" });
    await thread.send("waiting", { deliverAs: "followUp", attachments: [picture] });
    thread.pis[0].emit({ type: "queue_update", steering: ["taken"], followUp: ["waiting"] }, { type: "queue_update", steering: [], followUp: ["waiting"] });
    await end(thread);
    assert.deepEqual(thread.returned(), ["waiting"]);
    assert.deepEqual(thread.of("messagesReturned")[0].messages[0].attachments, [picture]);
    assert.equal(thread.of("messagesReturned")[0].messages[0].id, "waiting");
    assert.ok(thread.types().indexOf("messagesReturned") < thread.types().indexOf(terminal));
    assert.equal(thread.events.at(-1).type, terminal);
    await thread.send("next");
    assert.deepEqual(thread.pis.at(-1).got, ["prompt next"]);
  });
}

test("a message typed while Stop takes effect comes back too, once, even if pi answers its hand-over late", async () => {
  let stopped;
  let taken;
  const { driver, ref, send, pis, returned, types } = await open(async (command) => {
    if (command.type === "abort") await new Promise((resolve) => (stopped = resolve));
    if (command.type === "follow_up") await new Promise((resolve) => (taken = resolve));
    return command.type === "follow_up" ? { type: "response", command: "follow_up", success: false, error: "too late" } : undefined;
  });
  await send("one");
  pis[0].emit({ type: "agent_start" });
  await send("before", { deliverAs: "followUp" });
  const stop = driver.cancelCurrentRun(ref);
  await send("after", { deliverAs: "followUp" });
  await tick();
  stopped();
  await stop;
  taken();
  await settle();
  assert.deepEqual(returned(), ["before", "after"]);
  assert.deepEqual(pis[0].got, ["prompt one", "follow_up before"]);
  assert.equal(types().at(-1), "runCancelled");
});

for (const [how, ending] of [["Stop during /compact", { aborted: true }], ["a failed /compact", { aborted: false, errorMessage: "no model" }]]) {
  test(`${how} gives the waiting messages back instead of sending them`, async () => {
    let done;
    const { driver, ref, send, pis, returned, status, of } = await open(async (command, child) => {
      if (command.type === "compact") {
        child.emit({ type: "compaction_start", reason: "manual" });
        await new Promise((resolve) => (done = resolve));
        child.emit({ type: "compaction_end", reason: "manual", ...ending });
        return { type: "response", command: "compact", success: false, error: "no" };
      }
      if (command.type === "abort") done();
      return undefined;
    });
    await driver.compactSession(ref);
    await send("later", { deliverAs: "followUp", attachments: [picture] });
    if (ending.aborted) await driver.cancelCurrentRun(ref);
    else done();
    await settle();
    assert.deepEqual(returned(), ["later"]);
    assert.deepEqual(of("messagesReturned")[0].messages[0].attachments, [picture]);
    assert.equal(status(), "idle");
    assert.deepEqual(pis.flatMap((pi) => pi.got), []);
  });
}

test("Stop gives back a message pi refuses, whichever comes first, and never touches the run after it", async () => {
  for (const order of ["refusal, abort", "abort, refusal", "refusal, new message, abort"]) {
    let refuse;
    let stopped;
    const { driver, ref, send, returned, of, types, status } = await open(async (command, child, id) => {
      if (command.message === "one") {
        await new Promise((resolve) => (refuse = resolve));
        return { type: "response", id, command: "prompt", success: false, error: "No API key" };
      }
      if (command.type === "abort") await new Promise((resolve) => (stopped = resolve));
      return undefined;
    });
    await send("one", { attachments: [picture] });
    const stop = driver.cancelCurrentRun(ref);
    await settle();
    const steps = { refusal: () => refuse(), abort: () => stopped(), "new message": () => send("two") };
    for (const step of order.split(", ")) {
      await steps[step]();
      await settle();
    }
    await stop;
    assert.deepEqual(returned(), ["one"], order);
    assert.deepEqual(of("messagesReturned")[0].messages.map(({ id, attachments }) => [id, attachments]), [["one", [picture]]]);
    assert.equal(of("runCancelled").length, 1, order);
    assert.equal(of("runFailed").length, 0);
    if (order.startsWith("refusal")) assert.ok(types().indexOf("messagesReturned") < types().indexOf("runCancelled"));
    assert.equal(status(), order.includes("new message") ? "running" : "idle", order);
  }
});

test("a follow-up pi refuses comes back one way only, with a line in the thread", async () => {
  const { send, pis, returned, of, status } = await open((command, child, id) => (command.type === "follow_up" ? { type: "response", id, command: "follow_up", success: false, error: "no room" } : undefined));
  await send("one");
  pis[0].emit({ type: "agent_start" });
  await send("two", { deliverAs: "followUp" });
  await settle();
  assert.deepEqual(returned(), ["two"]);
  assert.match(of("hostUiRequest")[0].request.message, /no room/);
  assert.equal(status(), "running");
});

test("a follow-up pi only parked goes out as the next message, one that it took doesn't", async () => {
  const { send, pis, of, events } = await open();
  await send("one");
  pis[0].emit({ type: "agent_start" });
  await send("taken", { deliverAs: "followUp" });
  await send("parked", { deliverAs: "followUp", attachments: [picture] });
  pis[0].emit({ type: "queue_update", steering: [], followUp: ["taken", "parked"] }, { type: "queue_update", steering: [], followUp: ["parked"] }, ...answerOf("a"), { type: "agent_settled" });
  await settle();
  assert.equal(pis.length, 2);
  assert.deepEqual(pis[1].got, ["prompt parked"]);
  assert.equal(pis[1].commands.at(-1).images.length, 1);
  assert.deepEqual(of("queuedMessageStarted").map((event) => event.message.text), ["taken", "parked"]);
  pis[1].emit(...reply("b"));
  await settle();
  assert.equal(events.at(-1).snapshot.queuedMessages, undefined);
  assert.equal(of("runCompleted").length, 2);
  assert.equal(pis.flatMap((pi) => pi.got).filter((entry) => entry.endsWith("parked")).length, 2, "once parked, once as a prompt");
});

test("pi's answer to a hand-over decides what becomes of it, also when the run's end comes in the same read", async () => {
  for (const mode of ["followUp", "steer"]) {
    for (const [disposition, back, again] of [["refused", ["two"], []], ["handled", [], []], ["queued", [], ["prompt two"]]]) {
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      const tell = (...events) => stdout.write(events.map((event) => `${JSON.stringify(event)}\n`).join(""));
      let handOver;
      stdin.on("data", (line) => {
        const command = JSON.parse(line);
        if (command.message === "two") handOver = command;
        else tell(ok(command.id, command.type, command.type === "get_state" ? { sessionId: "s1" } : undefined));
      });
      const thread = await open(undefined, () => new RpcClient({ stdin, stdout, kill: () => stdout.end() }));
      await thread.send("one");
      tell({ type: "agent_start" });
      await thread.send("two", { deliverAs: mode });
      await settle();
      const answer = disposition === "refused" ? { type: "response", id: handOver.id, command: handOver.type, success: false, error: "no" } : ok(handOver.id, handOver.type, { disposition });
      tell(answer, ...answerOf("done"), { type: "agent_settled" });
      await settle();
      assert.deepEqual([thread.returned(), thread.pis.flatMap((pi) => pi.got)], [back, again], `${mode} ${disposition}`);
      assert.equal(thread.of("queuedMessageStarted").length, disposition === "queued" ? 1 : 0);
      assert.equal(thread.events.filter((event) => event.snapshot).at(-1).snapshot.queuedMessages, undefined);
      await thread.driver.closeSession(thread.ref);
    }
  }
});

test("follow-ups get into pi's queue in his order, and the one it took is the one that counts", async () => {
  let slow;
  const { driver, ref, send, pis, returned, of } = await open(async (command, child, id) => {
    if (command.type !== "follow_up") return undefined;
    if (command.message === "first") await new Promise((resolve) => (slow = resolve));
    child.waiting = [...(child.waiting ?? []), command.message];
    child.emit({ type: "queue_update", steering: [], followUp: child.waiting });
    return ok(id, "follow_up", { disposition: "queued" });
  });
  await send("one");
  pis[0].emit({ type: "agent_start" });
  await send("first", { deliverAs: "followUp" });
  await send("second", { deliverAs: "followUp", attachments: [picture] });
  await settle();
  assert.deepEqual(pis[0].got, ["prompt one", "follow_up first"]);
  slow();
  await settle();
  assert.deepEqual(pis[0].waiting, ["first", "second"]);
  pis[0].emit({ type: "queue_update", steering: [], followUp: ["second"] });
  await driver.cancelCurrentRun(ref);
  assert.deepEqual(of("queuedMessageStarted").map((event) => event.message.text), ["first"]);
  assert.deepEqual(returned(), ["second"]);
});

test("while pi owes an answer about a waiting message the thread stays busy, with its question, and the next one waits behind it", async () => {
  let queued;
  const { driver, ref, send, pis, of, returned, status } = await open(async (command, child, id) => {
    if (command.message === "two" && command.type === "follow_up") {
      await new Promise((resolve) => (queued = resolve));
      return ok(id, "follow_up", { disposition: "queued" });
    }
    return undefined;
  });
  await send("one");
  await send("two", { deliverAs: "followUp" });
  pis[0].emit({ type: "agent_start" }, question("about two"), ...answerOf("one"), { type: "agent_settled" });
  await settle();
  assert.equal(of("hostUiRequestClosed").length + of("runCompleted").length, 0);
  assert.equal(status(), "running");
  assert.equal(await driver.reloadSession(ref), false);
  await send("three", { deliverAs: "steer" });
  await driver.respondToHostUiRequest(ref, { requestId: "about two", value: "yes" });
  await settle();
  assert.deepEqual(pis.map((pi) => pi.got), [["prompt one", "follow_up two"]]);
  queued();
  await settle();
  assert.equal(of("runCompleted").length, 1);
  assert.deepEqual(pis.map((pi) => pi.got), [["prompt one", "follow_up two"], ["prompt two", "steer three"]]);
  assert.deepEqual(returned(), []);

  // It never answers about the next one: Stop or the end of that pi settles it.
  for (const [end, terminal] of [[() => driver.cancelCurrentRun(ref), "runCancelled"], [() => pis.at(-1).emit({ type: "rpc_transport_closed", reason: "stdout_end" }), "runFailed"]]) {
    if (status() === "idle") await send("again");
    await send("two", { deliverAs: "followUp" });
    pis.at(-1).emit({ type: "agent_start" }, ...answerOf("a"), { type: "agent_settled" });
    await settle();
    assert.equal(status(), "running");
    await end();
    assert.equal(status(), "idle");
    assert.equal(returned().at(-1), "two");
    assert.equal(of(terminal).length, 1);
  }
});

test("before pi has a file for the thread, a new pi gets the picked model and level again, or the message comes back", async () => {
  const picked = { provider: "picked", id: "m", level: "high" };
  const cases = {
    "a command and a waiting question": async (thread) => {
      await thread.send("/mcp");
      await thread.send("question", { deliverAs: "followUp" });
    },
    "a command, then /reload": async (thread) => {
      await thread.send("/mcp");
      await settle();
      await thread.driver.reloadSession(thread.ref);
      await thread.send("question");
    },
    "a refused message": async (thread) => {
      await thread.send("no");
      await settle();
      await thread.send("question");
    },
    "a level that isn't taken": async (thread) => {
      await thread.driver.reloadSession(thread.ref);
      await assert.rejects(() => thread.send("question"), /isn't available/);
    },
  };
  for (const [name, run] of Object.entries(cases)) {
    const asked = [];
    const thread = await open(async (command, child, id, pis) => {
      child.has ??= child === (pis[0] ?? child) ? { ...picked } : { provider: "default", id: "other", level: "low" };
      if (command.type === "set_model") child.has = { provider: command.provider, id: command.modelId, level: "low" };
      if (command.type === "set_thinking_level" && !name.startsWith("a level")) child.has.level = command.level;
      if (command.type === "get_state") return ok(id, "get_state", { sessionId: "s1", model: child.has, thinkingLevel: child.has.level });
      if (command.message === "/mcp") return ok(id, "prompt", { disposition: "handled" });
      if (command.message === "no") return { type: "response", id, command: "prompt", success: false, error: "no login" };
      if (command.type === "prompt") asked.push([command.message, child.has]);
      return undefined;
    });
    await run(thread);
    await settle();
    assert.deepEqual(asked, name.startsWith("a level") ? [] : [["question", picked]], name);
  }
});

const handled = (command, id) => (command.type === "prompt" && command.message.startsWith("/") ? ok(id, "prompt", { disposition: "handled" }) : undefined);

test("a command that needs no model ends without a finished reply, and the waiting question goes out", async () => {
  const { send, pis, status, of } = await open((command, child, id) => handled(command, id));
  await send("/mcp");
  await send("question", { deliverAs: "followUp" });
  await settle();
  assert.equal(of("runCompleted").length, 0);
  assert.equal(pis.at(-1).got.at(-1), "prompt question");
  pis.at(-1).emit(...reply("answer"));
  assert.equal(of("runCompleted").length, 1);
  assert.equal(status(), "idle");
  await send("/mcp");
  await settle();
  assert.equal(status(), "idle");
  assert.equal(of("runCompleted").length, 1);
});

test("a command waits with its end for pi's answer about the message behind it", async () => {
  let queued;
  const { send, pis, status } = await open(async (command, child, id) => {
    if (command.type === "follow_up") await new Promise((resolve) => (queued = resolve));
    return handled(command, id);
  });
  await send("/mcp");
  await send("question", { deliverAs: "followUp" });
  await settle();
  assert.equal(status(), "running");
  assert.equal(pis.length, 1);
  queued();
  await settle();
  assert.deepEqual(pis.map((pi) => pi.got), [["prompt /mcp", "follow_up question"], ["prompt question"]]);
});

test("a command that starts a turn of its own ends with that turn, whichever comes first", async () => {
  for (const early of [true, false]) {
    const { send, pis, status, of } = await open((command, child, id) => {
      if (early && command.type === "prompt") child.emit({ type: "agent_start" });
      return handled(command, id);
    });
    await send("/plan");
    await settle();
    if (!early) {
      assert.equal(status(), "idle");
      pis[0].emit({ type: "agent_start" });
    }
    assert.equal(status(), "running");
    pis[0].emit(...answerOf("plan"), { type: "agent_settled" });
    assert.equal(status(), "idle");
    assert.equal(of("runCompleted").length, 1);
  }
});

const closed = (thread) => thread.of("hostUiRequestClosed").map((event) => event.requestId);

test("a question ends with its time, its run or its pi, and not after his answer", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const timed = await open();
    await timed.send("one");
    timed.pis[0].emit({ type: "agent_start" }, question("q1", { timeout: 1000 }), question("q2", { timeout: 5000 }));
    await timed.driver.respondToHostUiRequest(timed.ref, { requestId: "q2", value: "main" });
    mock.timers.tick(6000);
    assert.deepEqual(closed(timed), ["q1"]);
  } finally {
    mock.timers.reset();
  }

  for (const end of [
    (thread) => thread.driver.cancelCurrentRun(thread.ref),
    (thread) => thread.pis[0].emit({ type: "rpc_transport_closed", reason: "stdout_end" }),
    (thread) => thread.pis[0].emit({ type: "agent_settled" }),
  ]) {
    const thread = await open();
    await thread.send("one");
    thread.pis[0].emit({ type: "agent_start" }, question("q3"));
    await end(thread);
    assert.deepEqual(closed(thread), ["q3"]);
    assert.ok(thread.types().lastIndexOf("hostUiRequestClosed") < thread.types().findLastIndex((type) => type.startsWith("run")));
  }

  const idle = await open();
  await idle.send("one");
  idle.pis[0].emit(...reply("a"), question("q4"));
  await idle.send("two");
  assert.deepEqual(closed(idle), ["q4"], "the next message starts another pi");
});

test("after a Stop, a question of the next command is shown before any model runs", async () => {
  const thread = await open();
  await thread.send("one");
  thread.pis[0].emit({ type: "agent_start" });
  await thread.driver.cancelCurrentRun(thread.ref);
  thread.pis[0].emit(question("late"));
  await thread.send("/ask");
  thread.pis[1].emit(question("new"));
  assert.deepEqual(thread.of("hostUiRequest").map((event) => event.request.requestId), ["new"]);
});

test("an answer to a question is done when it is written: pi sends no reply to it", async () => {
  const written = [];
  let failure;
  const stdin = new PassThrough();
  stdin.write = (line, _encoding, done) => {
    written.push(JSON.parse(line));
    setImmediate(() => done(failure));
    return true;
  };
  const client = new RpcClient({ stdin, stdout: new PassThrough(), kill: () => undefined }, { defaultTimeoutMs: 60_000 });
  assert.equal((await client.sendCommand({ type: "extension_ui_response", id: "q", confirmed: true })).success, true);
  assert.deepEqual(written, [{ type: "extension_ui_response", id: "q", confirmed: true }]);
  failure = new Error("write EPIPE");
  await assert.rejects(() => client.sendCommand({ type: "extension_ui_response", id: "q2", confirmed: true }), /EPIPE/);
});

test("/reload starts a new pi each time; a busy or asking thread keeps its pi until its next message", async () => {
  let compacted;
  const { driver, ref, send, pis, of } = await open(async (command, child) => {
    if (command.type !== "compact") return;
    await new Promise((resolve) => (compacted = resolve));
    child.emit({ type: "compaction_end", reason: "manual", aborted: false });
  });
  assert.equal(await driver.reloadSession(ref), true);
  assert.equal(await driver.reloadSession(ref), true);
  assert.equal(pis.length, 3);
  assert.deepEqual(pis.map((pi) => pi.closed), [true, true, false]);
  await driver.compactSession(ref);
  assert.equal(await driver.reloadSession(ref), false, "at once, not after the compaction");
  compacted();
  await settle();
  assert.equal(pis.length, 3);
  await send("one");
  assert.equal(await driver.reloadSession(ref), false);
  pis.at(-1).emit(...reply("a"));
  await driver.reloadSession(ref);
  assert.equal(pis.length, 5);
  pis[4].emit(question("q"));
  assert.equal(await driver.reloadSession(ref), false);
  assert.equal(of("hostUiRequestClosed").length, 0);
  assert.equal(pis.length, 5);
  await send("two");
  assert.deepEqual(pis[5].got, ["prompt two"]);
});

test("a broken-off answer that pi tries again is taken back; a failure before a waiting message is told", async () => {
  const retried = await open();
  await retried.send("one");
  retried.pis[0].emit({ type: "agent_start" }, ...answerOf("The capital is", "error"), { type: "agent_end", willRetry: true }, { type: "auto_retry_start", attempt: 1 }, ...reply("The capital is Paris"));
  assert.deepEqual(retried.of("assistantMessageCompleted").map((event) => event.discarded ?? false), [true, false]);
  assert.equal(retried.of("runCompleted").length, 1);

  const { send, pis, events, of } = await open();
  await send("one");
  pis[0].emit({ type: "agent_start" });
  await send("two", { deliverAs: "followUp" });
  // The order pi 1.9.0 really sends: the next turn starts before the queue is reported empty.
  pis[0].emit({ type: "queue_update", steering: [], followUp: ["two"] }, ...answerOf("one", "error"), { type: "agent_end", willRetry: false }, { type: "agent_start" }, { type: "queue_update", steering: [], followUp: [] }, ...answerOf("two"), { type: "agent_settled" });
  const told = events.findIndex((event) => event.type === "hostUiRequest" && event.request.level === "error");
  assert.match(events[told].request.message, /one failed/);
  assert.ok(told < events.findIndex((event) => event.type === "queuedMessageStarted"));
  assert.equal(of("hostUiRequest").length, 1);
  assert.equal(of("runFailed").length, 0);
  assert.equal(of("runCompleted").length, 1);
});

test("a file goes to pi as its path, in every way of sending; what comes back is his own text", async () => {
  const { driver, ref, send, pis, events } = await open();
  const file = { kind: "file", name: "Plan 1.pdf", mimeType: "application/pdf", fsPath: "/tmp/Plan 1.pdf" };
  await send("read this", { attachments: [file, picture] });
  pis[0].emit({ type: "agent_start" });
  await send("and this", { deliverAs: "followUp", attachments: [file, { ...file, fsPath: "/tmp/b.xlsx" }] });
  await send("", { deliverAs: "steer", attachments: [file] });
  assert.deepEqual(pis[0].got, [
    "prompt read this\n\nAttached file: /tmp/Plan 1.pdf",
    "follow_up and this\n\nAttached file: /tmp/Plan 1.pdf\nAttached file: /tmp/b.xlsx",
    "steer Attached file: /tmp/Plan 1.pdf",
  ]);
  assert.equal(pis[0].commands.find((command) => command.type === "prompt").images.length, 1);
  await driver.cancelCurrentRun(ref);
  assert.equal(events.find((event) => event.type === "messagesReturned").messages[0].text, "and this");
});

test("a folder that is gone is named, before pi is started and before the message leaves", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-folder-"));
  const dirs = { agentDir: path.join(root, "agent"), sessionDir: path.join(root, "sessions"), userDataDir: path.join(root, "user-data"), labWorkspace: path.join(root, "workspace") };
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
  const piBin = path.join(root, "pi");
  const starts = path.join(root, "starts");
  fs.writeFileSync(
    piBin,
    `#!${process.execPath}
require("node:fs").appendFileSync(${JSON.stringify(starts)}, "x");
const say = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { type, id } = JSON.parse(line);
  say({ type: "response", id, command: type, success: true, data: { sessionId: "s1" } });
  if (type === "prompt") for (const event of ["agent_start", "agent_settled"]) say({ type: event });
}).on("close", () => process.exit(0));
`,
    { mode: 0o755 },
  );
  const started = () => fs.readFileSync(starts, "utf8").length;
  const driver = createPiRpcDriver({ piBin, ...dirs, allowRealPiState: true, allowProductionUserData: true, allowRealWorkspace: true });
  const workspace = { workspaceId: "ws", path: dirs.labWorkspace };
  const { ref } = await driver.createSession(workspace);
  let finished;
  const completed = new Promise((resolve) => (finished = resolve));
  driver.subscribe(ref, (event) => event.type === "runCompleted" && finished());
  await driver.sendUserMessage(ref, { text: "one" });
  await completed;

  fs.renameSync(dirs.labWorkspace, `${dirs.labWorkspace}-moved`);
  const named = (error) => error.message.includes(dirs.labWorkspace) && /^The folder/.test(error.message);
  await assert.rejects(() => driver.sendUserMessage(ref, { text: "two" }), named);
  await assert.rejects(() => driver.createSession(workspace), named);
  assert.equal(started(), 1);
  fs.renameSync(`${dirs.labWorkspace}-moved`, dirs.labWorkspace);
  await driver.sendUserMessage(ref, { text: "two" });
  assert.equal(started(), 2);
  await driver.closeSession(ref);
  await driver.waitForClosedClients();
});

test("only messages, replies and compactions change a thread's time", async () => {
  let clock = 0;
  const { driver, ref, events } = await open();
  driver.now = () => new Date(Date.UTC(2026, 0, 1, 0, 0, (clock += 1))).toISOString();
  const opened = driver.sessions.get(`${ref.workspaceId}:${ref.sessionId}`).snapshot.updatedAt;
  await driver.renameSession(ref, "New name");
  await driver.setSessionModel(ref, { provider: "p", modelId: "m" });
  await driver.setSessionThinkingLevel(ref, "high");
  await driver.reloadSession(ref);
  await driver.applyLoginChange({ providerId: "p", loggedOut: true });
  assert.ok(events.length > 3);
  assert.deepEqual([...new Set(events.filter((event) => event.snapshot).map((event) => event.snapshot.updatedAt))], [opened]);
});
