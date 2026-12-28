// Release checks 3 and 4 of REBUILD-PROTECTION.md through the INSTALLED backend, with a throwaway thread, private folders and a made-up model.
// node gate.mjs <backend folder> <pi> <private agent folder> <work folder> <folder for the app's data>
import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path"; import readline from "node:readline"; import crypto from "node:crypto";
const [B, pi, agent, work, root] = process.argv.slice(2); const d = (n) => { const p = path.join(root, n); fs.mkdirSync(p, { recursive: true }); return p; }; const state = d("state"), sessions = d("sessions");
console.log("backend", crypto.createHash("sha256").update(fs.readFileSync(path.join(B, "main.cjs"))).digest("hex").slice(0, 20), "| node", process.version);
let bad = 0; const check = (name, ok, more = "") => { if (!ok) bad++; console.log(ok ? "ok  " : "FAIL", name, more); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const file = () => fs.readdirSync(sessions).filter((f) => f.endsWith(".jsonl"));
const lines = () => file().length ? fs.readFileSync(path.join(sessions, file()[0]), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const until = async (what, test, ms = 45000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await sleep(300); } console.log("     waited in vain for:", what); return false; };
setTimeout(() => { console.log("GAVE UP"); app?.child.kill(); process.exit(1); }, 230000).unref();
let app;
async function start() {
  const child = spawn(process.execPath, [path.join(B, "main.cjs")], { cwd: B, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ALAMELU_TAURI_BACKEND_DIR: B, ALAMELU_TAURI_RESOURCES: B, PI_APP_TEST_MODE: "background", PI_APP_INITIAL_WORKSPACES: work, PI_APP_USER_DATA_DIR: state, PI_GUI_SHARED_THREAD_DATA_DIR: state, PI_CODING_AGENT_SESSION_DIR: sessions, PI_GUI_BRAND: "alpi", PI_GUI_PI_BIN: pi, PI_CODING_AGENT_DIR: agent } });
  const waits = []; let n = 0, err = ""; child.stderr.on("data", (c) => { err = (err + c).slice(-400); });
  readline.createInterface({ input: child.stdout }).on("line", (l) => { let m; try { m = JSON.parse(l); } catch { return; } for (const w of [...waits]) if (w.p(m)) { waits.splice(waits.indexOf(w), 1); w.r(m); } });
  const wait = (p) => new Promise((r) => waits.push({ p, r }));
  const ask = async (c, ...args) => { const id = "q" + ++n; const w = wait((m) => m.type === "response" && m.id === id); child.stdin.write(JSON.stringify({ type: "request", id, channel: "alamelu-pi:" + c, args }) + "\n"); const m = await w; if (!m.ok) throw new Error(c + ": " + String(m.error).slice(0, 200)); return m.result; };
  await wait((m) => m.type === "ready");
  app = { child, ask, stop: async () => { child.stdin.write(JSON.stringify({ type: "shutdown" }) + "\n"); const t = Date.now(); await new Promise((r) => child.once("exit", r)); return Date.now() - t; }, err: () => err }; return app;
}
const same = (a, b) => a.toLowerCase().replaceAll("\\", "/") === b.toLowerCase().replaceAll("\\", "/");
const ws = (s) => s.workspaces.find((w) => same(w.path, work)); const thread = (s, id) => ws(s).sessions.find((x) => x.id === id);
const settled = (id) => until("rest", async () => { const s = await app.ask("state-request"); if (thread(s, id)?.status !== "idle") return false; await sleep(500); return thread(await app.ask("state-request"), id)?.status === "idle"; });
const kinds = (t) => lines().filter((l) => l.type === t); const replies = () => lines().filter((l) => l.type === "message" && l.message.role === "assistant");
const say = (m) => (m.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("");
const has = (word) => replies().some((l) => say(l.message).includes(word));

await start(); let s = await app.ask("state-request"); let w = ws(s); s = await app.ask("create-session", { workspaceId: w.id, title: "Throwaway release check" }); const id = s.selectedSessionId; const target = { workspaceId: w.id, sessionId: id };
const providers = (await app.ask("state-request")).runtimeByWorkspace[w.id]?.providers?.map((p) => p.id) ?? []; check("the Cursor adapter is loaded from the private settings", providers.includes("cursor"), `${providers.length} providers`);
const send = async (text) => { const n = replies().length; const r = await app.ask("submit-composer", text, undefined, target); if (r.lastError) console.log("     red line:", r.lastError); return n; };
await app.ask("set-session-model", w.id, id, "sample", "sample-a"); check("thread opened", Boolean(id), `model ${JSON.stringify(thread(await app.ask("state-request"), id)?.config ?? {})}`);
await send("Please read the marker file"); await until("the file's word", () => has("PEACOCK-27")); await settled(id); check("tool turn: pi read marker.txt", has("The file says: PEACOCK-27"));
await send("Second question"); await until("second answer", () => replies().length >= 3); await settled(id);
await send("/compact"); await until("the summary by hand", () => kinds("compaction").length === 1); await settled(id); let c = kinds("compaction"); check("manual compaction", c.length === 1 && c[0].summary?.length > 40, `${c[0]?.summary?.length ?? 0} characters`);
await send("Please read the marker file again"); await until("the tool after it", () => replies().filter((l) => say(l.message).includes("PEACOCK-27")).length >= 2); await settled(id); check("tool turn after the manual compaction", replies().filter((l) => say(l.message).includes("The file says: PEACOCK-27")).length === 2);
await send("Now fill it up"); await until("the summary by itself", () => kinds("compaction").length === 2); await settled(id); c = kinds("compaction"); check("automatic compaction", c.length === 2 && c[1].summary?.length > 40, `${c[1]?.summary?.length ?? 0} characters`);
check("no tool text in the summaries", !c.some((x) => /tool_call|toolCall|<tool/.test(x.summary)));
await send("Please read the marker file a third time"); await until("the tool after both", () => replies().filter((l) => say(l.message).includes("The file says: PEACOCK-27")).length === 3); await settled(id); check("tool turn after the automatic compaction", replies().filter((l) => say(l.message).includes("The file says: PEACOCK-27")).length === 3);
const before = lines().length, name = file()[0]; console.log("     closed in", await app.stop(), "ms");
await start(); await app.ask("select-session", target); await settled(id); s = await app.ask("state-request"); check("same thread after closing and starting again", s.selectedSessionId === id && thread(s, id)?.status === "idle", `error: ${s.lastError ?? "none"}`);
const switched = await app.ask("set-session-model", w.id, id, "sample", "sample-b"); await until("model_change", () => kinds("model_change").at(-1)?.modelId === "sample-b", 15000);
check("model switched after two compactions, saved as model_change", kinds("model_change").at(-1)?.modelId === "sample-b" && !switched.lastError, `error: ${switched.lastError ?? "none"}`);
await send("Which model are you?"); await until("the other model", () => has("Answer from sample-b")); await settled(id); check("the other model answers in the same thread", replies().at(-1).message.model === "sample-b" && has("Answer from sample-b"));
const head = lines()[0]; check("one thread file, same id, same lines before", file().length === 1 && file()[0] === name && head.id === id && lines().length > before, `cwd in the file: ${head.cwd}`);
console.log("     closed in", await app.stop(), "ms"); console.log(bad ? `${bad} FAILED` : "ALL OK"); process.exit(bad ? 1 : 0);
