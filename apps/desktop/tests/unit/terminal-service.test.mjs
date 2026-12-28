import assert from "node:assert/strict";
import { build } from "esbuild";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The real terminal service with real terminals, in a HOME of its own. Windows has no bash of its own to test with.
const windows = process.platform === "win32";
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "alamelu-terminal-")));
const elsewhere = path.join(home, "elsewhere");
const project = path.join(home, "my project");
fs.mkdirSync(elsewhere);
fs.mkdirSync(project);
fs.writeFileSync(path.join(home, ".bashrc"), `cd '${elsewhere}'\nPS1='$ '\n`);
// WSL runs what stands after --exec, else his own shell, and hands the folder over in Linux form.
const wsl = path.join(home, "wsl.exe");
fs.writeFileSync(wsl, '#!/bin/sh\n[ "$1" = --exec ] && shift || set -- bash -i\nexec "$@"\n', { mode: 0o755 });
Object.assign(process.env, { HOME: home, BASH_SILENCE_DEPRECATION_WARNING: "1" });
for (const name of ["LANG", "LC_ALL", "LC_CTYPE", "PROMPT_COMMAND", "BASH_ENV"]) delete process.env[name];
process.on("exit", () => fs.rmSync(home, { recursive: true, force: true }));

const { outputFiles } = await build({
  stdin: { contents: 'export * from "./electron/terminal-service"; export * from "./src/terminal-model";', resolveDir: desktop, loader: "ts" },
  bundle: true, platform: "node", format: "cjs", write: false, logLevel: "error", external: ["electron", "node-pty"],
  // The package's source, so that the test never runs on an old build of it.
  plugins: [{ name: "driver-source", setup: ({ onResolve }) => onResolve({ filter: /^@alamelu-pi\/pi-rpc-driver$/ }, () => ({ path: path.resolve(desktop, "../../packages/pi-rpc-driver/src/index.ts") })) }],
});
const service = { exports: {} };
new Function("require", "module", "exports", "__filename", outputFiles[0].text)(
  createRequire(path.join(desktop, "package.json")), service, service.exports, path.join(desktop, "package.json"),
);

function terminal(t, shell) {
  const settings = { shell, output: "" };
  const window = { id: 1, isDestroyed: () => false, send: (_channel, payload) => { settings.output += payload.data ?? ""; } };
  const terminals = new service.exports.TerminalService({ getWorkspacePath: () => project, getIntegratedTerminalShell: () => settings.shell, isPackaged: true });
  t.after(() => terminals.dispose());
  const id = terminals.ensurePanel(window, "workspace", "thread").activeSessionId;
  const hear = async (pattern) => {
    for (const end = Date.now() + 5_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 10))) {
      const answer = pattern.exec(settings.output);
      if (answer) return answer[1];
    }
    return `no answer: ${JSON.stringify(settings.output)}`;
  };
  /** Types a line; the answer stands between two marks that the typed line itself doesn't show. */
  const run = (line) => {
    settings.output = "";
    terminals.write(window, id, `echo "<""<"; ${line}; echo ">"">"\r`);
    return hear(/<<\r\n([^]*?)\r\n>>/);
  };
  return { settings, terminals, window, id, run, hear };
}

test("a WSL terminal opens in the thread's folder, also when .bashrc goes elsewhere", { skip: windows }, async (t) => {
  const { run } = terminal(t, wsl);
  assert.equal(await run("pwd -P"), project);
});

test("a restart that can't start keeps the running terminal", { skip: windows }, async (t) => {
  const { settings, terminals, window, id, run } = terminal(t, "/bin/bash");
  await run("kept=here; echo ok");
  for (const shell of ["bash", path.join(home, "no-such-shell"), project]) {
    settings.shell = shell;
    assert.throws(() => terminals.restart(window, id));
    assert.equal(await run('echo "$kept"'), "here");
  }
});

test("Windows finds a shell by its bare name, and a restart with one it can't start keeps the running terminal", { skip: windows }, async (t) => {
  const programs = path.join(home, "programs");
  fs.mkdirSync(path.join(programs, "folder.EXE"), { recursive: true });
  fs.writeFileSync(path.join(programs, "found"), "a script for another system");
  fs.symlinkSync("/bin/bash", path.join(programs, "found.EXE"));
  const { settings, terminals, window, id, run } = terminal(t, "/bin/bash");
  await run("kept=here; echo ok");
  const { env: { PATH }, platform } = process;
  const restartOnWindows = (shell) => {
    settings.shell = shell;
    Object.assign(process.env, { PATH: [path.join(home, "gone"), programs].join(path.delimiter), PATHEXT: ".COM;.EXE" });
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      return terminals.restart(window, id).sessions[0].shell;
    } finally {
      Object.defineProperty(process, "platform", { value: platform });
      Object.assign(process.env, { PATH });
    }
  };
  for (const shell of ["missing", "folder", path.join(home, "missing.exe"), path.join(programs, "folder.EXE")]) {
    assert.throws(() => restartOnWindows(shell), /shell/);
    assert.equal(await run('echo "$kept"'), "here");
  }
  for (const shell of ["found", "found.EXE", path.join(programs, "found.EXE")]) {
    assert.equal(restartOnWindows(shell), path.join(programs, "found.EXE"));
    assert.equal(await run('echo "[$kept]"'), "[]");
  }
});

test("a terminal has a UTF-8 locale, and his own stays", { skip: windows }, async (t) => {
  const plain = terminal(t, "/bin/bash");
  assert.equal(await plain.run('echo "$LANG"'), "en_US.UTF-8");
  process.env.LC_CTYPE = "en_IN.UTF-8";
  const own = terminal(t, "/bin/bash");
  assert.equal(await own.run('echo "[$LANG] $LC_CTYPE"'), "[] en_IN.UTF-8");
});

test("a very long paste arrives whole", { skip: windows }, async (t) => {
  const { terminals, window, id, hear } = terminal(t, "/bin/bash");
  // The first cut would fall between the two halves of an emoji.
  const pasted = `${"x".repeat(128 * 1024 - 1)}😀${"y".repeat(150_000)}`;
  terminals.write(window, id, `stty raw -echo; echo "g""o"; head -c ${Buffer.byteLength(pasted)} | shasum; stty sane\r`);
  await hear(/(go)/);
  for (const piece of service.exports.terminalInputPieces(pasted)) terminals.write(window, id, JSON.parse(JSON.stringify(piece)));
  assert.equal(await hear(/([0-9a-f]{40})/), createHash("sha1").update(pasted).digest("hex"));
});
