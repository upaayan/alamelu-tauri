import { sessionKey, type SessionRef } from "@alamelu-pi/session-driver";
import type { CreateSessionInput, DesktopAppState, WorkspaceSessionTarget } from "../src/desktop-state";
import { toSessionRef } from "./app-store-utils";
import type { AppStoreInternals, RefreshStateOptions } from "./app-store-internals";
import { NEW_THREAD_PLACEHOLDER_TITLE } from "./thread-title-constants";

export async function addWorkspace(store: AppStoreInternals, path: string): Promise<DesktopAppState> {
  await store.initialize();
  const clicks = store.countThreadClick();
  const normalizedPath = path.trim();
  if (!normalizedPath) {
    return store.emit();
  }
  const hadNoWorkspaces = store.state.workspaces.length === 0;

  const existing = store.state.workspaces.find((workspace) => workspace.path === normalizedPath);
  if (existing) {
    return syncWorkspace(store, existing.id, {
      selectedWorkspaceId: existing.id,
      clicks,
      clearLastError: true,
      refreshWorktrees: true,
    });
  }

  return store.withErrorHandling(async () => {
    const { workspace } = await store.driver.syncWorkspace(normalizedPath);
    const { runtimeSupervisor } = store.driver;
    // Before the folder shows: without its models he stays where he is and reads why.
    const snapshot = await (hadNoWorkspaces ? runtimeSupervisor.refreshRuntime(workspace) : runtimeSupervisor.getRuntimeSnapshot(workspace));
    store.runtimeByWorkspace.set(workspace.workspaceId, snapshot);

    return store.refreshState({
      selectedWorkspaceId: workspace.workspaceId,
      selectedSessionId: "",
      clicks,
      clearLastError: true,
      refreshWorktrees: true,
    });
  });
}

export async function renameWorkspace(
  store: AppStoreInternals,
  workspaceId: string,
  displayName: string,
): Promise<DesktopAppState> {
  await store.initialize();
  const nextName = displayName.trim();
  if (!nextName) {
    return store.withError("Workspace name cannot be empty.");
  }

  return store.withErrorHandling(async () => {
    await store.driver.renameWorkspace(workspaceId, nextName);
    return store.refreshState({ clearLastError: true });
  });
}

export async function removeWorkspace(store: AppStoreInternals, workspaceId: string): Promise<DesktopAppState> {
  await store.initialize();

  return store.withErrorHandling(async () => {
    store.foldersBeingRemoved.add(workspaceId);
    try {
      await store.closeSessionsForWorkspace(workspaceId);
      await store.driver.removeWorkspace(workspaceId);
      return await store.refreshState({ clearLastError: true });
    } finally {
      store.foldersBeingRemoved.delete(workspaceId);
    }
  });
}

export async function selectWorkspace(store: AppStoreInternals, workspaceId: string): Promise<DesktopAppState> {
  await store.initialize();
  const workspace = store.state.workspaces.find((entry) => entry.id === workspaceId);
  if (!workspace) {
    return store.emit();
  }

  return syncWorkspace(store, workspaceId, {
    selectedWorkspaceId: workspaceId,
    clicks: store.countThreadClick(),
    clearLastError: true,
    refreshWorktrees: true,
    activeView: "threads",
  });
}

export async function selectSession(store: AppStoreInternals, target: WorkspaceSessionTarget): Promise<DesktopAppState> {
  return store.selectSessionFast(target);
}

/**
 * Something he does to a thread in the list. If it fails, the red line stays with that thread, and he reads it where he is, too,
 * with the thread's name.
 */
async function changeInList(
  store: AppStoreInternals,
  target: WorkspaceSessionTarget,
  change: (sessionRef: SessionRef) => Promise<void>,
  after: () => RefreshStateOptions = () => ({}),
): Promise<DesktopAppState> {
  await store.initialize();
  const sessionRef = toSessionRef(target);
  store.clearPendingAutoTitle(sessionRef);
  try {
    await change(sessionRef);
  } catch (error) {
    const state = await store.withError(error, sessionRef, "list");
    const headline = store.sessionState.sessionErrorsBySession.get(sessionKey(sessionRef))?.headline;
    return state.lastError === headline ? state : store.withError(`"${store.sessionFromState(sessionRef)?.title}": ${headline}`);
  }
  store.clearSessionError(sessionRef, "list");
  return store.withErrorHandling(() => store.refreshState({ clearLastError: true, ...after() }));
}

export async function archiveSession(
  store: AppStoreInternals,
  target: WorkspaceSessionTarget,
): Promise<DesktopAppState> {
  return changeInList(
    store,
    target,
    (sessionRef) => store.driver.archiveSession(sessionRef),
    () => selectionAfterArchiving(store.state, target),
  );
}

export async function renameSession(
  store: AppStoreInternals,
  target: WorkspaceSessionTarget,
  title: string,
): Promise<DesktopAppState> {
  await store.initialize();
  const nextTitle = title.trim();
  if (!nextTitle) {
    return store.withError("Thread name cannot be empty.");
  }

  return changeInList(store, target, async (sessionRef) => {
    await store.ensureSessionReady(sessionRef);
    await store.driver.renameSession(sessionRef, nextTitle);
  });
}

function selectionAfterArchiving(state: DesktopAppState, target: WorkspaceSessionTarget): RefreshStateOptions {
  if (state.selectedWorkspaceId !== target.workspaceId || state.selectedSessionId !== target.sessionId) {
    return {};
  }

  const targetWorkspace = state.workspaces.find((w) => w.id === target.workspaceId);
  if (!targetWorkspace) {
    return {};
  }

  const rootWorkspaceId =
    targetWorkspace.kind === "worktree" ? (targetWorkspace.rootWorkspaceId ?? targetWorkspace.id) : targetWorkspace.id;
  const rankedCandidates = state.workspaces
    .filter((w) => w.id === rootWorkspaceId || w.rootWorkspaceId === rootWorkspaceId)
    .flatMap((w) =>
      w.sessions
        .filter((s) => s.id !== target.sessionId || w.id !== target.workspaceId)
        .filter((s) => !s.archivedAt)
        .map((s) => ({ workspaceId: w.id, session: s })),
    )
    .sort((left, right) => {
      if (left.workspaceId === target.workspaceId && right.workspaceId !== target.workspaceId) return -1;
      if (left.workspaceId !== target.workspaceId && right.workspaceId === target.workspaceId) return 1;
      if (left.session.updatedAt !== right.session.updatedAt) {
        return right.session.updatedAt.localeCompare(left.session.updatedAt);
      }
      return left.session.title.localeCompare(right.session.title);
    });

  const next = rankedCandidates[0];
  return {
    selectedWorkspaceId: next?.workspaceId ?? target.workspaceId,
    selectedSessionId: next?.session.id ?? "",
  };
}

export async function unarchiveSession(
  store: AppStoreInternals,
  target: WorkspaceSessionTarget,
): Promise<DesktopAppState> {
  return changeInList(
    store,
    target,
    (sessionRef) => store.driver.unarchiveSession(sessionRef),
    () => {
      const { selectedWorkspaceId, selectedSessionId } = store.state;
      return selectedWorkspaceId === target.workspaceId && !selectedSessionId ? { selectedSessionId: target.sessionId } : {};
    },
  );
}

export async function createSession(store: AppStoreInternals, input: CreateSessionInput): Promise<DesktopAppState> {
  await store.initialize();
  const clicks = store.clicksSoFar();
  const ws = store.workspaceRefFromState(input.workspaceId);
  if (!ws) {
    return store.withError(`Unknown workspace: ${input.workspaceId}`);
  }

  return store.withErrorHandling(() => store.whileStarting(input.workspaceId, async () => {
    const createOptions = await store.buildCreateSessionOptions(input.workspaceId);
    const snapshot = await store.driver.createSession(ws, {
      ...createOptions,
      title: input.title?.trim() || NEW_THREAD_PLACEHOLDER_TITLE,
    });
    const key = sessionKey(snapshot.ref);
    store.sessionState.transcriptCache.set(key, []);
    store.sessionState.loadedTranscriptKeys.add(key);
    store.updateSessionConfig(snapshot.ref, snapshot.config);
    return store.refreshState({
      selectedWorkspaceId: snapshot.ref.workspaceId,
      selectedSessionId: snapshot.ref.sessionId,
      clicks: store.showNewSession(snapshot.ref, clicks),
      clearLastError: true,
      activeView: "threads",
    });
  }));
}

export async function syncCurrentWorkspace(store: AppStoreInternals): Promise<DesktopAppState> {
  await store.initialize();
  if (!store.state.selectedWorkspaceId) {
    return store.refreshState({ clearLastError: true, refreshWorktrees: true });
  }

  return syncWorkspace(store, store.state.selectedWorkspaceId, { clearLastError: true, refreshWorktrees: true });
}

export async function syncWorkspace(
  store: AppStoreInternals,
  workspaceId: string,
  refreshOptions: RefreshStateOptions,
): Promise<DesktopAppState> {
  const workspace = store.state.workspaces.find((entry) => entry.id === workspaceId);
  if (!workspace) {
    return store.emit();
  }

  return store.withErrorHandling(async () => {
    await store.driver.syncWorkspace(workspace.path, workspace.name);
    return store.refreshState(refreshOptions);
  });
}
