import type { BrowserWindow } from "electron";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  applyHostUiRequestToExtensionUiState,
  type GenerateThreadTitleOptions,
  isExtensionUiDialogRequest,
  sessionKey,
} from "@alamelu-pi/session-driver";
import type { DesktopSessionDriver } from "./desktop-driver";
import { JsonCatalogStore, type SessionCatalogEntry } from "@alamelu-pi/catalogs";
import type {
  NavigateSessionTreeOptions,
  NavigateSessionTreeResult,
  SessionTreeSnapshot,
} from "@alamelu-pi/session-driver/types";
import type {
  CreateSessionOptions,
  HostUiResponse,
  SessionConfig,
  SessionDriverEvent,
  SessionQueuedMessage,
  SessionRef,
  SessionSnapshot,
  WorkspaceRef,
} from "@alamelu-pi/session-driver";
import type {
  ModelSettingsSnapshot,
  RuntimeCommandRecord,
  RuntimeExtensionRecord,
  RuntimeLoginCallbacks,
  RuntimeProviderTest,
  RuntimeSettingsSnapshot,
  RuntimeSkillRecord,
  RuntimeSnapshot,
} from "@alamelu-pi/session-driver/runtime-types";
import {
  type AppView,
  type ComposerAttachment,
  type ComposerSendOptions,
  type ComposerDraftSyncSource,
  type ExtensionCommandCompatibilityRecord,
  type ModelSettingsScopeMode,
  createEmptyDesktopAppState,
  type CreateSessionInput,
  type CreateWorktreeInput,
  type DesktopAppState,
  type NotificationPreferences,
  type QueuedComposerMessage,
  type RemoveWorktreeInput,
  type SelectedTranscriptRecord,
  type StartThreadInput,
  type TranscriptMessage,
  type WorkspaceSessionTarget,
} from "../src/desktop-state";
import {
  applyTimelineEvent,
  appendAssistantDelta,
  clearActiveAssistantMessage,
} from "./app-store-timeline";
import { failureReason, refusedForLogin } from "../src/continue-after-failure";
import CONTINUE_SETTINGS from "../src/continue-after-failure.json";
import { applySessionEventState, updateSessionRecord } from "./app-store-session-state";
import type { AppStoreInternals, Clicks, RefreshStateOptions } from "./app-store-internals";
import {
  readPersistedUiState,
  type LegacyPersistedUiState,
  type PersistedUiState,
  writePersistedUiState,
} from "./app-store-persistence";
import { JsonFileStore, throwWhatFailed } from "./json-file-store";
import {
  type PendingRuntimeCommandExecution,
  getLearnedCommandCompatibility,
  pruneCompatibilityForRuntimeSnapshot,
  recordLearnedCommandCompatibility,
  restoreCompatibilityByWorkspace,
  serializeCompatibilityByWorkspace,
} from "./extension-command-compatibility";
import {
  buildWorktreeRecords,
  buildWorkspaceRecords,
  cloneComposerAttachment,
  cloneComposerAttachments,
  cloneTranscriptMessage,
  latestSessionActivityAt,
  mergeQueuedComposerMessages,
  mapToRecord,
  previewFromTranscript,
  toSessionQueuedMessages,
  toSessionRef,
} from "./app-store-utils";
import { mergeReconstructedTranscript } from "./transcript-merge";
import { toModelPresets, type ModelPreset } from "../src/model-presets";
import { isSystemWorkspacePathOrName, resolveRepoWorkspaceId } from "../src/workspace-roots";
import { SessionStateMap, type QueuedComposerEditState, type SessionError } from "./session-state-map";
import { createEmptyExtensionUiState, serializeExtensionUiState } from "./session-state-map";
import { GitWorktreeManager } from "./worktree-manager";
import * as workspace from "./app-store-workspace";
import * as worktree from "./app-store-worktree";
import * as composer from "./app-store-composer";
import { isSessionActivelyViewed } from "./session-visibility";
import { NEW_THREAD_PLACEHOLDER_TITLE, preserveExistingTitleOnGenericOpen } from "./thread-title-constants";
import { describeError } from "./user-facing-errors";
import { editSettingsFile } from "./settings-file";

type StateListener = (state: DesktopAppState) => void;
type SelectedTranscriptListener = (payload: SelectedTranscriptRecord | null) => void;
type SessionEventListener = (event: SessionDriverEvent, state: DesktopAppState) => void | Promise<void>;
type TranscriptMessageRow = Extract<TranscriptMessage, { kind: "message" }>;

const LEGACY_TRANSCRIPT_HISTORY_LIMIT = 180;
const NO_REPOSITORY_WORKSPACE_NAME = "No Repository";
/** After the start, so that the window and the thread on screen come first. */
const MISSING_PREVIEWS_DELAY_MS = 1_000;

// v2 = transcripts that can contain reconstructed tool rows. A v1 cache predates
// that and is rebuilt from the driver on next hydration rather than trusted.
const PERSISTED_TRANSCRIPT_VERSION = 2;

interface PersistedTranscriptRecord {
  readonly version: number;
  readonly transcript: readonly TranscriptMessage[];
}

type PersistedTranscriptStoreValue = PersistedTranscriptRecord | readonly TranscriptMessage[];

function isPersistedTranscriptRecord(value: PersistedTranscriptStoreValue): value is PersistedTranscriptRecord {
  if (Array.isArray(value)) {
    return false;
  }
  const candidate = value as { version?: unknown; transcript?: unknown };
  return typeof candidate.version === "number" && Array.isArray(candidate.transcript);
}

export interface DesktopAppStoreOptions {
  readonly userDataDir: string;
  readonly initialWorkspacePaths: readonly string[];
  readonly enableNoRepositoryWorkspace?: boolean;
  readonly getWindow?: () => BrowserWindow | null;
  readonly generateThreadTitleOverride?: (
    workspace: WorkspaceRef,
    options: GenerateThreadTitleOptions,
  ) => Promise<string | null | undefined>;
  readonly driver?: DesktopSessionDriver;
  readonly noRepositoryWorkspacePath?: string;
  /** Where pi writes session JSONL. Used to size a thread before a model switch. */
  readonly sessionDir?: string;
}

export class DesktopAppStore implements AppStoreInternals {
  state = createEmptyDesktopAppState();
  private readonly listeners = new Set<StateListener>();
  private readonly selectedTranscriptListeners = new Set<SelectedTranscriptListener>();
  private readonly sessionEventListeners = new Set<SessionEventListener>();
  readonly driver: DesktopSessionDriver;
  readonly catalogStore: JsonCatalogStore;
  readonly worktreeManager: GitWorktreeManager;
  private readonly uiStateFilePath: string;
  private readonly transcriptStore: JsonFileStore<PersistedTranscriptStoreValue>;
  readonly attachmentStore: JsonFileStore<ComposerAttachment[]>;
  readonly sessionState = new SessionStateMap();
  readonly runtimeByWorkspace = new Map<string, RuntimeSnapshot>();
  readonly extensionCommandCompatibilityByWorkspace = new Map<string, Map<string, ExtensionCommandCompatibilityRecord>>();
  readonly pendingRuntimeCommandsBySession = new Map<string, PendingRuntimeCommandExecution>();
  private readonly reportedCompatibilityIssuesBySession = new Map<string, Set<string>>();
  private readonly usageRefreshes = new Map<string, "running" | "again">();
  private readonly openings = new Map<string, Promise<SessionSnapshot | undefined>>();
  private readonly initialWorkspacePaths: readonly string[];
  private readonly enableNoRepositoryWorkspace: boolean;
  private readonly getWindow: () => BrowserWindow | null;
  private noRepositoryWorkspacePath: string;
  private persistUiStateTimer: NodeJS.Timeout | undefined;
  private readonly transcriptPersistTimers = new Map<string, NodeJS.Timeout>();
  private readonly transcriptLoads = new Map<string, Promise<void>>();
  private readonly attachmentLoads = new Map<string, Promise<void>>();
  private lastScopeChange: Promise<unknown> = Promise.resolve();
  private isShuttingDown = false;
  private streamingPublishTimer: NodeJS.Timeout | undefined;
  private readonly restoredSelectedSessionKeysAwaitingSelection = new Set<string>();
  readonly sessionDir: string | undefined;
  readonly generateThreadTitleOverride: DesktopAppStoreOptions["generateThreadTitleOverride"];
  private initPromise: Promise<void> | undefined;
  private selectionEpoch = 0;
  private refreshStateDepth = 0;
  private threadClicks = 0;
  private pageClicks = 0;
  /** What went wrong with a folder, a setting or a login. It shows wherever he is, before a thread's own line. */
  private generalError: SessionError | undefined;
  /** Changes on their way to a settings file, each with its repository, or "" for all. They show at once, on every page. */
  private readonly unsavedModelSettings = new Set<{ readonly owner: string; readonly change: Partial<ModelSettingsSnapshot> }>();
  /** The start failed, so the state isn't his: it must not be saved over what he has. */
  private startFailed = false;
  /** Why the saved window state could not be read. Nothing is written over that file then. */
  private uiStateUnread: unknown;
  private readonly startsUnderWay = new Set<{ readonly workspaceId: string }>();
  readonly foldersBeingRemoved = new Set<string>();

  constructor(options: DesktopAppStoreOptions) {
    const catalogFilePath = join(options.userDataDir, "catalogs.json");

    if (!options.driver) {
      throw new Error("DesktopAppStore requires an explicit session driver.");
    }
    this.driver = options.driver;
    this.catalogStore = new JsonCatalogStore({ catalogFilePath });
    this.worktreeManager = new GitWorktreeManager({ catalogStorage: this.catalogStore });
    this.uiStateFilePath = join(options.userDataDir, "ui-state.json");
    this.transcriptStore = new JsonFileStore<PersistedTranscriptStoreValue>(options.userDataDir, "transcripts");
    this.attachmentStore = new JsonFileStore<ComposerAttachment[]>(options.userDataDir, "attachments");
    this.initialWorkspacePaths = options.initialWorkspacePaths;
    this.enableNoRepositoryWorkspace = options.enableNoRepositoryWorkspace ?? false;
    this.getWindow = options.getWindow ?? (() => null);
    this.noRepositoryWorkspacePath =
      options.noRepositoryWorkspacePath ??
      join(options.userDataDir, NO_REPOSITORY_WORKSPACE_NAME);
    this.sessionDir = options.sessionDir;
    this.generateThreadTitleOverride = options.generateThreadTitleOverride;
  }

  /* ── Lifecycle ──────────────────────────────────────────── */

  async initialize(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.initializeInternal();
    }
    return this.initPromise;
  }

  async getState(): Promise<DesktopAppState> {
    await this.initialize();
    return structuredClone(this.state);
  }

  async getSelectedTranscript(): Promise<SelectedTranscriptRecord | null> {
    await this.initialize();
    const sessionRef = this.selectedSessionRef();
    if (!sessionRef) {
      return null;
    }
    await this.ensureTranscriptLoaded(sessionRef).catch((error: unknown) => this.noteError(error, sessionRef, "opening"));
    return this.buildSelectedTranscriptRecord(sessionRef);
  }

  async shutdown(): Promise<void> {
    this.isShuttingDown = true;
    // What the disk refuses now is tried again below; the threads must close in any case.
    await this.flushPersistence().catch(() => undefined);
    const closing = await Promise.allSettled([this.driver.shutdown?.()]);
    // Closing the threads gave back what still waited in them.
    const saving = await Promise.allSettled([this.flushPersistence()]);
    throwWhatFailed([...closing, ...saving]);
  }

  async flushPersistence(): Promise<void> {
    await this.initialize();
    if (this.persistUiStateTimer) {
      clearTimeout(this.persistUiStateTimer);
      this.persistUiStateTimer = undefined;
    }

    for (const [key, timer] of this.transcriptPersistTimers) {
      clearTimeout(timer);
      // Whether it could be saved, settled() says.
      this.writePersistedTranscript(key, this.sessionState.transcriptCache.get(key) ?? []).catch(() => undefined);
    }
    this.transcriptPersistTimers.clear();
    // Also the ones that were under way already. One that fails keeps none of the others from being saved.
    throwWhatFailed(
      await Promise.allSettled([
        this.transcriptStore.settled(),
        this.attachmentStore.settled(),
        this.persistUiState().catch(() => this.persistUiState()),
      ]),
    );
  }

  async emitTestSessionEvent(event: SessionDriverEvent): Promise<void> {
    await this.initialize();
    await this.handleSessionEvent(event);
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    void this.getState().then(listener).catch(() => undefined);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeToSelectedTranscript(listener: SelectedTranscriptListener): () => void {
    this.selectedTranscriptListeners.add(listener);
    void this.getSelectedTranscript().then(listener).catch(() => undefined);
    return () => {
      this.selectedTranscriptListeners.delete(listener);
    };
  }

  subscribeToSessionEvents(listener: SessionEventListener): () => void {
    this.sessionEventListeners.add(listener);
    return () => {
      this.sessionEventListeners.delete(listener);
    };
  }

  /* ── Workspace methods (delegated) ─────────────────────── */

  async addWorkspace(path: string): Promise<DesktopAppState> {
    return workspace.addWorkspace(this, path);
  }

  getWorkspacePath(workspaceId: string): string | undefined {
    return this.state.workspaces.find((w) => w.id === workspaceId)?.path;
  }

  getSkillFilePath(workspaceId: string, filePath: string): string | undefined {
    const runtime = this.runtimeByWorkspace.get(workspaceId);
    return runtime && this.withDiscoveredResources(workspaceId, runtime).skills.find((s) => s.filePath === filePath)?.filePath;
  }

  getExtensionFilePath(workspaceId: string, filePath: string): string | undefined {
    const runtime = this.runtimeByWorkspace.get(workspaceId);
    return runtime && this.withDiscoveredResources(workspaceId, runtime).extensions.find((entry) => entry.path === filePath)?.path;
  }

  async renameWorkspace(workspaceId: string, displayName: string): Promise<DesktopAppState> {
    return workspace.renameWorkspace(this, workspaceId, displayName);
  }

  async removeWorkspace(workspaceId: string): Promise<DesktopAppState> {
    return workspace.removeWorkspace(this, workspaceId);
  }

  async reorderWorkspaces(order: readonly string[]): Promise<DesktopAppState> {
    await this.initialize();
    const primaryIds = new Set(this.state.workspaces.filter((w) => w.kind === "primary").map((w) => w.id));
    const sanitized = [...new Set(order)].filter((id) => primaryIds.has(id));
    this.state = {
      ...this.state,
      workspaceOrder: sanitized,
      revision: this.state.revision + 1,
    };
    await this.persistUiState();
    return this.emit();
  }

  async selectWorkspace(workspaceId: string): Promise<DesktopAppState> {
    return workspace.selectWorkspace(this, workspaceId);
  }

  async selectSession(target: WorkspaceSessionTarget): Promise<DesktopAppState> {
    return workspace.selectSession(this, target);
  }

  async selectSessionFast(target: WorkspaceSessionTarget): Promise<DesktopAppState> {
    await this.initialize();
    this.countThreadClick();
    const sessionRef = toSessionRef(target);
    if (!this.sessionFromState(sessionRef)) {
      return this.withErrorHandling(async () =>
        this.refreshState({
          selectedWorkspaceId: target.workspaceId,
          selectedSessionId: target.sessionId,
          clearLastError: true,
          activeView: "threads",
        }),
      );
    }

    return this.withErrorHandling(async () => {
      const selectionEpoch = ++this.selectionEpoch;
      // Before the thread shows, so that Send is off from its first moment. A failure is dealt with below, where the same opening is awaited.
      if (!this.sessionState.sessionSubscriptions.has(sessionKey(sessionRef))) this.openThread(sessionRef).catch(() => undefined);
      this.applyFastSessionSelection(sessionRef);
      try {
        await this.hydrateSelectedSessionAfterSelection(sessionRef, selectionEpoch);
      } catch (error) {
        await this.withError(error, sessionRef, "opening");
      }
      return structuredClone(this.state);
    });
  }

  async archiveSession(target: WorkspaceSessionTarget): Promise<DesktopAppState> {
    return workspace.archiveSession(this, target);
  }

  async renameSession(target: WorkspaceSessionTarget, title: string): Promise<DesktopAppState> {
    return workspace.renameSession(this, target, title);
  }

  async unarchiveSession(target: WorkspaceSessionTarget): Promise<DesktopAppState> {
    return workspace.unarchiveSession(this, target);
  }

  async syncCurrentWorkspace(): Promise<DesktopAppState> {
    return workspace.syncCurrentWorkspace(this);
  }

  /* ── Worktree methods (delegated) ──────────────────────── */

  async createWorktree(input: CreateWorktreeInput): Promise<DesktopAppState> {
    return worktree.createWorktree(this, input);
  }

  async removeWorktree(input: RemoveWorktreeInput): Promise<DesktopAppState> {
    return worktree.removeWorktree(this, input);
  }

  /* ── Composer methods (delegated) ──────────────────────── */

  // `target`: the thread the window showed when he typed or clicked. Without it, the selected one.
  async updateComposerDraft(composerDraft: string, target?: WorkspaceSessionTarget, seen?: number): Promise<void> {
    return composer.updateComposerDraft(this, composerDraft, target && toSessionRef(target), seen);
  }

  async addComposerAttachments(attachments: readonly ComposerAttachment[], target?: WorkspaceSessionTarget): Promise<DesktopAppState> {
    return composer.addComposerAttachments(this, attachments, target && toSessionRef(target));
  }

  async removeComposerAttachment(attachmentId: string, target?: WorkspaceSessionTarget): Promise<DesktopAppState> {
    return composer.removeComposerAttachment(this, attachmentId, target && toSessionRef(target));
  }

  async submitComposer(
    textInput: string,
    options?: ComposerSendOptions,
    target?: WorkspaceSessionTarget,
  ): Promise<DesktopAppState> {
    return composer.submitComposer(this, textInput, options, target && toSessionRef(target));
  }

  async editQueuedComposerMessage(messageId: string, currentDraft?: string): Promise<DesktopAppState> {
    return composer.editQueuedComposerMessage(this, messageId, currentDraft);
  }

  async cancelQueuedComposerEdit(): Promise<DesktopAppState> {
    return composer.cancelQueuedComposerEdit(this);
  }

  async removeQueuedComposerMessage(messageId: string): Promise<DesktopAppState> {
    return composer.removeQueuedComposerMessage(this, messageId);
  }

  async steerQueuedComposerMessage(messageId: string): Promise<DesktopAppState> {
    return composer.steerQueuedComposerMessage(this, messageId);
  }

  async cancelCurrentRun(target?: WorkspaceSessionTarget): Promise<DesktopAppState> {
    return composer.cancelCurrentRun(this, target && toSessionRef(target));
  }

  async getSessionTree(target: WorkspaceSessionTarget): Promise<SessionTreeSnapshot> {
    await this.initialize();
    const sessionRef = toSessionRef(target);
    await this.ensureSessionReady(sessionRef);
    return this.driver.getSessionTree(sessionRef);
  }

  async navigateSessionTree(
    target: WorkspaceSessionTarget,
    targetId: string,
    options?: NavigateSessionTreeOptions,
  ): Promise<{ readonly state: DesktopAppState; readonly result: NavigateSessionTreeResult }> {
    await this.initialize();
    const sessionRef = toSessionRef(target);
    await this.ensureSessionReady(sessionRef);

    const result = await this.driver.navigateSessionTree(sessionRef, targetId, options);
    if (!result.cancelled && !result.aborted) {
      await this.reloadTranscriptFromDriver(sessionRef);
      await this.refreshSessionCommandsFor(sessionRef);
      const state = await this.refreshState({
        selectedWorkspaceId: target.workspaceId,
        selectedSessionId: target.sessionId,
        clearLastError: true,
        markSelectedSessionViewed: false,
      });
      return { state, result };
    }

    return {
      state: structuredClone(this.state),
      result,
    };
  }

  /* ── Session / thread methods (delegated) ───────────────── */

  async startThread(input: StartThreadInput): Promise<DesktopAppState> {
    return worktree.startThread(this, input);
  }

  async createSession(input: CreateSessionInput): Promise<DesktopAppState> {
    return workspace.createSession(this, input);
  }

  /* ── View / UI state ───────────────────────────────────── */

  async setActiveView(activeView: AppView): Promise<DesktopAppState> {
    await this.initialize();
    this.pageClicks += 1;
    this.generalError = undefined;
    this.state = {
      ...this.state,
      activeView,
      ...this.shownError(this.state.selectedWorkspaceId, this.state.selectedSessionId, activeView),
      revision: this.state.revision + 1,
    };
    if (activeView === "threads") {
      this.markSelectedSessionViewedIfVisible();
    }
    await this.persistUiState();
    return this.emit();
  }

  async setSidebarCollapsed(sidebarCollapsed: boolean): Promise<DesktopAppState> {
    await this.initialize();
    if (this.state.sidebarCollapsed === sidebarCollapsed) {
      return structuredClone(this.state);
    }
    this.state = {
      ...this.state,
      sidebarCollapsed,
      revision: this.state.revision + 1,
    };
    await this.persistUiState();
    return this.emit();
  }

  async setNotificationPreferences(preferences: Partial<NotificationPreferences>): Promise<DesktopAppState> {
    await this.initialize();
    await this.saveSetting({ notificationPreferences: { ...this.state.notificationPreferences, ...preferences } });
    return this.emit();
  }

  /** A setting that can't be saved goes back to what it was, and the page says why. `inFileOnly` changes nothing on the page yet. */
  private async saveSetting(change: Partial<DesktopAppState>, inFileOnly?: Partial<PersistedUiState>): Promise<boolean> {
    const before = this.state;
    this.state = { ...this.state, ...change, ...this.withoutGeneralError(), revision: this.state.revision + 1 };
    try {
      if (this.uiStateUnread) throw this.uiStateUnread;
      await this.persistUiState(inFileOnly);
      return true;
    } catch (error) {
      this.noteError(error);
      const refused = (Object.keys(change) as (keyof DesktopAppState)[]).filter((name) => this.state[name] === change[name]);
      this.state = {
        ...this.state,
        ...Object.fromEntries(refused.map((name) => [name, before[name]])),
        ...this.shownError(this.state.selectedWorkspaceId, this.state.selectedSessionId, this.state.activeView),
        revision: this.state.revision + 1,
      };
      return false;
    }
  }

  async setIntegratedTerminalShell(integratedTerminalShell: string): Promise<DesktopAppState> {
    await this.initialize();
    const normalizedShell = integratedTerminalShell.trim();
    if (this.state.integratedTerminalShell === normalizedShell) {
      return this.emit();
    }
    await this.saveSetting({ integratedTerminalShell: normalizedShell });
    return this.emit();
  }

  async setEnableTransparency(enabled: boolean): Promise<DesktopAppState> {
    await this.initialize();
    if (this.state.enableTransparency === enabled) {
      return structuredClone(this.state);
    }
    await this.saveSetting({ enableTransparency: enabled });
    return this.emit();
  }

  /** One change after the other, so that his last click counts, also while the one before is being saved. */
  setModelSettingsScopeMode(modelSettingsScopeMode: ModelSettingsScopeMode): Promise<DesktopAppState> {
    const change = this.lastScopeChange.then(() => this.changeModelSettingsScope(modelSettingsScopeMode));
    this.lastScopeChange = change.catch(() => undefined);
    return change;
  }

  private async changeModelSettingsScope(modelSettingsScopeMode: ModelSettingsScopeMode): Promise<DesktopAppState> {
    await this.initialize();
    if (this.state.modelSettingsScopeMode === modelSettingsScopeMode) {
      return this.emit();
    }
    if (modelSettingsScopeMode === "app-global") {
      await this.restoreGlobalModelSettings(this.state.globalModelSettings);
    }
    if (!(await this.saveSetting({}, { modelSettingsScopeMode }))) {
      return this.emit();
    }
    // The scope and its models change in one go: a state may go out at any moment, and a tick goes by what it shows.
    const runtimeByWorkspace = await this.serializeRuntimeStateForCurrentWorkspaces(modelSettingsScopeMode);
    this.state = this.withUnsavedModelSettings({
      ...this.state,
      modelSettingsScopeMode,
      runtimeByWorkspace,
      revision: this.state.revision + 1,
    });
    return this.refreshState({ clearLastError: true });
  }

  /* ── Runtime / model / provider settings ───────────────── */

  async refreshRuntime(workspaceId?: string): Promise<DesktopAppState> {
    await this.initialize();
    const resolvedWorkspaceId = workspaceId || this.state.selectedWorkspaceId;
    const ws = this.workspaceRefFromState(resolvedWorkspaceId);
    if (!ws) {
      return this.emit();
    }

    return this.withErrorHandling(async () => {
      this.runtimeByWorkspace.set(ws.workspaceId, await this.driver.runtimeSupervisor.refreshRuntime(ws));
      return this.takeUpRuntimeChange(ws.workspaceId, { reloadSessions: true });
    });
  }

  async setSessionModel(
    target: WorkspaceSessionTarget,
    provider: string,
    modelId: string,
    thinkingLevel?: string,
  ): Promise<DesktopAppState> {
    return composer.setSessionModel(this, target, provider, modelId, thinkingLevel);
  }

  async continueWithModel(
    target: WorkspaceSessionTarget,
    provider: string,
    modelId: string,
    thinkingLevel?: string,
  ): Promise<DesktopAppState> {
    return composer.continueWithModel(this, target, provider, modelId, thinkingLevel);
  }

  async setModelPresets(presets: readonly ModelPreset[]): Promise<DesktopAppState> {
    await this.initialize();
    await this.saveSetting({ modelPresets: toModelPresets(presets) });
    return this.emit();
  }

  async setDefaultModel(
    workspaceId: string,
    provider: string,
    modelId: string,
    scope: ModelSettingsScopeMode,
  ): Promise<DesktopAppState> {
    return this.changeModelSettings(
      workspaceId,
      scope,
      { defaultProvider: provider, defaultModelId: modelId },
      { defaultProvider: provider, defaultModel: modelId },
      (ws) => this.driver.runtimeSupervisor.setDefaultModel(ws, { provider, modelId }),
    );
  }

  async setDefaultThinkingLevel(
    workspaceId: string,
    thinkingLevel: RuntimeSettingsSnapshot["defaultThinkingLevel"],
    scope: ModelSettingsScopeMode,
  ): Promise<DesktopAppState> {
    return this.changeModelSettings(
      workspaceId,
      scope,
      { defaultThinkingLevel: thinkingLevel },
      thinkingLevel ? { defaultThinkingLevel: thinkingLevel } : {},
      (ws) => this.driver.runtimeSupervisor.setDefaultThinkingLevel(ws, thinkingLevel),
    );
  }

  async setSessionThinkingLevel(
    sessionRef: SessionRef,
    thinkingLevel: NonNullable<RuntimeSettingsSnapshot["defaultThinkingLevel"]>,
  ): Promise<DesktopAppState> {
    return composer.setSessionThinkingLevel(this, sessionRef, thinkingLevel);
  }

  /** Connects a provider or replaces its login. `saved` is false when it failed or was cancelled; the old login then stays. */
  async loginProvider(
    workspaceId: string,
    providerId: string,
    callbacks: RuntimeLoginCallbacks,
  ): Promise<{ readonly saved: boolean; readonly state: DesktopAppState }> {
    await this.initialize();
    let firstLogin: boolean;
    try {
      ({ firstLogin } = await this.driver.runtimeSupervisor.login(providerId, callbacks));
    } catch (error) {
      return { saved: false, state: callbacks.signal?.aborted ? this.emit() : await this.withError(error) };
    }
    return { saved: true, state: await this.afterLoginChange(workspaceId, { providerId, loggedOut: false }, firstLogin) };
  }

  async logoutProvider(workspaceId: string, providerId: string): Promise<DesktopAppState> {
    await this.initialize();
    return this.withErrorHandling(async () => {
      await this.driver.runtimeSupervisor.logout(providerId);
      return this.afterLoginChange(workspaceId, { providerId, loggedOut: true });
    });
  }

  async testProvider(providerId: string): Promise<DesktopAppState> {
    await this.initialize();
    return this.withErrorHandling(async () => {
      this.showProviderTest(providerId, await this.driver.runtimeSupervisor.testProvider(providerId));
      return this.emit();
    });
  }

  /**
   * pi has saved the change. Open threads and the old test result follow first, because they must not depend on
   * whether the provider list can be read again. pi's logins are shared, so every folder gets the new list.
   */
  private async afterLoginChange(
    workspaceId: string,
    change: { readonly providerId: string; readonly loggedOut: boolean },
    firstLogin = false,
  ): Promise<DesktopAppState> {
    this.showProviderTest(change.providerId, undefined);
    const threadsReady = this.driver.applyLoginChange(change);
    try {
      const targetWorkspaceId = this.resolveModelSettingsWorkspaceId(workspaceId);
      const owner = this.workspaceRefFromState(targetWorkspaceId);
      if (!owner) throw new Error(`Unknown workspace: ${targetWorkspaceId}`);
      let snapshot = await this.driver.runtimeSupervisor.getRuntimeSnapshot(owner);
      this.runtimeByWorkspace.set(targetWorkspaceId, snapshot);
      if (firstLogin) {
        await this.autoEnableModelsForConnectedProvider(targetWorkspaceId, change.providerId, snapshot);
        snapshot = this.runtimeByWorkspace.get(targetWorkspaceId) ?? snapshot;
      }
      for (const { id } of this.state.workspaces) {
        const workspace = this.workspaceRefFromState(id);
        if (workspace) this.runtimeByWorkspace.set(id, { ...snapshot, workspace });
      }
      await threadsReady;
      await this.refreshSessionCommandsForWorkspace(workspaceId);
      return await this.refreshState({ clearLastError: true });
    } catch {
      await threadsReady;
      return this.withError(
        `${change.loggedOut ? "Logged out" : "Login saved"}, but the provider list could not be refreshed. Reopen the app to see it.`,
      );
    }
  }

  private showProviderTest(providerId: string, test: RuntimeProviderTest | undefined): void {
    const show = (runtime: RuntimeSnapshot): RuntimeSnapshot => ({
      ...runtime,
      providers: runtime.providers.map((provider) => {
        if (provider.id !== providerId) return provider;
        const { test: _previous, ...rest } = provider;
        return test ? { ...rest, test } : rest;
      }),
    });
    for (const [workspaceId, runtime] of this.runtimeByWorkspace) this.runtimeByWorkspace.set(workspaceId, show(runtime));
    // Only this one field changes on screen: with per-repository settings the shown models differ from the stored list.
    const shown = Object.entries(this.state.runtimeByWorkspace).map(([workspaceId, runtime]) => [workspaceId, show(runtime)] as const);
    this.state = { ...this.state, runtimeByWorkspace: Object.fromEntries(shown), revision: this.state.revision + 1 };
  }

  async setEnableSkillCommands(workspaceId: string, enabled: boolean): Promise<DesktopAppState> {
    return this.withRuntimeUpdate(workspaceId, (ws) =>
      this.driver.runtimeSupervisor.setEnableSkillCommands(ws, enabled),
      { reloadSessions: true },
    );
  }

  /**
   * Toggles pi's global auto-compaction.
   */
  async setAutoCompaction(workspaceId: string, enabled: boolean): Promise<DesktopAppState> {
    return this.withRuntimeUpdate(workspaceId, (ws) =>
      this.driver.runtimeSupervisor.setAutoCompaction(ws, enabled),
    );
  }

  async setScopedModelPatterns(
    workspaceId: string,
    patterns: readonly string[],
    scope: ModelSettingsScopeMode,
  ): Promise<DesktopAppState> {
    return this.changeModelSettings(
      workspaceId,
      scope,
      { enabledModelPatterns: patterns },
      { enabledModels: patterns.length > 0 ? [...patterns] : undefined },
      (ws) => this.driver.runtimeSupervisor.setScopedModelPatterns(ws, patterns),
    );
  }

  /** `scope` is the one his page showed. The store may have gone on to the other one, or do so before this is saved. */
  private async changeModelSettings(
    workspaceId: string,
    scope: ModelSettingsScopeMode,
    change: Partial<ModelSettingsSnapshot>,
    inRepositoryFile: Record<string, unknown>,
    saveForAll: (workspace: WorkspaceRef) => Promise<RuntimeSnapshot>,
  ): Promise<DesktopAppState> {
    await this.initialize();
    const perRepo = scope === "per-repo";
    const targetWorkspaceId = (perRepo && resolveRepoWorkspaceId(this.state.workspaces, workspaceId)) || workspaceId;
    const ws = this.workspaceRefFromState(targetWorkspaceId);
    if (!ws) {
      return this.withError(`Unknown workspace: ${targetWorkspaceId}`);
    }
    const unsaved = { owner: perRepo ? targetWorkspaceId : "", change };
    this.unsavedModelSettings.add(unsaved);
    this.state = this.withUnsavedModelSettings({ ...this.state, revision: this.state.revision + 1 });
    this.emit();
    const saved = () => void this.unsavedModelSettings.delete(unsaved);
    const refused = async (error: unknown) => {
      saved();
      await this.refreshState();
      throw error;
    };
    if (!perRepo) {
      return this.withRuntimeUpdate(targetWorkspaceId, () => saveForAll(ws).catch(refused).finally(saved));
    }
    return this.withErrorHandling(async () => {
      await updateProjectModelSettingsFile(ws.path, (settings) => ({ ...settings, ...inRepositoryFile })).catch(refused).finally(saved);
      return this.refreshState({ clearLastError: true });
    });
  }

  private withUnsavedModelSettings(state: DesktopAppState): DesktopAppState {
    if (this.unsavedModelSettings.size === 0) return state;
    const changed = <T extends ModelSettingsSnapshot>(settings: T, owner: string): T =>
      Object.assign({}, settings, ...[...this.unsavedModelSettings].filter((entry) => entry.owner === owner).map(({ change }) => change)) as T;
    const ownerOf = (id: string) => (state.modelSettingsScopeMode === "per-repo" ? resolveRepoWorkspaceId(state.workspaces, id) ?? id : "");
    return {
      ...state,
      globalModelSettings: changed(state.globalModelSettings, ""),
      runtimeByWorkspace: Object.fromEntries(
        Object.entries(state.runtimeByWorkspace).map(([id, runtime]) => [id, { ...runtime, settings: changed(runtime.settings, ownerOf(id)) }]),
      ),
    };
  }

  private async autoEnableModelsForConnectedProvider(
    workspaceId: string,
    providerId: string,
    snapshot: RuntimeSnapshot,
  ): Promise<void> {
    const providerModelPatterns = [...new Set(
      snapshot.models
        .filter((model) => model.available && model.providerId === providerId)
        .map((model) => `${model.providerId}/${model.modelId}`),
    )];
    if (providerModelPatterns.length === 0) {
      return;
    }

    // With per-repository settings the repository's own list is added to, never replaced by the global one.
    const currentPatterns = this.state.modelSettingsScopeMode === "per-repo"
      ? (await this.loadEffectiveModelSettingsForWorkspace(workspaceId))?.enabledModelPatterns ?? []
      : snapshot.settings.enabledModelPatterns;
    if (currentPatterns.length === 0) {
      return;
    }

    const nextPatterns = mergeEnabledModelPatterns(currentPatterns, providerModelPatterns);
    if (nextPatterns.length === currentPatterns.length) {
      return;
    }

    if (this.state.modelSettingsScopeMode !== "per-repo") {
      const ownerWorkspace = this.workspaceRefFromState(workspaceId);
      if (!ownerWorkspace) {
        return;
      }
      const updatedSnapshot = await this.driver.runtimeSupervisor.setScopedModelPatterns(ownerWorkspace, nextPatterns);
      this.runtimeByWorkspace.set(workspaceId, updatedSnapshot);
      return;
    }

    const ownerWorkspace = this.workspaceRefFromState(workspaceId);
    if (!ownerWorkspace) {
      return;
    }
    await updateProjectModelSettingsFile(ownerWorkspace.path, (settings) => ({
      ...settings,
      enabledModels: nextPatterns,
    }));
  }

  async setSkillEnabled(workspaceId: string, filePath: string, enabled: boolean): Promise<DesktopAppState> {
    return this.withRuntimeUpdate(workspaceId, (ws) =>
      this.driver.runtimeSupervisor.setSkillEnabled(ws, filePath, enabled),
      { reloadSessions: true },
    );
  }

  async setExtensionEnabled(workspaceId: string, filePath: string, enabled: boolean): Promise<DesktopAppState> {
    return this.withRuntimeUpdate(workspaceId, (ws) =>
      this.driver.runtimeSupervisor.setExtensionEnabled(ws, filePath, enabled),
      { reloadSessions: true },
    );
  }

  private async withRuntimeUpdate(
    workspaceId: string,
    action: (ws: WorkspaceRef) => Promise<RuntimeSnapshot>,
    options?: {
      readonly reloadSessions?: boolean;
    },
  ): Promise<DesktopAppState> {
    await this.initialize();
    const ws = this.workspaceRefFromState(workspaceId);
    if (!ws) {
      return this.withError(`Unknown workspace: ${workspaceId}`);
    }

    return this.withErrorHandling(async () => {
      const snapshot = await action(ws);
      this.runtimeByWorkspace.set(workspaceId, snapshot);
      // pi has one set of settings, so every folder shows the change.
      for (const [id, runtime] of this.runtimeByWorkspace) {
        this.runtimeByWorkspace.set(id, { ...runtime, settings: snapshot.settings });
      }
      return this.takeUpRuntimeChange(workspaceId, options);
    });
  }

  private async takeUpRuntimeChange(workspaceId: string, options?: { readonly reloadSessions?: boolean }): Promise<DesktopAppState> {
    const leftAlone = options?.reloadSessions ? await this.reloadSessionsForWorkspace(workspaceId) : [];
    await this.refreshSessionCommandsForWorkspace(workspaceId);
    const state = await this.refreshState({ clearLastError: true });
    return leftAlone.length > 0
      ? this.withError(`At work or waiting for your answer: ${leftAlone.join(", ")}. The change is taken up there with the next message.`)
      : state;
  }

  /* ── Internal infrastructure (AppStoreInternals) ───────── */

  private async initializeInternal(): Promise<void> {
    const persisted = await this.readUiState();
    try {
      this.state = {
        ...this.state,
        driverCapabilities: {
          worktrees: this.driver.supportsWorktrees,
          tree: this.driver.supportsTree,
          compact: this.driver.supportsCompact,
          queueEditing: this.driver.supportsQueueEditing,
          skillToggles: this.driver.supportsSkillToggles,
        },
        activeView: persisted.activeView ?? this.state.activeView,
        modelSettingsScopeMode: persisted.modelSettingsScopeMode ?? this.state.modelSettingsScopeMode,
        globalModelSettings: persisted.appGlobalModelSettings ?? this.state.globalModelSettings,
        modelPresets: persisted.modelPresets ?? this.state.modelPresets,
        notificationPreferences: {
          ...this.state.notificationPreferences,
          ...persisted.notificationPreferences,
        },
        integratedTerminalShell: persisted.integratedTerminalShell ?? this.state.integratedTerminalShell,
        lastViewedAtBySession: persisted.lastViewedAtBySession ?? {},
        workspaceOrder: persisted.workspaceOrder ?? [],
        sidebarCollapsed: persisted.sidebarCollapsed ?? this.state.sidebarCollapsed,
        enableTransparency: persisted.enableTransparency ?? this.state.enableTransparency,
      };
      await this.migrateLegacyPersistence(persisted);
      this.sessionState.lastViewedAtBySession.clear();
      for (const [key, viewedAt] of Object.entries(persisted.lastViewedAtBySession ?? {})) {
        if (viewedAt) {
          this.sessionState.lastViewedAtBySession.set(key, viewedAt);
        }
      }
      this.sessionState.composerDraftsBySession.clear();
      for (const [key, draft] of Object.entries(persisted.composerDraftsBySession ?? {})) {
        if (draft) {
          this.sessionState.composerDraftsBySession.set(key, draft);
        }
      }
      const { selectedWorkspaceId, selectedSessionId, composerDraft } = persisted;
      // Older versions saved one draft only, that of the thread on screen.
      if (this.sessionState.composerDraftsBySession.size === 0 && selectedWorkspaceId && selectedSessionId && composerDraft) {
        this.sessionState.composerDraftsBySession.set(sessionKey({ workspaceId: selectedWorkspaceId, sessionId: selectedSessionId }), composerDraft);
      }
      this.extensionCommandCompatibilityByWorkspace.clear();
      for (const [workspaceId, records] of restoreCompatibilityByWorkspace(
        persisted.extensionCommandCompatibilityByWorkspace,
      )) {
        this.extensionCommandCompatibilityByWorkspace.set(workspaceId, records);
      }
      const initialWorkspacePaths = this.initialWorkspacePaths.map((path) => path.trim()).filter(Boolean);
      const knownWorkspaces = await this.driver.listWorkspaces();
      const workspacesToSync = new Map<string, string | undefined>();

      for (const workspacePath of initialWorkspacePaths) {
        workspacesToSync.set(workspacePath, undefined);
      }

      for (const ws of knownWorkspaces.workspaces) {
        workspacesToSync.set(ws.path, ws.displayName);
      }

      await Promise.all(
        [...workspacesToSync.entries()].map(([workspacePath, displayName]) =>
          this.driver.syncWorkspace(workspacePath, displayName),
        ),
      );
      if (this.enableNoRepositoryWorkspace) {
        await this.ensureNoRepositoryWorkspace();
      }

      await this.refreshState({
        selectedWorkspaceId,
        selectedSessionId,
        clearLastError: true,
        refreshWorktrees: true,
        hydrateSelectedSession: false,
        markSelectedSessionViewed: false,
      });
      const restoredSessionRef = this.selectedSessionRef();
      if (restoredSessionRef && selectedWorkspaceId && selectedSessionId) {
        this.restoredSelectedSessionKeysAwaitingSelection.add(sessionKey(restoredSessionRef));
      }
      this.startSelectedSessionHydration(restoredSessionRef, { markViewed: false });
      if (this.uiStateUnread) await this.withError(this.uiStateUnread);
      setTimeout(() => void this.fillMissingPreviews(), MISSING_PREVIEWS_DELAY_MS).unref();
    } catch (error) {
      this.startFailed = true;
      await this.withError(error);
    }
  }

  private async migrateLegacyPersistence(persisted: LegacyPersistedUiState): Promise<void> {
    const transcriptEntries = Object.entries(persisted.transcripts ?? {});
    await Promise.all(
      transcriptEntries.map(async ([key, transcript]) => {
        const clonedTranscript = transcript.map((item) => cloneTranscriptMessage(item as TranscriptMessage));
        if (clonedTranscript.length > 0) {
          if (this.isPossiblyTrimmedLegacyTranscript(clonedTranscript)) {
            return;
          }
          this.sessionState.transcriptCache.set(key, clonedTranscript);
          this.sessionState.loadedTranscriptKeys.add(key);
          await this.writePersistedTranscript(key, clonedTranscript);
        }
      }),
    );

    const attachmentEntries = Object.entries(persisted.composerAttachmentsBySession ?? {});
    await Promise.all(
      attachmentEntries.map(async ([key, attachments]) => {
        const cloned = cloneComposerAttachments(attachments as readonly ComposerAttachment[]);
        if (cloned.length > 0) {
          this.sessionState.composerAttachmentsBySession.set(key, cloned);
          await this.attachmentStore.write(key, cloned);
        }
      }),
    );
  }

  async refreshState(options: RefreshStateOptions = {}): Promise<DesktopAppState> {
    this.refreshStateDepth += 1;
    const clicks = options.clicks ?? this.clicksSoFar();
    if (options.clearLastError) {
      this.generalError = undefined;
    }
    try {
      const previousSelectedKey = this.currentSelectedSessionKey();
      const [workspacesSnapshot, sessionsSnapshot] = await Promise.all([
        this.driver.listWorkspaces(),
        this.driver.listSessions(),
      ]);
      await this.pruneStaleSessionSubscriptions(sessionsSnapshot.sessions);
      const worktreeEntries = options.refreshWorktrees
        ? await worktree.syncAndListWorktrees(this, workspacesSnapshot.workspaces)
        : (await this.catalogStore.worktrees.listWorktrees()).worktrees;

      await this.ensureSubscriptionsForSessions(sessionsSnapshot.sessions);

      // One thread or list that can't be loaded has its own red line and must not keep the rest from showing.
      const wanted = this.resolveSelection(options, clicks, workspacesSnapshot.workspaces, sessionsSnapshot.sessions);
      if (wanted.sessionId && options.hydrateSelectedSession !== false) {
        const sessionRef = { workspaceId: wanted.workspaceId, sessionId: wanted.sessionId };
        await this.ensureSessionReady(sessionRef).then(
          () => this.clearSessionError(sessionRef, "opening"),
          (error: unknown) => this.noteError(error, sessionRef, "opening"),
        );
      }

      const liveWorkspaceIds = new Set(workspacesSnapshot.workspaces.map((w) => w.workspaceId));
      for (const wsId of this.runtimeByWorkspace.keys()) {
        if (!liveWorkspaceIds.has(wsId)) {
          this.runtimeByWorkspace.delete(wsId);
        }
      }
      for (const workspaceId of this.extensionCommandCompatibilityByWorkspace.keys()) {
        if (!liveWorkspaceIds.has(workspaceId)) {
          this.extensionCommandCompatibilityByWorkspace.delete(workspaceId);
        }
      }

      if (wanted.workspaceId && !this.runtimeByWorkspace.has(wanted.workspaceId)) {
        await this.ensureRuntimeLoaded(wanted.workspaceId, workspacesSnapshot.workspaces).catch((error: unknown) => this.noteError(error));
      }
      const secondaryWorkspacesToLoad = workspacesSnapshot.workspaces
        .filter((workspace) => workspace.workspaceId !== wanted.workspaceId)
        .filter((workspace) => !this.runtimeByWorkspace.has(workspace.workspaceId));
      const secondaryRuntimeLoads = await Promise.allSettled(
        secondaryWorkspacesToLoad.map((workspace) => this.ensureRuntimeLoaded(workspace.workspaceId, workspacesSnapshot.workspaces)),
      );
      secondaryRuntimeLoads.forEach((result, index) => {
        if (result.status === "fulfilled") {
          return;
        }
        const failedWorkspace = secondaryWorkspacesToLoad[index];
        console.warn(
          `[alamelu-pi] Failed to preload runtime for ${failedWorkspace?.path ?? "unknown workspace"}: ${
            result.reason instanceof Error ? result.reason.message : String(result.reason)
          }`,
        );
      });
      for (const runtime of this.runtimeByWorkspace.values()) {
        pruneCompatibilityForRuntimeSnapshot(this.extensionCommandCompatibilityByWorkspace, runtime);
      }
      const liveGlobalModelSettings = await this.loadLiveGlobalModelSettings(
        workspacesSnapshot.workspaces,
        wanted.workspaceId || workspacesSnapshot.workspaces[0]?.workspaceId,
      ).catch((error: unknown) => {
        this.noteError(error);
        return this.state.globalModelSettings;
      });
      const globalModelSettings =
        this.state.modelSettingsScopeMode === "per-repo" && hasStoredModelSettings(this.state.globalModelSettings)
          ? this.state.globalModelSettings
          : liveGlobalModelSettings;
      if (
        this.state.modelSettingsScopeMode === "per-repo" &&
        hasStoredModelSettings(globalModelSettings) &&
        !modelSettingsEqual(globalModelSettings, liveGlobalModelSettings)
      ) {
        await this.restoreGlobalModelSettings(globalModelSettings, workspacesSnapshot.workspaces, wanted.workspaceId).catch(
          (error: unknown) => this.noteError(error),
        );
      }
      const { modelSettingsScopeMode } = this.state;
      const scopedModelSettingsByWorkspace =
        modelSettingsScopeMode === "per-repo"
          ? await this.loadScopedModelSettingsByWorkspace(
              this.buildWorkspaces(workspacesSnapshot.workspaces, worktreeEntries, sessionsSnapshot.sessions),
              workspacesSnapshot.workspaces,
              globalModelSettings,
            )
          : undefined;

      // All that took its time is done. What shows is how things are now, not when it began, and his last click counts.
      const [{ workspaces: currentWorkspaces }, { sessions: currentSessions }, { worktrees: currentWorktrees }] = await Promise.all([
        this.driver.listWorkspaces(),
        this.driver.listSessions(),
        this.catalogStore.worktrees.listWorktrees(),
      ]);
      const { workspaceId: selectedWorkspaceId, sessionId: selectedSessionId, asked } = this.resolveSelection(
        options,
        clicks,
        currentWorkspaces,
        currentSessions,
      );
      const workspaces = this.buildWorkspaces(currentWorkspaces, currentWorktrees, currentSessions);
      const worktreesByWorkspace = buildWorktreeRecords(currentWorkspaces, currentWorktrees);
      // When he has changed the scope since, its models are there already and these are the other scope's.
      const runtimeByWorkspace = modelSettingsScopeMode === this.state.modelSettingsScopeMode
        ? this.serializeEffectiveRuntimeState(workspaces, scopedModelSettingsByWorkspace)
        : this.state.runtimeByWorkspace;
      const activeView = (clicks.page === this.pageClicks ? asked.activeView : undefined) ?? this.state.activeView;
      const composerDraftSync = this.resolveComposerDraftSync(selectedWorkspaceId, selectedSessionId, asked);
      this.startFailed = false;
      this.state = {
        ...this.state,
        workspaces,
        worktreesByWorkspace,
        selectedWorkspaceId,
        selectedSessionId,
        activeView,
        runtimeByWorkspace,
        sessionCommandsBySession: mapToRecord(this.sessionState.sessionCommandsBySession),
        sessionUsageBySession: mapToRecord(this.sessionState.sessionUsageBySession),
        failedRunBySession: this.failedRunsShown(),
        sessionExtensionUiBySession: this.serializeSessionExtensionUiState(),
        extensionCommandCompatibilityByWorkspace: serializeCompatibilityByWorkspace(this.extensionCommandCompatibilityByWorkspace),
        lastViewedAtBySession: mapToRecord(this.sessionState.lastViewedAtBySession),
        workspaceOrder: this.state.workspaceOrder,
        modelSettingsScopeMode: this.state.modelSettingsScopeMode,
        globalModelSettings,
        composerDraft: this.resolveComposerDraft(selectedWorkspaceId, selectedSessionId, asked.composerDraft),
        composerDraftSyncSource: composerDraftSync.source,
        composerDraftSyncNonce: composerDraftSync.nonce,
        composerAttachments: this.resolveComposerAttachments(selectedWorkspaceId, selectedSessionId),
        queuedComposerMessages: this.resolveQueuedComposerMessages(selectedWorkspaceId, selectedSessionId),
        editingQueuedMessageId: this.resolveEditingQueuedMessageId(selectedWorkspaceId, selectedSessionId),
        ...this.shownError(selectedWorkspaceId, selectedSessionId, activeView),
        revision: this.state.revision + 1,
      };
      this.state = this.withUnsavedModelSettings(this.state);

      if (options.markSelectedSessionViewed ?? true) {
        this.markSelectedSessionViewedIfVisible();
      }

      await this.persistUiState();
      const snapshot = this.emit();
      if (this.currentSelectedSessionKey() !== previousSelectedKey) {
        this.publishSelectedTranscript();
      }
      this.closeRestingArchivedThreads();
      return snapshot;
    } finally {
      this.refreshStateDepth = Math.max(0, this.refreshStateDepth - 1);
    }
  }

  clicksSoFar(): Clicks {
    return { thread: this.threadClicks, page: this.pageClicks };
  }

  countThreadClick(): Clicks {
    this.threadClicks += 1;
    return this.clicksSoFar();
  }

  showNewSession(sessionRef: SessionRef, clicks: Clicks): Clicks {
    if (clicks.thread !== this.threadClicks) {
      return clicks;
    }
    this.state = { ...this.state, ...this.threadOnScreen(sessionRef) };
    return { ...this.countThreadClick(), page: clicks.page };
  }

  /** The thread a refresh shows. What its caller asked for counts only as long as he hasn't clicked on another one. */
  private resolveSelection(
    options: RefreshStateOptions,
    clicks: Clicks,
    workspaces: Parameters<typeof resolveSelectedWorkspaceIdFromCatalog>[1],
    sessions: readonly SessionCatalogEntry[],
  ): { readonly workspaceId: string; readonly sessionId: string; readonly asked: RefreshStateOptions } {
    const asked = clicks.thread === this.threadClicks ? options : {};
    const workspaceId = resolveSelectedWorkspaceIdFromCatalog(asked.selectedWorkspaceId ?? this.state.selectedWorkspaceId, workspaces);
    const sessionId = resolveSelectedSessionIdFromCatalog(workspaceId, asked.selectedSessionId ?? this.state.selectedSessionId, sessions);
    return { workspaceId, sessionId, asked };
  }

  private buildWorkspaces(
    workspaces: Parameters<typeof buildWorkspaceRecords>[0],
    worktrees: Parameters<typeof buildWorkspaceRecords>[1],
    sessions: readonly SessionCatalogEntry[],
  ): DesktopAppState["workspaces"] {
    return buildWorkspaceRecords(
      workspaces,
      worktrees,
      // An open thread's events are ahead of what is saved about it.
      sessions.map((session) => {
        const isOpen = this.sessionState.sessionSubscriptions.has(sessionKey(session.sessionRef));
        return { ...session, status: (isOpen && this.sessionFromState(session.sessionRef)?.status) || session.status };
      }),
      this.sessionState.transcriptCache,
      this.sessionState.runningSinceBySession,
      this.sessionState.sessionConfigBySession,
      this.sessionState.lastViewedAtBySession,
      this.enableNoRepositoryWorkspace ? this.noRepositoryWorkspacePath : undefined,
      this.sessionState.compactingSinceBySession,
    );
  }

  /** Nothing is going on in the thread and nothing waits there, so its pi can end without anything being lost. */
  private isAtRest(sessionRef: SessionRef): boolean {
    const key = sessionKey(sessionRef);
    const { sessionState } = this;
    return (
      this.sessionFromState(sessionRef)?.status !== "running" &&
      !this.openings.has(key) &&
      !sessionState.compactingSinceBySession.has(key) &&
      !sessionState.queuedComposerMessagesBySession.has(key) &&
      !sessionState.extensionUiBySession.get(key)?.pendingDialogs.length &&
      !sessionState.changesByHand.has(key) &&
      !sessionState.continuingSessions.has(key)
    );
  }

  /** An archived thread keeps its pi while it has something to do or is on screen. `only`: when just that thread has changed. */
  closeRestingArchivedThreads(only?: SessionRef): void {
    const isDone = (sessionRef: SessionRef) =>
      (!only || sessionKey(only) === sessionKey(sessionRef)) &&
      this.sessionState.sessionSubscriptions.has(sessionKey(sessionRef)) &&
      !this.isSelectedSession(sessionRef) &&
      this.isAtRest(sessionRef);
    const close = async () => {
      // Asked anew, because he may just have brought it back.
      const { sessions } = await this.driver.listSessions();
      const done = sessions.filter(({ archivedAt, sessionRef }) => archivedAt && isDone(sessionRef));
      await Promise.all(done.map(({ sessionRef }) => this.driver.closeSession(sessionRef)));
    };
    const mayBeDone = this.state.workspaces.some(({ id: workspaceId, sessions }) =>
      sessions.some(({ id: sessionId, archivedAt }) => archivedAt && isDone({ workspaceId, sessionId })),
    );
    if (mayBeDone) {
      close().catch((error: unknown) => console.warn("[alamelu-pi] Failed to end the pi of an archived thread:", error));
    }
  }

  async closeSessionsForWorkspace(workspaceId: string): Promise<void> {
    const threads = (this.state.workspaces.find((entry) => entry.id === workspaceId)?.sessions ?? [])
      .map(({ id: sessionId, title }) => ({ title, ref: { workspaceId, sessionId } }));
    const busy = threads
      .filter(({ ref }) => this.sessionState.sessionSubscriptions.has(sessionKey(ref)) || this.openings.has(sessionKey(ref)))
      .filter(({ ref }) => !this.isAtRest(ref))
      .map(({ title }) => `"${title}"`);
    if ([...this.startsUnderWay].some((start) => start.workspaceId === workspaceId)) {
      busy.push(`"${NEW_THREAD_PLACEHOLDER_TITLE}"`);
    }
    if (busy.length > 0) {
      throw new Error(`Not removed: ${busy.join(", ")} in this folder is still at work or waiting for you. Try again when it is done.`);
    }
    // All of them: a new thread he clicked away from has its pi, but was never opened here.
    await Promise.all(threads.map(({ ref }) => this.driver.closeSession(ref)));
  }

  async whileStarting<T>(workspaceId: string, work: () => Promise<T>): Promise<T> {
    this.refuseIfBeingRemoved(workspaceId);
    const start = { workspaceId };
    this.startsUnderWay.add(start);
    try {
      return await work();
    } finally {
      this.startsUnderWay.delete(start);
    }
  }

  private refuseIfBeingRemoved(workspaceId: string): void {
    if (this.foldersBeingRemoved.has(workspaceId)) {
      throw new Error("This folder is just being removed from the list.");
    }
  }

  private async ensureNoRepositoryWorkspace(): Promise<void> {
    try {
      await mkdir(this.noRepositoryWorkspacePath, { recursive: true });
      this.noRepositoryWorkspacePath = await realpath(this.noRepositoryWorkspacePath);
      await this.driver.syncWorkspace(this.noRepositoryWorkspacePath, NO_REPOSITORY_WORKSPACE_NAME);
    } catch (error) {
      console.warn(
        `[alamelu-pi] Failed to prepare No Repository workspace: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async pruneStaleSessionSubscriptions(sessions: readonly SessionCatalogEntry[]): Promise<void> {
    const activeKeys = new Set(sessions.map((session) => sessionKey(session.sessionRef)));
    this.sessionState.prune(activeKeys);
  }

  private async ensureSubscriptionsForSessions(sessions: readonly SessionCatalogEntry[]): Promise<void> {
    for (const session of sessions) {
      if (session.status !== "running") {
        continue;
      }
      await this.ensureSessionSubscription(session.sessionRef);
    }
  }

  async ensureSessionReady(sessionRef: SessionRef): Promise<SessionSnapshot | undefined> {
    const snapshot = await this.openThread(sessionRef);
    await this.refreshSessionCommands(sessionRef);
    return snapshot;
  }

  /** One opening per thread: whoever asks meanwhile gets the same one, and the window holds Send in that thread until it ends. */
  private async openThread(sessionRef: SessionRef): Promise<SessionSnapshot | undefined> {
    const key = sessionKey(sessionRef);
    const isOpen = () => this.sessionState.sessionSubscriptions.has(key);
    const underWay = this.openings.get(key);
    if (underWay) return underWay;
    if (isOpen()) return this.ensureTranscriptLoaded(sessionRef).then(() => undefined);
    this.refuseIfBeingRemoved(sessionRef.workspaceId);
    const show = () => {
      this.state = { ...this.state, openingSessions: [...this.openings.keys()] };
      this.emit();
    };
    const opening = (async () => {
      try {
        await this.ensureTranscriptLoaded(sessionRef);
        await this.ensureComposerAttachmentsLoaded(sessionRef);
        if (isOpen()) return undefined;
        const snapshot = await this.driver.openSession(sessionRef);
        this.updateSessionConfig(sessionRef, snapshot.config);
        await this.ensureSessionSubscribed(sessionRef);
        // From here on its events say how it is.
        this.state = this.syncOpenedSessionState(this.state, sessionRef, snapshot);
        return snapshot;
      } finally {
        this.openings.delete(key);
        show();
      }
    })();
    this.openings.set(key, opening);
    show();
    return opening;
  }

  async ensureSessionSubscription(sessionRef: SessionRef): Promise<void> {
    await this.ensureComposerAttachmentsLoaded(sessionRef);
    if (!this.sessionState.sessionSubscriptions.has(sessionKey(sessionRef))) {
      const snapshot = await this.driver.openSession(sessionRef);
      this.updateSessionConfig(sessionRef, snapshot.config);
      this.updateQueuedComposerMessages(sessionRef, snapshot.queuedMessages);
    }
    await this.ensureSessionSubscribed(sessionRef);
  }

  /** One reading per thread, shared by all who ask: a second one could end late and put old rows over new ones. */
  private async ensureTranscriptLoaded(sessionRef: SessionRef): Promise<void> {
    const key = sessionKey(sessionRef);
    if (this.sessionState.loadedTranscriptKeys.has(key)) {
      return;
    }
    const loading = this.transcriptLoads.get(key) ?? this.loadTranscript(sessionRef).finally(() => this.transcriptLoads.delete(key));
    this.transcriptLoads.set(key, loading);
    await loading;
  }

  private async loadTranscript(sessionRef: SessionRef): Promise<void> {
    const key = sessionKey(sessionRef);
    const cachedTranscript = await this.readPersistedTranscript(key);
    const transcript = cachedTranscript
      ? await this.resolveLoadedTranscript(sessionRef, cachedTranscript)
      : [...(await this.driver.getTranscript(sessionRef))];
    if (this.sessionState.loadedTranscriptKeys.has(key)) {
      return;
    }

    if (cachedTranscript?.format === "damaged") {
      await this.transcriptStore.setAside(key);
      this.noteError(
        `This thread's saved messages were damaged, ${transcript.length > 0 ? "so they were read again from pi's own file" : "and pi has none of its own"}. The damaged file is kept in the app's transcripts folder.`,
        sessionRef,
      );
    }
    if (cachedTranscript?.format !== "versioned") {
      await this.writePersistedTranscript(key, transcript);
    }

    this.sessionState.loadedTranscriptKeys.add(key);
    this.sessionState.transcriptCache.set(key, transcript);
    this.savePreview(sessionRef);
  }

  /** Lets the search find the thread's last answer after a restart too, before it is opened. */
  private savePreview(sessionRef: SessionRef): void {
    const preview = previewFromTranscript(this.sessionState.transcriptCache.get(sessionKey(sessionRef)) ?? []);
    if (preview) {
      this.driver.savePreview(sessionRef, preview).catch((error: unknown) => {
        console.warn("[alamelu-pi] Failed to save a thread's preview:", error);
      });
    }
  }

  /** Threads of an earlier version have no last answer saved: it is read from the disk, one thread after the other, without pi. */
  private async fillMissingPreviews(): Promise<void> {
    const found = new Map<string, string>();
    const { sessions } = await this.driver.listSessions();
    for (const { sessionRef, lastAnswer } of sessions) {
      const key = sessionKey(sessionRef);
      if (this.isShuttingDown) return;
      if (lastAnswer || this.sessionState.loadedTranscriptKeys.has(key)) continue;
      try {
        const saved = await this.readPersistedTranscript(key);
        const rows = saved && saved.format !== "damaged" ? saved.transcript : this.driver.getSavedTranscript(sessionRef);
        const preview = previewFromTranscript(rows);
        if (!preview || this.sessionState.loadedTranscriptKeys.has(key)) continue;
        await this.driver.savePreview(sessionRef, preview);
        found.set(key, preview);
      } catch (error) {
        console.warn("[alamelu-pi] Failed to read a thread's last answer:", error);
      }
    }
    if (found.size === 0) return;
    this.state = {
      ...this.state,
      workspaces: this.state.workspaces.map((workspace) => ({
        ...workspace,
        sessions: workspace.sessions.map((session) => {
          const key = sessionKey({ workspaceId: workspace.id, sessionId: session.id });
          const preview = this.sessionState.loadedTranscriptKeys.has(key) ? undefined : found.get(key);
          return preview ? { ...session, preview } : session;
        }),
      })),
      revision: this.state.revision + 1,
    };
    this.emit();
  }

  async reloadTranscriptFromDriver(sessionRef: SessionRef): Promise<void> {
    const key = sessionKey(sessionRef);
    const transcript = [...(await this.driver.getTranscript(sessionRef))];
    this.sessionState.loadedTranscriptKeys.add(key);
    this.sessionState.transcriptCache.set(key, transcript);
    void this.writePersistedTranscript(key, transcript);
    this.publishSelectedTranscriptFor(sessionRef);
  }

  /** One reading per thread, too. It is open only after that, and whoever changes them waits for it: nothing is written over what isn't read yet. */
  async ensureComposerAttachmentsLoaded(sessionRef: SessionRef): Promise<void> {
    const key = sessionKey(sessionRef);
    if (this.sessionState.composerAttachmentsBySession.has(key)) {
      return;
    }
    const loading = this.attachmentLoads.get(key) ?? this.loadComposerAttachments(sessionRef).finally(() => this.attachmentLoads.delete(key));
    this.attachmentLoads.set(key, loading);
    await loading;
  }

  private async loadComposerAttachments(sessionRef: SessionRef): Promise<void> {
    const key = sessionKey(sessionRef);
    let attachments: ComposerAttachment[] = [];
    try {
      attachments = cloneComposerAttachments((await this.attachmentStore.read(key)) ?? []);
    } catch (error) {
      // A part of it is missing, or it is no list.
      if (!(error instanceof SyntaxError || error instanceof TypeError)) {
        throw new Error(`This thread's saved attachments can't be read, so their file stays as it is. Click the thread to try again. (${error instanceof Error ? error.message : String(error)})`);
      }
      await this.attachmentStore.setAside(key);
      this.noteError("This thread's saved attachments were damaged. The damaged file is kept in the app's attachments folder.", sessionRef);
    }
    this.sessionState.composerAttachmentsBySession.set(key, attachments);
    if (this.isSelectedSession(sessionRef)) {
      this.state = { ...this.state, composerAttachments: this.resolveComposerAttachments(sessionRef.workspaceId, sessionRef.sessionId) };
    }
  }

  private async ensureRuntimeLoaded(
    workspaceId: string,
    workspaces?: readonly { workspaceId: string; path: string; displayName: string }[],
  ): Promise<void> {
    if (this.runtimeByWorkspace.has(workspaceId)) {
      return;
    }

    const ws =
      this.workspaceRefFromState(workspaceId) ??
      workspaces?.find((entry) => entry.workspaceId === workspaceId);
    if (!ws) {
      return;
    }

    const snapshot = await this.driver.runtimeSupervisor.getRuntimeSnapshot({
      workspaceId: ws.workspaceId,
      path: ws.path,
      displayName: ws.displayName,
    });
    this.runtimeByWorkspace.set(workspaceId, snapshot);
  }

  async ensureSessionSubscribed(sessionRef: SessionRef): Promise<void> {
    const key = sessionKey(sessionRef);
    if (this.sessionState.sessionSubscriptions.has(key)) {
      return;
    }

    const unsubscribe = this.driver.subscribe(sessionRef, (event) => {
      this.handleSessionEvent(event, key).catch((error: unknown) => {
        console.warn(`[alamelu-pi] Failed to deal with ${event.type}:`, error);
      });
    });
    this.sessionState.sessionSubscriptions.set(key, unsubscribe);
  }

  private migrateSessionSubscriptionKey(sourceKey: string, targetKey: string): void {
    if (sourceKey === targetKey) {
      return;
    }

    const unsubscribe = this.sessionState.sessionSubscriptions.get(sourceKey);
    if (!unsubscribe) {
      return;
    }

    if (this.sessionState.sessionSubscriptions.has(targetKey)) {
      unsubscribe();
      this.sessionState.sessionSubscriptions.delete(sourceKey);
      return;
    }

    this.sessionState.sessionSubscriptions.delete(sourceKey);
    this.sessionState.sessionSubscriptions.set(targetKey, unsubscribe);
  }

  async respondToHostUiRequest(
    sessionRef: SessionRef,
    response: HostUiResponse,
  ): Promise<DesktopAppState> {
    return this.withErrorHandling(async () => {
      await this.driver.respondToHostUiRequest(sessionRef, response);
      this.removePendingDialog(sessionRef, response.requestId);
      return this.refreshState();
    }, sessionRef);
  }

  private removePendingDialog(sessionRef: SessionRef, requestId: string): void {
    const uiState = this.sessionState.extensionUiBySession.get(sessionKey(sessionRef));
    if (uiState) {
      uiState.pendingDialogs = uiState.pendingDialogs.filter((dialog) => dialog.requestId !== requestId);
    }
  }

  private async refreshSessionCommands(sessionRef: SessionRef): Promise<void> {
    const key = sessionKey(sessionRef);
    if (!this.sessionState.sessionSubscriptions.has(key)) {
      return;
    }
    void this.refreshSessionUsage(sessionRef);
    try {
      const commands = await this.driver.getSessionCommands(sessionRef);
      if (this.sessionState.sessionSubscriptions.has(key)) {
        this.sessionState.sessionCommandsBySession.set(key, [...commands]);
      }
    } catch (error) {
      // The last list stays, and whatever he was doing goes on: the list is only an offer.
      console.warn("[alamelu-pi] Failed to get a thread's commands:", error);
    }
  }

  /** One at a time per thread; a request that comes meanwhile leads to one more at the end. */
  private async refreshSessionUsage(sessionRef: SessionRef): Promise<void> {
    const key = sessionKey(sessionRef);
    if (this.usageRefreshes.has(key)) {
      this.usageRefreshes.set(key, "again");
      return;
    }
    do {
      this.usageRefreshes.set(key, "running");
      const usage = await this.driver.getSessionUsage(sessionRef).catch(() => undefined);
      if (!this.sessionState.sessionSubscriptions.has(key)) continue;
      // Without an answer the old figures go: they may be from before a compaction.
      if (usage) this.sessionState.sessionUsageBySession.set(key, usage);
      else if (!this.sessionState.sessionUsageBySession.delete(key)) continue;
      this.state = this.syncDerivedSessionState(this.state, sessionRef);
      this.emit();
    } while (this.usageRefreshes.get(key) === "again");
    this.usageRefreshes.delete(key);
  }

  async refreshSessionCommandsFor(sessionRef: SessionRef): Promise<void> {
    await this.refreshSessionCommands(sessionRef);
  }

  getLearnedRuntimeCommandCompatibility(
    workspaceId: string,
    command: RuntimeCommandRecord,
  ): ExtensionCommandCompatibilityRecord | undefined {
    return getLearnedCommandCompatibility(this.extensionCommandCompatibilityByWorkspace, workspaceId, command);
  }

  beginRuntimeCommandExecution(sessionRef: SessionRef, command: RuntimeCommandRecord): void {
    this.pendingRuntimeCommandsBySession.set(sessionKey(sessionRef), { command });
  }

  finishRuntimeCommandExecution(
    sessionRef: SessionRef,
    timestamp = new Date().toISOString(),
  ): PendingRuntimeCommandExecution | undefined {
    const key = sessionKey(sessionRef);
    const pending = this.pendingRuntimeCommandsBySession.get(key);
    if (!pending) {
      return undefined;
    }

    this.pendingRuntimeCommandsBySession.delete(key);
    if (!pending.blockedMessage) {
      recordLearnedCommandCompatibility(this.extensionCommandCompatibilityByWorkspace, sessionRef.workspaceId, {
        commandName: pending.command.name,
        extensionPath: pending.command.sourceInfo.path,
        status: "supported",
        message: "Observed working in Alamelu Pi.",
        capability: "gui-safe",
        updatedAt: timestamp,
      });
    }

    return pending;
  }

  clearExtensionUiForSession(sessionRef: SessionRef): void {
    const key = sessionKey(sessionRef);
    if (!this.sessionState.extensionUiBySession.has(key)) {
      return;
    }

    this.sessionState.extensionUiBySession.delete(key);
    this.state = this.syncDerivedSessionState(this.state, sessionRef);
  }

  private async refreshSessionCommandsForWorkspace(workspaceId: string): Promise<void> {
    const sessionRefs = this.sessionRefsForWorkspace(workspaceId);
    await Promise.all(sessionRefs.map((sessionRef) => this.refreshSessionCommands(sessionRef)));
  }

  /** Gives the names of the open threads that are at work or ask something: they keep what they show, and take the change up later. */
  private async reloadSessionsForWorkspace(workspaceId: string): Promise<string[]> {
    const open = this.sessionRefsForWorkspace(workspaceId).filter((ref) => this.sessionState.sessionSubscriptions.has(sessionKey(ref)));
    const leftAlone = await Promise.all(
      open.map(async (sessionRef) => {
        if (this.isAtRest(sessionRef)) {
          this.clearExtensionUiForSession(sessionRef);
        }
        const isReloaded = await this.driver.reloadSession(sessionRef);
        return isReloaded ? [] : [`"${this.sessionFromState(sessionRef)?.title}"`];
      }),
    );
    return leftAlone.flat();
  }

  private reportExtensionCompatibilityIssue(
    sessionRef: SessionRef,
    issue: Extract<SessionDriverEvent, { type: "extensionCompatibilityIssue" }>["issue"],
    timestamp: string,
  ): void {
    const key = sessionKey(sessionRef);
    const pending = this.pendingRuntimeCommandsBySession.get(key);
    if (pending) {
      const message = `/${pending.command.name} requires terminal-only ${formatCapabilityLabel(issue.capability)} and is not supported in Alamelu Pi yet. Use pi in the terminal for this command.`;
      pending.blockedMessage = message;
      recordLearnedCommandCompatibility(this.extensionCommandCompatibilityByWorkspace, sessionRef.workspaceId, {
        commandName: pending.command.name,
        extensionPath: pending.command.sourceInfo.path,
        status: "terminal-only",
        message,
        capability: issue.capability,
        updatedAt: timestamp,
      });
      this.sessionState.sessionErrorsBySession.set(key, { headline: message });
      return;
    }

    const fingerprint = `${issue.extensionPath ?? "<unknown>"}:${issue.eventName ?? "<unknown>"}:${issue.capability}`;
    const seen = this.reportedCompatibilityIssuesBySession.get(key) ?? new Set<string>();
    if (seen.has(fingerprint)) {
      return;
    }

    seen.add(fingerprint);
    this.reportedCompatibilityIssuesBySession.set(key, seen);
    this.sessionState.sessionErrorsBySession.set(key, { headline: issue.message });
  }

  private sessionRefsForWorkspace(workspaceId: string): SessionRef[] {
    const workspace = this.state.workspaces.find((entry) => entry.id === workspaceId);
    if (!workspace) {
      return [];
    }

    return workspace.sessions
      .map((session) => ({
        workspaceId,
        sessionId: session.id,
      }))
      .filter((sessionRef) => {
        const key = sessionKey(sessionRef);
        return (
          (this.state.selectedWorkspaceId === workspaceId && this.state.selectedSessionId === sessionRef.sessionId) ||
          this.sessionState.sessionCommandsBySession.has(key) ||
          this.sessionState.sessionSubscriptions.has(key)
        );
      });
  }

  private getOrCreateExtensionUiState(sessionRef: SessionRef) {
    const key = sessionKey(sessionRef);
    const existing = this.sessionState.extensionUiBySession.get(key);
    if (existing) {
      return existing;
    }

    const created = createEmptyExtensionUiState();
    this.sessionState.extensionUiBySession.set(key, created);
    return created;
  }

  private applyHostUiRequest(event: Extract<SessionDriverEvent, { type: "hostUiRequest" }>): void {
    const key = sessionKey(event.sessionRef);
    if (event.request.kind === "reset") {
      this.sessionState.extensionUiBySession.delete(key);
      return;
    }

    const uiState = this.getOrCreateExtensionUiState(event.sessionRef);
    applyHostUiRequestToExtensionUiState(uiState, event.request);

    switch (event.request.kind) {
      case "editorText":
        this.sessionState.composerDraftsBySession.set(key, event.request.text);
        if (
          this.state.selectedWorkspaceId === event.sessionRef.workspaceId &&
          this.state.selectedSessionId === event.sessionRef.sessionId
        ) {
          this.state = {
            ...this.state,
            composerDraft: event.request.text,
            composerDraftSyncSource: "extension-editor-text",
            composerDraftSyncNonce: this.state.composerDraftSyncNonce + 1,
          };
        }
        break;
      default:
        if (isExtensionUiDialogRequest(event.request)) {
          const dialog = event.request;
          uiState.pendingDialogs = [
            ...uiState.pendingDialogs.filter((entry) => entry.requestId !== dialog.requestId),
            dialog,
          ];
        }
        break;
    }
  }

  private async handleSessionEvent(event: SessionDriverEvent, subscriptionKey = sessionKey(event.sessionRef)): Promise<void> {
    const key = sessionKey(event.sessionRef);
    if (subscriptionKey !== key) {
      this.migrateSessionSubscriptionKey(subscriptionKey, key);
    }
    const knownSession = this.sessionFromState(event.sessionRef);
    if (event.type === "sessionOpened" || event.type === "sessionUpdated" || event.type === "runCompleted") {
      // pi may not know the thread's name; it is still the thread's name.
      event = { ...event, snapshot: preserveExistingTitleOnGenericOpen(event.snapshot, knownSession?.title) };
    }
    const shouldFollowSessionMutation = subscriptionKey !== key && this.currentSelectedSessionKey() === subscriptionKey;
    let refreshedFollowedSession = false;
    if (
      !knownSession &&
      (event.type === "sessionOpened" ||
        event.type === "sessionUpdated" ||
        event.type === "runCompleted" ||
        event.type === "hostUiRequest")
    ) {
      if (this.refreshStateDepth === 0) {
        await this.refreshState(shouldFollowSessionMutation ? { selectedSessionId: event.sessionRef.sessionId } : {});
        refreshedFollowedSession = shouldFollowSessionMutation;
      }
    }

    // Refreshing commands waits on the Pi child. It runs after this event's state is applied
    // and published, so an older idle snapshot can never overwrite a newer running one that
    // arrived meanwhile (e.g. the manual-compaction drain starting right after compaction_end).
    let refreshCommandsAfterApply = false;
    // What didn't reach pi goes back into the thread's box, before anything else is made of the event.
    let messagesReturned: Promise<void> | undefined;
    const returnToBox = (messages: Parameters<typeof composer.returnMessagesToBox>[2]) =>
      composer.returnMessagesToBox(this, event.sessionRef, messages).catch((error: unknown) => this.noteError(error, event.sessionRef));
    const returnCompaction = (isRefused: boolean) => {
      const text = this.sessionState.typedCompactions.get(key);
      this.sessionState.typedCompactions.delete(key);
      return text && isRefused ? returnToBox([{ text }]) : undefined;
    };
    switch (event.type) {
      case "assistantDelta":
        appendAssistantDelta(this.sessionState.transcriptCache, this.sessionState.activeAssistantMessageBySession, event.sessionRef, event.text);
        break;
      case "sessionOpened":
      case "runCompleted":
        this.updateSessionConfig(event.sessionRef, event.snapshot.config);
        this.updateQueuedComposerMessages(event.sessionRef, event.snapshot.queuedMessages);
        refreshCommandsAfterApply = true;
        break;
      case "sessionUpdated":
        this.updateSessionConfig(event.sessionRef, event.snapshot.config);
        this.updateQueuedComposerMessages(event.sessionRef, event.snapshot.queuedMessages);
        if (event.snapshot.status !== "running") {
          refreshCommandsAfterApply = true;
        }
        break;
      case "messagesReturned":
        messagesReturned = returnToBox(event.messages);
        break;
      case "compactionEnded":
        if (event.reason === "manual") {
          messagesReturned = returnCompaction(event.outcome === "failed");
        }
        break;
      case "runFailed":
        // A compaction that fails before it has begun ends as a failed run.
        messagesReturned = event.refusedMessage
          ? returnToBox([event.refusedMessage])
          : returnCompaction(!this.sessionState.compactingSinceBySession.has(key));
        refreshCommandsAfterApply = true;
        break;
      case "runCancelled":
        refreshCommandsAfterApply = true;
        break;
      case "extensionCompatibilityIssue":
        this.reportExtensionCompatibilityIssue(event.sessionRef, event.issue, event.timestamp);
        break;
      case "sessionClosed":
        this.sessionState.typedCompactions.delete(key);
        this.sessionState.extensionUiBySession.delete(key);
        this.sessionState.sessionCommandsBySession.delete(key);
        this.sessionState.sessionUsageBySession.delete(key);
        this.sessionState.queuedComposerMessagesBySession.delete(key);
        this.sessionState.queuedComposerEditsBySession.delete(key);
        this.clearPendingAutoTitle(event.sessionRef);
        this.pendingRuntimeCommandsBySession.delete(key);
        this.reportedCompatibilityIssuesBySession.delete(key);
        break;
      case "toolStarted":
      case "toolUpdated":
      case "toolFinished":
        break;
      case "hostUiRequest":
        this.applyHostUiRequest(event);
        break;
      case "hostUiRequestClosed":
        this.removePendingDialog(event.sessionRef, event.requestId);
        break;
      default:
        break;
    }

    if (event.type === "sessionClosed") {
      this.sessionState.sessionSubscriptions.get(key)?.();
      this.sessionState.sessionSubscriptions.delete(key);
    }

    if (event.type === "runFailed") {
      this.noteError(event.error.message, event.sessionRef);
      this.rememberFailedRun(event);
    } else if (event.type === "runCompleted" || event.type === "runCancelled") {
      this.sessionState.sessionErrorsBySession.delete(key);
      this.sessionState.failedRunBySession.delete(key);
    }

    applyTimelineEvent(this.sessionState.transcriptCache, event, {
      runMetricsBySession: this.sessionState.runMetricsBySession,
      runningSinceBySession: this.sessionState.runningSinceBySession,
      activeAssistantMessageBySession: this.sessionState.activeAssistantMessageBySession,
      activeWorkingActivityBySession: this.sessionState.activeWorkingActivityBySession,
      compactingSinceBySession: this.sessionState.compactingSinceBySession,
      activeCompactionActivityBySession: this.sessionState.activeCompactionActivityBySession,
    });
    this.state = applySessionEventState(
      this.state,
      event,
      this.sessionState.transcriptCache,
      this.sessionState.runningSinceBySession,
      this.sessionState.lastViewedAtBySession,
      this.sessionState.compactingSinceBySession,
    );
    this.markSessionViewedIfActivelyViewed(event.sessionRef);
    this.state = this.syncDerivedSessionState(this.state, event.sessionRef);
    if (shouldFollowSessionMutation && event.type !== "sessionClosed") {
      this.applyFastSessionSelection(event.sessionRef);
      if (!refreshedFollowedSession) {
        this.startSelectedSessionHydration(event.sessionRef);
      }
    }
    const isQuestion = event.type === "hostUiRequest" || event.type === "hostUiRequestClosed";
    if (!isQuestion) {
      this.persistTranscriptCacheForSession(event.sessionRef);
    }
    if (event.type === "runCompleted" || event.type === "runFailed" || event.type === "runCancelled" || event.type === "sessionClosed") {
      this.savePreview(event.sessionRef);
    }
    await messagesReturned;
    if (event.type === "runCompleted" || event.type === "runFailed" || event.type === "runCancelled" || event.type === "sessionClosed") {
      await this.persistUiState();
    } else if (!isQuestion) {
      this.schedulePersistUiState();
    }
    if (event.type === "assistantDelta") {
      this.scheduleStreamingPublish(event.sessionRef);
      await this.emitSessionEvent(event, this.state);
      return;
    }
    this.flushStreamingPublish();
    const snapshot = this.emit();
    this.publishSelectedTranscriptFor(event.sessionRef);
    await this.emitSessionEvent(event, snapshot);
    if (event.type === "assistantMessageCompleted" || event.type === "compactionEnded") {
      void this.refreshSessionUsage(event.sessionRef);
    }
    if (refreshCommandsAfterApply) {
      await this.refreshSessionCommands(event.sessionRef);
      this.state = this.syncDerivedSessionState(this.state, event.sessionRef);
      this.emit();
    }
    this.closeRestingArchivedThreads(event.sessionRef);
  }

  workspaceRefFromState(workspaceId: string): WorkspaceRef | undefined {
    const ws = this.state.workspaces.find((entry) => entry.id === workspaceId);
    if (!ws) {
      return undefined;
    }

    return {
      workspaceId: ws.id,
      path: ws.path,
      displayName: ws.name,
    };
  }

  private resolveModelSettingsWorkspaceId(workspaceId: string): string {
    if (this.state.modelSettingsScopeMode !== "per-repo") {
      return workspaceId;
    }
    return resolveRepoWorkspaceId(this.state.workspaces, workspaceId) ?? workspaceId;
  }

  private async loadLiveGlobalModelSettings(
    workspaces: readonly { workspaceId: string; path: string; displayName: string }[],
    preferredWorkspaceId?: string,
  ): Promise<ModelSettingsSnapshot> {
    const fallbackWorkspace =
      (preferredWorkspaceId ? workspaces.find((entry) => entry.workspaceId === preferredWorkspaceId) : undefined) ?? workspaces[0];
    if (!fallbackWorkspace) {
      return this.state.globalModelSettings;
    }
    return this.driver.runtimeSupervisor.getGlobalModelSettings({
      workspaceId: fallbackWorkspace.workspaceId,
      path: fallbackWorkspace.path,
      displayName: fallbackWorkspace.displayName,
    });
  }

  async buildCreateSessionOptions(workspaceId: string): Promise<CreateSessionOptions | undefined> {
    if (this.state.modelSettingsScopeMode !== "per-repo") {
      return undefined;
    }
    const effectiveSettings = await this.loadEffectiveModelSettingsForWorkspace(workspaceId);
    if (!effectiveSettings) {
      return undefined;
    }
    return {
      ...(effectiveSettings.defaultProvider && effectiveSettings.defaultModelId
        ? { initialModel: { provider: effectiveSettings.defaultProvider, modelId: effectiveSettings.defaultModelId } }
        : {}),
      ...(effectiveSettings.defaultThinkingLevel ? { initialThinkingLevel: effectiveSettings.defaultThinkingLevel } : {}),
    };
  }

  private serializeRuntimeState(): Record<string, RuntimeSnapshot> {
    return Object.fromEntries(
      [...this.runtimeByWorkspace].map(([workspaceId, snapshot]) => [workspaceId, this.withDiscoveredResources(workspaceId, snapshot)]),
    );
  }

  /**
   * pi's RPC runtime reports no lists of skills and extensions, so both pages would always be empty.
   * Take them from the commands pi returned for this workspace's threads.
   */
  private withDiscoveredResources(workspaceId: string, snapshot: RuntimeSnapshot): RuntimeSnapshot {
    const skills = new Map<string, RuntimeSkillRecord>();
    const extensions = new Map<string, RuntimeExtensionRecord>();
    for (const [key, commands] of this.sessionState.sessionCommandsBySession) {
      if (!key.startsWith(`${workspaceId}:`)) continue;
      for (const command of commands) {
        if (command.source === "extension") {
          const { path } = command.sourceInfo;
          const known = extensions.get(path);
          extensions.set(path, {
            path,
            displayName: extensionName(command.sourceInfo),
            enabled: true,
            sourceInfo: command.sourceInfo,
            commands: [...new Set([...(known?.commands ?? []), command.name])],
            tools: [],
            flags: [],
            shortcuts: [],
            diagnostics: [],
          });
        }
        if (command.source !== "skill" || skills.has(command.name)) continue;
        skills.set(command.name, {
          name: command.name.replace(/^skill:/, ""),
          description: command.description ?? "",
          filePath: command.sourceInfo.path,
          baseDir: command.sourceInfo.baseDir ?? dirname(command.sourceInfo.path),
          source: command.sourceInfo.source,
          enabled: true,
          disableModelInvocation: false,
          slashCommand: `/${command.name}`,
        });
      }
    }
    // Without any, what pi itself reports; `snapshot` may be the one on screen, which holds what was found before.
    const own = this.runtimeByWorkspace.get(workspaceId) ?? snapshot;
    return {
      ...snapshot,
      skills: skills.size > 0 ? [...skills.values()] : own.skills,
      extensions: extensions.size > 0 ? [...extensions.values()] : own.extensions,
    };
  }

  private async serializeRuntimeStateForCurrentWorkspaces(
    scope: ModelSettingsScopeMode = this.state.modelSettingsScopeMode,
  ): Promise<Record<string, RuntimeSnapshot>> {
    if (scope !== "per-repo") {
      return this.serializeRuntimeState();
    }

    const workspaceRefs = this.state.workspaces.map((workspace) => ({
      workspaceId: workspace.id,
      path: workspace.path,
      displayName: workspace.name,
    }));
    const scopedModelSettingsByWorkspace = await this.loadScopedModelSettingsByWorkspace(
      this.state.workspaces,
      workspaceRefs,
      this.state.globalModelSettings,
    );
    return this.serializeEffectiveRuntimeState(this.state.workspaces, scopedModelSettingsByWorkspace);
  }

  private async loadScopedModelSettingsByWorkspace(
    workspaces: DesktopAppState["workspaces"],
    workspaceRefs: readonly { workspaceId: string; path: string; displayName: string }[],
    globalModelSettings: ModelSettingsSnapshot,
  ): Promise<Record<string, ModelSettingsSnapshot>> {
    const uniqueOwnerIds = [...new Set(workspaces.map((workspace) => resolveRepoWorkspaceId(workspaces, workspace.id) ?? workspace.id))];
    const refsByWorkspaceId = new Map(workspaceRefs.map((workspace) => [workspace.workspaceId, workspace] as const));
    const ownerSettings = await Promise.all(
      uniqueOwnerIds.map(async (workspaceId) => {
        const workspace = refsByWorkspaceId.get(workspaceId);
        if (!workspace) {
          return undefined;
        }
        return [
          workspaceId,
          mergeModelSettingsSnapshot(globalModelSettings, await readProjectModelSettingsFile(workspace.path).catch(() => ({}))),
        ] as const;
      }),
    );

    return Object.fromEntries(ownerSettings.filter((entry): entry is readonly [string, ModelSettingsSnapshot] => Boolean(entry)));
  }

  private serializeEffectiveRuntimeState(
    workspaces: DesktopAppState["workspaces"],
    scopedModelSettingsByWorkspace?: Record<string, ModelSettingsSnapshot>,
  ): Record<string, RuntimeSnapshot> {
    const runtimeByWorkspace = this.serializeRuntimeState();
    if (!scopedModelSettingsByWorkspace) {
      return runtimeByWorkspace;
    }

    for (const workspace of workspaces) {
      const ownerWorkspaceId = resolveRepoWorkspaceId(workspaces, workspace.id);
      const workspaceRuntime = runtimeByWorkspace[workspace.id];
      const modelSettings = ownerWorkspaceId ? scopedModelSettingsByWorkspace[ownerWorkspaceId] : undefined;
      if (!workspaceRuntime || !modelSettings) {
        continue;
      }
      runtimeByWorkspace[workspace.id] = applyModelSettingsSnapshot(workspaceRuntime, modelSettings);
    }

    return runtimeByWorkspace;
  }

  private serializeSessionExtensionUiState() {
    return Object.fromEntries(
      [...this.sessionState.extensionUiBySession.entries()].map(([key, value]) => [key, serializeExtensionUiState(value)] as const),
    );
  }

  private syncDerivedSessionState(state: DesktopAppState, sessionRef: SessionRef): DesktopAppState {
    const key = sessionKey(sessionRef);
    const serializedExtensionUi = this.sessionState.extensionUiBySession.get(key);

    const runtime = state.runtimeByWorkspace[sessionRef.workspaceId];

    return {
      ...state,
      sessionCommandsBySession: updateRecordValue(
        state.sessionCommandsBySession,
        key,
        this.sessionState.sessionCommandsBySession.get(key),
      ),
      sessionUsageBySession: updateRecordValue(
        state.sessionUsageBySession,
        key,
        this.sessionState.sessionUsageBySession.get(key),
      ),
      failedRunBySession: this.failedRunsShown(),
      ...(runtime
        ? {
            runtimeByWorkspace: {
              ...state.runtimeByWorkspace,
              [sessionRef.workspaceId]: this.withDiscoveredResources(sessionRef.workspaceId, runtime),
            },
          }
        : {}),
      sessionExtensionUiBySession: updateRecordValue(
        state.sessionExtensionUiBySession,
        key,
        serializedExtensionUi ? serializeExtensionUiState(serializedExtensionUi) : undefined,
      ),
      extensionCommandCompatibilityByWorkspace: serializeCompatibilityByWorkspace(this.extensionCommandCompatibilityByWorkspace),
      lastViewedAtBySession: updateRecordValue(
        state.lastViewedAtBySession,
        key,
        this.sessionState.lastViewedAtBySession.get(key),
      ),
      queuedComposerMessages: this.resolveQueuedComposerMessages(state.selectedWorkspaceId, state.selectedSessionId),
      editingQueuedMessageId: this.resolveEditingQueuedMessageId(state.selectedWorkspaceId, state.selectedSessionId),
      ...this.shownError(state.selectedWorkspaceId, state.selectedSessionId, state.activeView),
    };
  }

  selectedSessionRef(): SessionRef | undefined {
    if (!this.state.selectedWorkspaceId || !this.state.selectedSessionId) {
      return undefined;
    }

    return toSessionRef({
      workspaceId: this.state.selectedWorkspaceId,
      sessionId: this.state.selectedSessionId,
    });
  }

  sessionFromState(sessionRef: SessionRef) {
    return this.state.workspaces
      .find((w) => w.id === sessionRef.workspaceId)
      ?.sessions.find((s) => s.id === sessionRef.sessionId);
  }

  private async loadEffectiveModelSettingsForWorkspace(workspaceId: string): Promise<ModelSettingsSnapshot | undefined> {
    const ownerWorkspaceId = this.resolveModelSettingsWorkspaceId(workspaceId);
    const ownerWorkspace = this.workspaceRefFromState(ownerWorkspaceId);
    if (!ownerWorkspace) {
      return undefined;
    }
    const globalModelSettings =
      this.state.modelSettingsScopeMode === "per-repo" && hasStoredModelSettings(this.state.globalModelSettings)
        ? this.state.globalModelSettings
        : await this.loadLiveGlobalModelSettings(
            this.state.workspaces.map((workspace) => ({
              workspaceId: workspace.id,
              path: workspace.path,
              displayName: workspace.name,
            })),
            ownerWorkspaceId,
          );
    return mergeModelSettingsSnapshot(globalModelSettings, await readProjectModelSettingsFile(ownerWorkspace.path).catch(() => ({})));
  }

  private async restoreGlobalModelSettings(
    settings: ModelSettingsSnapshot,
    workspaces?: readonly { workspaceId: string; path: string; displayName: string }[],
    preferredWorkspaceId?: string,
  ): Promise<void> {
    if (!hasStoredModelSettings(settings)) {
      return;
    }
    const workspaceRefs =
      workspaces ??
      this.state.workspaces.map((workspace) => ({
        workspaceId: workspace.id,
        path: workspace.path,
        displayName: workspace.name,
      }));
    const fallbackWorkspace =
      (preferredWorkspaceId ? workspaceRefs.find((entry) => entry.workspaceId === preferredWorkspaceId) : undefined) ??
      workspaceRefs[0];
    if (!fallbackWorkspace) {
      return;
    }
    const workspaceRef = {
      workspaceId: fallbackWorkspace.workspaceId,
      path: fallbackWorkspace.path,
      displayName: fallbackWorkspace.displayName,
    };
    await this.driver.runtimeSupervisor.setScopedModelPatterns(workspaceRef, settings.enabledModelPatterns);
    if (settings.defaultThinkingLevel) {
      await this.driver.runtimeSupervisor.setDefaultThinkingLevel(workspaceRef, settings.defaultThinkingLevel);
    }
    if (settings.defaultProvider && settings.defaultModelId) {
      await this.driver.runtimeSupervisor.setDefaultModel(workspaceRef, {
        provider: settings.defaultProvider,
        modelId: settings.defaultModelId,
      });
    }
    if (this.runtimeByWorkspace.has(workspaceRef.workspaceId)) {
      this.runtimeByWorkspace.set(workspaceRef.workspaceId, await this.driver.runtimeSupervisor.refreshRuntime(workspaceRef));
    }
  }

  private async readUiState(): Promise<LegacyPersistedUiState> {
    try {
      return await readPersistedUiState(this.uiStateFilePath);
    } catch (error) {
      this.uiStateUnread = error;
      return {};
    }
  }

  async persistUiState(change?: Partial<PersistedUiState>): Promise<void> {
    if (this.startFailed || this.uiStateUnread) {
      return;
    }
    if (this.persistUiStateTimer) {
      clearTimeout(this.persistUiStateTimer);
      this.persistUiStateTimer = undefined;
    }
    const payload: PersistedUiState = {
      selectedWorkspaceId: this.state.selectedWorkspaceId || undefined,
      selectedSessionId: this.state.selectedSessionId || undefined,
      activeView: this.state.activeView,
      composerDraft: this.state.composerDraft || undefined,
      composerDraftsBySession: mapToRecord(this.sessionState.composerDraftsBySession),
      extensionCommandCompatibilityByWorkspace: serializeCompatibilityByWorkspace(this.extensionCommandCompatibilityByWorkspace),
      notificationPreferences: this.state.notificationPreferences,
      integratedTerminalShell: this.state.integratedTerminalShell || undefined,
      lastViewedAtBySession: mapToRecord(this.sessionState.lastViewedAtBySession),
      workspaceOrder: this.state.workspaceOrder.length > 0 ? this.state.workspaceOrder : undefined,
      modelSettingsScopeMode: this.state.modelSettingsScopeMode,
      appGlobalModelSettings: hasStoredModelSettings(this.state.globalModelSettings) ? this.state.globalModelSettings : undefined,
      modelPresets: this.state.modelPresets.length > 0 ? this.state.modelPresets : undefined,
      sidebarCollapsed: this.state.sidebarCollapsed || undefined,
      enableTransparency: this.state.enableTransparency,
      ...change,
    };

    await writePersistedUiState(this.uiStateFilePath, payload);
  }

  async persistComposerAttachments(
    key: string,
    attachments: readonly ComposerAttachment[],
  ): Promise<void> {
    await this.attachmentStore.write(key, cloneComposerAttachments(attachments));
    await this.persistUiState();
  }

  scheduleStreamingPublish(_sessionRef: SessionRef): void {
    if (this.streamingPublishTimer) {
      return;
    }
    this.streamingPublishTimer = setTimeout(() => {
      this.streamingPublishTimer = undefined;
      this.emit();
      this.publishSelectedTranscript();
    }, 32);
  }

  flushStreamingPublish(): void {
    if (!this.streamingPublishTimer) {
      return;
    }
    clearTimeout(this.streamingPublishTimer);
    this.streamingPublishTimer = undefined;
  }

  persistTranscriptCacheForSession(sessionRef: SessionRef): void {
    const key = sessionKey(sessionRef);
    // Not loaded yet: what is here is only the end of it, and would replace the whole.
    if (!this.sessionState.loadedTranscriptKeys.has(key)) {
      return;
    }
    const existing = this.transcriptPersistTimers.get(key);
    if (existing) {
      clearTimeout(existing);
    }

    const timer = setTimeout(() => {
      this.transcriptPersistTimers.delete(key);
      const transcript = (this.sessionState.transcriptCache.get(key) ?? []).map(cloneTranscriptMessage);
      this.writePersistedTranscript(key, transcript).catch(noteFailedSave);
    }, 250);

    this.transcriptPersistTimers.set(key, timer);
  }

  private async readPersistedTranscript(
    key: string,
  ): Promise<
    | {
        readonly format: "versioned" | "stale" | "legacy" | "damaged";
        readonly transcript: TranscriptMessage[];
      }
    | null
  > {
    const persisted = await this.transcriptStore.read(key).catch((error: unknown) => {
      // A part of it is missing: of as little use as a format nobody knows.
      if (error instanceof SyntaxError) return {} as PersistedTranscriptStoreValue;
      throw new Error(`This thread's saved messages can't be read, so its file stays as it is. Click the thread to try again. (${error instanceof Error ? error.message : String(error)})`);
    });
    if (!persisted) {
      return null;
    }

    if (isPersistedTranscriptRecord(persisted)) {
      return {
        format: persisted.version >= PERSISTED_TRANSCRIPT_VERSION ? "versioned" : "stale",
        transcript: persisted.transcript.map((item) => cloneTranscriptMessage(item as TranscriptMessage)),
      };
    }

    if (Array.isArray(persisted)) {
      return {
        format: "legacy",
        transcript: persisted.map((item) => cloneTranscriptMessage(item as TranscriptMessage)),
      };
    }

    return { format: "damaged", transcript: [] };
  }

  private async resolveLoadedTranscript(
    sessionRef: SessionRef,
    persisted: {
      readonly format: "versioned" | "stale" | "legacy" | "damaged";
      readonly transcript: TranscriptMessage[];
    },
  ): Promise<TranscriptMessage[]> {
    if (persisted.format === "damaged") {
      return [...(await this.driver.getTranscript(sessionRef))];
    }
    // A cache written before tool reconstruction existed is missing rows the stored
    // session still has, so rebuild it rather than trusting it.
    if (persisted.format === "stale") {
      const rebuilt = [...(await this.driver.getTranscript(sessionRef))];
      // Merge rather than replace: reconstruction cannot recreate live-only activity
      // and summary rows, and a trimmed session file can hold fewer messages than the
      // cache. Nothing the cache holds is thrown away.
      return mergeReconstructedTranscript(persisted.transcript, rebuilt);
    }
    if (persisted.format !== "legacy" || !this.isPossiblyTrimmedLegacyTranscript(persisted.transcript)) {
      return persisted.transcript;
    }

    const driverTranscript = [...(await this.driver.getTranscript(sessionRef))];
    // The legacy comparison only counts message rows; tool rows are new information
    // and never make a driver transcript look shorter than the cached one.
    const driverMessages = driverTranscript.filter(isTranscriptMessageRow);
    return shouldReplaceLegacyTranscript(persisted.transcript, driverMessages) ? driverTranscript : persisted.transcript;
  }

  private isPossiblyTrimmedLegacyTranscript(transcript: readonly TranscriptMessage[]): boolean {
    return transcript.length === LEGACY_TRANSCRIPT_HISTORY_LIMIT;
  }

  private async writePersistedTranscript(key: string, transcript: readonly TranscriptMessage[]): Promise<void> {
    await this.transcriptStore.write(key, {
      version: PERSISTED_TRANSCRIPT_VERSION,
      // A pending "Working…" row must never outlive its run: on restart the run-state
      // map is empty, so nothing would ever clear it and it would pulse forever.
      transcript: transcript.filter((item) => !(item.kind === "activity" && item.pending)).map(cloneTranscriptMessage),
    });
  }

  schedulePersistUiState(): void {
    if (this.persistUiStateTimer) {
      clearTimeout(this.persistUiStateTimer);
    }

    this.persistUiStateTimer = setTimeout(() => {
      this.persistUiStateTimer = undefined;
      this.persistUiState().catch(noteFailedSave);
    }, 250);
  }

  private currentSelectedSessionKey(): string {
    return this.state.selectedWorkspaceId && this.state.selectedSessionId
      ? sessionKey({
          workspaceId: this.state.selectedWorkspaceId,
          sessionId: this.state.selectedSessionId,
        })
      : "";
  }

  private isSelectedSession(sessionRef: SessionRef): boolean {
    const selected = this.selectedSessionRef();
    return Boolean(
      selected &&
      selected.workspaceId === sessionRef.workspaceId &&
      selected.sessionId === sessionRef.sessionId,
    );
  }

  private buildSelectedTranscriptRecord(sessionRef: SessionRef): SelectedTranscriptRecord {
    return {
      workspaceId: sessionRef.workspaceId,
      sessionId: sessionRef.sessionId,
      transcript: (this.sessionState.transcriptCache.get(sessionKey(sessionRef)) ?? []).map(cloneTranscriptMessage),
      activeAssistantMessageId: this.sessionState.activeAssistantMessageBySession.get(sessionKey(sessionRef)),
    };
  }

  emit(): DesktopAppState {
    const snapshot = structuredClone(this.state);
    for (const listener of this.listeners) {
      listener(snapshot);
    }
    return snapshot;
  }

  publishSelectedTranscript(): void {
    const sessionRef = this.selectedSessionRef();
    const payload = sessionRef ? this.buildSelectedTranscriptRecord(sessionRef) : null;
    for (const listener of this.selectedTranscriptListeners) {
      listener(payload);
    }
  }

  publishSelectedTranscriptFor(sessionRef: SessionRef): void {
    if (!this.isSelectedSession(sessionRef)) {
      return;
    }
    this.publishSelectedTranscript();
  }

  handleWindowActivation(): void {
    if (!this.markSelectedSessionViewedIfVisible()) {
      return;
    }

    this.schedulePersistUiState();
    this.emit();
  }

  private async emitSessionEvent(event: SessionDriverEvent, snapshot: DesktopAppState): Promise<void> {
    for (const listener of this.sessionEventListeners) {
      await listener(event, snapshot);
    }
  }

  async withError(error: unknown, sessionRef?: SessionRef, about?: SessionError["about"]): Promise<DesktopAppState> {
    this.noteError(error, sessionRef, about);
    this.state = {
      ...this.state,
      failedRunBySession: this.failedRunsShown(),
      ...this.shownError(this.state.selectedWorkspaceId, this.state.selectedSessionId, this.state.activeView),
      revision: this.state.revision + 1,
    };
    await this.persistUiState();
    return this.emit();
  }

  /** For the red line of its thread, or for the general one. It shows with the next change of the state. */
  private noteError(error: unknown, sessionRef?: SessionRef, about?: SessionError["about"]): void {
    if (process.env.ALPI_BOOT_LOG === "1") {
      console.error("[alpi-boot] withError", error instanceof Error ? error.stack ?? error.message : String(error));
    }
    const described: SessionError = { ...describeError(error instanceof Error ? error.message : String(error)), about };
    if (!sessionRef) {
      this.generalError = described;
      return;
    }
    this.sessionState.sessionErrorsBySession.set(sessionKey(sessionRef), described);
    // The news of the thread he is looking at comes before an older general line.
    if (this.isSelectedSession(sessionRef)) {
      this.generalError = undefined;
    }
  }

  /** The red line for this thread and page, headline and explanation together. A thread's own line shows only on its thread. */
  private shownError(workspaceId: string, sessionId: string, activeView: AppView): Pick<DesktopAppState, "lastError" | "lastErrorDetail"> {
    const ofThread = activeView === "threads" && workspaceId && sessionId
      ? this.sessionState.sessionErrorsBySession.get(sessionKey({ workspaceId, sessionId }))
      : undefined;
    const error = this.generalError ?? ofThread;
    return { lastError: error?.headline, lastErrorDetail: error?.detail };
  }

  /** A setting that was saved settles the one that was not. */
  private withoutGeneralError(): Pick<DesktopAppState, "lastError" | "lastErrorDetail"> {
    this.generalError = undefined;
    return this.shownError(this.state.selectedWorkspaceId, this.state.selectedSessionId, this.state.activeView);
  }

  clearSessionError(sessionRef: SessionRef, about?: SessionError["about"]): void {
    const errors = this.sessionState.sessionErrorsBySession;
    const key = sessionKey(sessionRef);
    if (about && errors.get(key)?.about !== about) {
      return;
    }
    errors.delete(key);
    if (this.isSelectedSession(sessionRef)) {
      this.state = {
        ...this.state,
        ...(about ? this.shownError(sessionRef.workspaceId, sessionRef.sessionId, this.state.activeView) : this.withoutGeneralError()),
      };
    }
  }

  async withErrorHandling(fn: () => Promise<DesktopAppState>, sessionRef?: SessionRef): Promise<DesktopAppState> {
    try {
      return await fn();
    } catch (error) {
      return this.withError(error, sessionRef);
    }
  }

  private applyFastSessionSelection(sessionRef: SessionRef): DesktopAppState {
    this.restoredSelectedSessionKeysAwaitingSelection.delete(sessionKey(sessionRef));
    this.generalError = undefined;
    this.state = {
      ...this.state,
      activeView: "threads",
      ...this.threadOnScreen(sessionRef),
      revision: this.state.revision + 1,
    };
    this.markSessionViewed(sessionRef);
    this.schedulePersistUiState();
    const snapshot = this.emit();
    if (this.sessionState.loadedTranscriptKeys.has(sessionKey(sessionRef))) {
      this.publishSelectedTranscript();
    }
    return snapshot;
  }

  /** Everything the state shows of one thread, so that it all changes together. */
  private threadOnScreen({ workspaceId, sessionId }: SessionRef): Partial<DesktopAppState> {
    return {
      selectedWorkspaceId: workspaceId,
      selectedSessionId: sessionId,
      composerDraft: this.resolveComposerDraft(workspaceId, sessionId),
      composerDraftSyncSource: "selection",
      composerDraftSyncNonce: this.state.composerDraftSyncNonce + 1,
      composerAttachments: this.resolveComposerAttachments(workspaceId, sessionId),
      queuedComposerMessages: this.resolveQueuedComposerMessages(workspaceId, sessionId),
      editingQueuedMessageId: this.resolveEditingQueuedMessageId(workspaceId, sessionId),
      ...this.shownError(workspaceId, sessionId, "threads"),
    };
  }

  private async hydrateSelectedSessionAfterSelection(
    sessionRef: SessionRef,
    selectionEpoch: number,
    options: { readonly markViewed?: boolean } = {},
  ): Promise<void> {
    const runtimeMissing = !this.runtimeByWorkspace.has(sessionRef.workspaceId);
    await Promise.all([
      this.ensureSessionReady(sessionRef),
      runtimeMissing
        ? this.ensureRuntimeLoaded(sessionRef.workspaceId).catch((error: unknown) => this.noteError(error))
        : Promise.resolve(),
    ]);
    this.clearSessionError(sessionRef, "opening");
    this.closeRestingArchivedThreads();

    if (!this.isCurrentSelectionEpoch(sessionRef, selectionEpoch)) {
      return;
    }

    const runtimeByWorkspace = runtimeMissing ? await this.serializeRuntimeStateForCurrentWorkspaces() : undefined;
    if (!this.isCurrentSelectionEpoch(sessionRef, selectionEpoch)) {
      return;
    }

    this.state = this.syncOpenedSessionState(
      runtimeByWorkspace ? { ...this.state, runtimeByWorkspace } : this.state,
      sessionRef,
    );
    if (options.markViewed ?? true) {
      this.markSessionViewed(sessionRef);
    }
    this.schedulePersistUiState();
    this.emit();
    this.publishSelectedTranscriptFor(sessionRef);
  }

  private startSelectedSessionHydration(
    sessionRef: SessionRef | undefined,
    options: { readonly markViewed?: boolean } = {},
  ): void {
    if (!sessionRef) {
      return;
    }

    const selectionEpoch = ++this.selectionEpoch;
    void this.hydrateSelectedSessionAfterSelection(sessionRef, selectionEpoch, options).catch((error: unknown) => {
      void this.withError(error, sessionRef, "opening");
    });
  }

  private isCurrentSelectionEpoch(sessionRef: SessionRef, selectionEpoch: number): boolean {
    return (
      selectionEpoch === this.selectionEpoch &&
      this.state.selectedWorkspaceId === sessionRef.workspaceId &&
      this.state.selectedSessionId === sessionRef.sessionId
    );
  }

  private markSelectedSessionViewedIfVisible(): boolean {
    if (this.state.activeView !== "threads" || !this.state.selectedWorkspaceId || !this.state.selectedSessionId) {
      return false;
    }

    const sessionRef = {
      workspaceId: this.state.selectedWorkspaceId,
      sessionId: this.state.selectedSessionId,
    } satisfies SessionRef;
    if (!isSessionActivelyViewed(this.state, sessionRef, this.getWindow())) {
      return false;
    }
    if (this.restoredSelectedSessionKeysAwaitingSelection.has(sessionKey(sessionRef))) {
      return false;
    }

    return this.markSessionViewed(sessionRef);
  }

  private markSessionViewedIfActivelyViewed(sessionRef: SessionRef): boolean {
    const active = isSessionActivelyViewed(this.state, sessionRef, this.getWindow());
    if (!active) {
      return false;
    }

    return this.markSessionViewed(sessionRef);
  }

  private markSessionViewed(sessionRef: SessionRef, fallbackViewedAt = new Date().toISOString()): boolean {
    const key = sessionKey(sessionRef);
    const viewedAt = this.resolveViewedAt(sessionRef, fallbackViewedAt);
    const current = this.sessionState.lastViewedAtBySession.get(key);
    if (current && current >= viewedAt) {
      return false;
    }

    this.sessionState.lastViewedAtBySession.set(key, viewedAt);
    this.state = {
      ...this.state,
      workspaces: this.state.workspaces.map((w) =>
        w.id === sessionRef.workspaceId
          ? {
              ...w,
              sessions: w.sessions.map((s) =>
                s.id === sessionRef.sessionId
                  ? {
                      ...s,
                      lastViewedAt: viewedAt,
                      hasUnseenUpdate: false,
                    }
                  : s,
              ),
            }
          : w,
      ),
      lastViewedAtBySession: mapToRecord(this.sessionState.lastViewedAtBySession),
    };
    return true;
  }

  private resolveViewedAt(sessionRef: SessionRef, fallbackViewedAt: string): string {
    const session = this.findSessionRecord(sessionRef);
    if (!session) {
      return fallbackViewedAt;
    }

    const activityAt = latestSessionActivityAt(
      session.updatedAt,
      this.sessionState.transcriptCache.get(sessionKey(sessionRef)) ?? [],
    );
    return activityAt > fallbackViewedAt ? activityAt : fallbackViewedAt;
  }

  private findSessionRecord(sessionRef: SessionRef) {
    return this.state.workspaces
      .find((workspace) => workspace.id === sessionRef.workspaceId)
      ?.sessions.find((session) => session.id === sessionRef.sessionId);
  }

  private resolveComposerDraft(
    selectedWorkspaceId: string,
    selectedSessionId: string,
    explicitDraft?: string,
  ): string {
    if (explicitDraft !== undefined) {
      if (selectedWorkspaceId && selectedSessionId) {
        const key = sessionKey({ workspaceId: selectedWorkspaceId, sessionId: selectedSessionId });
        if (explicitDraft) {
          this.sessionState.composerDraftsBySession.set(key, explicitDraft);
        } else {
          this.sessionState.composerDraftsBySession.delete(key);
        }
      }
      return explicitDraft;
    }

    if (!selectedWorkspaceId || !selectedSessionId) {
      return "";
    }

    return this.sessionState.composerDraftsBySession.get(sessionKey({ workspaceId: selectedWorkspaceId, sessionId: selectedSessionId })) ?? "";
  }

  private resolveComposerDraftSync(
    selectedWorkspaceId: string,
    selectedSessionId: string,
    options: RefreshStateOptions,
  ): {
    readonly source: ComposerDraftSyncSource;
    readonly nonce: number;
  } {
    if (options.composerDraftSyncSource) {
      return {
        source: options.composerDraftSyncSource,
        nonce: this.state.composerDraftSyncNonce + 1,
      };
    }

    if (
      selectedWorkspaceId !== this.state.selectedWorkspaceId ||
      selectedSessionId !== this.state.selectedSessionId
    ) {
      return {
        source: "selection",
        nonce: this.state.composerDraftSyncNonce + 1,
      };
    }

    return {
      source: this.state.composerDraftSyncSource,
      nonce: this.state.composerDraftSyncNonce,
    };
  }

  private resolveComposerAttachments(
    selectedWorkspaceId: string,
    selectedSessionId: string,
  ): readonly ComposerAttachment[] {
    if (!selectedWorkspaceId || !selectedSessionId) {
      return [];
    }

    return this.sessionState.composerAttachmentsBySession.get(
      sessionKey({ workspaceId: selectedWorkspaceId, sessionId: selectedSessionId }),
    )?.map(cloneComposerAttachment) ?? [];
  }

  private resolveQueuedComposerMessages(
    selectedWorkspaceId: string,
    selectedSessionId: string,
  ): readonly QueuedComposerMessage[] {
    if (!selectedWorkspaceId || !selectedSessionId) {
      return [];
    }

    return this.sessionState.queuedComposerMessagesBySession.get(
      sessionKey({ workspaceId: selectedWorkspaceId, sessionId: selectedSessionId }),
    )?.filter((message) => message.mode === "followUp")
      .map((message) => ({
        ...message,
        attachments: cloneComposerAttachments(message.attachments),
      })) ?? [];
  }

  private resolveEditingQueuedMessageId(
    selectedWorkspaceId: string,
    selectedSessionId: string,
  ): string | undefined {
    if (!selectedWorkspaceId || !selectedSessionId) {
      return undefined;
    }

    return this.sessionState.queuedComposerEditsBySession.get(
      sessionKey({ workspaceId: selectedWorkspaceId, sessionId: selectedSessionId }),
    )?.messageId;
  }

  /** Keeps why the last run failed, if another model could go on. A message pi refused counts only when it surely had no login. */
  private rememberFailedRun(event: Extract<SessionDriverEvent, { type: "runFailed" }>): void {
    const key = sessionKey(event.sessionRef);
    const { error, refusedMessage } = event;
    const { provider, modelId } = this.sessionState.sessionConfigBySession.get(key) ?? {};
    const reason = failureReason(error.message, CONTINUE_SETTINGS);
    if (reason && provider && modelId && (!refusedMessage || refusedForLogin(error.message, CONTINUE_SETTINGS))) {
      this.sessionState.failedRunBySession.set(key, { reason, provider, modelId, ...(refusedMessage ? { refusedMessage } : {}) });
    } else {
      this.sessionState.failedRunBySession.delete(key);
    }
  }

  /** Without the refused messages: they may hold pictures, and the window has no use for them. */
  failedRunsShown(): DesktopAppState["failedRunBySession"] {
    return Object.fromEntries(
      [...this.sessionState.failedRunBySession].map(([key, { reason, provider, modelId }]) => [key, { reason, provider, modelId }]),
    );
  }

  updateSessionConfig(sessionRef: SessionRef, config: SessionConfig | undefined): void {
    const key = sessionKey(sessionRef);
    if (config && Object.keys(config).length > 0) {
      this.sessionState.sessionConfigBySession.set(key, config);
    } else {
      this.sessionState.sessionConfigBySession.delete(key);
    }
  }

  updateQueuedComposerMessages(sessionRef: SessionRef, queuedMessages: readonly SessionQueuedMessage[] | undefined): void {
    const key = sessionKey(sessionRef);
    const next = mergeQueuedComposerMessages(this.sessionState.queuedComposerMessagesBySession.get(key), queuedMessages);
    if (next.length > 0) {
      this.sessionState.queuedComposerMessagesBySession.set(key, next);
    } else {
      this.sessionState.queuedComposerMessagesBySession.delete(key);
    }

    const editState = this.sessionState.queuedComposerEditsBySession.get(key);
    if (editState && !next.some((message) => message.id === editState.messageId)) {
      this.sessionState.queuedComposerEditsBySession.delete(key);
    }
  }

  getQueuedComposerMessages(sessionRef: SessionRef): readonly QueuedComposerMessage[] {
    return this.sessionState.queuedComposerMessagesBySession.get(sessionKey(sessionRef)) ?? [];
  }

  setQueuedComposerEditState(sessionRef: SessionRef, editState: QueuedComposerEditState | undefined): void {
    const key = sessionKey(sessionRef);
    if (editState) {
      this.sessionState.queuedComposerEditsBySession.set(key, editState);
    } else {
      this.sessionState.queuedComposerEditsBySession.delete(key);
    }
  }

  getQueuedComposerEditState(sessionRef: SessionRef): QueuedComposerEditState | undefined {
    return this.sessionState.queuedComposerEditsBySession.get(sessionKey(sessionRef));
  }

  /** The thread's messages, model and preview after it was opened. `snapshot` only at that moment: later its events are ahead of it. */
  private syncOpenedSessionState(state: DesktopAppState, sessionRef: SessionRef, snapshot?: SessionSnapshot): DesktopAppState {
    const key = sessionKey(sessionRef);
    const transcript = (this.sessionState.transcriptCache.get(key) ?? []).map(cloneTranscriptMessage);
    const preview = previewFromTranscript(transcript);
    const lastViewedAt = this.sessionState.lastViewedAtBySession.get(key);
    const nextState = {
      ...state,
      workspaces: state.workspaces.map((workspace) =>
        workspace.id === sessionRef.workspaceId
          ? {
              ...workspace,
              sessions: workspace.sessions.map((session) => {
                if (session.id !== sessionRef.sessionId) {
                  return session;
                }

                return updateSessionRecord(session, {
                  snapshot:
                    snapshot || this.sessionState.sessionConfigBySession.has(key)
                      ? {
                          ...snapshot,
                          config: this.sessionState.sessionConfigBySession.get(key) ?? snapshot?.config,
                        }
                      : undefined,
                  transcript,
                  preview,
                  runningSince: this.sessionState.runningSinceBySession.get(key),
                  compactingSince: this.sessionState.compactingSinceBySession.get(key),
                  lastViewedAt,
                });
              }),
            }
          : workspace,
      ),
      composerAttachments: this.resolveComposerAttachments(state.selectedWorkspaceId, state.selectedSessionId),
      revision: state.revision + 1,
    };

    return this.syncDerivedSessionState(nextState, sessionRef);
  }
  setPendingAutoTitle(sessionRef: SessionRef, pending: import("./session-state-map").PendingAutoTitle): void {
    this.clearPendingAutoTitle(sessionRef);
    this.sessionState.pendingAutoTitleBySession.set(sessionKey(sessionRef), pending);
  }

  getPendingAutoTitle(sessionRef: SessionRef): import("./session-state-map").PendingAutoTitle | undefined {
    return this.sessionState.pendingAutoTitleBySession.get(sessionKey(sessionRef));
  }

  clearPendingAutoTitle(sessionRef: SessionRef): void {
    const key = sessionKey(sessionRef);
    const pendingAutoTitle = this.sessionState.pendingAutoTitleBySession.get(key);
    if (!pendingAutoTitle) {
      return;
    }
    this.sessionState.pendingAutoTitleBySession.delete(key);
    pendingAutoTitle.cancel();
  }
}

/* ── Module-private free functions ───────────────────────── */

function updateRecordValue<T>(
  record: Readonly<Record<string, T>>,
  key: string,
  value: T | undefined,
): Readonly<Record<string, T>> {
  if (value === undefined) {
    if (!(key in record)) {
      return record;
    }

    const { [key]: _removed, ...rest } = record;
    return rest;
  }

  if (record[key] === value) {
    return record;
  }

  return {
    ...record,
    [key]: value,
  };
}

function applyModelSettingsSnapshot(
  runtime: RuntimeSnapshot,
  settings: ModelSettingsSnapshot,
): RuntimeSnapshot {
  return {
    ...runtime,
    settings: {
      ...runtime.settings,
      ...(settings.defaultProvider ? { defaultProvider: settings.defaultProvider } : { defaultProvider: undefined }),
      ...(settings.defaultModelId ? { defaultModelId: settings.defaultModelId } : { defaultModelId: undefined }),
      ...(settings.defaultThinkingLevel
        ? { defaultThinkingLevel: settings.defaultThinkingLevel }
        : { defaultThinkingLevel: undefined }),
      enabledModelPatterns: [...settings.enabledModelPatterns],
    },
  };
}

/** Empty only if there is no such file. One that can't be read throws, so that no edit replaces what it holds. */
async function readProjectModelSettingsFile(workspacePath: string): Promise<Record<string, unknown>> {
  const file = join(workspacePath, ".pi", "settings.json");
  try {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("no settings in it");
    return parsed as Record<string, unknown>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error(`Not saved. ${file} can't be read: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function updateProjectModelSettingsFile(
  workspacePath: string,
  updater: (settings: Record<string, unknown>) => Record<string, unknown>,
): Promise<void> {
  const file = join(workspacePath, ".pi", "settings.json");
  await editSettingsFile(file, async () => updater(await readProjectModelSettingsFile(workspacePath)));
}

function mergeModelSettingsSnapshot(
  globalSettings: ModelSettingsSnapshot,
  projectSettings: Record<string, unknown>,
): ModelSettingsSnapshot {
  const defaultProvider =
    typeof projectSettings.defaultProvider === "string"
      ? projectSettings.defaultProvider
      : globalSettings.defaultProvider;
  const defaultModelId =
    typeof projectSettings.defaultModel === "string"
      ? projectSettings.defaultModel
      : globalSettings.defaultModelId;
  const defaultThinkingLevel =
    typeof projectSettings.defaultThinkingLevel === "string"
      ? (projectSettings.defaultThinkingLevel as RuntimeSettingsSnapshot["defaultThinkingLevel"])
      : globalSettings.defaultThinkingLevel;

  return {
    enabledModelPatterns: Array.isArray(projectSettings.enabledModels)
      ? projectSettings.enabledModels.filter((value): value is string => typeof value === "string")
      : [...globalSettings.enabledModelPatterns],
    ...(defaultProvider ? { defaultProvider } : {}),
    ...(defaultModelId ? { defaultModelId } : {}),
    ...(defaultThinkingLevel ? { defaultThinkingLevel } : {}),
  };
}

function hasStoredModelSettings(settings: ModelSettingsSnapshot | undefined): settings is ModelSettingsSnapshot {
  return Boolean(
    settings &&
      (settings.enabledModelPatterns.length > 0 ||
        settings.defaultProvider ||
        settings.defaultModelId ||
        settings.defaultThinkingLevel),
  );
}

function modelSettingsEqual(left: ModelSettingsSnapshot, right: ModelSettingsSnapshot): boolean {
  return (
    left.defaultProvider === right.defaultProvider &&
    left.defaultModelId === right.defaultModelId &&
    left.defaultThinkingLevel === right.defaultThinkingLevel &&
    left.enabledModelPatterns.length === right.enabledModelPatterns.length &&
    left.enabledModelPatterns.every((pattern, index) => pattern === right.enabledModelPatterns[index])
  );
}

function mergeEnabledModelPatterns(
  existingPatterns: readonly string[],
  providerPatterns: readonly string[],
): readonly string[] {
  const merged = [...existingPatterns];
  const seen = new Set(existingPatterns);
  for (const pattern of providerPatterns) {
    if (seen.has(pattern)) {
      continue;
    }
    seen.add(pattern);
    merged.push(pattern);
  }
  return merged;
}

function formatCapabilityLabel(capability: string): string {
  switch (capability) {
    case "custom":
      return "custom UI";
    case "onTerminalInput":
      return "terminal input";
    case "setEditorComponent":
      return "custom editor UI";
    case "setFooter":
      return "footer UI";
    case "setHeader":
      return "header UI";
    default:
      return capability.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  }
}

function resolveSelectedWorkspaceIdFromCatalog(
  preferredWorkspaceId: string,
  workspaces: readonly { workspaceId: string; displayName?: string; path?: string }[],
): string {
  const visibleWorkspaces = workspaces.filter(
    (workspace) => !isSystemWorkspacePathOrName(workspace.displayName) && !isSystemWorkspacePathOrName(workspace.path),
  );
  if (preferredWorkspaceId && visibleWorkspaces.some((w) => w.workspaceId === preferredWorkspaceId)) {
    return preferredWorkspaceId;
  }
  return visibleWorkspaces[0]?.workspaceId ?? workspaces[0]?.workspaceId ?? "";
}

function shouldReplaceLegacyTranscript(
  legacyTranscript: readonly TranscriptMessage[],
  driverTranscript: readonly TranscriptMessageRow[],
): boolean {
  if (driverTranscript.length === 0) {
    return false;
  }

  const legacyMessages = legacyTranscript.filter(isTranscriptMessageRow);
  if (driverTranscript.length > legacyMessages.length) {
    return true;
  }
  if (driverTranscript.length < legacyMessages.length) {
    return false;
  }

  return !sameTranscriptMessage(legacyMessages[0], driverTranscript[0]) ||
    !sameTranscriptMessage(legacyMessages.at(-1), driverTranscript.at(-1));
}

function isTranscriptMessageRow(item: TranscriptMessage): item is TranscriptMessageRow {
  return item.kind === "message";
}

function sameTranscriptMessage(
  left: TranscriptMessageRow | undefined,
  right: TranscriptMessageRow | undefined,
): boolean {
  if (!left || !right) {
    return left === right;
  }

  return left.id === right.id &&
    left.role === right.role &&
    left.text === right.text &&
    left.createdAt === right.createdAt;
}

function resolveSelectedSessionIdFromCatalog(
  workspaceId: string,
  preferredSessionId: string,
  sessions: readonly SessionCatalogEntry[],
): string {
  const workspaceSessions = sessions.filter((session) => session.workspaceId === workspaceId);
  if (!workspaceSessions.length) {
    return "";
  }
  if (
    preferredSessionId &&
    workspaceSessions.some((session) => session.sessionRef.sessionId === preferredSessionId)
  ) {
    return preferredSessionId;
  }
  // An archived thread shows only when he opens it.
  return workspaceSessions.find((session) => !session.archivedAt)?.sessionRef.sessionId ?? "";
}

/** The package an extension comes from, else its file or folder. */
function extensionName({ path, origin, source }: RuntimeExtensionRecord["sourceInfo"]): string {
  if (origin === "package") {
    return source.replace(/^npm:/, "");
  }
  const file = basename(path);
  return /^index\.[cm]?[jt]s$/.test(file) ? basename(dirname(path)) : file;
}

/** For the saves of every change: the next one, or the last one of the app, tries it again and tells. */
function noteFailedSave(error: unknown): void {
  console.warn("[alamelu-pi] Failed to save:", error);
}
