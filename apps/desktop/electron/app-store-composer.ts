import { randomUUID } from "node:crypto";
import { sessionKey } from "@alamelu-pi/session-driver";
import type { SessionConfig, SessionMessageInput, SessionQueuedMessage, SessionRef } from "@alamelu-pi/session-driver";
import CONTINUE_SETTINGS from "../src/continue-after-failure.json";
import type { ComposerAttachment, DesktopAppState, QueuedComposerMessage, WorkspaceSessionTarget } from "../src/desktop-state";
import { toSessionRef } from "./app-store-utils";
import {
  formatSessionConfigStatus,
  hasRuntimeSlashCommand,
  incompleteComposerCommandMessage,
  parseComposerCommand,
  resolveRuntimeSlashCommand,
} from "../src/composer-commands";
import { appendQueuedUserMessage, appendUserMessage, clearActiveAssistantMessage } from "./app-store-timeline";
import {
  cloneComposerAttachments,
  makeActivityItem,
  previewFromTranscript,
  toSessionAttachments,
  toSessionQueuedMessages,
  toTranscriptAttachments,
} from "./app-store-utils";
import type { AppStoreInternals } from "./app-store-internals";
import {
  evaluateModelSwitch,
  readThreadStats,
  type PreflightDecision,
} from "./model-switch-preflight";

/* ── Public methods ─────────────────────────────────────── */

export async function updateComposerDraft(
  store: AppStoreInternals,
  composerDraft: string,
): Promise<DesktopAppState> {
  await store.initialize();
  const sessionRef = store.selectedSessionRef();
  if (sessionRef) {
    const key = sessionKey(sessionRef);
    if (composerDraft) {
      store.sessionState.composerDraftsBySession.set(key, composerDraft);
    } else {
      store.sessionState.composerDraftsBySession.delete(key);
    }
  }
  store.state = {
    ...store.state,
    composerDraft,
    composerDraftSyncSource: "persist",
    composerDraftSyncNonce: store.state.composerDraftSyncNonce + 1,
    lastError: undefined,
    revision: store.state.revision + 1,
  };
  store.schedulePersistUiState();
  return store.emit();
}

export async function addComposerAttachments(
  store: AppStoreInternals,
  attachments: readonly ComposerAttachment[],
): Promise<DesktopAppState> {
  await store.initialize();
  const sessionRef = store.selectedSessionRef();
  if (!sessionRef || attachments.length === 0) {
    return store.emit();
  }

  const key = sessionKey(sessionRef);
  const existing = store.sessionState.composerAttachmentsBySession.get(key) ?? [];
  const next = [...existing, ...attachments];
  store.sessionState.composerAttachmentsBySession.set(key, next);
  store.state = {
    ...store.state,
    composerAttachments: cloneComposerAttachments(next),
    revision: store.state.revision + 1,
  };
  await store.persistComposerAttachments(key, next);
  return store.emit();
}

export async function removeComposerAttachment(
  store: AppStoreInternals,
  attachmentId: string,
): Promise<DesktopAppState> {
  await store.initialize();
  const sessionRef = store.selectedSessionRef();
  if (!sessionRef) {
    return store.emit();
  }

  const key = sessionKey(sessionRef);
  const existing = store.sessionState.composerAttachmentsBySession.get(key) ?? [];
  const next = existing.filter((attachment) => attachment.id !== attachmentId);
  if (next.length > 0) {
    store.sessionState.composerAttachmentsBySession.set(key, next);
  } else {
    store.sessionState.composerAttachmentsBySession.delete(key);
  }
  store.state = {
    ...store.state,
    composerAttachments: cloneComposerAttachments(next),
    revision: store.state.revision + 1,
  };
  await store.persistComposerAttachments(key, next);
  return store.emit();
}

export async function editQueuedComposerMessage(
  store: AppStoreInternals,
  messageId: string,
  currentDraft = "",
): Promise<DesktopAppState> {
  await store.initialize();
  const sessionRef = store.selectedSessionRef();
  if (!sessionRef) {
    return store.emit();
  }

  const key = sessionKey(sessionRef);
  const message = store.getQueuedComposerMessages(sessionRef).find((entry) => entry.id === messageId);
  if (!message) {
    return store.emit();
  }

  store.setQueuedComposerEditState(sessionRef, {
    messageId,
    restoreDraft: currentDraft || store.sessionState.composerDraftsBySession.get(key) || "",
    restoreAttachments: cloneComposerAttachments(store.sessionState.composerAttachmentsBySession.get(key) ?? []),
  });
  store.sessionState.composerDraftsBySession.set(key, message.text);
  store.sessionState.composerAttachmentsBySession.set(key, cloneComposerAttachments(message.attachments));
  await store.persistComposerAttachments(key, message.attachments);

  return store.refreshState({
    composerDraft: message.text,
    composerDraftSyncSource: "queued-message-edit",
    clearLastError: true,
    markSelectedSessionViewed: false,
  });
}

export async function cancelQueuedComposerEdit(
  store: AppStoreInternals,
): Promise<DesktopAppState> {
  await store.initialize();
  const sessionRef = store.selectedSessionRef();
  if (!sessionRef) {
    return store.emit();
  }

  const editState = store.getQueuedComposerEditState(sessionRef);
  if (!editState) {
    return store.emit();
  }

  const key = sessionKey(sessionRef);
  store.setQueuedComposerEditState(sessionRef, undefined);
  if (editState.restoreDraft) {
    store.sessionState.composerDraftsBySession.set(key, editState.restoreDraft);
  } else {
    store.sessionState.composerDraftsBySession.delete(key);
  }
  if (editState.restoreAttachments.length > 0) {
    store.sessionState.composerAttachmentsBySession.set(key, cloneComposerAttachments(editState.restoreAttachments));
  } else {
    store.sessionState.composerAttachmentsBySession.delete(key);
  }
  await store.persistComposerAttachments(key, editState.restoreAttachments);

  return store.refreshState({
    composerDraft: editState.restoreDraft,
    composerDraftSyncSource: "queued-message-edit",
    clearLastError: true,
    markSelectedSessionViewed: false,
  });
}

export async function removeQueuedComposerMessage(
  store: AppStoreInternals,
  messageId: string,
): Promise<DesktopAppState> {
  await store.initialize();
  const sessionRef = store.selectedSessionRef();
  if (!sessionRef) {
    return store.emit();
  }

  const current = store.getQueuedComposerMessages(sessionRef);
  const next = current.filter((message) => message.id !== messageId);
  const editState = store.getQueuedComposerEditState(sessionRef);
  const key = sessionKey(sessionRef);

  if (editState?.messageId === messageId) {
    store.setQueuedComposerEditState(sessionRef, undefined);
    if (editState.restoreDraft) {
      store.sessionState.composerDraftsBySession.set(key, editState.restoreDraft);
    } else {
      store.sessionState.composerDraftsBySession.delete(key);
    }
    if (editState.restoreAttachments.length > 0) {
      store.sessionState.composerAttachmentsBySession.set(key, cloneComposerAttachments(editState.restoreAttachments));
    } else {
      store.sessionState.composerAttachmentsBySession.delete(key);
    }
    await store.persistComposerAttachments(key, editState.restoreAttachments);
  }

  await store.driver.replaceQueuedMessages(sessionRef, toSessionQueuedMessages(next));
  return store.refreshState({
    ...(editState?.messageId === messageId
      ? {
          composerDraft: editState.restoreDraft,
          composerDraftSyncSource: "queued-message-edit" as const,
        }
      : {}),
    clearLastError: true,
    markSelectedSessionViewed: false,
  });
}

export async function steerQueuedComposerMessage(
  store: AppStoreInternals,
  messageId: string,
): Promise<DesktopAppState> {
  await store.initialize();
  const sessionRef = store.selectedSessionRef();
  if (!sessionRef) {
    return store.emit();
  }

  const current = store.getQueuedComposerMessages(sessionRef);
  const queuedMessage = current.find((message) => message.id === messageId);
  if (!queuedMessage) {
    return store.emit();
  }

  const steeredMessage = {
    ...queuedMessage,
    mode: "steer" as const,
    updatedAt: new Date().toISOString(),
  };
  const next = current.map((message) => (message.id === messageId ? steeredMessage : message));
  const nextSessionQueuedMessages = toSessionQueuedMessages(next);
  const optimisticSteerMessage = nextSessionQueuedMessages.find((message) => message.id === messageId);

  if (optimisticSteerMessage) {
    appendQueuedUserMessage(store.sessionState.transcriptCache, sessionRef, optimisticSteerMessage);
    store.publishSelectedTranscriptFor(sessionRef);
    store.persistTranscriptCacheForSession(sessionRef);
  }

  try {
    await store.driver.replaceQueuedMessages(sessionRef, nextSessionQueuedMessages);
    return store.refreshState({
      clearLastError: true,
      markSelectedSessionViewed: false,
    });
  } catch (error) {
    if (optimisticSteerMessage) {
      removeOptimisticQueuedUserMessage(store, sessionRef, optimisticSteerMessage.id);
    }
    return store.withError(error);
  }
}

export async function submitComposer(
  store: AppStoreInternals,
  textInput: string,
  options: {
    readonly deliverAs?: "steer" | "followUp";
  } = {},
): Promise<DesktopAppState> {
  await store.initialize();
  const text = textInput.trim();
  const sessionRef = store.selectedSessionRef();
  const attachments = sessionRef
    ? store.sessionState.composerAttachmentsBySession.get(sessionKey(sessionRef)) ?? []
    : [];
  if (!text && attachments.length === 0) {
    return store.emit();
  }
  if (!sessionRef) {
    return store.withError("Create or select a session before sending a message.");
  }

  const runtime = store.runtimeByWorkspace.get(sessionRef.workspaceId);
  const sessionCommands = store.sessionState.sessionCommandsBySession.get(sessionKey(sessionRef)) ?? [];
  const runtimeSlashCommand = hasRuntimeSlashCommand(text, runtime, sessionCommands);
  const resolvedRuntimeSlashCommand = runtimeSlashCommand
    ? resolveRuntimeSlashCommand(text, runtime, sessionCommands)
    : undefined;

  if (text.startsWith("/") && !runtimeSlashCommand) {
    // A host command that throws must surface in the banner, not vanish silently.
    try {
      const handled = await runComposerCommand(store, sessionRef, textInput);
      if (handled) {
        return handled;
      }
    } catch (error) {
      return store.withError(error);
    }
  }

  const key = sessionKey(sessionRef);
  const selectedSession = store.sessionFromState(sessionRef);
  const isRunning = selectedSession?.status === "running";
  const editingState = store.getQueuedComposerEditState(sessionRef);
  let optimisticSteerMessage: SessionQueuedMessage | undefined;
  try {
    if (resolvedRuntimeSlashCommand) {
      const learnedCompatibility = store.getLearnedRuntimeCommandCompatibility(sessionRef.workspaceId, resolvedRuntimeSlashCommand);
      if (learnedCompatibility?.status === "terminal-only") {
        store.sessionState.composerDraftsBySession.set(key, textInput);
        if (attachments.length > 0) {
          store.sessionState.composerAttachmentsBySession.set(key, cloneComposerAttachments(attachments));
          await store.persistComposerAttachments(key, attachments);
        }
        store.state = {
          ...store.state,
          composerDraft: textInput,
          composerDraftSyncSource: "command",
          composerDraftSyncNonce: store.state.composerDraftSyncNonce + 1,
          composerAttachments: cloneComposerAttachments(attachments),
          revision: store.state.revision + 1,
        };
        return store.withError(learnedCompatibility.message);
      }

      store.beginRuntimeCommandExecution(sessionRef, resolvedRuntimeSlashCommand);
    }

    if (isRunning && !resolvedRuntimeSlashCommand) {
      const deliverAs = options.deliverAs ?? "followUp";
      const nextMessage = buildQueuedComposerMessage({
        existing: editingState
          ? store.getQueuedComposerMessages(sessionRef).find((message) => message.id === editingState.messageId)
          : undefined,
        text,
        attachments,
        mode: deliverAs,
      });
      const nextQueuedMessages = editingState
        ? replaceQueuedComposerMessage(
            store.getQueuedComposerMessages(sessionRef),
            editingState.messageId,
            nextMessage,
          )
        : [
            ...store.getQueuedComposerMessages(sessionRef),
            nextMessage,
          ];

      store.sessionState.composerDraftsBySession.delete(key);
      store.sessionState.composerAttachmentsBySession.delete(key);
      store.setQueuedComposerEditState(sessionRef, undefined);
      await store.persistComposerAttachments(key, []);
      const nextSessionQueuedMessages = toSessionQueuedMessages(nextQueuedMessages);
      // Both steer and follow-up are echoed immediately; otherwise a message typed
      // during a run disappears until (or unless) the driver reports it back.
      optimisticSteerMessage = deliverAs
        ? nextSessionQueuedMessages.find((message) => message.id === nextMessage.id)
        : undefined;
      if (optimisticSteerMessage) {
        appendQueuedUserMessage(store.sessionState.transcriptCache, sessionRef, optimisticSteerMessage);
        store.publishSelectedTranscriptFor(sessionRef);
        store.persistTranscriptCacheForSession(sessionRef);
      }
      if (editingState) {
        await store.driver.replaceQueuedMessages(sessionRef, nextSessionQueuedMessages);
      } else {
        await sendAndEndOffer(store, sessionRef, {
          id: nextMessage.id,
          text,
          attachments: toSessionAttachments(attachments),
          deliverAs,
        });
      }
      return store.refreshState({
        clearLastError: true,
        markSelectedSessionViewed: false,
      });
    }

    await sendMessageToSession(store, sessionRef, text, attachments);
    const runtimeCommandOutcome = resolvedRuntimeSlashCommand
      ? store.finishRuntimeCommandExecution(sessionRef)
      : undefined;
    if (runtimeSlashCommand) {
      await store.refreshSessionCommandsFor(sessionRef);
    }
    return store.refreshState({
      clearLastError: !runtimeCommandOutcome?.blockedMessage,
      markSelectedSessionViewed: false,
    });
  } catch (error) {
    if (resolvedRuntimeSlashCommand) {
      store.finishRuntimeCommandExecution(sessionRef);
    }
    if (textInput) {
      // Also in the state the message box is refilled from, or the unsent text would vanish from the screen.
      store.sessionState.composerDraftsBySession.set(key, textInput);
      if (sameSession(store.selectedSessionRef(), sessionRef)) {
        store.state = { ...store.state, composerDraft: textInput };
      }
    }
    if (attachments.length > 0) {
      store.sessionState.composerAttachmentsBySession.set(key, cloneComposerAttachments(attachments));
      await store.persistComposerAttachments(key, attachments);
    }
    if (editingState) {
      store.setQueuedComposerEditState(sessionRef, editingState);
    }
    if (optimisticSteerMessage) {
      removeOptimisticQueuedUserMessage(store, sessionRef, optimisticSteerMessage.id);
    }
    return store.withError(error);
  }
}

export async function setSessionModel(
  store: AppStoreInternals,
  target: WorkspaceSessionTarget,
  provider: string,
  modelId: string,
  thinkingLevel?: string,
): Promise<DesktopAppState> {
  await store.initialize();
  const sessionRef = toSessionRef(target);
  const key = sessionKey(sessionRef);

  return store.withErrorHandling(() => changeByHand(store, key, async () => {
    // Model controls can be used before the selected thread has been opened by
    // the RPC driver. Hydrate/open it first so the mutation is not sent to a
    // missing RPC session.
    await store.ensureSessionReady(sessionRef);

    const { label, decision } = await switchModel(store, sessionRef, provider, modelId, thinkingLevel);
    // The window knows what is in the message box now, and clears a typed /model itself.
    const next = finishComposerCommand(store, sessionRef, key, label, true);
    // The switch is allowed, but the user still needs to know what might bite.
    return decision.verdict === "warn" && decision.reason ? store.withError(new Error(decision.reason)) : next;
  }));
}

/**
 * His click on "Continue with another model": the switch, then one message. Nothing is sent unless the model, and a preset's level
 * with it, are really set. What waits in the message box stays there.
 */
export async function continueWithModel(
  store: AppStoreInternals,
  target: WorkspaceSessionTarget,
  provider: string,
  modelId: string,
  thinkingLevel?: string,
): Promise<DesktopAppState> {
  await store.initialize();
  const sessionRef = toSessionRef(target);
  const key = sessionKey(sessionRef);
  const failed = store.sessionState.failedRunBySession.get(key);
  // A second click while the first one is under way must not send a second time.
  if (!failed || store.sessionState.continuingSessions.has(key)) {
    return store.emit();
  }
  if (store.sessionState.changesByHand.has(key)) {
    return store.withError(new Error("pi is still taking your last pick in this thread. Nothing was sent. Try again in a moment."), sessionRef);
  }
  store.sessionState.continuingSessions.add(key);
  return store.withErrorHandling(async () => {
    try {
      await store.ensureSessionReady(sessionRef);
      const { label, config } = await switchModel(store, sessionRef, provider, modelId, thinkingLevel);
      if (config.provider !== provider || config.modelId !== modelId || (thinkingLevel && config.thinkingLevel !== thinkingLevel)) {
        throw new Error(`pi now uses ${config.provider}:${config.modelId}, thinking ${config.thinkingLevel}, not what you picked. Nothing was sent.`);
      }
      // A message sent meanwhile has ended the offer.
      if (store.sessionState.failedRunBySession.get(key) !== failed) return store.refreshState({ markSelectedSessionViewed: false });
      appendLocalActivity(store, sessionRef, label);
      store.sessionState.sessionErrorsBySession.delete(key);
      if (failed.refusedMessage) {
        // As pi had it. It is still on the screen as his last message.
        await sendAndEndOffer(store, sessionRef, failed.refusedMessage);
      } else {
        await sendMessageToSession(store, sessionRef, CONTINUE_SETTINGS.message, [], { keepComposer: true });
      }
    } finally {
      store.sessionState.continuingSessions.delete(key);
    }
    return store.refreshState({ markSelectedSessionViewed: false });
  }, sessionRef);
}

export async function setSessionThinkingLevel(
  store: AppStoreInternals,
  sessionRef: SessionRef,
  thinkingLevel: string,
): Promise<DesktopAppState> {
  await store.initialize();
  const key = sessionKey(sessionRef);
  return store.withErrorHandling(() => changeByHand(store, key, async () => {
    await store.ensureSessionReady(sessionRef);
    const config = takeUpConfig(store, sessionRef, await store.driver.setSessionThinkingLevel(sessionRef, thinkingLevel));
    return finishComposerCommand(store, sessionRef, key, `Thinking set to ${config.thinkingLevel}`, true);
  }));
}

export async function cancelCurrentRun(store: AppStoreInternals): Promise<DesktopAppState> {
  await store.initialize();
  const sessionRef = store.selectedSessionRef();
  if (!sessionRef) {
    return store.emit();
  }

  return store.withErrorHandling(async () => {
    await store.driver.cancelCurrentRun(sessionRef);
    clearActiveAssistantMessage(store.sessionState.activeAssistantMessageBySession, sessionRef);
    store.sessionState.sessionErrorsBySession.delete(sessionKey(sessionRef));
    store.state = {
      ...store.state,
      lastError: undefined,
      revision: store.state.revision + 1,
    };
    store.schedulePersistUiState();
    return store.emit();
  });
}

/* ── Internal helpers ───────────────────────────────────── */

/** The switch itself: the check, the model, then the level if one is given. Throws when it is refused; else gives what pi has now. */
async function switchModel(
  store: AppStoreInternals,
  sessionRef: SessionRef,
  provider: string,
  modelId: string,
  thinkingLevel: string | undefined,
): Promise<{ readonly config: SessionConfig; readonly label: string; readonly decision: PreflightDecision }> {
  const decision = await preflightModelSwitch(store, sessionRef, provider, modelId);
  if (decision.verdict === "block") {
    throw new Error(decision.reason ?? "This model can't be used for this thread.");
  }
  const switched = await store.driver.setSessionModel(sessionRef, { provider, modelId });
  const key = sessionKey(sessionRef);
  // A model picked by hand ends the offer, also if its level then fails; a click on the offer itself ends it only with the message.
  if (!store.sessionState.continuingSessions.has(key)) store.sessionState.failedRunBySession.delete(key);
  let config = takeUpConfig(store, sessionRef, switched);
  if (thinkingLevel) {
    config = takeUpConfig(store, sessionRef, await store.driver.setSessionThinkingLevel(sessionRef, thinkingLevel));
  }
  return { config, decision, label: `Model set to ${config.provider}:${config.modelId}${thinkingLevel ? `, thinking ${config.thinkingLevel}` : ""}` };
}

/** What pi has after a change, for the window too. */
function takeUpConfig(store: AppStoreInternals, sessionRef: SessionRef, config: SessionConfig): SessionConfig {
  store.updateSessionConfig(sessionRef, config);
  if (!config.thinkingLevel) {
    throw new Error("pi took the change, but did not say which thinking level it uses now. Reopen the thread to see it.");
  }
  return config;
}

/**
 * A model or level picked by hand. In one thread it and a click on the offer keep each other out until they are done, or the message
 * could go to a model he didn't choose for it.
 */
async function changeByHand<T>(store: AppStoreInternals, key: string, change: () => Promise<T>): Promise<T> {
  const { changesByHand, continuingSessions } = store.sessionState;
  if (continuingSessions.has(key)) {
    throw new Error("This thread is just going on with another model. Pick again when the message is out.");
  }
  changesByHand.set(key, (changesByHand.get(key) ?? 0) + 1);
  try {
    return await change();
  } finally {
    const left = changesByHand.get(key)! - 1;
    if (left) changesByHand.set(key, left);
    else changesByHand.delete(key);
  }
}

/** Whatever is sent ends the offer to continue with another model; a message that never left brings it back. */
async function sendAndEndOffer(store: AppStoreInternals, sessionRef: SessionRef, input: SessionMessageInput): Promise<void> {
  const key = sessionKey(sessionRef);
  const failed = store.sessionState.failedRunBySession.get(key);
  store.sessionState.failedRunBySession.delete(key);
  try {
    await store.driver.sendUserMessage(sessionRef, input);
  } catch (error) {
    if (failed) store.sessionState.failedRunBySession.set(key, failed);
    throw error;
  }
}

/**
 * Checks a model switch against the thread before sending it, so a switch that
 * would certainly fail on the next prompt is refused with a readable reason.
 */
async function preflightModelSwitch(
  store: AppStoreInternals,
  sessionRef: SessionRef,
  provider: string,
  modelId: string,
): Promise<PreflightDecision> {
  if (!store.sessionDir) return { verdict: "ok" };
  const runtime = store.state.runtimeByWorkspace[sessionRef.workspaceId];
  const record = runtime?.models.find((model) => model.providerId === provider && model.modelId === modelId);
  const providerRecord = runtime?.providers.find((entry) => entry.id === provider);
  const activeMessages = await store.driver.getSessionContextMessages?.(sessionRef);
  const stats = readThreadStats(store.sessionDir, sessionRef.sessionId, activeMessages);
  return evaluateModelSwitch(
    stats,
    {
      providerId: provider,
      modelId,
      ...(record?.contextWindow !== undefined ? { contextWindow: record.contextWindow } : {}),
      ...(record?.api !== undefined ? { api: record.api } : {}),
      ...(providerRecord ? { connected: providerRecord.hasAuth !== false } : {}),
    },
  );
}

export async function sendMessageToSession(
  store: AppStoreInternals,
  sessionRef: SessionRef,
  text: string,
  attachments: readonly ComposerAttachment[],
  options: {
    readonly rollbackOptimisticMessageOnError?: boolean;
    /** The message isn't from the message box, so what waits there stays. */
    readonly keepComposer?: boolean;
  } = {},
): Promise<void> {
  const key = sessionKey(sessionRef);
  const rollbackOptimisticMessageOnError = options.rollbackOptimisticMessageOnError ?? true;
  if (!store.sessionState.loadedTranscriptKeys.has(key)) {
    await store.ensureSessionReady(sessionRef);
  }
  if (store.sessionFromState(sessionRef)?.archivedAt) {
    await store.driver.unarchiveSession(sessionRef);
  }
  appendUserMessage(
    store.sessionState.transcriptCache,
    sessionRef,
    text,
    toTranscriptAttachments(attachments),
  );
  store.publishSelectedTranscriptFor(sessionRef);
  store.persistTranscriptCacheForSession(sessionRef);
  clearActiveAssistantMessage(store.sessionState.activeAssistantMessageBySession, sessionRef);
  store.sessionState.sessionErrorsBySession.delete(key);
  if (!options.keepComposer) {
    store.sessionState.composerDraftsBySession.delete(key);
    store.sessionState.composerAttachmentsBySession.delete(key);
    await store.persistComposerAttachments(key, []);
  }
  try {
    await sendAndEndOffer(store, sessionRef, {
      text,
      attachments: toSessionAttachments(attachments),
    });
  } catch (error) {
    if (rollbackOptimisticMessageOnError) {
      const transcript = store.sessionState.transcriptCache.get(key) ?? [];
      store.sessionState.transcriptCache.set(key, transcript.slice(0, -1));
      store.publishSelectedTranscriptFor(sessionRef);
      store.persistTranscriptCacheForSession(sessionRef);
    }
    throw error;
  }
}

function buildQueuedComposerMessage(options: {
  readonly text: string;
  readonly attachments: readonly ComposerAttachment[];
  readonly mode: "steer" | "followUp";
  readonly existing?: QueuedComposerMessage;
}): QueuedComposerMessage {
  const timestamp = new Date().toISOString();
  return {
    id: options.existing?.id ?? randomUUID(),
    text: options.text,
    mode: options.mode,
    attachments: cloneComposerAttachments(options.attachments),
    createdAt: options.existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
  };
}

function replaceQueuedComposerMessage(
  messages: readonly QueuedComposerMessage[],
  messageId: string,
  replacement: QueuedComposerMessage,
): QueuedComposerMessage[] {
  return messages.map((message) => (message.id === messageId ? replacement : message));
}

function removeOptimisticQueuedUserMessage(
  store: AppStoreInternals,
  sessionRef: SessionRef,
  messageId: string,
): void {
  const key = sessionKey(sessionRef);
  const transcript = store.sessionState.transcriptCache.get(key) ?? [];
  store.sessionState.transcriptCache.set(
    key,
    transcript.filter((message) => message.id !== messageId),
  );
  store.publishSelectedTranscriptFor(sessionRef);
  store.persistTranscriptCacheForSession(sessionRef);
}

function sameSession(left: SessionRef | undefined, right: SessionRef): boolean {
  return left?.workspaceId === right.workspaceId && left.sessionId === right.sessionId;
}

/**
 * A sent /model or /thinking; `change` gives the line for the thread. Sending has emptied the box, so the saved copy goes too. If pi refuses,
 * the whole command comes back, unless he has typed something since then.
 */
async function runTypedChange(store: AppStoreInternals, sessionRef: SessionRef, typed: string, change: () => Promise<string>): Promise<DesktopAppState> {
  const key = sessionKey(sessionRef);
  const drafts = store.sessionState.composerDraftsBySession;
  const saveDraft = (text: string) => {
    if (text) drafts.set(key, text);
    else drafts.delete(key);
    if (sameSession(store.selectedSessionRef(), sessionRef)) store.state = { ...store.state, composerDraft: text };
  };
  saveDraft("");
  try {
    const label = await changeByHand(store, key, change);
    return finishComposerCommand(store, sessionRef, key, label, true);
  } catch (error) {
    if (!drafts.get(key)) saveDraft(typed);
    return store.withError(error, sessionRef);
  }
}

async function runComposerCommand(
  store: AppStoreInternals,
  sessionRef: SessionRef,
  commandText: string,
): Promise<DesktopAppState | undefined> {
  const parsed = parseComposerCommand(commandText);
  if (!parsed) {
    const message = incompleteComposerCommandMessage(commandText);
    if (message) {
      return store.withError(message);
    }
    return undefined;
  }

  const key = sessionKey(sessionRef);

  if (parsed.type === "model") {
    return runTypedChange(store, sessionRef, commandText, async () => {
      const switched = await store.driver.setSessionModel(sessionRef, { provider: parsed.provider, modelId: parsed.modelId });
      store.sessionState.failedRunBySession.delete(key);
      const config = takeUpConfig(store, sessionRef, switched);
      return `Model set to ${config.provider}:${config.modelId}`;
    });
  }

  if (parsed.type === "thinking") {
    return runTypedChange(store, sessionRef, commandText, async () => {
      const config = takeUpConfig(store, sessionRef, await store.driver.setSessionThinkingLevel(sessionRef, parsed.thinkingLevel));
      return `Thinking set to ${config.thinkingLevel}`;
    });
  }

  if (parsed.type === "status") {
    return finishComposerCommand(
      store,
      sessionRef,
      key,
      formatSessionConfigStatus(store.sessionState.sessionConfigBySession.get(key)),
    );
  }

  if (parsed.type === "session") {
    const workspace = store.state.workspaces.find((entry) => entry.id === sessionRef.workspaceId);
    const session = workspace?.sessions.find((entry) => entry.id === sessionRef.sessionId);
    const parts = [
      `Session ${session?.title ?? sessionRef.sessionId}`,
      `ID ${sessionRef.sessionId}`,
      workspace ? `Workspace ${workspace.name}` : undefined,
      session ? `Status ${session.status}` : undefined,
    ].filter(Boolean);
    return finishComposerCommand(store, sessionRef, key, parts.join(" · "));
  }

  if (parsed.type === "name") {
    store.clearPendingAutoTitle(sessionRef);
    await store.driver.renameSession(sessionRef, parsed.title);
    return finishComposerCommand(store, sessionRef, key, `Session renamed to ${parsed.title}`);
  }

  if (parsed.type === "compact") {
    // Resolves at acceptance; progress and outcome arrive as compactionStarted/compactionEnded events.
    await store.driver.compactSession(sessionRef, parsed.customInstructions);
    return finishComposerCommand(store, sessionRef, key);
  }

  if (parsed.type === "reload") {
    store.clearExtensionUiForSession(sessionRef);
    await store.driver.reloadSession(sessionRef);
    await store.refreshSessionCommandsFor(sessionRef);
    return finishComposerCommand(store, sessionRef, key, "Reloaded session resources");
  }

  return store.withError(`Unsupported slash command: ${commandText}`);
}

function appendLocalActivity(store: AppStoreInternals, sessionRef: SessionRef, label: string): void {
  const key = sessionKey(sessionRef);
  const transcript = [...(store.sessionState.transcriptCache.get(key) ?? [])];
  transcript.push(makeActivityItem(label));
  store.sessionState.transcriptCache.set(key, transcript);
  store.persistTranscriptCacheForSession(sessionRef);
}

function finishComposerCommand(
  store: AppStoreInternals,
  sessionRef: SessionRef,
  key: string,
  label?: string,
  keepDraft = false,
): DesktopAppState {
  // The command text is used up, but a command sends no attachments: they stay, on screen and in the
  // saved file, for the next message (persistence.spec.ts expects them back after /status and a restart).
  if (!keepDraft) store.sessionState.composerDraftsBySession.delete(key);
  if (label) {
    appendLocalActivity(store, sessionRef, label);
  }
  const transcript = store.sessionState.transcriptCache.get(key) ?? [];
  const preview = previewFromTranscript(transcript);
  store.state = {
    ...store.state,
    workspaces: store.state.workspaces.map((workspace) =>
      workspace.id === sessionRef.workspaceId
        ? {
            ...workspace,
            sessions: workspace.sessions.map((session) =>
              session.id === sessionRef.sessionId
                ? {
                    ...session,
                    preview: preview ?? session.preview,
                    config: store.sessionState.sessionConfigBySession.get(key),
                  }
                : session,
            ),
          }
        : workspace,
    ),
    ...(keepDraft
      ? {}
      : {
          composerDraft: "",
          composerDraftSyncSource: "command" as const,
          composerDraftSyncNonce: store.state.composerDraftSyncNonce + 1,
        }),
    failedRunBySession: store.failedRunsShown(),
    lastError: undefined,
    revision: store.state.revision + 1,
  };
  store.schedulePersistUiState();
  const snapshot = store.emit();
  store.publishSelectedTranscriptFor(sessionRef);
  return snapshot;
}
