import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, chmod, mkdir, readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  buildPiRpcPathEnv,
  buildWslPathEnvironment,
  isWslPiExecutable,
  resolvePiRpcSpawnCommand,
} from "@alamelu-pi/pi-rpc-driver";
import type { WorkspaceRef } from "@alamelu-pi/session-driver";
import type {
  ModelSettingsSnapshot,
  RuntimeAuthFailure,
  RuntimeExtensionRecord,
  RuntimeLoginCallbacks,
  RuntimeModelRecord,
  RuntimeProviderRecord,
  RuntimeProviderTest,
  RuntimeSettingsSnapshot,
  RuntimeSkillRecord,
  RuntimeSnapshot,
} from "@alamelu-pi/session-driver/runtime-types";
import type { DesktopRuntimeSupervisor } from "./desktop-driver";
import { unsupportedRpcDesktopOperation } from "./desktop-driver";
import {
  EMPTY_PI_AUTH_SNAPSHOT,
  ExternalPiAuth,
  type ExternalPiAuthSnapshot,
  type ExternalPiAuthStatus,
} from "./external-pi-auth-bridge";
import { parsePiListModels } from "./external-pi-model-parser";

const LIST_MODELS_TIMEOUT_MS = 30_000;
const SETTINGS_WRITE_MODE = 0o600;

interface ExternalPiRuntimeSupervisorOptions {
  readonly piBin: string;
  readonly agentDir: string;
  readonly userDataDir: string;
  readonly env?: NodeJS.ProcessEnv;
}

const PI_THINKING_SUFFIX = /:(off|minimal|low|medium|high|xhigh|max)$/;

function isPlainModelId(pattern: string): boolean {
  return pattern.includes("/") && !/[*?[]/.test(pattern) && !PI_THINKING_SUFFIX.test(pattern);
}

const LOGIN_FAILURES: Record<RuntimeAuthFailure, string> = {
  rejected: "The provider did not accept this login.",
  limit: "The provider says a limit is reached.",
  model: "The provider did not accept this login.",
  timeout: "The provider did not answer in time.",
  network: "The provider could not be reached.",
  other: "The sign-in did not finish.",
};

export class ExternalPiRuntimeSupervisor implements DesktopRuntimeSupervisor {
  private listModelsInFlight: Promise<string> | undefined;
  private authInFlight: Promise<ExternalPiAuthSnapshot> | undefined;
  private lastAuth: ExternalPiAuthSnapshot | undefined;
  private authOutOfDate = false;
  /** Results of pressed tests, only for as long as the app runs and the login stays the same. */
  private readonly tests = new Map<string, { readonly result: RuntimeProviderTest; readonly fingerprint: string | undefined }>();
  private readonly loginChanges = new Map<string, number>();
  private piAuth: ExternalPiAuth | undefined;

  constructor(private readonly options: ExternalPiRuntimeSupervisorOptions) {}

  async getRuntimeSnapshot(workspace: WorkspaceRef): Promise<RuntimeSnapshot> {
    return this.buildSnapshot(workspace);
  }

  async refreshRuntime(workspace: WorkspaceRef): Promise<RuntimeSnapshot> {
    const snapshot = await this.buildSnapshot(workspace);
    // As upstream pi-gui's refresh did: when none of the enabled models can be picked, turn on the models
    // of every signed-in provider, so a provider connected since the last look becomes usable.
    const patterns = snapshot.settings.enabledModelPatterns;
    if (patterns.length === 0) return snapshot;
    // pi also reads globs ("anthropic/*"), bare ids and a ":high"-style suffix (model-resolver.js). The exact
    // test below cannot judge those, so such a list is left as it is rather than having models added to it.
    if (!patterns.every(isPlainModelId)) return snapshot;
    const isSelectable = (model: RuntimeModelRecord) => model.available && patterns.includes(`${model.providerId}/${model.modelId}`);
    if (snapshot.models.some(isSelectable)) return snapshot;
    const signedIn = new Set(snapshot.providers.filter((provider) => provider.hasAuth).map((provider) => provider.id));
    const merged = [
      ...new Set([
        ...patterns,
        ...snapshot.models
          .filter((model) => model.available && signedIn.has(model.providerId))
          .map((model) => `${model.providerId}/${model.modelId}`),
      ]),
    ];
    return merged.length === patterns.length ? snapshot : this.setScopedModelPatterns(workspace, merged);
  }

  async getGlobalModelSettings(_workspace: WorkspaceRef): Promise<ModelSettingsSnapshot> {
    const globalSettings = await this.readSettings();
    return modelSettingsFromRecord(globalSettings);
  }

  async login(providerId: string, callbacks: RuntimeLoginCallbacks): Promise<{ readonly firstLogin: boolean }> {
    const known = this.lastAuth && !this.authOutOfDate ? this.lastAuth : await this.auth().snapshot();
    const provider = known.providers.find((entry) => entry.id === providerId);
    const methods = [
      ...(provider?.oauthName ? [{ id: "oauth", label: "Subscription" }] : []),
      ...(provider?.apiKeySetupSupported ? [{ id: "api_key", label: "API key" }] : []),
    ];
    const chosen = methods.length > 1
      ? await callbacks.onSelect?.({ message: "How do you want to connect?", options: methods })
      : methods[0]?.id;
    if (methods.length === 0) throw new Error(`Pi offers no sign-in for ${provider?.name ?? providerId}.`);
    if (!chosen) throw new Error("Login cancelled.");
    const result = await this.auth().login(providerId, chosen === "oauth" ? "oauth" : "api_key", callbacks);
    if (result.outcome === "cancelled") throw new Error("Login cancelled.");
    const hadLogin = known.credentials.some((credential) => credential.providerId === providerId);
    if (result.outcome !== "saved") {
      const reason = LOGIN_FAILURES[result.outcome === "failed" ? result.reason : "other"];
      throw new Error(hadLogin ? `${reason} Your earlier login is unchanged.` : reason);
    }
    this.forgetTest(providerId);
    return { firstLogin: !hadLogin };
  }

  async logout(providerId: string): Promise<void> {
    const result = await this.auth().logout(providerId);
    if (result.outcome !== "saved") throw new Error("Pi could not log out. The login is unchanged.");
    this.forgetTest(providerId);
  }

  async testProvider(providerId: string): Promise<RuntimeProviderTest | undefined> {
    const changesBefore = this.loginChanges.get(providerId) ?? 0;
    this.tests.delete(providerId);
    const answer = await this.auth().test(providerId);
    if (answer.outcome !== "working" && answer.outcome !== "failed") return undefined;
    if ((this.loginChanges.get(providerId) ?? 0) !== changesBefore) return undefined;
    const result: RuntimeProviderTest = {
      working: answer.outcome === "working",
      testedAt: new Date().toISOString(),
      ...(answer.outcome === "failed" ? { reason: answer.reason } : {}),
      ...(answer.model ? { model: answer.model } : {}),
    };
    this.tests.set(providerId, { result, fingerprint: answer.fingerprint });
    return result;
  }

  /** Stops sign-ins and tests still running and waits until pi has saved what it was saving. */
  shutdown(): Promise<void> {
    return this.piAuth?.shutdown() ?? Promise.resolve();
  }

  private forgetTest(providerId: string): void {
    this.tests.delete(providerId);
    this.loginChanges.set(providerId, (this.loginChanges.get(providerId) ?? 0) + 1);
    // Anything read before the change is out of date, including a read that is still under way.
    this.authOutOfDate = true;
    this.authInFlight = undefined;
    this.listModelsInFlight = undefined;
  }

  async setDefaultModel(workspace: WorkspaceRef, selection: { readonly provider: string; readonly modelId: string }): Promise<RuntimeSnapshot> {
    await this.updateSettings((settings) => ({
      ...settings,
      defaultProvider: selection.provider,
      defaultModel: selection.modelId,
    }));
    return this.buildSnapshot(workspace);
  }

  async setDefaultThinkingLevel(workspace: WorkspaceRef, thinkingLevel: RuntimeSettingsSnapshot["defaultThinkingLevel"]): Promise<RuntimeSnapshot> {
    await this.updateSettings((settings) => {
      const next = { ...settings };
      if (thinkingLevel) {
        next.defaultThinkingLevel = thinkingLevel;
      } else {
        delete next.defaultThinkingLevel;
      }
      return next;
    });
    return this.buildSnapshot(workspace);
  }

  async setEnableSkillCommands(workspace: WorkspaceRef, enabled: boolean): Promise<RuntimeSnapshot> {
    await this.updateSettings((settings) => ({
      ...settings,
      enableSkillCommands: enabled,
    }));
    return this.buildSnapshot(workspace);
  }

  /**
   * Writes pi's global auto-compaction switch — the same setting the `pi` CLI reads,
   * so this is deliberately not an app-local preference that could drift from it.
   */
  async setAutoCompaction(workspace: WorkspaceRef, enabled: boolean): Promise<RuntimeSnapshot> {
    await this.updateSettings((settings) => {
      const compaction = typeof settings.compaction === "object" && settings.compaction !== null
        ? (settings.compaction as Record<string, unknown>)
        : {};
      return { ...settings, compaction: { ...compaction, enabled } };
    });
    return this.buildSnapshot(workspace);
  }

  async setScopedModelPatterns(workspace: WorkspaceRef, patterns: readonly string[]): Promise<RuntimeSnapshot> {
    await this.updateSettings((settings) => ({
      ...settings,
      enabledModels: [...patterns],
    }));
    return this.buildSnapshot(workspace);
  }

  setSkillEnabled(_workspace: WorkspaceRef, _filePath: string, _enabled: boolean): Promise<RuntimeSnapshot> {
    return Promise.reject(unsupportedRpcDesktopOperation("external pi runtime setSkillEnabled"));
  }

  setExtensionEnabled(_workspace: WorkspaceRef, _filePath: string, _enabled: boolean): Promise<RuntimeSnapshot> {
    return Promise.reject(unsupportedRpcDesktopOperation("external pi runtime setExtensionEnabled"));
  }

  private async buildSnapshot(workspace: WorkspaceRef): Promise<RuntimeSnapshot> {
    const [settings, modelsJson, listOutput, auth] = await Promise.all([
      this.readSettings(),
      readJsonRecord(join(this.options.agentDir, "models.json")),
      this.runListModels(),
      this.authForSnapshot(),
    ]);
    const rows = parsePiListModels(listOutput);
    const customLabels = customModelLabels(modelsJson);
    const providerIds = new Set<string>();
    for (const row of rows) {
      providerIds.add(row.providerId);
    }
    for (const provider of Object.keys(readRecord(modelsJson.providers))) {
      providerIds.add(provider);
    }
    for (const model of auth.models) {
      providerIds.add(model.providerId);
    }
    for (const credential of auth.credentials) {
      providerIds.add(credential.providerId);
    }
    for (const provider of auth.providers) {
      if (provider.oauthName) providerIds.add(provider.id);
    }
    if (typeof settings.defaultProvider === "string") {
      providerIds.add(settings.defaultProvider);
    }

    const metadataByKey = new Map(
      auth.models.map((entry) => [`${entry.providerId}/${entry.modelId}`, entry]),
    );
    const providers = [...providerIds].sort().map((providerId) => {
      const test = this.tests.get(providerId);
      if (test && test.fingerprint !== auth.fingerprints[providerId]) this.tests.delete(providerId);
      return providerRecord(providerId, auth, this.tests.get(providerId)?.result);
    });
    const providerById = new Map(providers.map((provider) => [provider.id, provider]));
    const models = rows
      .map<RuntimeModelRecord>((row) => {
        const provider = providerById.get(row.providerId);
        const metadata = metadataByKey.get(`${row.providerId}/${row.modelId}`);
        return {
          providerId: row.providerId,
          providerName: provider?.name ?? row.providerId,
          modelId: row.modelId,
          label: customLabels.get(`${row.providerId}/${row.modelId}`) ?? row.modelId,
          available: true,
          authType: provider?.authType ?? "none",
          reasoning: row.reasoning,
          supportsImages: row.supportsImages,
          ...(metadata?.contextWindow !== undefined ? { contextWindow: metadata.contextWindow } : {}),
          ...(metadata?.api !== undefined ? { api: metadata.api } : {}),
          ...(metadata?.thinkingLevels ? { thinkingLevels: metadata.thinkingLevels } : {}),
        };
      })
      .sort((left, right) =>
        left.providerId === right.providerId
          ? left.modelId.localeCompare(right.modelId)
          : left.providerId.localeCompare(right.providerId),
      );

    return {
      workspace,
      providers,
      models,
      skills: [] satisfies RuntimeSkillRecord[],
      extensions: [] satisfies RuntimeExtensionRecord[],
      settings: runtimeSettingsFromRecord(settings),
    };
  }

  private async runPi(args: readonly string[]): Promise<string> {
    // Metadata probes can start CodeGraph helpers; never inherit the signed app's cwd.
    const cwd = join(this.options.userDataDir, "runtime-metadata");
    await mkdir(cwd, { recursive: true });
    const resolvedPiBin = await realPiPath(this.options.piBin);
    const command = resolvePiRpcSpawnCommand(this.options.piBin, resolvedPiBin);
    const baseEnv = {
      ...process.env,
      ...this.options.env,
      PATH: buildPiRpcPathEnv(this.options.piBin, resolvedPiBin, this.options.env?.PATH ?? process.env.PATH),
      PI_CODING_AGENT_DIR: this.options.agentDir,
    };
    const env = isWslPiExecutable(resolvedPiBin)
      ? buildWslPathEnvironment(baseEnv, ["PI_CODING_AGENT_DIR"])
      : baseEnv;
    return new Promise((resolve, reject) => {
      execFile(command.command, [...command.args, ...args], {
        cwd,
        env,
        timeout: LIST_MODELS_TIMEOUT_MS,
        maxBuffer: 8 * 1024 * 1024,
      }, (error, stdout, stderr) => {
        if (error) {
          reject(new Error(`pi ${args.join(" ")} failed: ${error.message}${stderr ? `\n${stderr}` : ""}`));
          return;
        }
        resolve(stdout);
      });
    });
  }

  private readSettings(): Promise<Record<string, unknown>> {
    return readJsonRecord(join(this.options.agentDir, "settings.json"));
  }

  private runListModels(): Promise<string> {
    if (this.listModelsInFlight) {
      return this.listModelsInFlight;
    }

    const request = this.runPi(["--list-models"]);
    this.listModelsInFlight = request;
    void request.then(
      () => {
        if (this.listModelsInFlight === request) {
          this.listModelsInFlight = undefined;
        }
      },
      () => {
        if (this.listModelsInFlight === request) {
          this.listModelsInFlight = undefined;
        }
      },
    );
    return request;
  }

  private auth(): ExternalPiAuth {
    this.piAuth ??= new ExternalPiAuth(
      {
        piBin: this.options.piBin,
        agentDir: this.options.agentDir,
        workDir: join(this.options.userDataDir, "runtime-metadata"),
        ...(this.options.env ? { env: this.options.env } : {}),
      },
      randomUUID(),
    );
    return this.piAuth;
  }

  /** One helper run serves every folder that asks at the same moment. */
  private async authForSnapshot(): Promise<ExternalPiAuthSnapshot> {
    const request = (this.authInFlight ??= this.auth().snapshot());
    const finished = () => {
      if (this.authInFlight === request) this.authInFlight = undefined;
    };
    try {
      const snapshot = await request;
      if (this.authInFlight !== request && this.authOutOfDate) return this.authForSnapshot();
      finished();
      this.authOutOfDate = false;
      this.lastAuth = snapshot;
      return snapshot;
    } catch (error) {
      finished();
      // After a login change the old list would be wrong, so the caller must hear that there is no new one.
      if (this.authOutOfDate) throw error;
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`Alamelu Pi could not load Pi provider authentication metadata: ${message}`);
      return this.lastAuth ?? EMPTY_PI_AUTH_SNAPSHOT;
    }
  }

  private async updateSettings(mutator: (settings: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
    const settingsPath = join(this.options.agentDir, "settings.json");
    const before = await readJsonRecord(settingsPath);
    const next = mutator({ ...before });
    await writeJsonAtomic(settingsPath, next);
  }
}

function providerRecord(
  providerId: string,
  auth: ExternalPiAuthSnapshot,
  test: RuntimeProviderTest | undefined,
): RuntimeProviderRecord {
  const provider = auth.providers.find((entry) => entry.id === providerId);
  const storedAuthType = auth.credentials.find((entry) => entry.providerId === providerId)?.type;
  const apiKeySetupSupported = provider?.apiKeySetupSupported ?? false;
  const authStatus: ExternalPiAuthStatus = storedAuthType
    ? { ...provider?.authStatus, configured: true, source: "stored" }
    : (provider?.authStatus ?? { configured: false });
  const authType = storedAuthType ?? (authStatus.configured && apiKeySetupSupported ? "api_key" : "none");
  return {
    id: providerId,
    // pi names some providers by their subscription sign-in ("OpenAI (ChatGPT subscription)"); use that
    // name only when it is how this provider is signed in, or its only way in.
    name:
      provider?.oauthName && (authType === "oauth" || !apiKeySetupSupported)
        ? provider.oauthName
        : (provider?.name ?? providerId),
    hasAuth: authStatus.configured,
    authType,
    authSource: providerAuthSource(authStatus, authType),
    oauthSupported: Boolean(provider?.oauthName),
    apiKeySetupSupported,
    ...(test ? { test } : {}),
  };
}

function providerAuthSource(
  authStatus: ExternalPiAuthStatus,
  authType: RuntimeProviderRecord["authType"],
): RuntimeProviderRecord["authSource"] {
  if (!authStatus.configured) {
    return "none";
  }
  if (authStatus.source === "stored") {
    return authType === "oauth" ? "oauth" : authType === "api_key" ? "auth_file" : "external";
  }
  if (authStatus.source === "environment") {
    return "env";
  }
  return "external";
}

/** pi's fallback is `true`, so absence means enabled. */
function autoCompactionFromRecord(record: Record<string, unknown>): boolean {
  const compaction = record.compaction;
  if (typeof compaction !== "object" || compaction === null) return true;
  return (compaction as { enabled?: unknown }).enabled !== false;
}

function runtimeSettingsFromRecord(record: Record<string, unknown>): RuntimeSettingsSnapshot {
  return {
    ...(typeof record.defaultProvider === "string" ? { defaultProvider: record.defaultProvider } : {}),
    ...(typeof record.defaultModel === "string" ? { defaultModelId: record.defaultModel } : {}),
    ...(isThinkingLevel(record.defaultThinkingLevel) ? { defaultThinkingLevel: record.defaultThinkingLevel } : {}),
    enableSkillCommands: record.enableSkillCommands !== false,
    autoCompactionEnabled: autoCompactionFromRecord(record),
    enabledModelPatterns: enabledModelPatternsFromRecord(record),
  };
}

function modelSettingsFromRecord(record: Record<string, unknown>): ModelSettingsSnapshot {
  const settings = runtimeSettingsFromRecord(record);
  return {
    ...(settings.defaultProvider ? { defaultProvider: settings.defaultProvider } : {}),
    ...(settings.defaultModelId ? { defaultModelId: settings.defaultModelId } : {}),
    ...(settings.defaultThinkingLevel ? { defaultThinkingLevel: settings.defaultThinkingLevel } : {}),
    enabledModelPatterns: settings.enabledModelPatterns,
  };
}

function enabledModelPatternsFromRecord(record: Record<string, unknown>): readonly string[] {
  const value = Array.isArray(record.enabledModels) ? record.enabledModels : record.enabledModelPatterns;
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function isThinkingLevel(value: unknown): value is RuntimeSettingsSnapshot["defaultThinkingLevel"] {
  return value === "off" || value === "minimal" || value === "low" || value === "medium" || value === "high" || value === "xhigh";
}

async function readJsonRecord(filePath: string): Promise<Record<string, unknown>> {
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return readRecord(parsed);
  } catch (error) {
    if (isMissingFileError(error)) {
      return {};
    }
    throw error;
  }
}

function readRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function customModelLabels(modelsJson: Record<string, unknown>): Map<string, string> {
  const labels = new Map<string, string>();
  const providers = readRecord(modelsJson.providers);
  for (const [providerId, providerConfig] of Object.entries(providers)) {
    const models = readRecord(providerConfig).models;
    if (!Array.isArray(models)) {
      continue;
    }
    for (const model of models) {
      const modelRecord = readRecord(model);
      if (typeof modelRecord.id !== "string") {
        continue;
      }
      labels.set(`${providerId}/${modelRecord.id}`, typeof modelRecord.name === "string" ? modelRecord.name : modelRecord.id);
    }
  }
  return labels;
}

async function writeJsonAtomic(filePath: string, value: Record<string, unknown>): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  const existingMode = await fileMode(filePath);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(value, null, 2)}\n`, { mode: existingMode ?? SETTINGS_WRITE_MODE });
  await chmod(tmpPath, existingMode ?? SETTINGS_WRITE_MODE).catch(() => undefined);
  await rename(tmpPath, filePath);
}

async function fileMode(filePath: string): Promise<number | undefined> {
  try {
    return (await stat(filePath)).mode & 0o777;
  } catch (error) {
    if (isMissingFileError(error)) {
      return undefined;
    }
    throw error;
  }
}

async function realPiPath(piBin: string): Promise<string> {
  await access(piBin, constants.X_OK);
  return realpath(piBin);
}

function isMissingFileError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}
