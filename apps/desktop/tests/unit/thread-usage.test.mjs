import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { contextInFull, planProviders, usageLine, usageTable } from "../../src/thread-usage.ts";

const flatPlans = JSON.parse(fs.readFileSync(new URL("../../src/flat-plan-providers.json", import.meta.url), "utf8"));
const runtime = { providers: [{ id: "seat", authSource: "oauth" }, { id: "metered", authSource: "auth_file" }, { id: "outside", authSource: "env" }] };
const plans = planProviders(runtime, flatPlans);

const row = (provider, input, cost, replies = 1) => ({
  ...(provider ? { provider, modelId: "m" } : {}), replies, input, output: 0, cacheRead: 0, cacheWrite: 0, cost,
});
const thread = (rows, context) => ({
  input: rows.reduce((sum, entry) => sum + entry.input, 0), output: 0, cacheRead: 0, cacheWrite: 0,
  cost: rows.reduce((sum, entry) => sum + entry.cost, 0), rows, ...(context ? { context } : {}),
});
const costs = (usage) => usageTable(usage, plans).map((entry) => entry.cost);

test("a subscription and a flat plan are covered, whatever price pi recorded", () => {
  assert.deepEqual(flatPlans, ["cursor", "opencode-go", "zai"]);
  for (const provider of ["seat", ...flatPlans]) {
    for (const cost of [0, 1.24]) {
      const usage = thread([row(provider, 100, cost)]);
      assert.deepEqual(costs(usage), ["covered by your plan"]);
      assert.equal(usageLine(usage, plans), "100 tokens in all · covered by your plan");
    }
  }
});

test("a key costs pi's list price, or says that pi has none, never $0", () => {
  assert.equal(usageLine(thread([row("metered", 1_234, 0.456)]), plans), "1.2k tokens in all · about $0.46");
  assert.equal(usageLine(thread([row("outside", 100, 0.001)]), plans), "100 tokens in all · less than $0.01");
  assert.equal(usageLine(thread([row("metered", 100, 0)]), plans), "100 tokens in all · no price");
});

test("there is no line before the first reply, and then it counts what tools used before", () => {
  const step = row("metered", 100, 0.1, 0);
  assert.equal(usageLine(thread([step]), plans), undefined);
  assert.equal(usageLine(thread([]), plans), undefined);
  assert.equal(usageLine(thread([step, row("seat", 50, 0)]), plans), "150 tokens in all · about $0.10 + your plan");
});

test("in a mix the amount is only what a price applies to, and the rest is named", () => {
  const usage = thread([row("seat", 10, 0.02), row("metered", 10, 0.01), row("moonshot", 10, 0), row(undefined, 5, 0.03, 0)]);
  assert.deepEqual(costs(usage), ["covered by your plan", "about $0.01", "no price", "about $0.03"]);
  assert.equal(usageLine(usage, plans), "35 tokens in all · about $0.04 + your plan + no price");
  assert.deepEqual(usageTable(usage, plans).at(-1), { name: "Tools and summaries", replies: "", tokens: "5", cost: "about $0.03" });
  const covered = thread([row("seat", 10, 0.02), row(undefined, 5, 0.03, 0)]);
  assert.deepEqual(costs(covered), ["covered by your plan", "covered by your plan"], "a summary in a thread on plans is covered too");
});

test("the context shows what is used of the window, and says so when it is not known yet", () => {
  const rows = [row("metered", 1_200_000, 1)];
  assert.equal(usageLine(thread(rows, { tokens: 76_000, window: 200_000 }), plans), "Context 76k / 200k (38%) · 1.2M tokens in all · about $1.00");
  assert.equal(contextInFull({ tokens: 76_000, window: 200_000 }), "76,000 of 200,000 tokens (38%)");
  assert.equal(usageLine(thread(rows, { window: 200_000 }), plans), "Context known after the next reply · 1.2M tokens in all · about $1.00");
  assert.equal(contextInFull({ window: 200_000 }), "known after the next reply");
  assert.equal(contextInFull(undefined), undefined);
});
