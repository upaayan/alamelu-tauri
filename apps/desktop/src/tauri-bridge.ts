import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { HostUiResponse } from "@alamelu-pi/session-driver";
import type { RuntimeSettingsSnapshot } from "@alamelu-pi/session-driver/runtime-types";
import type { NavigateSessionTreeOptions } from "@alamelu-pi/session-driver/types";
import type {
  AppView,
  ComposerAttachment,
  CreateSessionInput,
  CreateWorktreeInput,
  NotificationPreferences,
  ReadAttachments,
  RemoveWorktreeInput,
  StartThreadInput,
  ThemeMode,
  WorkspaceSessionTarget,
} from "./desktop-state";
import {
  desktopIpc,
  type DesktopNotificationPermissionStatus,
  type PiDesktopApi,
  type ProviderLoginResponse,
  type TerminalSize,
} from "./ipc";
import { openedFolder } from "./workspace-roots";

interface BackendEvent {
  readonly channel: string;
  readonly payload: unknown;
}

type EventListener = (payload: unknown) => void;

/** The mode he chose, not the colour it gives: "system" goes on following the system. */
const THEME_MODE_KEY = "alamelu-pi:theme-mode";

const listeners = new Map<string, Set<EventListener>>();
let stopBackendEvents: UnlistenFn | undefined;
let stopNativeEvents: UnlistenFn | undefined;

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const set = listeners.get(channel) ?? new Set<EventListener>();
  const wrapped = listener as EventListener;
  set.add(wrapped);
  listeners.set(channel, set);
  return () => {
    set.delete(wrapped);
    if (set.size === 0) listeners.delete(channel);
  };
}

function publish(channel: string, payload: unknown): void {
  for (const listener of listeners.get(channel) ?? []) {
    listener(payload);
  }
}

async function backend<T>(channel: string, ...args: unknown[]): Promise<T> {
  return invoke<T>("backend_invoke", { channel, args });
}

async function installEventRoutes(): Promise<void> {
  stopBackendEvents = await listen<BackendEvent>("alamelu-tauri://backend-event", ({ payload }) => {
    publish(payload.channel, payload.payload);
  });
  stopNativeEvents = await listen<BackendEvent>("alamelu-tauri://native-event", ({ payload }) => {
    publish(payload.channel, payload.payload);
  });
}

export async function installTauriBridge(): Promise<void> {
  await installEventRoutes();
  const themeMode = window.localStorage.getItem(THEME_MODE_KEY) as ThemeMode | null;
  if (themeMode) await invoke("native_set_theme_mode", { mode: themeMode });
  document.documentElement.classList.toggle("dark", (await invoke<string>("native_get_resolved_theme")) === "dark");

  const api: PiDesktopApi = {
    platform: navigator.platform.toLowerCase().includes("mac") ? "darwin" : "linux",
    versions: { node: "external" } as NodeJS.ProcessVersions,
    ping: () => backend(desktopIpc.ping),
    getState: () => backend(desktopIpc.stateRequest),
    onStateChanged: (listener) => subscribe(desktopIpc.stateChanged, listener),
    getSelectedTranscript: () => backend(desktopIpc.selectedTranscriptRequest),
    onSelectedTranscriptChanged: (listener) => subscribe(desktopIpc.selectedTranscriptChanged, listener),
    onCommand: (listener) => subscribe(desktopIpc.appCommand, listener),
    onWorkspacePicked: (listener) => subscribe(desktopIpc.workspacePicked, listener),
    onClipboardImagePasted: (listener) => subscribe(desktopIpc.clipboardImagePasted, listener),
    getPathForFile: (file) => (file as File & { path?: string }).path ?? "",
    addWorkspacePath: (workspacePath) => backend(desktopIpc.addWorkspacePath, workspacePath),
    pickWorkspace: async () => {
      const workspacePath = await invoke<string | null>("native_pick_workspace");
      if (!workspacePath) return backend(desktopIpc.stateRequest);
      let state = await backend<Awaited<ReturnType<PiDesktopApi["getState"]>>>(
        desktopIpc.addWorkspacePath,
        workspacePath,
      );
      if (!openedFolder(state, workspacePath)) return state;
      const opened = state.selectedWorkspaceId;
      if (state.activeView !== "new-thread") {
        state = await backend(desktopIpc.setActiveView, "new-thread");
      }
      // He may have gone to another folder meanwhile.
      if (opened && state.selectedWorkspaceId === opened) publish(desktopIpc.workspacePicked, opened);
      return state;
    },
    selectWorkspace: (workspaceId) => backend(desktopIpc.selectWorkspace, workspaceId),
    renameWorkspace: (workspaceId, displayName) =>
      backend(desktopIpc.renameWorkspace, workspaceId, displayName),
    removeWorkspace: (workspaceId) => backend(desktopIpc.removeWorkspace, workspaceId),
    reorderWorkspaces: (workspaceOrder) => backend(desktopIpc.reorderWorkspaces, workspaceOrder),
    openWorkspaceInFinder: (workspaceId) => backend(desktopIpc.openWorkspaceInFinder, workspaceId),
    createWorktree: (input: CreateWorktreeInput) => backend(desktopIpc.createWorktree, input),
    removeWorktree: (input: RemoveWorktreeInput) => backend(desktopIpc.removeWorktree, input),
    openSkillInFinder: (workspaceId, filePath) =>
      backend(desktopIpc.openSkillInFinder, workspaceId, filePath),
    openExtensionInFinder: (workspaceId, filePath) =>
      backend(desktopIpc.openExtensionInFinder, workspaceId, filePath),
    syncCurrentWorkspace: () => backend(desktopIpc.syncCurrentWorkspace),
    selectSession: (target: WorkspaceSessionTarget) => backend(desktopIpc.selectSession, target),
    archiveSession: (target: WorkspaceSessionTarget) => backend(desktopIpc.archiveSession, target),
    renameSession: (target: WorkspaceSessionTarget, title: string) =>
      backend(desktopIpc.renameSession, target, title),
    unarchiveSession: (target: WorkspaceSessionTarget) => backend(desktopIpc.unarchiveSession, target),
    createSession: (input: CreateSessionInput) => backend(desktopIpc.createSession, input),
    startThread: (input: StartThreadInput) => backend(desktopIpc.startThread, input),
    cancelCurrentRun: (target) => backend(desktopIpc.cancelCurrentRun, target),
    setActiveView: (view: AppView) => backend(desktopIpc.setActiveView, view),
    setSidebarCollapsed: (collapsed) => backend(desktopIpc.setSidebarCollapsed, collapsed),
    refreshRuntime: (workspaceId) => backend(desktopIpc.refreshRuntime, workspaceId),
    setModelSettingsScopeMode: (mode) => backend(desktopIpc.setModelSettingsScopeMode, mode),
    setDefaultModel: (workspaceId, provider, modelId, scope) =>
      backend(desktopIpc.setDefaultModel, workspaceId, provider, modelId, scope),
    setDefaultThinkingLevel: (
      workspaceId,
      thinkingLevel: RuntimeSettingsSnapshot["defaultThinkingLevel"],
      scope,
    ) => backend(desktopIpc.setDefaultThinkingLevel, workspaceId, thinkingLevel, scope),
    setSessionModel: (workspaceId, sessionId, provider, modelId, thinkingLevel) =>
      backend(desktopIpc.setSessionModel, workspaceId, sessionId, provider, modelId, thinkingLevel),
    continueWithModel: (workspaceId, sessionId, provider, modelId, thinkingLevel) =>
      backend(desktopIpc.continueWithModel, workspaceId, sessionId, provider, modelId, thinkingLevel),
    setModelPresets: (presets) => backend(desktopIpc.setModelPresets, presets),
    setSessionThinkingLevel: (
      workspaceId,
      sessionId,
      thinkingLevel: RuntimeSettingsSnapshot["defaultThinkingLevel"],
    ) => backend(desktopIpc.setSessionThinkingLevel, workspaceId, sessionId, thinkingLevel),
    loginProvider: (workspaceId, providerId) =>
      backend(desktopIpc.loginProvider, workspaceId, providerId),
    onProviderLoginStateChanged: (listener) =>
      subscribe(desktopIpc.providerLoginStateChanged, listener),
    respondToProviderLogin: (response: ProviderLoginResponse) =>
      backend(desktopIpc.providerLoginRespond, response),
    cancelProviderLogin: (requestId) => backend(desktopIpc.providerLoginCancel, requestId),
    logoutProvider: (workspaceId, providerId) =>
      backend(desktopIpc.logoutProvider, workspaceId, providerId),
    testProvider: (providerId) => backend(desktopIpc.testProvider, providerId),
    setEnableSkillCommands: (workspaceId, enabled) =>
      backend(desktopIpc.setEnableSkillCommands, workspaceId, enabled),
    setAutoCompaction: (workspaceId, enabled) =>
      backend(desktopIpc.setAutoCompaction, workspaceId, enabled),
    setScopedModelPatterns: (workspaceId, patterns, scope) =>
      backend(desktopIpc.setScopedModelPatterns, workspaceId, patterns, scope),
    setSkillEnabled: (workspaceId, filePath, enabled) =>
      backend(desktopIpc.setSkillEnabled, workspaceId, filePath, enabled),
    setExtensionEnabled: (workspaceId, filePath, enabled) =>
      backend(desktopIpc.setExtensionEnabled, workspaceId, filePath, enabled),
    respondToHostUiRequest: (
      workspaceId: string,
      sessionId: string,
      response: HostUiResponse,
    ) => backend(desktopIpc.respondToHostUiRequest, workspaceId, sessionId, response),
    setNotificationPreferences: (preferences: Partial<NotificationPreferences>) =>
      backend(desktopIpc.setNotificationPreferences, preferences),
    setIntegratedTerminalShell: (shellPath) =>
      backend(desktopIpc.setIntegratedTerminalShell, shellPath),
    setEnableTransparency: async (enabled) => {
      const state = await backend<Awaited<ReturnType<PiDesktopApi["getState"]>>>(
        desktopIpc.setEnableTransparency,
        enabled,
      );
      await invoke("native_set_transparency", { enabled: state.enableTransparency });
      return state;
    },
    ensureTerminalPanel: (workspaceId, terminalScopeId, size) =>
      backend(desktopIpc.terminalEnsurePanel, workspaceId, terminalScopeId, size),
    createTerminalSession: (workspaceId, terminalScopeId, size) =>
      backend(desktopIpc.terminalCreateSession, workspaceId, terminalScopeId, size),
    setActiveTerminalSession: (workspaceId, terminalScopeId, terminalId) =>
      backend(desktopIpc.terminalSetActiveSession, workspaceId, terminalScopeId, terminalId),
    writeTerminal: (terminalId, data) => backend(desktopIpc.terminalWrite, terminalId, data),
    resizeTerminal: (terminalId, size: TerminalSize) =>
      backend(desktopIpc.terminalResize, terminalId, size),
    restartTerminalSession: (terminalId, size) =>
      backend(desktopIpc.terminalRestartSession, terminalId, size),
    closeTerminalSession: (terminalId) => backend(desktopIpc.terminalCloseSession, terminalId),
    setTerminalTitle: (terminalId, title) =>
      backend(desktopIpc.terminalSetTitle, terminalId, title),
    setTerminalFocused: (focused) => backend(desktopIpc.terminalSetFocused, focused),
    onTerminalData: (listener) => subscribe(desktopIpc.terminalData, listener),
    onTerminalExit: (listener) => subscribe(desktopIpc.terminalExit, listener),
    onTerminalError: (listener) => subscribe(desktopIpc.terminalError, listener),
    getNotificationPermissionStatus: () =>
      invoke<DesktopNotificationPermissionStatus>("native_notification_status"),
    requestNotificationPermission: () =>
      invoke<DesktopNotificationPermissionStatus>("native_request_notification"),
    openSystemNotificationSettings: () => invoke("native_open_notification_settings"),
    onNotificationPermissionStatusChanged: (listener) =>
      subscribe(desktopIpc.notificationPermissionStatusChanged, listener),
    pickComposerAttachments: () => invoke<ReadAttachments>("native_pick_attachments"),
    // WebKit's normal paste event carries image bytes; returning null here lets
    // the existing composer paste path consume them without a synchronous IPC.
    readClipboardImage: () => null,
    addComposerAttachments: (attachments: readonly ComposerAttachment[], target) =>
      backend(desktopIpc.addComposerAttachments, attachments, target),
    removeComposerAttachment: (attachmentId, target) =>
      backend(desktopIpc.removeComposerAttachment, attachmentId, target),
    editQueuedComposerMessage: (messageId, currentDraft) =>
      backend(desktopIpc.editQueuedComposerMessage, messageId, currentDraft),
    cancelQueuedComposerEdit: () => backend(desktopIpc.cancelQueuedComposerEdit),
    removeQueuedComposerMessage: (messageId) =>
      backend(desktopIpc.removeQueuedComposerMessage, messageId),
    steerQueuedComposerMessage: (messageId) =>
      backend(desktopIpc.steerQueuedComposerMessage, messageId),
    updateComposerDraft: (composerDraft, target, seen) =>
      backend(desktopIpc.updateComposerDraft, composerDraft, target, seen),
    submitComposer: (text, options, target) => backend(desktopIpc.submitComposer, text, options, target),
    getSessionTree: (target: WorkspaceSessionTarget) =>
      backend(desktopIpc.getSessionTree, target),
    navigateSessionTree: (
      target: WorkspaceSessionTarget,
      targetId: string,
      options?: NavigateSessionTreeOptions,
    ) => backend(desktopIpc.navigateSessionTree, target, targetId, options),
    listWorkspaceFiles: (workspaceId) => backend(desktopIpc.listWorkspaceFiles, workspaceId),
    getChangedFiles: (workspaceId) => backend(desktopIpc.getChangedFiles, workspaceId),
    getFileDiff: (workspaceId, filePath) =>
      backend(desktopIpc.getFileDiff, workspaceId, filePath),
    stageFile: (workspaceId, filePath) => backend(desktopIpc.stageFile, workspaceId, filePath),
    toggleWindowMaximize: () => invoke("native_toggle_maximize"),
    openExternal: (url) => invoke("native_open_external", { url }),
    getThemeMode: () => invoke("native_get_theme_mode"),
    getResolvedTheme: () => invoke("native_get_resolved_theme"),
    setThemeMode: (mode) => {
      window.localStorage.setItem(THEME_MODE_KEY, mode);
      return invoke("native_set_theme_mode", { mode });
    },
    onThemeChanged: (listener) => subscribe(desktopIpc.themeChanged, listener),
  };

  Object.defineProperty(window, "piApp", {
    configurable: false,
    enumerable: true,
    writable: false,
    value: api,
  });

  const initialState = await backend<Awaited<ReturnType<PiDesktopApi["getState"]>>>(
    desktopIpc.stateRequest,
  );
  await invoke("native_set_transparency", {
    enabled: initialState.enableTransparency,
  });
}

export function disposeTauriBridge(): void {
  stopBackendEvents?.();
  stopNativeEvents?.();
  listeners.clear();
}
