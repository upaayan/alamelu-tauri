// What a thread used: pi's own totals, split by pi's own rule. Made-up entries, no pi and no model.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createPiRpcDriver } from "../dist/index.js";

const use = (input, output, cost = 0, cacheRead = 0, cacheWrite = 0) => ({
  input, output, cacheRead, cacheWrite, totalTokens: input + output + cacheRead + cacheWrite,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
});
const answer = (provider, model, usage, content = [{ type: "text", text: "Done" }], stopReason = "stop", more = {}) => ({
  type: "message", message: { role: "assistant", provider, model, usage, content, stopReason, ...more },
});
const toolCall = [{ type: "toolCall", id: "call", name: "read", arguments: {} }];

/** A thread with these entries in its file, and a pi that gives these statistics (or what a function gives, called with the file). */
async function openThread(t, entries, stats) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-usage-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dirs = Object.fromEntries(["agent", "sessions", "user-data", "workspace"].map((name) => [name, path.join(root, name)]));
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir);
  const file = path.join(dirs.sessions, "2026_sess-1.jsonl");
  if (entries) fs.writeFileSync(file, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
  const sent = [];
  const driver = createPiRpcDriver({
    piBin: "pi", agentDir: dirs.agent, sessionDir: dirs.sessions, userDataDir: dirs["user-data"], labWorkspace: dirs.workspace,
    allowRealPiState: true, allowProductionUserData: true, allowRealWorkspace: true,
    rpcClientFactory: () => ({
      sendCommand: async (command) => {
        sent.push(command.type);
        if (command.type === "get_state") return { type: "response", success: true, data: { sessionId: "sess-1" } };
        const data = typeof stats === "function" ? stats(file) : stats;
        return data ? { type: "response", success: true, data } : { type: "response", success: false, error: "no" };
      },
      onEvent: () => () => undefined,
      close: () => undefined,
    }),
  });
  const { ref } = await driver.createSession({ workspaceId: "ws", path: dirs.workspace });
  sent.length = 0;
  return { usage: () => driver.getSessionUsage(ref), sent };
}

test("rows follow pi's split, count only replies as replies, and add up to pi's totals", async (t) => {
  const entries = [
    { type: "session", id: "sess-1" },
    { type: "message", message: { role: "user", content: 'my "usage" question' } },
    answer("one", "small", use(3, 1, 0.02), toolCall, "toolUse"),
    { type: "message", message: { role: "toolResult", content: [], usage: use(1, 1) } },
    answer("one", "small", use(2, 2, 0.01, 1, 1)),
    { type: "compaction", summary: "short", usage: use(2, 1, 0.005) },
    { type: "usage", kind: "cache_warm", provider: "one", model: "small", usage: use(1, 0) },
    answer("router", "auto", use(4, 0), undefined, "stop", { responseModel: "big" }),
    answer("one", "small", use(0, 0), [], "error"),
  ];
  const stats = { tokens: { input: 13, output: 5, cacheRead: 1, cacheWrite: 1, total: 20 }, cost: 0.035, contextUsage: { tokens: 6, contextWindow: 100, percent: 6 } };
  const thread = await openThread(t, entries, stats);
  const usage = await thread.usage();
  assert.deepEqual(usage.rows.map((row) => ({ ...row, cost: Number(row.cost.toFixed(4)) })), [
    { provider: "one", modelId: "small", replies: 1, input: 6, output: 3, cacheRead: 1, cacheWrite: 1, cost: 0.03 },
    { provider: "router", modelId: "big", replies: 1, input: 4, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
    { replies: 0, input: 3, output: 2, cacheRead: 0, cacheWrite: 0, cost: 0.005 },
  ]);
  for (const kind of ["input", "output", "cacheRead", "cacheWrite"]) {
    assert.equal(usage.rows.reduce((sum, row) => sum + row[kind], 0), usage[kind], kind);
  }
  assert.equal(Number(usage.rows.reduce((sum, row) => sum + row.cost, 0).toFixed(6)), usage.cost);
  assert.deepEqual(usage.context, { tokens: 6, window: 100 });
  assert.deepEqual(thread.sent, ["get_session_stats"], "pi is asked for its numbers and nothing else");
});

test("a step that only calls tools adds its tokens but is no reply", async (t) => {
  const entries = [answer("one", "small", use(3, 1), toolCall, "toolUse"), answer("one", "small", use(3, 1))];
  const { rows } = await (await openThread(t, entries, { tokens: { input: 6, output: 2 }, cost: 0 })).usage();
  assert.deepEqual(rows.map((row) => [row.replies, row.input + row.output]), [[1, 8]]);
});

test("when pi adds something between its answer and the reading of its file, there is nothing until the next time", async (t) => {
  const answers = [{ tokens: { input: 15, output: 5 }, cost: 0.2 }, { tokens: { input: 19, output: 6 }, cost: 0.25 }];
  const thread = await openThread(t, [answer("one", "small", use(15, 5, 0.2))], (file) => {
    if (answers.length === 2) fs.appendFileSync(file, `${JSON.stringify({ type: "message", message: { role: "toolResult", content: [], usage: use(4, 1, 0.05) } })}\n`);
    return answers.shift();
  });
  assert.equal(await thread.usage(), undefined);
  const usage = await thread.usage();
  assert.deepEqual([usage.input, usage.output, usage.cost, usage.rows.length], [19, 6, 0.25, 2]);
});

test("right after a compaction the context is unknown, and without pi or a file there is nothing", async (t) => {
  const stats = { tokens: { input: 1 }, cost: 0, contextUsage: { tokens: null, contextWindow: 100, percent: null } };
  const entries = [answer("one", "small", use(1, 0))];
  assert.deepEqual((await (await openThread(t, entries, stats)).usage()).context, { window: 100 });
  assert.equal(await (await openThread(t, entries, undefined)).usage(), undefined);
  assert.equal(await (await openThread(t, undefined, stats)).usage(), undefined);
});
