// What the thread shows of a run, and the changes panel's view of git. Real sources, no window.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "alamelu-rows-")));
await build({
  stdin: {
    contents: `export { applyTimelineEvent, appendAssistantDelta, appendQueuedUserMessage } from "./electron/app-store-timeline";
      export { getChangedFiles, getFileDiff, stageFile } from "./electron/app-store-diff";
      export { rowsToShow } from "./src/timeline-rows";
      export { parseDiff } from "./src/diff-inline";
      export { isSameFile } from "./src/diff-panel";`,
    resolveDir: desktop,
    loader: "ts",
  },
  outfile: path.join(dir, "rows.mjs"), bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "error", external: ["electron"],
  banner: { js: "import { createRequire as rowsRequire } from 'node:module'; const require = rowsRequire(import.meta.url);" },
});
const { applyTimelineEvent, appendAssistantDelta, appendQueuedUserMessage, getChangedFiles, getFileDiff, stageFile, rowsToShow, parseDiff, isSameFile } = await import(pathToFileURL(path.join(dir, "rows.mjs")));

const ref = { workspaceId: "w", sessionId: "s" };
const running = { status: "running" };
const idle = { status: "idle" };

function thread() {
  const cache = new Map([["w:s", []]]);
  const state = Object.fromEntries(["runMetricsBySession", "runningSinceBySession", "activeAssistantMessageBySession", "activeWorkingActivityBySession", "compactingSinceBySession", "activeCompactionActivityBySession"].map((name) => [name, new Map()]));
  const happen = (type, more = {}) => applyTimelineEvent(cache, { type, sessionRef: ref, timestamp: new Date().toISOString(), ...more }, state);
  return {
    happen,
    says: (text) => appendAssistantDelta(cache, state.activeAssistantMessageBySession, ref, text),
    asks: (id) => appendQueuedUserMessage(cache, ref, { id, mode: "followUp", text: id, createdAt: "", updatedAt: "" }),
    items: () => cache.get("w:s"),
    rows: () => cache.get("w:s").map((row) => (row.kind === "tool" ? `${row.toolName} ${row.status} ${row.detail ?? ""}`.trim() : (row.text ?? row.label))),
  };
}

test("Working… stands from the send on and goes without a trace when the send comes to nothing", () => {
  const { happen, asks, rows } = thread();
  asks("one");
  happen("sessionUpdated", { runId: "r1", snapshot: running });
  assert.deepEqual(rows(), ["one", "Working…"]);
  happen("sessionUpdated", { runId: "r1", snapshot: { ...running, runningRunId: "r1" } });
  assert.deepEqual(rows(), ["one", "Working…"]);
  happen("sessionUpdated", { runId: "r1", snapshot: idle });
  assert.deepEqual(rows(), ["one"]);
});

test("an answer tried again shows once; one that failed before a waiting message shows its error", () => {
  const { happen, says, asks, rows, items } = thread();
  asks("one");
  happen("sessionUpdated", { runId: "r1", snapshot: { ...running, runningRunId: "r1" } });
  says("The capital is");
  happen("assistantMessageCompleted", { discarded: true });
  says("The capital is Paris");
  happen("assistantMessageCompleted");
  assert.deepEqual(rows(), ["one", "Working…", "The capital is Paris"]);
  happen("hostUiRequest", { request: { kind: "notify", requestId: "n", message: "400 bad thing", level: "error" } });
  assert.equal(items().at(-1).tone, "error");
});

for (const [how, type, line] of [["Stop", "runCancelled", "Stopped by you"], ["a crash", "runFailed", undefined], ["quitting", "sessionClosed", "Stopped"]]) {
  test(`${how} says of a running tool that it was interrupted`, () => {
    const { happen, rows } = thread();
    happen("sessionUpdated", { runId: "r1", snapshot: { ...running, runningRunId: "r1" } });
    happen("toolStarted", { callId: "a", toolName: "read", input: {} });
    happen("toolFinished", { callId: "a", success: true, output: "x" });
    happen("toolStarted", { callId: "b", toolName: "bash", input: {} });
    happen(type, { runId: "r1", error: { message: "pi ended" } });
    assert.deepEqual(rows().slice(0, 2), ["read success x", "bash error Interrupted"]);
    if (line) assert.equal(rows()[2], line);
    const after = rows();
    happen("sessionClosed");
    assert.deepEqual(rows(), after, "closing a thread at rest writes nothing");
  });
}

test("old Stopped lines are shown only where work was cut off, and the saved rows stay as they are", () => {
  const message = (id, role = "assistant") => ({ kind: "message", id, role, text: id, createdAt: "" });
  const stopped = (id, label = "Stopped") => ({ kind: "activity", id, label, createdAt: "" });
  const done = (id) => ({ kind: "summary", id, label: "Worked for 1s", presentation: "divider", createdAt: "" });
  const tool = { kind: "tool", id: "t", callId: "t", toolName: "bash", status: "running", label: "bash", createdAt: "" };
  const ids = (rows) => rowsToShow(rows).map((row) => row.id);
  assert.deepEqual(ids([message("q", "user"), message("a"), done("d"), stopped("s1"), stopped("s2"), message("q2", "user"), message("half"), stopped("s3"), stopped("s4")]), ["q", "a", "d", "q2", "half", "s3"]);
  assert.deepEqual(ids([message("q", "user"), stopped("me", "Stopped by you"), stopped("s1")]), ["q", "me"]);
  assert.deepEqual(ids([message("from pi's file"), stopped("s1"), stopped("s2")]), ["from pi's file", "s1"], "unclear, so one stays");
  const saved = [tool, stopped("s1")];
  assert.equal(rowsToShow(saved)[0].status, "error");
  assert.equal(saved[0].status, "running");
  const live = [message("q", "user"), tool, message("follow-up", "user")];
  assert.equal(rowsToShow(live), live, "a tool at work stays running");
});

test("diffs keep every line, with one right number", () => {
  const plain = (text) => parseDiff(text).filter((line) => line.type !== "header").map((line) => `${line.type[0]}${line.lineNumber ?? ""} ${line.content}`);
  assert.deepEqual(plain(["     ...", " 41 before", "-42 -- old", "+42 ++ new", " 43 after"].join("\n")), ["c ...", "c41 before", "r42 -- old", "a42 ++ new", "c43 after"]);
  const git = "diff --git a/q.sql b/q.sql\nindex 1..2 100644\n--- a/q.sql\n+++ b/q.sql\n@@ -7,3 +7,3 @@\n select 1\n--- old comment\n+++ new\n-select 2\n+select 3\n";
  assert.deepEqual(plain(git), ["c7 select 1", "r -- old comment", "a8 ++ new", "r select 2", "a9 select 3"]);
});

test("each changed file of the opened folder is shown and staged by its own name", async () => {
  const repo = path.join(dir, "repo");
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo, encoding: "utf8" });
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    fs.writeFileSync(path.join(repo, name), text);
  };
  fs.mkdirSync(repo);
  git("init", "-q");
  for (const name of ["top.txt", "sub/[id].txt", "sub/d.txt", "sub/plain.txt", "sub/my notes.txt", "sub/हिंदी नाम.txt", "sub/old name.txt"]) write(name, `${name}\n1\n2\n3\n4\n`);
  git("add", ".");
  git("commit", "-qm", "start");
  for (const name of ["top.txt", "sub/[id].txt", "sub/d.txt", "sub/plain.txt", "sub/my notes.txt", "sub/हिंदी नाम.txt"]) write(name, "changed\n");
  git("mv", "sub/old name.txt", "sub/new name.txt");
  write("sub/new folder/a.txt", "a\n");
  write("sub/new folder/b.txt", "b\n");

  const sub = path.join(repo, "sub");
  const listed = (await getChangedFiles(sub)).map((file) => `${file.status} ${file.path}`).sort();
  assert.deepEqual(listed, ["modified [id].txt", "modified d.txt", "modified my notes.txt", "modified new name.txt", "modified plain.txt", "modified हिंदी नाम.txt", "untracked new folder/a.txt", "untracked new folder/b.txt"].sort());
  assert.ok((await getChangedFiles(repo)).some((file) => file.path === "top.txt"));
  for (const name of ["[id].txt", "my notes.txt", "हिंदी नाम.txt", "new folder/a.txt"]) {
    for (const isStaged of [false, true]) {
      const diff = await getFileDiff(sub, name);
      assert.match(diff, /^\+(changed|a)$/m, name);
      assert.equal(diff.split("diff --git").length, 2, `${name} alone`);
      if (!isStaged) await stageFile(sub, name);
    }
  }
  assert.deepEqual(git("-c", "core.quotePath=false", "diff", "--cached", "--name-only").trim().split("\n").sort(), ["sub/[id].txt", "sub/my notes.txt", "sub/new folder/a.txt", "sub/new name.txt", "sub/हिंदी नाम.txt"].sort());
  await assert.rejects(() => stageFile(sub, "not there.txt"));
});

test("a file named by pi is found by its whole name in the opened folder, also from Windows", () => {
  const listed = ["a.ts", "lib/project/a.ts"];
  const found = (folder, named) => listed.filter((file) => isSameFile(folder, file, named));
  for (const named of ["a.ts", "./a.ts", "/dev/project/a.ts"]) assert.deepEqual(found("/dev/project", named), ["a.ts"], named);
  assert.deepEqual(found("/dev/project", "/dev/project/lib/project/a.ts"), ["lib/project/a.ts"]);
  assert.deepEqual(found("/dev/project", "/other/project/a.ts"), []);
  for (const named of ["/mnt/c/dev/project/a.ts", "C:\\dev\\project\\a.ts"]) assert.deepEqual(found("C:\\dev\\project", named), ["a.ts"], named);
  assert.deepEqual(found("\\\\wsl.localhost\\Ubuntu\\home\\me\\project", "/home/me/project/a.ts"), ["a.ts"]);
});
