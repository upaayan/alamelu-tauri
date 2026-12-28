import assert from "node:assert/strict";
import { build } from "esbuild";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { outputFiles } = await build({
  stdin: {
    contents: 'export { thinkingOptionsFor, usableThinkingLevel } from "./src/composer-commands"; export { ExternalPiRuntimeSupervisor } from "./electron/external-pi-runtime-supervisor";',
    resolveDir: desktop, loader: "ts",
  },
  bundle: true, platform: "node", format: "cjs", write: false, logLevel: "error", external: ["electron"],
  plugins: [{ name: "package-sources", setup: ({ onResolve }) => onResolve({ filter: /^@alamelu-pi\// }, ({ path: name }) => {
    const [, pkg, entry = "index"] = name.split("/");
    return { path: path.resolve(desktop, "../../packages", pkg, "src", `${entry}.ts`) };
  }) }],
});
const app = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(createRequire(import.meta.url), app, app.exports);
const { thinkingOptionsFor, usableThinkingLevel, ExternalPiRuntimeSupervisor } = app.exports;
const known = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

test("every default level pi knows reaches the app", async (t) => {
  const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), "alamelu-levels-"));
  t.after(() => fs.rmSync(agentDir, { recursive: true, force: true }));
  const supervisor = new ExternalPiRuntimeSupervisor({ piBin: "unused", agentDir, userDataDir: "unused" });
  for (const level of [...known, "something new"]) {
    fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ defaultThinkingLevel: level }));
    assert.equal((await supervisor.getGlobalModelSettings()).defaultThinkingLevel, known.includes(level) ? level : undefined);
  }
});

test("a model is offered and asked for its own levels, and all of them while they aren't known", () => {
  const runtime = { models: [{ providerId: "p", modelId: "small", thinkingLevels: ["off", "low"] }, { providerId: "p", modelId: "unknown" }] };
  const offered = (...model) => thinkingOptionsFor(runtime, ...model).map((option) => option.value);
  assert.deepEqual(offered("p", "small"), ["off", "low"]);
  assert.deepEqual(offered("p", "unknown"), known);
  assert.deepEqual(offered(undefined, undefined), known);
  const asked = (level, ...thinkingLevels) =>
    usableThinkingLevel(thinkingOptionsFor({ models: [{ providerId: "p", modelId: "m", thinkingLevels }] }, "p", "m"), level);
  // As pi's clampThinkingLevel: the next higher one, else the next lower.
  assert.deepEqual(
    [asked("high", "off"), asked("medium", "off", "low", "high"), asked("max", "off", "low", "high"), asked("low", "off", "low"), asked(undefined, "off")],
    ["off", "high", "high", "low", undefined],
  );
  assert.equal(usableThinkingLevel(thinkingOptionsFor(runtime, "p", "unknown"), "xhigh"), "xhigh");
});
