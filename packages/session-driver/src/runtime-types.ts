import type { WorkspaceRef } from "./types.js";

export type RuntimeAuthType = "oauth" | "api_key" | "none";
export type RuntimeProviderAuthSource = "none" | "oauth" | "auth_file" | "env" | "external";
export type RuntimeSourceScope = "user" | "project" | "temporary";
export type RuntimeSourceOrigin = "package" | "top-level";
export type RuntimeCommandSource = "extension" | "prompt" | "skill";

export interface RuntimeSourceInfo {
  readonly path: string;
  readonly source: string;
  readonly scope: RuntimeSourceScope;
  readonly origin: RuntimeSourceOrigin;
  readonly baseDir?: string;
}

/** Fixed reasons a login test or a sign-in can fail for; the provider's own text may repeat a key and is never kept. */
export type RuntimeAuthFailure = "rejected" | "limit" | "model" | "timeout" | "network" | "other";

/** What the last pressed Test said about the login that is saved now. */
export interface RuntimeProviderTest {
  readonly working: boolean;
  readonly testedAt: string;
  readonly reason?: RuntimeAuthFailure;
  readonly model?: string;
}

export interface RuntimeProviderRecord {
  readonly id: string;
  readonly name: string;
  readonly hasAuth: boolean;
  readonly authType: RuntimeAuthType;
  readonly authSource: RuntimeProviderAuthSource;
  readonly oauthSupported: boolean;
  readonly apiKeySetupSupported: boolean;
  readonly test?: RuntimeProviderTest;
}

export interface RuntimeModelRecord {
  readonly providerId: string;
  readonly providerName: string;
  readonly modelId: string;
  readonly label: string;
  readonly available: boolean;
  readonly authType: RuntimeAuthType;
  readonly reasoning: boolean;
  readonly supportsImages: boolean;
  /** From pi's own model registry; undefined when the installed pi cannot supply it. */
  readonly contextWindow?: number;
  readonly api?: string;
  /** The thinking levels pi accepts for this model as they are. Unknown when absent. */
  readonly thinkingLevels?: readonly string[];
}

export interface RuntimeSkillRecord {
  readonly name: string;
  readonly description: string;
  readonly filePath: string;
  readonly baseDir: string;
  readonly source: string;
  readonly enabled: boolean;
  readonly disableModelInvocation: boolean;
  readonly slashCommand: string;
}

export interface RuntimeExtensionDiagnostic {
  readonly type: "warning" | "error" | "collision";
  readonly message: string;
  readonly path?: string;
}

export interface RuntimeExtensionRecord {
  readonly path: string;
  readonly displayName: string;
  readonly enabled: boolean;
  readonly sourceInfo: RuntimeSourceInfo;
  readonly commands: readonly string[];
  readonly tools: readonly string[];
  readonly flags: readonly string[];
  readonly shortcuts: readonly string[];
  readonly diagnostics: readonly RuntimeExtensionDiagnostic[];
}

export interface RuntimeCommandRecord {
  readonly name: string;
  readonly description?: string;
  readonly source: RuntimeCommandSource;
  readonly sourceInfo: RuntimeSourceInfo;
}

export function normalizeRuntimeCommandName(value: string): string {
  return value.trim().replace(/^\/+/, "");
}

export function runtimeCommandToken(name: string): string {
  return `/${normalizeRuntimeCommandName(name)}`;
}

export function skillCommandName(name: string): string {
  return `skill:${normalizeRuntimeCommandName(name)}`;
}

export function skillSlashCommand(name: string): string {
  return runtimeCommandToken(skillCommandName(name));
}

export interface RuntimeSettingsSnapshot {
  readonly defaultProvider?: string;
  readonly defaultModelId?: string;
  readonly defaultThinkingLevel?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  readonly enableSkillCommands: boolean;
  /** pi's own global auto-compaction switch. Defaults to true, as pi does. */
  readonly autoCompactionEnabled: boolean;
  readonly enabledModelPatterns: readonly string[];
}

export interface ModelSettingsSnapshot {
  readonly defaultProvider?: string;
  readonly defaultModelId?: string;
  readonly defaultThinkingLevel?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  readonly enabledModelPatterns: readonly string[];
}

export interface RuntimeSnapshot {
  readonly workspace: WorkspaceRef;
  readonly providers: readonly RuntimeProviderRecord[];
  readonly models: readonly RuntimeModelRecord[];
  readonly skills: readonly RuntimeSkillRecord[];
  readonly extensions: readonly RuntimeExtensionRecord[];
  readonly settings: RuntimeSettingsSnapshot;
}

export interface RuntimeLoginAuthInfo {
  readonly url: string;
  readonly instructions?: string;
}

export interface RuntimeLoginPrompt {
  readonly message: string;
  readonly placeholder?: string;
  readonly allowEmpty?: boolean;
  /** The answer is a key: shown as dots. */
  readonly secret?: boolean;
}

export interface RuntimeLoginDeviceCodeInfo {
  readonly userCode: string;
  readonly verificationUri: string;
  readonly intervalSeconds?: number;
  readonly expiresInSeconds?: number;
}

export interface RuntimeLoginSelectPrompt {
  readonly message: string;
  readonly options: readonly RuntimeLoginSelectOption[];
}

export interface RuntimeLoginSelectOption {
  readonly id: string;
  readonly label: string;
}

export interface RuntimeLoginCallbacks {
  readonly onAuth: (info: RuntimeLoginAuthInfo) => void | Promise<void>;
  readonly onPrompt: (prompt: RuntimeLoginPrompt) => Promise<string>;
  readonly onProgress?: (message: string) => void | Promise<void>;
  readonly onManualCodeInput?: () => Promise<string>;
  readonly onDeviceCode?: (info: RuntimeLoginDeviceCodeInfo) => void | Promise<void>;
  readonly onSelect?: (prompt: RuntimeLoginSelectPrompt) => Promise<string | undefined>;
  readonly signal?: AbortSignal;
}

export interface RuntimeResourceDriver {
  getRuntimeSnapshot(workspace: WorkspaceRef): Promise<RuntimeSnapshot>;
  refreshRuntime(workspace: WorkspaceRef): Promise<RuntimeSnapshot>;
  /** Connects a provider or replaces its login, by subscription or key. Resolves only when pi has saved it. */
  login(providerId: string, callbacks: RuntimeLoginCallbacks): Promise<{ readonly firstLogin: boolean }>;
  /** Resolves only when pi has removed the saved login. */
  logout(providerId: string): Promise<void>;
  /** Sends one short message. Undefined when the login changed meanwhile, so the answer says nothing about it. */
  testProvider(providerId: string): Promise<RuntimeProviderTest | undefined>;
  setDefaultModel(
    workspace: WorkspaceRef,
    selection: {
      readonly provider: string;
      readonly modelId: string;
    },
  ): Promise<RuntimeSnapshot>;
  setDefaultThinkingLevel(
    workspace: WorkspaceRef,
    thinkingLevel: RuntimeSettingsSnapshot["defaultThinkingLevel"],
  ): Promise<RuntimeSnapshot>;
  setEnableSkillCommands(workspace: WorkspaceRef, enabled: boolean): Promise<RuntimeSnapshot>;
  /** Toggles pi's global auto-compaction switch (shared with the pi CLI). */
  setAutoCompaction(workspace: WorkspaceRef, enabled: boolean): Promise<RuntimeSnapshot>;
  setScopedModelPatterns(workspace: WorkspaceRef, patterns: readonly string[]): Promise<RuntimeSnapshot>;
  setSkillEnabled(workspace: WorkspaceRef, filePath: string, enabled: boolean): Promise<RuntimeSnapshot>;
  setExtensionEnabled(workspace: WorkspaceRef, filePath: string, enabled: boolean): Promise<RuntimeSnapshot>;
}
