import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

/** What the helper is asked to do. `salt` only marks fingerprints; it is new at every app start. */
export type PiAuthJob =
  | { readonly job: "snapshot"; readonly salt: string }
  | { readonly job: "login"; readonly salt: string; readonly providerId: string; readonly method: "oauth" | "api_key" }
  | { readonly job: "logout"; readonly salt: string; readonly providerId: string }
  | { readonly job: "test"; readonly salt: string; readonly providerId: string };

/** Fixed reasons. The provider's own text can repeat a key, so it never leaves the helper. */
export type PiAuthFailure = "rejected" | "limit" | "model" | "timeout" | "network" | "other";

export type PiAuthResult =
  | { readonly type: "result"; readonly outcome: "snapshot"; readonly snapshot: unknown }
  /** pi wrote the change to auth.json. `synced` is false when only pi's own re-reading of it failed. */
  | { readonly type: "result"; readonly outcome: "saved"; readonly synced: boolean }
  | { readonly type: "result"; readonly outcome: "cancelled" }
  | { readonly type: "result"; readonly outcome: "failed"; readonly reason: PiAuthFailure; readonly model?: string; readonly fingerprint?: string }
  | { readonly type: "result"; readonly outcome: "working"; readonly model: string; readonly fingerprint?: string }
  /** The login was replaced elsewhere while the test ran, so the answer says nothing about the current one. */
  | { readonly type: "result"; readonly outcome: "changed" };

export interface PiAuthPromptMessage {
  readonly type: "prompt";
  readonly id: string;
  readonly kind: "text" | "secret" | "select" | "manual_code";
  readonly message: string;
  readonly placeholder?: string;
  readonly options?: readonly { readonly id: string; readonly label: string }[];
}

export interface PiAuthEventMessage {
  readonly type: "event";
  readonly event: Record<string, unknown>;
}

export interface PiAuthHelperCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
}

export interface PiAuthHelperHandlers {
  /** Resolves with the answer; undefined means the user gave none. */
  readonly onPrompt?: (prompt: PiAuthPromptMessage) => Promise<string | undefined>;
  readonly onEvent?: (event: Record<string, unknown>) => void;
  readonly signal?: AbortSignal;
}

const MARKER = "__ALPI_AUTH__";

/** The Node that pi's own launcher names on its first line, when it names one by its full path. */
export function nodeFromPiEntry(cliPath: string): string {
  const firstLine = readFileSync(cliPath, "utf8").split("\n", 1)[0] ?? "";
  return /^#!(\/\S*node)\s*$/.exec(firstLine)?.[1] ?? "node";
}

/**
 * Runs one job in pi's own code, in its own process. Answers travel over stdin only. The process is never killed: it
 * may be in the middle of saving a login, so cancelling asks it to stop and then waits for its last word.
 */
export function runPiAuthHelper(
  command: PiAuthHelperCommand,
  job: PiAuthJob,
  handlers: PiAuthHelperHandlers = {},
): Promise<PiAuthResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command.command, [...command.args], { env: command.env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    let result: PiAuthResult | undefined;
    const send = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);
    const cancel = () => send({ type: "cancel" });
    child.stdin.on("error", () => undefined);
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (!line.startsWith(MARKER)) return;
      const message = JSON.parse(line.slice(MARKER.length)) as PiAuthResult | PiAuthPromptMessage | PiAuthEventMessage;
      if (message.type === "result") {
        result = message;
      } else if (message.type === "event") {
        handlers.onEvent?.(message.event);
      } else {
        void Promise.resolve(handlers.onPrompt?.(message)).then(
          (value) => (value === undefined ? cancel() : send({ type: "answer", id: message.id, value })),
          cancel,
        );
      }
    });
    child.once("error", (error) => reject(new Error(`Could not start pi's sign-in helper: ${error.message}`)));
    child.once("close", () => {
      handlers.signal?.removeEventListener("abort", cancel);
      if (result) resolve(result);
      else reject(new Error("pi's sign-in helper stopped without an answer."));
    });
    send({ type: "job", ...job });
    if (handlers.signal?.aborted) cancel();
    else handlers.signal?.addEventListener("abort", cancel, { once: true });
  });
}

/**
 * The helper itself: plain JavaScript run by pi's Node, on the Mac or inside WSL. It gets the path of pi's cli.js as its
 * only argument and one job on stdin, and ends when the job is done, cancelled, or its stdin closes.
 */
export const PI_AUTH_HELPER_SOURCE = String.raw`
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

// Cursor's first reply after a start took up to 63 s with a good login (measured 27 Dec 2026).
const TEST_LIMIT_MS = 120000;
const say = (message) =>
  new Promise((resolve) => process.stdout.write("\n" + "${MARKER}" + JSON.stringify(message) + "\n", resolve));
const readJson = (file) => {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return {}; }
};

const abort = new AbortController();
const answers = new Map();
let begin;
const received = new Promise((resolve) => { begin = resolve; });
createInterface({ input: process.stdin })
  .on("line", (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.type === "job") begin(message);
    if (message.type === "cancel") abort.abort();
    if (message.type === "answer") answers.get(message.id)?.(message.value);
  })
  .on("close", () => { abort.abort(); begin(undefined); });

const agentDir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
const cwd = process.env.ALPI_AUTH_CWD || join(homedir(), ".cache", "alamelu-pi");

function packageRoot(entry) {
  for (let dir = dirname(entry); dir !== dirname(dir); dir = dirname(dir)) {
    if (readJson(join(dir, "package.json")).name === "@earendil-works/pi-coding-agent") return dir;
  }
  throw new Error("pi package not found");
}

/** Which of the fixed reasons a raw error text means. The text itself stays here. */
function reasonFor(text) {
  // pi puts the provider's status first ("401: ..."); it says more than the words after it.
  const status = Number(/^\s*(\d{3})\b/.exec(text)?.[1]);
  if (status === 401) return "rejected";
  if (status === 402 || status === 429) return "limit";
  if ([502, 503, 504, 529].includes(status)) return "network";
  if (/quota|rate.?limit|usage limit|limit (reached|exceeded)|credit|billing/i.test(text)) return "limit";
  if (/model/i.test(text) && /\b404\b|not (found|available|supported|allowed)|does not exist|unknown|no access|permission/i.test(text)) return "model";
  if (/\b403\b|unauthori[sz]ed|forbidden|authenticat|invalid_grant|invalid.{0,20}(key|token)|expired|not configured|no api key|log ?in/i.test(text)) return "rejected";
  if (/time[d]?.?out/i.test(text)) return "timeout";
  if (/fetch failed|ENOTFOUND|ECONN|EAI_AGAIN|network|socket|connection|overloaded/i.test(text)) return "network";
  return "other";
}
const textOf = (error) => [error?.message, error?.cause?.message, error?.cause?.code].filter(Boolean).join(" ");

/** Marks a login without revealing it: same mark, same login, for as long as the app runs. */
function fingerprint(providerId, salt) {
  const entry = readJson(join(agentDir, "auth.json"))[providerId]
    ?? readJson(join(agentDir, "models.json")).providers?.[providerId];
  return entry && createHash("sha256").update(salt).update(JSON.stringify(entry)).digest("hex");
}

async function snapshot(pi, runtime, salt) {
  // pi's own rule; it reads nothing but the model. Left out when a later pi has it no more.
  const levels = (model) => {
    try { return pi.AgentSession.prototype.getAvailableThinkingLevels.call({ model }); } catch { return undefined; }
  };
  const credentials = (await runtime.listCredentials()).map(({ providerId, type }) => ({ providerId, type }));
  const providers = runtime.getProviders().map((provider) => {
    const { oauth, apiKey } = provider.auth ?? {};
    const status = runtime.getProviderAuthStatus(provider.id);
    return {
      id: provider.id,
      name: provider.name || provider.id,
      ...(oauth ? { oauthName: oauth.name || oauth.loginLabel || provider.name || provider.id } : {}),
      authStatus: { configured: status?.configured === true, source: status?.source, label: status?.label },
      apiKeySetupSupported: typeof apiKey?.login === "function",
    };
  });
  const models = runtime.getModels().map((model) => ({
    providerId: model.provider, modelId: model.id, api: model.api, contextWindow: model.contextWindow, thinkingLevels: levels(model),
  }));
  const fingerprints = Object.fromEntries(providers.map(({ id }) => [id, fingerprint(id, salt)]));
  return { type: "result", outcome: "snapshot", snapshot: { providers, credentials, models, fingerprints } };
}

let prompts = 0;
const interaction = {
  signal: abort.signal,
  notify: (event) => { void say({ type: "event", event }); },
  prompt: (prompt) => new Promise((resolve, reject) => {
    const id = String(++prompts);
    const signals = [abort.signal, prompt.signal].filter(Boolean);
    const stop = () => { answers.delete(id); reject(new Error("cancelled")); };
    if (signals.some((signal) => signal.aborted)) return stop();
    for (const signal of signals) signal.addEventListener("abort", stop, { once: true });
    answers.set(id, (value) => {
      answers.delete(id);
      for (const signal of signals) signal.removeEventListener("abort", stop);
      resolve(value);
    });
    void say({
      type: "prompt", id, kind: prompt.type, message: prompt.message, placeholder: prompt.placeholder,
      options: prompt.options?.map((option) => ({ id: option.id, label: option.label })),
    });
  }),
};

async function change(pi, action) {
  try {
    await action();
    return { type: "result", outcome: "saved", synced: true };
  } catch (error) {
    if (error instanceof pi.CredentialSynchronizationError) return { type: "result", outcome: "saved", synced: false };
    if (abort.signal.aborted) return { type: "result", outcome: "cancelled" };
    return { type: "result", outcome: "failed", reason: reasonFor(textOf(error)) };
  }
}

/** The default model if it is this provider's; else its "auto" (Cursor); else the cheapest priced one, the user's own models.json entries first. */
function modelToTest(services, providerId) {
  const { modelRuntime: runtime, settingsManager: settings } = services;
  const usable = runtime.getAvailableSnapshot()
    .filter((model) => model.provider === providerId)
    .map((model) => runtime.getPhysicalModel(providerId, model.id))
    .filter(Boolean);
  const chosen = settings.getDefaultProvider() === providerId && usable.find((model) => model.id === settings.getDefaultModel());
  if (chosen) return chosen;
  const auto = usable.find((model) => model.id === "auto");
  if (auto) return auto;
  const own = readJson(join(agentDir, "models.json")).providers?.[providerId]?.models;
  const listed = usable.filter((model) => Array.isArray(own) && own.some((entry) => entry?.id === model.id));
  const price = (model) => (model.cost?.input ?? 0) + (model.cost?.output ?? 0) || Infinity;
  return (listed.length ? listed : usable).reduce((best, model) => (best && price(best) <= price(model) ? best : model), undefined);
}

/** One short message, once: pi's retries are switched off in memory only, and nothing is saved. */
async function test(pi, services, providerId, salt) {
  const failed = (reason, model) => ({
    type: "result", outcome: "failed", reason, model: model?.id, fingerprint: fingerprint(providerId, salt),
  });
  const model = modelToTest(services, providerId);
  if (!model) return failed(services.modelRuntime.getProviderAuthStatus(providerId)?.configured ? "model" : "rejected");
  try {
    // Renews an expired subscription first, so that the renewal does not look like a changed login below.
    if (!(await services.modelRuntime.getAuth(model, { signal: abort.signal }))) return failed("rejected", model);
  } catch (error) {
    return abort.signal.aborted ? { type: "result", outcome: "cancelled" } : failed(reasonFor(textOf(error)), model);
  }
  const before = fingerprint(providerId, salt);
  services.settingsManager.applyOverrides({ retry: { enabled: false, provider: { maxRetries: 0 } } });
  const { session } = await pi.createAgentSessionFromServices({
    services, sessionManager: pi.SessionManager.inMemory(cwd), model, thinkingLevel: "off", noTools: "all",
  });
  let answer;
  let timedOut = false;
  session.subscribe((event) => {
    if (event.type === "message_end" && event.message.role === "assistant") answer = event.message;
  });
  const stop = () => { void session.abort(); };
  const limit = setTimeout(() => { timedOut = true; stop(); }, TEST_LIMIT_MS);
  abort.signal.addEventListener("abort", stop, { once: true });
  let thrown;
  try {
    await session.bindExtensions({});
    if (!abort.signal.aborted) await session.prompt("Reply with OK");
  } catch (error) {
    thrown = error;
  }
  clearTimeout(limit);
  if (session.extensionRunner.hasHandlers("session_shutdown")) {
    await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
  }
  session.dispose();
  if (abort.signal.aborted) return { type: "result", outcome: "cancelled" };
  if (fingerprint(providerId, salt) !== before) return { type: "result", outcome: "changed" };
  if (timedOut) return failed("timeout", model);
  if (thrown || !answer || answer.stopReason === "error" || answer.stopReason === "aborted") {
    return failed(reasonFor(thrown ? textOf(thrown) : (answer?.errorMessage ?? "")), model);
  }
  return { type: "result", outcome: "working", model: model.id, fingerprint: before };
}

let modelRuntime;
async function run(job) {
  mkdirSync(cwd, { recursive: true });
  process.chdir(cwd);
  const pi = await import(pathToFileURL(join(packageRoot(process.argv[1]), "dist", "index.js")).href);
  modelRuntime = await pi.ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: join(agentDir, "models.json"),
    allowModelNetwork: false,
  });
  const services = await pi.createAgentSessionServices({
    cwd, agentDir, modelRuntime,
    resourceLoaderOptions: { noContextFiles: true, noSkills: true, noPromptTemplates: true, noThemes: true },
  });
  if (job.job === "snapshot") return snapshot(pi, modelRuntime, job.salt);
  if (job.job === "test") return test(pi, services, job.providerId, job.salt);
  if (job.job === "logout") return change(pi, () => modelRuntime.logout(job.providerId));
  return change(pi, () => modelRuntime.login(job.providerId, job.method, interaction));
}

const job = await received;
if (job) {
  // A login, log-out or test reports for itself whether it was cancelled; a snapshot has nothing to finish.
  const stopped = new Promise((resolve) => {
    if (job.job === "snapshot") abort.signal.addEventListener("abort", () => resolve({ type: "result", outcome: "cancelled" }), { once: true });
  });
  const result = await Promise.race([run(job), stopped])
    .catch((error) => ({ type: "result", outcome: "failed", reason: reasonFor(textOf(error)) }));
  await modelRuntime?.settleCredentialWrites();
  await say(result);
}
process.exit(0);
`;
