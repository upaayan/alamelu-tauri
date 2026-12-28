import type { SessionCatalogSnapshot, WorkspaceCatalogSnapshot, WorkspaceId } from "@alamelu-pi/catalogs";
import type { SyncWorkspaceResult, GenerateThreadTitleOptions, SessionTranscriptMessage } from "@alamelu-pi/session-driver";
import type {
  HostUiResponse,
  NavigateSessionTreeOptions,
  NavigateSessionTreeResult,
  SessionDriver,
  SessionRef,
  SessionTreeSnapshot,
  SessionUsage,
  WorkspaceRef,
  SessionTranscriptItem,
} from "@alamelu-pi/session-driver";
import type {
  ModelSettingsSnapshot,
  RuntimeLoginCallbacks,
  RuntimeResourceDriver,
  RuntimeSnapshot,
} from "@alamelu-pi/session-driver/runtime-types";

export interface DesktopRuntimeSupervisor extends RuntimeResourceDriver {
  getGlobalModelSettings(workspace: WorkspaceRef): Promise<ModelSettingsSnapshot>;
}

export interface DesktopSessionDriver extends SessionDriver {
  readonly runtimeSupervisor: DesktopRuntimeSupervisor;
  readonly supportsWorktrees?: boolean;
  readonly supportsTree?: boolean;
  readonly supportsCompact?: boolean;
  readonly supportsQueueEditing?: boolean;
  /** False when skill/extension enablement is owned by the pi CLI, not this app. */
  readonly supportsSkillToggles?: boolean;
  shutdown?(): Promise<void>;
  /** Tells open threads that a login was saved, changed or removed. */
  applyLoginChange(change: { readonly providerId: string; readonly loggedOut: boolean }): Promise<void>;
  listWorkspaces(): Promise<WorkspaceCatalogSnapshot>;
  listSessions(workspaceId?: WorkspaceId): Promise<SessionCatalogSnapshot>;
  syncWorkspace(path: string, displayName?: string): Promise<SyncWorkspaceResult>;
  renameWorkspace(workspaceId: WorkspaceId, displayName: string): Promise<void>;
  removeWorkspace(workspaceId: WorkspaceId): Promise<void>;
  /** The last answer, kept with the thread so that it can be searched before it is opened. */
  savePreview(sessionRef: SessionRef, preview: string): Promise<void>;
  getTranscript(sessionRef: SessionRef): Promise<readonly SessionTranscriptItem[]>;
  /** What pi's own file has of the thread; starts no pi. */
  getSavedTranscript(sessionRef: SessionRef): readonly SessionTranscriptItem[];
  getSessionTree(sessionRef: SessionRef): Promise<SessionTreeSnapshot>;
  getSessionUsage(sessionRef: SessionRef): Promise<SessionUsage | undefined>;
  navigateSessionTree(
    sessionRef: SessionRef,
    targetId: string,
    options?: NavigateSessionTreeOptions,
  ): Promise<NavigateSessionTreeResult>;
  respondToHostUiRequest(sessionRef: SessionRef, response: HostUiResponse): Promise<void>;
  generateThreadTitle(workspace: WorkspaceRef, options: GenerateThreadTitleOptions): Promise<string | null>;
}

export function unsupportedRpcDesktopOperation(name: string): Error {
  return new Error(`${name} is not supported by the RPC desktop prototype`);
}

export type { RuntimeLoginCallbacks, RuntimeSnapshot };
