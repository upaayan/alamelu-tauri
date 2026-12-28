// The app's own store and driver, bundled from the sources and wired like main.ts, with a made-up pi. Nothing here
// touches the real HOME, the real pi settings or a model. Every start() is a module of its own, as after a restart.
import { build } from "esbuild";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const bed = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "alamelu-store-")));
process.env.HOME = path.join(bed, "home");
fs.mkdirSync(process.env.HOME);
const bundle = path.join(bed, "app.mjs");
await build({
  stdin: {
    contents: `export { DesktopAppStore } from "./app-store"; export { RpcDesktopDriver } from "./rpc-desktop-driver"; export { ExternalPiRuntimeSupervisor } from "./external-pi-runtime-supervisor"; export { JsonCatalogStore } from "@alamelu-pi/catalogs";`,
    resolveDir: path.join(repo, "apps/desktop/electron"),
    loader: "ts",
  },
  outfile: bundle, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "error",
  external: ["electron", "node-pty"],
  banner: { js: "import { createRequire as bedRequire } from 'node:module'; const require = bedRequire(import.meta.url);" },
  // The packages' sources, so that a test never runs on an old build of them.
  plugins: [{ name: "package-sources", setup: ({ onResolve }) => onResolve({ filter: /^@alamelu-pi\// }, ({ path: name }) => {
    const [, pkg, entry = "index"] = name.split("/");
    return { path: path.join(repo, "packages", pkg, "src", `${entry}.ts`) };
  }) }],
});

let starts = 0;
export const loadApp = () => import(`${pathToFileURL(bundle)}?start=${++starts}`);
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function until(check, what, ms = 3000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(5)) {
    const found = await check();
    if (found) return found;
  }
  throw new Error(`waited in vain for: ${what}`);
}

/** A made-up pi. `answers[type]` may replace its answer to a command: a function (command) => data, or throw / { error }. */
export class MadeUpPi {
  constructor({ sessionId, workspace }, answers) {
    Object.assign(this, { sessionId: sessionId ?? randomUUID(), workspace, answers, listeners: new Set(), asked: [], prompts: [], closed: false });
  }
  onEvent(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(event) {
    for (const listener of [...this.listeners]) listener(event);
  }
  async close() {
    this.closed = true;
  }
  async sendCommand(command, id) {
    this.asked.push(command);
    if (this.closed) throw new Error("RPC client is closed");
    const answer = await (this.answers[command.type]?.(command, this) ?? this.usual(command));
    return answer?.error
      ? { type: "response", id, command: command.type, success: false, error: answer.error }
      : { type: "response", id, command: command.type, success: true, ...(answer ? { data: answer } : {}) };
  }
  usual(command) {
    switch (command.type) {
      case "get_state":
        return { sessionId: this.sessionId, model: { provider: "p1", id: "m1" }, thinkingLevel: "medium", ...(this.name ? { sessionName: this.name } : {}) };
      case "get_commands":
        return { commands: [] };
      case "set_session_name":
        this.name = command.name;
        return undefined;
      case "prompt":
        this.prompts.push(command.message);
        this.emit({ type: "agent_start" });
        return undefined;
      case "get_session_stats":
        return { error: "none" };
      default:
        return undefined;
    }
  }
  /** One answer, and the end of the run. */
  reply(text) {
    this.emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: text } });
    this.emit({ type: "message_end", message: { role: "assistant", stopReason: "stop" } });
    this.emit({ type: "agent_settled" });
  }
}

const settings = { enabledModelPatterns: [], enableSkillCommands: true, autoCompactionEnabled: true };
const seenWindow = { isDestroyed: () => false, isMinimized: () => false, isVisible: () => true, isFocused: () => true };

/** A computer of its own: folders, saved files. start() starts the app on it, as often as wanted. */
export function computer() {
  const root = fs.mkdtempSync(path.join(bed, "computer-"));
  const dir = (...names) => {
    const made = path.join(root, ...names);
    fs.mkdirSync(made, { recursive: true });
    return fs.realpathSync(made);
  };
  const userDataDir = dir("window");
  const file = (name) => path.join(userDataDir, name);
  const read = (name) => JSON.parse(fs.readFileSync(file(name), "utf8"));
  return {
    folder: (name) => dir("projects", name),
    file,
    uiState: () => read("ui-state.json"),
    catalog: () => read("catalogs.json"),
    savedRows: (id) => {
      const names = fs.existsSync(file("transcripts")) ? fs.readdirSync(file("transcripts")) : [];
      const name = names.find((entry) => decodeURIComponent(entry).endsWith(`:${id}.json`));
      return name && read(path.join("transcripts", name)).transcript;
    },
    async start({ answers = {}, runtime = {}, window = seenWindow, initialize = true } = {}) {
      const { DesktopAppStore, RpcDesktopDriver } = await loadApp();
      const pis = [];
      const sessionDir = dir("window", "sessions");
      const driver = new RpcDesktopDriver({
        piBin: "/usr/bin/false", agentDir: dir("agent"), sessionDir, userDataDir, labWorkspace: dir("lab"), expectedLabWorkspaceRoot: dir("lab"),
        catalogFilePath: file("catalogs.json"), allowRealPiState: true, allowProductionUserData: true, allowRealWorkspace: true,
        rpcClientFactory: (options) => {
          pis.push(new MadeUpPi(options, answers));
          return pis.at(-1);
        },
      });
      const current = { ...settings };
      const snapshot = async (workspace) => ({ workspace, providers: [], models: [], skills: [], extensions: [], settings: { ...current } });
      const set = (change) => async (workspace, value) => {
        Object.assign(current, change(value));
        return snapshot(workspace);
      };
      Object.assign(driver, {
        runtimeSupervisor: {
          getRuntimeSnapshot: snapshot, refreshRuntime: snapshot, setDefaultModel: snapshot, setDefaultThinkingLevel: snapshot,
          setScopedModelPatterns: set((enabledModelPatterns) => ({ enabledModelPatterns })),
          setEnableSkillCommands: set((enableSkillCommands) => ({ enableSkillCommands })),
          setAutoCompaction: set((autoCompactionEnabled) => ({ autoCompactionEnabled })),
          getGlobalModelSettings: async () => ({ enabledModelPatterns: [] }), shutdown: async () => undefined, ...runtime,
        },
      });
      const store = new DesktopAppStore({
        userDataDir, initialWorkspacePaths: [], enableNoRepositoryWorkspace: false, getWindow: () => window, driver, sessionDir,
      });
      if (initialize) await store.initialize();
      const pi = (id) => pis.filter((client) => client.sessionId === id).at(-1);
      const thread = (id) => store.state.workspaces.flatMap((workspace) => workspace.sessions).find((session) => session.id === id);
      return {
        store, driver, pis, pi, thread,
        onScreen: () => thread(store.state.selectedSessionId)?.title,
        rows: (id) => (store.sessionState.transcriptCache.get(`${thread(id) && store.state.workspaces.find((w) => w.sessions.some((s) => s.id === id)).id}:${id}`) ?? [])
          .map((row) => row.text ?? row.label),
        make: async (workspaceId, title) => (await store.createSession({ workspaceId, title })).selectedSessionId,
        /** A run from his message to pi's answer. */
        ask: async (id, message, answer) => {
          await store.submitComposer(message);
          pi(id).reply(answer);
          await until(() => thread(id).status === "idle", `the end of ${message}`);
        },
      };
    },
  };
}
