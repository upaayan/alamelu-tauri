import type { SessionConfig, SessionMessageInput, SessionUsage } from "@alamelu-pi/session-driver";
import { createEmptyExtensionUiState as createBaseExtensionUiState, type ExtensionUiState } from "@alamelu-pi/session-driver";
import type { RuntimeCommandRecord } from "@alamelu-pi/session-driver/runtime-types";
import type {
  ComposerAttachment,
  QueuedComposerMessage,
  SessionExtensionDialogRecord,
  SessionExtensionUiStateRecord,
  TranscriptMessage,
} from "../src/desktop-state";
import type { FailedRun } from "../src/continue-after-failure";
import type { RunMetrics } from "./app-store-timeline";

export interface MutableSessionExtensionUiState extends ExtensionUiState {
  pendingDialogs: SessionExtensionDialogRecord[];
}

export interface PendingAutoTitle {
  readonly requestToken: string;
  readonly cancel: () => void;
}

export interface QueuedComposerEditState {
  readonly messageId: string;
  readonly restoreDraft: string;
  readonly restoreAttachments: readonly ComposerAttachment[];
}

/** The red line of a thread, or the general one. */
export interface SessionError {
  readonly headline: string;
  readonly detail?: string | undefined;
  /** What failed, if doing that same thing with success settles it. Any other line of a thread stays until he writes there or it works again. */
  readonly about?: "opening" | "list" | undefined;
}

/**
 * Consolidates all per-session Maps (and one Set) that DesktopAppStore
 * maintains for runtime session state.  Having them in a single class
 * makes pruning and deletion consistent — every map is cleaned in one
 * place instead of manually repeating the list across call sites.
 */
export class SessionStateMap {
  readonly transcriptCache = new Map<string, TranscriptMessage[]>();
  readonly composerDraftsBySession = new Map<string, string>();
  readonly composerAttachmentsBySession = new Map<string, ComposerAttachment[]>();
  readonly queuedComposerMessagesBySession = new Map<string, QueuedComposerMessage[]>();
  readonly queuedComposerEditsBySession = new Map<string, QueuedComposerEditState>();
  readonly sessionConfigBySession = new Map<string, SessionConfig>();
  readonly lastViewedAtBySession = new Map<string, string>();
  readonly sessionErrorsBySession = new Map<string, SessionError>();
  readonly sessionSubscriptions = new Map<string, () => void>();
  readonly activeAssistantMessageBySession = new Map<string, string>();
  readonly runningSinceBySession = new Map<string, string>();
  readonly runMetricsBySession = new Map<string, RunMetrics>();
  readonly activeWorkingActivityBySession = new Map<string, string>();
  readonly compactingSinceBySession = new Map<string, string>();
  readonly activeCompactionActivityBySession = new Map<string, string>();
  readonly sessionCommandsBySession = new Map<string, RuntimeCommandRecord[]>();
  readonly sessionUsageBySession = new Map<string, SessionUsage>();
  /** Threads whose last run failed so that another model could go on; with the message, if pi refused it for lack of a login. */
  readonly failedRunBySession = new Map<string, FailedRun & { readonly refusedMessage?: SessionMessageInput }>();
  /** Threads where "Continue with another model" is under way. */
  readonly continuingSessions = new Set<string>();
  /** How many models or levels picked by hand a thread is still taking. */
  readonly changesByHand = new Map<string, number>();
  /** The last message of a thread that is still on its way to the driver; ends when the driver has it, or it has failed. */
  readonly sendsUnderWay = new Map<string, Promise<void>>();
  /** The /compact a thread's pi is busy with, as he typed it. */
  readonly typedCompactions = new Map<string, string>();
  /** The running number of `composerDraftChanges`. */
  draftChangeCount = 0;
  readonly extensionUiBySession = new Map<string, MutableSessionExtensionUiState>();
  readonly pendingAutoTitleBySession = new Map<string, PendingAutoTitle>();
  readonly loadedTranscriptKeys = new Set<string>();

  /**
   * Remove entries for session keys that are no longer active.
   * Calls the unsubscribe callback for any stale subscription before deleting it.
   */
  prune(activeKeys: Set<string>): void {
    for (const [key, unsubscribe] of this.sessionSubscriptions) {
      if (!activeKeys.has(key)) {
        unsubscribe();
        this.deleteSession(key);
      }
    }
  }

  /** Remove all state for a single session key. */
  deleteSession(key: string): void {
    const pendingAutoTitle = this.pendingAutoTitleBySession.get(key);
    this.sessionSubscriptions.delete(key);
    this.activeAssistantMessageBySession.delete(key);
    this.runningSinceBySession.delete(key);
    this.runMetricsBySession.delete(key);
    this.activeWorkingActivityBySession.delete(key);
    this.compactingSinceBySession.delete(key);
    this.activeCompactionActivityBySession.delete(key);
    this.composerDraftsBySession.delete(key);
    this.composerAttachmentsBySession.delete(key);
    this.queuedComposerMessagesBySession.delete(key);
    this.queuedComposerEditsBySession.delete(key);
    this.sessionConfigBySession.delete(key);
    this.lastViewedAtBySession.delete(key);
    this.sessionErrorsBySession.delete(key);
    this.sessionCommandsBySession.delete(key);
    this.sessionUsageBySession.delete(key);
    this.failedRunBySession.delete(key);
    this.typedCompactions.delete(key);
    this.extensionUiBySession.delete(key);
    this.pendingAutoTitleBySession.delete(key);
    pendingAutoTitle?.cancel();
    this.loadedTranscriptKeys.delete(key);
    this.transcriptCache.delete(key);
  }
}

export function createEmptyExtensionUiState(): MutableSessionExtensionUiState {
  return {
    ...createBaseExtensionUiState(),
    pendingDialogs: [],
  };
}

export function serializeExtensionUiState(state: MutableSessionExtensionUiState): SessionExtensionUiStateRecord {
  return {
    statuses: [...state.statuses.entries()].map(([key, text]) => ({ key, text })),
    widgets: [...state.widgets.values()],
    pendingDialogs: [...state.pendingDialogs],
    ...(state.title ? { title: state.title } : {}),
    ...(state.editorText ? { editorText: state.editorText } : {}),
  };
}
