import type { JsonCatalogStore } from "@alamelu-pi/catalogs";
import type { DesktopSessionDriver } from "./desktop-driver";
import type {
  CreateSessionOptions,
  GenerateThreadTitleOptions,
  SessionConfig,
  SessionRef,
  SessionSnapshot,
  WorkspaceRef,
} from "@alamelu-pi/session-driver";
import type { RuntimeCommandRecord, RuntimeSnapshot } from "@alamelu-pi/session-driver/runtime-types";
import type {
  AppView,
  ComposerAttachment,
  ComposerDraftSyncSource,
  DesktopAppState,
  ExtensionCommandCompatibilityRecord,
  QueuedComposerMessage,
  TranscriptMessage,
  WorkspaceSessionTarget,
} from "../src/desktop-state";
import type { PendingAutoTitle, QueuedComposerEditState, SessionError, SessionStateMap } from "./session-state-map";
import type { GitWorktreeManager } from "./worktree-manager";
import type { JsonFileStore } from "./json-file-store";
import type { PendingRuntimeCommandExecution } from "./extension-command-compatibility";

/**
 * Internal interface shared by method-group files
 * (`app-store-workspace.ts`, `app-store-worktree.ts`, `app-store-composer.ts`)
 * so they can call back into the store without needing access to private members.
 */
export interface AppStoreInternals {
  /* ── State ─────────────────────────────────────────────── */
  state: DesktopAppState;
  readonly sessionState: SessionStateMap;
  readonly runtimeByWorkspace: Map<string, RuntimeSnapshot>;
  readonly extensionCommandCompatibilityByWorkspace: Map<string, Map<string, ExtensionCommandCompatibilityRecord>>;
  readonly pendingRuntimeCommandsBySession: Map<string, PendingRuntimeCommandExecution>;

  /* ── Infrastructure ────────────────────────────────────── */
  readonly driver: DesktopSessionDriver;
  readonly catalogStore: JsonCatalogStore;
  readonly worktreeManager: GitWorktreeManager;
  readonly attachmentStore: JsonFileStore<ComposerAttachment[]>;
  readonly sessionDir: string | undefined;
  /** Test mode only (main.ts test hooks): a title that replaces the driver's; undefined means none. */
  readonly generateThreadTitleOverride?: (
    workspace: WorkspaceRef,
    options: GenerateThreadTitleOptions,
  ) => Promise<string | null | undefined>;

  /* ── Shared helpers (called by extracted method groups) ── */
  initialize(): Promise<void>;
  refreshState(options?: RefreshStateOptions): Promise<DesktopAppState>;
  emit(): DesktopAppState;
  /** The error belongs to `sessionRef`. Without one it is about no thread (a folder, a setting, a login) and shows wherever he is. */
  withError(error: unknown, sessionRef?: SessionRef, about?: SessionError["about"]): Promise<DesktopAppState>;
  withErrorHandling(fn: () => Promise<DesktopAppState>, sessionRef?: SessionRef): Promise<DesktopAppState>;
  /** Takes the thread's red line away; with `about` only if it is about that. */
  clearSessionError(sessionRef: SessionRef, about?: SessionError["about"]): void;
  /** For something that takes its time and then shows another thread or page: note it before the first wait. */
  clicksSoFar(): Clicks;
  /** The same, when what he does is itself a click on a folder. */
  countThreadClick(): Clicks;
  /** Goes to a thread he has just started, unless he has clicked on another one since. Gives the clicks its refresh has to go by. */
  showNewSession(sessionRef: SessionRef, clicks: Clicks): Clicks;
  /** Ends every pi of the folder. Throws, and ends none, if a thread there is not at rest. */
  closeSessionsForWorkspace(workspaceId: string): Promise<void>;
  /** From the check until the folder is gone, no thread starts or opens in these. */
  readonly foldersBeingRemoved: Set<string>;
  /** A thread that is being made counts as work in its folder before it is in the list. */
  whileStarting<T>(workspaceId: string, work: () => Promise<T>): Promise<T>;
  /** An archived thread keeps its pi while it has something to do or is on screen. `only`: when just that thread has changed. */
  closeRestingArchivedThreads(only?: SessionRef): void;
  selectSessionFast(target: WorkspaceSessionTarget): Promise<DesktopAppState>;
  workspaceRefFromState(workspaceId: string): WorkspaceRef | undefined;
  selectedSessionRef(): SessionRef | undefined;
  getExtensionFilePath(workspaceId: string, filePath: string): string | undefined;
  sessionFromState(sessionRef: SessionRef): { archivedAt?: string; updatedAt: string; title: string; status: string } | undefined;
  ensureSessionReady(sessionRef: SessionRef): Promise<SessionSnapshot | undefined>;
  ensureSessionSubscription(sessionRef: SessionRef): Promise<void>;
  ensureSessionSubscribed(sessionRef: SessionRef): Promise<void>;
  refreshSessionCommandsFor(sessionRef: SessionRef): Promise<void>;
  getLearnedRuntimeCommandCompatibility(
    workspaceId: string,
    command: RuntimeCommandRecord,
  ): ExtensionCommandCompatibilityRecord | undefined;
  beginRuntimeCommandExecution(sessionRef: SessionRef, command: RuntimeCommandRecord): void;
  finishRuntimeCommandExecution(sessionRef: SessionRef, timestamp?: string): PendingRuntimeCommandExecution | undefined;
  clearExtensionUiForSession(sessionRef: SessionRef): void;
  persistUiState(): Promise<void>;
  ensureComposerAttachmentsLoaded(sessionRef: SessionRef): Promise<void>;
  persistComposerAttachments(key: string, attachments: readonly ComposerAttachment[]): Promise<void>;
  persistTranscriptCacheForSession(sessionRef: SessionRef): void;
  schedulePersistUiState(): void;
  updateSessionConfig(sessionRef: SessionRef, config: SessionConfig | undefined): void;
  failedRunsShown(): DesktopAppState["failedRunBySession"];
  setPendingAutoTitle(sessionRef: SessionRef, pending: PendingAutoTitle): void;
  getPendingAutoTitle(sessionRef: SessionRef): PendingAutoTitle | undefined;
  clearPendingAutoTitle(sessionRef: SessionRef): void;
  updateQueuedComposerMessages(
    sessionRef: SessionRef,
    queuedMessages: readonly import("@alamelu-pi/session-driver").SessionQueuedMessage[] | undefined,
  ): void;
  getQueuedComposerMessages(sessionRef: SessionRef): readonly QueuedComposerMessage[];
  setQueuedComposerEditState(sessionRef: SessionRef, editState: QueuedComposerEditState | undefined): void;
  getQueuedComposerEditState(sessionRef: SessionRef): QueuedComposerEditState | undefined;
  reloadTranscriptFromDriver(sessionRef: SessionRef): Promise<void>;
  publishSelectedTranscript(): void;
  publishSelectedTranscriptFor(sessionRef: SessionRef): void;
  buildCreateSessionOptions(workspaceId: string): Promise<CreateSessionOptions | undefined>;
}

/** How often he has clicked on a thread, and on a page. */
export interface Clicks {
  readonly thread: number;
  readonly page: number;
}

export interface RefreshStateOptions {
  /** The selection, the draft and the page below count only if he has clicked on nothing else since. Without it: since the call. */
  readonly clicks?: Clicks;
  readonly selectedWorkspaceId?: string;
  readonly selectedSessionId?: string;
  readonly composerDraft?: string;
  readonly composerDraftSyncSource?: ComposerDraftSyncSource;
  /** Takes the general red line away. A thread's own one stays. */
  readonly clearLastError?: boolean;
  readonly refreshWorktrees?: boolean;
  readonly activeView?: AppView;
  readonly markSelectedSessionViewed?: boolean;
  readonly hydrateSelectedSession?: boolean;
}
