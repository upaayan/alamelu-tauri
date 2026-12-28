import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { load, show } from "./made-up-react.mjs";

// The panel's own code with the real xterm, which here has no window to draw in.
globalThis.window = globalThis.self = globalThis;
globalThis.requestAnimationFrame = () => 0;
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
const { Terminal } = createRequire(import.meta.url)("@xterm/xterm");
let terminal;
Terminal.prototype.open = function () { terminal = this; };
const addon = class { activate() {} dispose() {} fit() {} };
const { TerminalPanel } = await load("terminal-panel.tsx", {
  "@xterm/addon-clipboard": { ClipboardAddon: addon }, "@xterm/addon-fit": { FitAddon: addon }, "@xterm/addon-web-links": { WebLinksAddon: addon },
});
const element = { addEventListener() {}, removeEventListener() {} };
const pasted = `${"x".repeat(131_071)}🦋${"y".repeat(18_927)}`;

async function open(replay) {
  const written = [];
  const nothing = () => () => undefined;
  window.piApp = {
    platform: "darwin", onTerminalData: nothing, onTerminalExit: nothing, onTerminalError: nothing,
    setTerminalFocused: nothing, resizeTerminal: nothing, setTerminalTitle: nothing,
    ensureTerminalPanel: async () => ({ activeSessionId: "one", sessions: [{ id: "one", title: "One", status: "running", replay, truncated: false }] }),
    writeTerminal: async (_id, piece) => {
      if (written.refuse?.(piece)) throw new Error("no room");
      written.push(piece);
    },
  };
  const panel = show(TerminalPanel, { workspace: { id: "w" }, sessionId: "s", height: 300 }, element);
  await new Promise(setImmediate);
  const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
  return { written, settled, error: () => panel.text("terminal-panel__error") };
}

test("while saved output is shown again, what he pastes or types goes through, and the answers to the output don't", async () => {
  const { written, settled } = await open(`\x1b[c${"line\r\n".repeat(50_000)}\x1b[6n`);
  const shownAgain = new Promise((resolve) => terminal.write("", resolve));
  terminal.input(pasted, true);
  terminal.input("ls\r", true);
  await shownAgain;
  await settled();
  assert.deepEqual(written.map((piece) => piece.length), [131_071, 18_929, 3]);
  assert.equal(written.join(""), `${pasted}ls\r`);
  // A program that runs now does get its answer.
  written.length = 0;
  await new Promise((resolve) => terminal.write("\x1b[c", resolve));
  await settled();
  assert.deepEqual(written, ["\x1b[?1;2c"]);
});

test("a piece that can't be sent ends its paste and says so, and the next input arrives", async () => {
  const { written, settled, error } = await open("");
  written.refuse = (piece) => piece.length > 100_000;
  terminal.input(pasted, true);
  terminal.input("ls\r", true);
  await settled();
  assert.deepEqual(written.map((piece) => piece.length), [3]);
  assert.match(error(), /no room/);
});
