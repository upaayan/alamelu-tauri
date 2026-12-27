import { readFileSync } from "node:fs";
import { access, constants, realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { buildPiRpcPathEnv, buildWslPathEnvironment, isWslPiExecutable } from "@alamelu-pi/pi-rpc-driver";
import type { RuntimeLoginCallbacks } from "@alamelu-pi/session-driver/runtime-types";
import {
  nodeFromPiEntry,
  PI_AUTH_HELPER_SOURCE,
  runPiAuthHelper,
  type PiAuthHelperCommand,
  type PiAuthHelperHandlers,
  type PiAuthJob,
  type PiAuthPromptMessage,
  type PiAuthResult,
} from "./pi-auth-helper";

export interface ExternalPiAuthStatus {
  readonly configured: boolean;
  readonly source?: string;
  readonly label?: string;
}

export interface ExternalPiProvider {
  readonly id: string;
  readonly name: string;
  /** Set when pi offers a subscription sign-in; the name pi shows for it. */
  readonly oauthName?: string;
  readonly apiKeySetupSupported: boolean;
  readonly authStatus: ExternalPiAuthStatus;
}

export interface ExternalPiCredential {
  readonly providerId: string;
  readonly type: "oauth" | "api_key";
}

export interface ExternalPiModelMetadata {
  readonly providerId: string;
  readonly modelId: string;
  readonly api?: string;
  readonly contextWindow?: number;
  readonly thinkingLevels?: readonly string[];
}

/** What pi, with the user's extensions loaded, knows about providers and logins. Holds no key or token. */
export interface ExternalPiAuthSnapshot {
  readonly providers: readonly ExternalPiProvider[];
  readonly credentials: readonly ExternalPiCredential[];
  readonly models: readonly ExternalPiModelMetadata[];
  /** A salted mark per provider set up in pi's own files, to notice that a login was replaced. */
  readonly fingerprints: Readonly<Record<string, string>>;
}

export const EMPTY_PI_AUTH_SNAPSHOT: ExternalPiAuthSnapshot = { providers: [], credentials: [], models: [], fingerprints: {} };

const SNAPSHOT_LIMIT_MS = 60_000;
const PI_PACKAGE_NAME = "@earendil-works/pi-coding-agent";

/**
 * Pi's cli.js behind the resolved Pi executable. Three layouts: the unbundled `<root>/dist/cli.js` (npm with the
 * launcher re-pointed), npm's own `<root>/dist/bundle/cli.js`, and Homebrew's wrapper script `<keg>/bin/pi`, whose
 * package sits in `<keg>/libexec/lib/node_modules/@earendil-works/pi-coding-agent`.
 */
export function externalPiEntryPath(resolvedPiBin: string): string {
  const binDir = dirname(resolvedPiBin);
  if (basename(resolvedPiBin) === "cli.js") {
    if (basename(binDir) === "dist") return resolvedPiBin;
    if (basename(binDir) === "bundle" && basename(dirname(binDir)) === "dist") return resolvedPiBin;
  } else if (basename(resolvedPiBin) === "pi" && basename(binDir) === "bin") {
    const root = join(dirname(binDir), "libexec", "lib", "node_modules", ...PI_PACKAGE_NAME.split("/"));
    try {
      const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: unknown };
      if (manifest.name === PI_PACKAGE_NAME) return join(root, "dist", "bundle", "cli.js");
    } catch {
      // Not a Homebrew keg holding Pi.
    }
  }
  throw new Error(`Installed Pi executable has an unsupported layout: ${resolvedPiBin}`);
}

// Runs under the Node named on the first line of pi's cli.js when it is a full path, else under the `node` on PATH. The
// helper travels as base64, so no quote or backslash in it has to survive the trip through wsl.exe.
const WSL_HELPER_LAUNCH = [
  'pi_path="$(readlink -f "$(command -v pi)")"',
  "node_path=node",
  'IFS= read -r first < "$pi_path"',
  "case \"$first\" in *' '*) ;; '#!/'*node) node_path=\"${first:2}\" ;; esac",
  'exec "$node_path" --input-type=module -e "$(printf %s "$1" | base64 -d)" "$pi_path"',
].join("; ");

export interface ExternalPiAuthOptions {
  readonly piBin: string;
  readonly agentDir: string;
  /** A folder of the app's own to run in; pi and its extensions may leave cache files there. */
  readonly workDir: string;
  readonly env?: NodeJS.ProcessEnv;
}

/** The command that starts the helper: pi's own Node on this machine, or the same thing inside WSL. */
export async function piAuthHelperCommand(options: ExternalPiAuthOptions): Promise<PiAuthHelperCommand> {
  const env: NodeJS.ProcessEnv = { ...process.env, ...options.env, PI_CODING_AGENT_DIR: options.agentDir };
  if (isWslPiExecutable(options.piBin)) {
    return {
      command: options.piBin,
      args: ["--exec", "bash", "-lic", WSL_HELPER_LAUNCH, "alamelu-pi-auth", Buffer.from(PI_AUTH_HELPER_SOURCE).toString("base64")],
      env: buildWslPathEnvironment(env, ["PI_CODING_AGENT_DIR"]),
    };
  }
  await access(options.piBin, constants.X_OK);
  const resolved = await realpath(options.piBin);
  const entry = externalPiEntryPath(resolved);
  return {
    command: nodeFromPiEntry(entry),
    args: ["--input-type=module", "-e", PI_AUTH_HELPER_SOURCE, entry],
    env: { ...env, PATH: buildPiRpcPathEnv(options.piBin, resolved, env.PATH), ALPI_AUTH_CWD: options.workDir },
  };
}

/** Pi's logins, read and changed only by pi's own code in the helper process. */
export class ExternalPiAuth {
  private readonly running = new Map<Promise<unknown>, AbortController>();

  constructor(
    private readonly options: ExternalPiAuthOptions,
    private readonly salt: string,
  ) {}

  async snapshot(): Promise<ExternalPiAuthSnapshot> {
    const result = await this.run({ job: "snapshot", salt: this.salt }, { signal: AbortSignal.timeout(SNAPSHOT_LIMIT_MS) });
    if (result.outcome !== "snapshot") throw new Error("pi could not list its providers.");
    return result.snapshot as ExternalPiAuthSnapshot;
  }

  login(providerId: string, method: "oauth" | "api_key", callbacks: RuntimeLoginCallbacks): Promise<PiAuthResult> {
    return this.run({ job: "login", salt: this.salt, providerId, method }, {
      onPrompt: (prompt) => answerPrompt(prompt, callbacks),
      onEvent: (event) => forwardEvent(event, callbacks),
      ...(callbacks.signal ? { signal: callbacks.signal } : {}),
    });
  }

  logout(providerId: string): Promise<PiAuthResult> {
    return this.run({ job: "logout", salt: this.salt, providerId });
  }

  test(providerId: string): Promise<PiAuthResult> {
    return this.run({ job: "test", salt: this.salt, providerId });
  }

  /** Asks every helper still running to stop, and resolves when they have ended and pi has saved what it was saving. */
  async shutdown(): Promise<void> {
    for (const controller of this.running.values()) controller.abort();
    await Promise.allSettled([...this.running.keys()]);
  }

  private run(job: PiAuthJob, handlers: PiAuthHelperHandlers = {}): Promise<PiAuthResult> {
    const controller = new AbortController();
    const signal = handlers.signal ? AbortSignal.any([handlers.signal, controller.signal]) : controller.signal;
    const task = piAuthHelperCommand(this.options)
      .then((command) => runPiAuthHelper(command, job, { ...handlers, signal }))
      .finally(() => this.running.delete(task));
    this.running.set(task, controller);
    return task;
  }
}

async function answerPrompt(prompt: PiAuthPromptMessage, callbacks: RuntimeLoginCallbacks): Promise<string | undefined> {
  if (prompt.kind === "select" && callbacks.onSelect) {
    return callbacks.onSelect({ message: prompt.message, options: prompt.options ?? [] });
  }
  if (prompt.kind === "manual_code" && callbacks.onManualCodeInput) {
    return callbacks.onManualCodeInput();
  }
  return callbacks.onPrompt({
    message: prompt.message,
    ...(prompt.placeholder ? { placeholder: prompt.placeholder } : {}),
    ...(prompt.kind === "secret" ? { secret: true } : {}),
  });
}

function forwardEvent(event: Record<string, unknown>, callbacks: RuntimeLoginCallbacks): void {
  const { type, url, instructions, userCode, verificationUri, intervalSeconds, expiresInSeconds, message } = event;
  const ignoreFailure = (step: void | Promise<void>) => void Promise.resolve(step).catch(() => undefined);
  if (type === "auth_url" && typeof url === "string") {
    ignoreFailure(callbacks.onAuth({ url, ...(typeof instructions === "string" ? { instructions } : {}) }));
  } else if (type === "device_code" && typeof userCode === "string" && typeof verificationUri === "string") {
    ignoreFailure(callbacks.onDeviceCode?.({
      userCode,
      verificationUri,
      ...(typeof intervalSeconds === "number" ? { intervalSeconds } : {}),
      ...(typeof expiresInSeconds === "number" ? { expiresInSeconds } : {}),
    }));
  } else if ((type === "progress" || type === "info") && typeof message === "string") {
    ignoreFailure(callbacks.onProgress?.(message));
  }
}
