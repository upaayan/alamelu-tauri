import assert from "node:assert/strict";
import test from "node:test";
import { levelToSave, movePreset, nameProblem, presetProblem, toModelPresets } from "../../src/model-presets.ts";

const model = (providerId, modelId, more = {}) => ({ providerId, modelId, available: true, contextWindow: 100_000, thinkingLevels: ["off", "low", "high"], ...more });
const runtime = {
  providers: [{ id: "seat", name: "First seat", hasAuth: true }, { id: "gone", name: "Second seat", hasAuth: false }],
  models: [model("seat", "big"), model("seat", "off-in-settings"), model("seat", "plain", { thinkingLevels: ["off"] }), model("seat", "unknown", { thinkingLevels: undefined, contextWindow: undefined })],
};
const selectable = runtime.models.filter((entry) => entry.modelId !== "off-in-settings");
const problem = (provider, modelId, thinkingLevel = "high", contextTokens) => presetProblem({ provider, modelId, thinkingLevel }, runtime, selectable, contextTokens);

test("a preset names the reason why it can't be used, and nothing pi leaves open is a reason", () => {
  assert.equal(problem("seat", "big", "high", 90_000), undefined);
  assert.equal(presetProblem({ provider: "seat", modelId: "big", thinkingLevel: "high" }, undefined, []), "The models are still loading");
  assert.equal(problem("gone", "big"), "Second seat is not connected");
  assert.equal(problem("never-seen", "big"), "never-seen is not connected");
  assert.equal(problem("seat", "retired"), "pi no longer offers retired");
  assert.equal(problem("seat", "off-in-settings"), "off-in-settings is switched off in Settings > Models");
  assert.equal(problem("seat", "big", "xhigh"), 'big has no thinking level "xhigh"');
  assert.equal(problem("seat", "big", "high", 90_001), "This thread is too long for big");
  assert.equal(problem("seat", "unknown", "xhigh", 5_000_000), undefined);
});

test("a preset is saved with a level its model has", () => {
  const save = (modelId, shown) => levelToSave({ provider: "seat", modelId }, shown, runtime, ["low", "medium", "high", "xhigh"]);
  assert.deepEqual(save("big", "high"), { level: "high" });
  assert.deepEqual(save("plain", "high"), { level: "off" });
  assert.deepEqual(save("plain", undefined), { level: "off" });
  assert.deepEqual(save("unknown", "xhigh"), { level: "xhigh" });
  assert.deepEqual(save("big", "xhigh"), { problem: 'big has no thinking level "xhigh". Pick another one first: low, high' });
  assert.deepEqual(save("big", undefined), { problem: "Choose a thinking level first, with /thinking" });
});

test("names are there and different, whatever the capitals", () => {
  const presets = [{ name: "GPT", provider: "a", modelId: "b", thinkingLevel: "low" }];
  assert.equal(nameProblem("  ", presets), "Give it a name");
  assert.equal(nameProblem(" gpt ", presets), '"gpt" exists already');
  assert.equal(nameProblem("GPT 2", presets), undefined);
});

test("the stored list keeps its order and only whole entries, each name once", () => {
  const entry = (name, more = {}) => ({ name, provider: "a", modelId: "b", thinkingLevel: "low", ...more });
  assert.deepEqual(toModelPresets([entry(" B "), entry("A", { key: "secret" }), entry("b"), entry(""), entry("C", { modelId: 3 }), null, "x"]), [entry("B"), entry("A")]);
  assert.deepEqual(toModelPresets(undefined), []);
  assert.deepEqual(movePreset([entry("A"), entry("B"), entry("C")], 2, 1).map(({ name }) => name), ["A", "C", "B"]);
});
