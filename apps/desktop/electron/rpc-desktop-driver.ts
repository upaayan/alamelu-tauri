import { basename } from "node:path";
import { JsonCatalogStore } from "@alamelu-pi/catalogs";
import { canonicalizePath, pathContains, PiRpcDriver, validateLabPaths, type PiRpcDriverOptions, type ValidatedLabPaths } from "@alamelu-pi/pi-rpc-driver";
import type { SessionCatalogEntry, WorkspaceCatalogEntry, WorkspaceId } from "@alamelu-pi/catalogs";
import {
  sessionKey,
  type CreateSessionOptions,
  type GenerateThreadTitleOptions,
  type HostUiResponse,
  type NavigateSessionTreeOptions,
  type NavigateSessionTreeResult,
  type SessionConfig,
  type SessionEventListener,
  type SessionMessageInput,
  type SessionModelSelection,
  type SessionQueuedMessage,
  type SessionRef,
  type SessionSnapshot,
  type SessionTranscriptItem,
  type SessionTranscriptMessage,
  type SessionTreeSnapshot,
  type SessionUsage,
  type SyncWorkspaceResult,
  type Unsubscribe,
  type WorkspaceRef,
} from "@alamelu-pi/session-driver";
import type {
  ModelSettingsSnapshot,
  RuntimeLoginCallbacks,
  RuntimeSettingsSnapshot,
  RuntimeSnapshot,
} from "@alamelu-pi/session-driver/runtime-types";
import type { DesktopRuntimeSupervisor, DesktopSessionDriver } from "./desktop-driver";
import { unsupportedRpcDesktopOperation } from "./desktop-driver";
import { ExternalPiRuntimeSupervisor } from "./external-pi-runtime-supervisor";
import { throwWhatFailed } from "./json-file-store";
import { preserveExistingTitleOnGenericOpen, preserveExistingTitleOnGenericTitle } from "./thread-title-constants";
import { summarizeThreadTitleFromPrompt } from "./thread-title-summary";

/** Longer than one pi child may take to close (RPC_CLOSE_KILL_DELAY_MS), shorter than lib.rs waits for this backend. */
const SHUTDOWN_WAIT_MS = 18_000;
/** Closing a thread also saves its messages and the window state a moment later; quitting sooner loses them. */
const LAST_SAVES_WAIT_MS = 2_500;

export interface RpcDesktopDriverOptions extends PiRpcDriverOptions {
  readonly catalogFilePath: string;
}

export class RpcDesktopDriver implements DesktopSessionDriver {
  private readonly rpc: PiRpcDriver;
  private readonly catalogs: JsonCatalogStore;
  private readonly paths: ValidatedLabPaths;
  private readonly unsaved = new Map<string, () => Promise<void>>();
  private readonly openSessions = new Map<string, SessionRef>();
  readonly supportsWorktrees = false;
  // `/tree` is off (Sudhir, 2026-11-07: "I do not need the tree command"). pi's RPC mode has no
  // in-place branch switch, so navigateSessionTree uses pi's `fork`, which writes a new thread file
  // this app never tracks. See tests/core/tree-command.spec.ts for the full reasons.
  readonly supportsTree = false;
  readonly supportsCompact = true;
  readonly supportsQueueEditing = false;
  readonly supportsSkillToggles = false;
  readonly runtimeSupervisor: ExternalPiRuntimeSupervisor;

  constructor(private readonly options: RpcDesktopDriverOptions) {
    this.paths = validateLabPaths(options);
    this.rpc = new PiRpcDriver(options);
    this.catalogs = new JsonCatalogStore({ catalogFilePath: options.catalogFilePath });
    this.runtimeSupervisor = new ExternalPiRuntimeSupervisor({
      piBin: options.piBin,
      agentDir: this.paths.agentDir,
      userDataDir: this.paths.userDataDir,
    });
  }

  async createSession(workspace: WorkspaceRef, options?: CreateSessionOptions): Promise<SessionSnapshot> {
    await this.ensureWorkspace(workspace.path, workspace.displayName);
    const snapshot = await this.rpc.createSession(workspace, options);
    this.openSessions.set(sessionKey(snapshot.ref), snapshot.ref);
    try {
      await this.upsertSessionFromSnapshot(snapshot);
    } catch (error) {
      await this.closeSession(snapshot.ref).catch(() => undefined);
      throw error;
    }
    return snapshot;
  }

  async openSession(sessionRef: SessionRef): Promise<SessionSnapshot> {
    const existing = await this.catalogs.sessions.getSession(sessionRef);
    const opened = await this.rpc.openSession(sessionRef, existing?.updatedAt);
    // pi took a while: he may have archived or renamed the thread meanwhile.
    const latest = await this.catalogs.sessions.getSession(sessionRef);
    const snapshot = preserveExistingTitleOnGenericOpen(opened, latest?.title);
    this.openSessions.set(sessionKey(snapshot.ref), snapshot.ref);
    try {
      await this.upsertSessionFromSnapshot(snapshot);
    } catch (error) {
      await this.closeSession(snapshot.ref).catch(() => undefined);
      throw error;
    }
    return snapshot;
  }

  async archiveSession(sessionRef: SessionRef): Promise<void> {
    await this.updateArchivedState(sessionRef, nowIso());
  }

  async unarchiveSession(sessionRef: SessionRef): Promise<void> {
    await this.updateArchivedState(sessionRef, undefined);
  }

  sendUserMessage(sessionRef: SessionRef, input: SessionMessageInput): Promise<void> {
    return this.rpc.sendUserMessage(sessionRef, input);
  }

  replaceQueuedMessages(_sessionRef: SessionRef, _messages: readonly SessionQueuedMessage[]): Promise<void> {
    return Promise.reject(unsupportedRpcDesktopOperation("replaceQueuedMessages"));
  }

  cancelCurrentRun(sessionRef: SessionRef): Promise<void> {
    return this.rpc.cancelCurrentRun(sessionRef);
  }

  getSessionContextMessages(sessionRef: SessionRef): Promise<readonly unknown[] | undefined> {
    return this.rpc.getSessionContextMessages(sessionRef);
  }

  setSessionModel(sessionRef: SessionRef, selection: SessionModelSelection): Promise<SessionConfig> {
    return this.rpc.setSessionModel(sessionRef, selection);
  }

  setSessionThinkingLevel(sessionRef: SessionRef, thinkingLevel: string): Promise<SessionConfig> {
    return this.rpc.setSessionThinkingLevel(sessionRef, thinkingLevel);
  }

  async renameSession(sessionRef: SessionRef, title: string): Promise<void> {
    await this.rpc.renameSession(sessionRef, title);
    await this.catalogs.sessions.updateSession(sessionRef, (existing) => existing && { ...existing, title });
  }

  savePreview(sessionRef: SessionRef, preview: string): Promise<void> {
    return this.saveAlso(`preview ${sessionKey(sessionRef)}`, () =>
      this.catalogs.sessions.updateSession(sessionRef, (existing) =>
        existing && existing.lastAnswer !== preview ? { ...existing, lastAnswer: preview } : undefined,
      ),
    );
  }

  /** For what he hasn't asked for himself: if the disk refuses it, it is kept and tried once more when the app ends. */
  private async saveAlso(what: string, save: () => Promise<void>): Promise<void> {
    this.unsaved.set(what, save);
    await save();
    if (this.unsaved.get(what) === save) this.unsaved.delete(what);
  }

  getSavedTranscript(sessionRef: SessionRef): readonly SessionTranscriptItem[] {
    return this.rpc.getSavedTranscript(sessionRef);
  }

  compactSession(sessionRef: SessionRef, customInstructions?: string): Promise<void> {
    return this.rpc.compactSession(sessionRef, customInstructions);
  }

  reloadSession(sessionRef: SessionRef): Promise<boolean> {
    return this.rpc.reloadSession(sessionRef);
  }

  getSessionTree(sessionRef: SessionRef): Promise<SessionTreeSnapshot> {
    return this.rpc.getSessionTree(sessionRef);
  }

  getSessionUsage(sessionRef: SessionRef): Promise<SessionUsage | undefined> {
    return this.rpc.getSessionUsage(sessionRef);
  }

  navigateSessionTree(
    sessionRef: SessionRef,
    targetId: string,
    options?: NavigateSessionTreeOptions,
  ): Promise<NavigateSessionTreeResult> {
    return this.rpc.navigateSessionTree(sessionRef, targetId, options);
  }

  getSessionCommands(sessionRef: SessionRef) {
    return this.rpc.getSessionCommands(sessionRef);
  }

  respondToHostUiRequest(sessionRef: SessionRef, response: HostUiResponse): Promise<void> {
    return this.rpc.respondToHostUiRequest(sessionRef, response);
  }

  subscribe(sessionRef: SessionRef, listener: SessionEventListener): Unsubscribe {
    return this.rpc.subscribe(sessionRef, (event) => {
      void this.updateCatalogForEvent(event).catch((error) => {
        console.warn(`[alamelu-pi] Failed to update RPC catalog: ${error instanceof Error ? error.message : String(error)}`);
      });
      listener(event);
    });
  }

  async closeSession(sessionRef: SessionRef): Promise<void> {
    // First, so that opening it again while the old pi is still ending counts.
    this.openSessions.delete(sessionKey(sessionRef));
    await this.rpc.closeSession(sessionRef);
  }

  /** Lets pi finish, for example saving a login it is just renewing, and the app its own last saves. */
  async shutdown(): Promise<void> {
    const refs = [...this.openSessions.values()];
    this.openSessions.clear();
    let deadline: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled([
        ...refs.map((ref) => this.closeSession(ref)),
        this.rpc.waitForClosedClients(),
        this.runtimeSupervisor.shutdown(),
        ...(refs.length > 0 ? [new Promise((resolve) => setTimeout(resolve, LAST_SAVES_WAIT_MS))] : []),
      ]),
      new Promise((resolve) => {
        deadline = setTimeout(resolve, SHUTDOWN_WAIT_MS);
      }),
    ]);
    clearTimeout(deadline);
    throwWhatFailed(await Promise.allSettled([...this.unsaved.values()].map((save) => save())));
  }

  applyLoginChange(change: { readonly providerId: string; readonly loggedOut: boolean }): Promise<void> {
    return this.rpc.applyLoginChange(change);
  }

  listWorkspaces() {
    return this.catalogs.workspaces.listWorkspaces();
  }

  /** A thread that was at work when the app ended is still saved as running, but no pi works on it any more. */
  async listSessions(workspaceId?: WorkspaceId) {
    const { sessions } = await this.catalogs.sessions.listSessions(workspaceId);
    return {
      sessions: sessions.map((session): SessionCatalogEntry =>
        session.status === "running" && !this.openSessions.has(sessionKey(session.sessionRef)) ? { ...session, status: "idle" } : session,
      ),
    };
  }

  async syncWorkspace(workspacePath: string, displayName?: string): Promise<SyncWorkspaceResult> {
    const workspace = await this.ensureWorkspace(workspacePath, displayName);
    return {
      workspace,
      sessions: (await this.catalogs.sessions.listSessions(workspace.workspaceId)).sessions,
    };
  }

  async renameWorkspace(workspaceId: WorkspaceId, displayName: string): Promise<void> {
    const existing = await this.catalogs.workspaces.getWorkspace(workspaceId);
    if (!existing) throw new Error(`Unknown workspace: ${workspaceId}`);
    await this.catalogs.workspaces.upsertWorkspace({ ...existing, displayName, lastOpenedAt: nowIso() });
  }

  async removeWorkspace(workspaceId: WorkspaceId): Promise<void> {
    await this.catalogs.workspaces.deleteWorkspace(workspaceId);
  }

  getTranscript(sessionRef: SessionRef): Promise<readonly SessionTranscriptItem[]> {
    // No cast: the RPC driver now returns real transcript items, tool calls included.
    return this.rpc.getTranscript(sessionRef);
  }

  generateThreadTitle(_workspace: WorkspaceRef, options: GenerateThreadTitleOptions): Promise<string | null> {
    if (options.signal?.aborted) {
      return Promise.resolve(null);
    }
    return Promise.resolve(summarizeThreadTitleFromPrompt(options.prompt));
  }

  private async ensureWorkspace(workspacePath: string, displayName?: string): Promise<WorkspaceCatalogEntry> {
    const canonicalWorkspacePath = canonicalizePath(workspacePath);
    if (!this.options.allowRealWorkspace && !pathContains(this.paths.labWorkspace, canonicalWorkspacePath)) {
      throw new Error(`RPC desktop prototype refuses to use non-lab workspace: ${canonicalWorkspacePath}`);
    }
    const existing = await this.catalogs.workspaces.getWorkspace(canonicalWorkspacePath);
    const entry: WorkspaceCatalogEntry = {
      workspaceId: canonicalWorkspacePath,
      path: canonicalWorkspacePath,
      displayName: displayName?.trim() || existing?.displayName || basename(canonicalWorkspacePath) || "RPC Lab Workspace",
      lastOpenedAt: nowIso(),
      sortOrder: existing?.sortOrder ?? (await this.nextWorkspaceSortOrder()),
      ...(existing?.pinned ? { pinned: existing.pinned } : {}),
    };
    await this.catalogs.workspaces.upsertWorkspace(entry);
    await this.catalogs.worktrees.upsertWorktree({
      worktreeId: canonicalWorkspacePath,
      workspaceId: canonicalWorkspacePath,
      path: canonicalWorkspacePath,
      displayName: entry.displayName,
      kind: "primary",
      status: "ready",
      createdAt: existing?.lastOpenedAt ?? nowIso(),
      updatedAt: nowIso(),
    });
    return entry;
  }

  private async nextWorkspaceSortOrder(): Promise<number> {
    const workspaces = (await this.catalogs.workspaces.listWorkspaces()).workspaces;
    return workspaces.reduce((max, workspace) => Math.max(max, workspace.sortOrder), -1) + 1;
  }

  private async upsertSessionFromSnapshot(snapshot: SessionSnapshot): Promise<void> {
    await this.catalogs.sessions.updateSession(snapshot.ref, (existing) => sessionEntryFromSnapshot(snapshot, existing));
  }

  private async updateCatalogForEvent(event: Parameters<SessionEventListener>[0]): Promise<void> {
    if ("snapshot" in event && event.snapshot) {
      const { snapshot } = event;
      await this.saveAlso(`thread ${sessionKey(snapshot.ref)}`, () => this.upsertSessionFromSnapshot(snapshot));
    }
  }

  private async updateArchivedState(sessionRef: SessionRef, archivedAt: string | undefined): Promise<void> {
    await this.catalogs.sessions.updateSession(sessionRef, (existing) => {
      if (!existing) {
        throw new Error(`Session ${sessionKey(sessionRef)} is not in the catalog.`);
      }
      const { archivedAt: _archivedAt, ...rest } = existing;
      return archivedAt === undefined ? rest : { ...rest, archivedAt };
    });
  }
}

class RpcDesktopRuntimeSupervisor implements DesktopRuntimeSupervisor {
  private settings: RuntimeSettingsSnapshot;

  constructor(private readonly options: RpcDesktopDriverOptions) {
    this.settings = {
      defaultProvider: options.provider,
      defaultModelId: options.model,
      defaultThinkingLevel: undefined,
      enableSkillCommands: false,
      autoCompactionEnabled: true,
      enabledModelPatterns: [],
    };
  }

  async getRuntimeSnapshot(workspace: WorkspaceRef): Promise<RuntimeSnapshot> {
    return this.snapshot(workspace);
  }

  async refreshRuntime(workspace: WorkspaceRef): Promise<RuntimeSnapshot> {
    return this.snapshot(workspace);
  }

  async getGlobalModelSettings(_workspace: WorkspaceRef): Promise<ModelSettingsSnapshot> {
    return {
      defaultProvider: this.settings.defaultProvider,
      defaultModelId: this.settings.defaultModelId,
      defaultThinkingLevel: this.settings.defaultThinkingLevel,
      enabledModelPatterns: this.settings.enabledModelPatterns,
    };
  }

  login(_providerId: string, _callbacks: RuntimeLoginCallbacks): Promise<{ readonly firstLogin: boolean }> {
    return Promise.reject(unsupportedRpcDesktopOperation("runtime login"));
  }

  logout(_providerId: string): Promise<void> {
    return Promise.reject(unsupportedRpcDesktopOperation("runtime logout"));
  }

  testProvider(_providerId: string): Promise<undefined> {
    return Promise.reject(unsupportedRpcDesktopOperation("runtime testProvider"));
  }

  async setDefaultModel(workspace: WorkspaceRef, selection: { readonly provider: string; readonly modelId: string }): Promise<RuntimeSnapshot> {
    this.settings = { ...this.settings, defaultProvider: selection.provider, defaultModelId: selection.modelId };
    return this.snapshot(workspace);
  }

  async setDefaultThinkingLevel(workspace: WorkspaceRef, thinkingLevel: RuntimeSettingsSnapshot["defaultThinkingLevel"]): Promise<RuntimeSnapshot> {
    this.settings = { ...this.settings, defaultThinkingLevel: thinkingLevel };
    return this.snapshot(workspace);
  }

  async setEnableSkillCommands(workspace: WorkspaceRef, enabled: boolean): Promise<RuntimeSnapshot> {
    this.settings = { ...this.settings, enableSkillCommands: enabled };
    return this.snapshot(workspace);
  }

  async setAutoCompaction(workspace: WorkspaceRef, enabled: boolean): Promise<RuntimeSnapshot> {
    this.settings = { ...this.settings, autoCompactionEnabled: enabled };
    return this.snapshot(workspace);
  }

  async setScopedModelPatterns(workspace: WorkspaceRef, patterns: readonly string[]): Promise<RuntimeSnapshot> {
    this.settings = { ...this.settings, enabledModelPatterns: [...patterns] };
    return this.snapshot(workspace);
  }

  setSkillEnabled(_workspace: WorkspaceRef, _filePath: string, _enabled: boolean): Promise<RuntimeSnapshot> {
    return Promise.reject(unsupportedRpcDesktopOperation("runtime setSkillEnabled"));
  }

  setExtensionEnabled(_workspace: WorkspaceRef, _filePath: string, _enabled: boolean): Promise<RuntimeSnapshot> {
    return Promise.reject(unsupportedRpcDesktopOperation("runtime setExtensionEnabled"));
  }

  private snapshot(workspace: WorkspaceRef): RuntimeSnapshot {
    const providerId = this.settings.defaultProvider ?? this.options.provider ?? "rpc";
    const modelId = this.settings.defaultModelId ?? this.options.model ?? "rpc-model";
    return {
      workspace,
      providers: [
        {
          id: providerId,
          name: providerId,
          hasAuth: true,
          authType: "none",
          authSource: "external",
          oauthSupported: false,
          apiKeySetupSupported: false,
        },
      ],
      models: [
        {
          providerId,
          providerName: providerId,
          modelId,
          label: modelId,
          available: true,
          authType: "none",
          reasoning: true,
          supportsImages: true,
        },
      ],
      skills: [],
      extensions: [],
      settings: this.settings,
    };
  }
}

function sessionEntryFromSnapshot(snapshot: SessionSnapshot, existing?: SessionCatalogEntry): SessionCatalogEntry {
  const title = preserveExistingTitleOnGenericTitle(snapshot.title, existing?.title);
  return {
    ...existing,
    sessionRef: snapshot.ref,
    workspaceId: snapshot.ref.workspaceId,
    title,
    updatedAt: snapshot.updatedAt,
    ...(snapshot.archivedAt ? { archivedAt: snapshot.archivedAt } : existing?.archivedAt ? { archivedAt: existing.archivedAt } : {}),
    ...(snapshot.preview ? { previewSnippet: snapshot.preview } : existing?.previewSnippet ? { previewSnippet: existing.previewSnippet } : {}),
    ...(existing?.sessionFilePath ? { sessionFilePath: existing.sessionFilePath } : {}),
    status: snapshot.status,
  };
}

function nowIso(): string {
  return new Date().toISOString();
}

export function createRpcDesktopDriver(options: RpcDesktopDriverOptions): RpcDesktopDriver {
  return new RpcDesktopDriver(options);
}

export { sessionKey };
