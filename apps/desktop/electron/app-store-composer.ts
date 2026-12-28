import { randomUUID } from "node:crypto";
import { sessionKey } from "@alamelu-pi/session-driver";
import type { SessionAttachment, SessionConfig, SessionMessageInput, SessionQueuedMessage, SessionRef } from "@alamelu-pi/session-driver";
import CONTINUE_SETTINGS from "../src/continue-after-failure.json";
import type { ComposerAttachment, ComposerDraftChange, ComposerSendOptions, DesktopAppState, QueuedComposerMessage, WorkspaceSessionTarget } from "../src/desktop-state";
import { joinDrafts } from "../src/string-utils";
import { toSessionRef } from "./app-store-utils";
import {
  changeDraft,
  formatSessionConfigStatus,
  hasRuntimeSlashCommand,
  incompleteComposerCommandMessage,
  parseComposerCommand,
  resolveRuntimeSlashCommand,
} from "../src/composer-commands";
import { appendQueuedUserMessage, clearActiveAssistantMessage } from "./app-store-timeline";
import {
  cloneComposerAttachments,
  makeActivityItem,
  previewFromTranscript,
  toSessionAttachments,
  toSessionQueuedMessages,
} from "./app-store-utils";
import type { AppStoreInternals } from "./app-store-internals";
import {
  evaluateModelSwitch,
  readThreadStats,
  type PreflightDecision,
} from "./model-switch-preflight";

/* ── Public methods ─────────────────────────────────────── */

/** Comes with every key, so it saves in a moment and sends the window the whole state only when a red line goes. */
export async function updateComposerDraft(
  store: AppStoreInternals,
  text: string,
  target?: SessionRef,
  seen?: number,
): Promise<void> {
  await store.initialize();
  const sessionRef = target ?? store.selectedSessionRef();
  const onScreen = !sessionRef || sameSession(store.selectedSessionRef(), sessionRef);
  const showedError = onScreen && store.state.lastError !== undefined;
  const composerDraft = sessionRef ? withUnseenChanges(store, sessionRef, text, seen) : text;
  if (sessionRef) {
    saveDraft(store, sessionRef, composerDraft);
    store.clearSessionError(sessionRef);
  }
  if (onScreen) {
    store.state = {
      ...store.state,
      composerDraft,
      composerDraftSyncSource: "persist",
      composerDraftSyncNonce: store.state.composerDraftSyncNonce + 1,
      lastError: undefined,
      revision: store.state.revision + 1,
    };
  }
  store.schedulePersistUiState();
  if (showedError || !target) {
    store.emit();
  }
}

export async function addComposerAttachments(
  store: AppStoreInternals,
  attachments: readonly ComposerAttachment[],
  target?: SessionRef,
): Promise<DesktopAppState> {
  await store.initialize();
  const sessionRef = target ?? store.selectedSessionRef();
  if (!sessionRef || attachments.length === 0) {
    return store.emit();
  }
  return changeAttachments(store, sessionRef, (attached) => [...attached, ...attachments]);
}

export async function removeComposerAttachment(
  store: AppStoreInternals,
  attachmentId: string,
  target?: SessionRef,
): Promise<DesktopAppState> {
  await store.initialize();
  const sessionRef = target ?? store.selectedSessionRef();
  if (!sessionRef) {
    return store.emit();
  }
  return changeAttachments(store, sessionRef, (attached) => attached.filter((attachment) => attachment.id !== attachmentId));
}

async function changeAttachments(
  store: AppStoreInternals,
  sessionRef: SessionRef,
  change: (attached: readonly ComposerAttachment[]) => readonly ComposerAttachment[],
): Promise<DesktopAppState> {
  const key = sessionKey(sessionRef);
  try {
    await store.ensureComposerAttachmentsLoaded(sessionRef);
  } catch (error) {
    return store.withError(error, sessionRef, "opening");
  }
  const next = change(store.sessionState.composerAttachmentsBySession.get(key) ?? []);
  setAttachments(store, sessionRef, next);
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
  store.clearSessionError(sessionRef);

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
  store.clearSessionError(sessionRef);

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

  store.clearSessionError(sessionRef);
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
    store.clearSessionError(sessionRef);
    await store.driver.replaceQueuedMessages(sessionRef, nextSessionQueuedMessages);
    return store.refreshState({
      clearLastError: true,
      markSelectedSessionViewed: false,
    });
  } catch (error) {
    if (optimisticSteerMessage) {
      takeBackRow(store, sessionRef, optimisticSteerMessage.id);
    }
    return store.withError(error, sessionRef);
  }
}

export async function submitComposer(
  store: AppStoreInternals,
  textInput: string,
  { deliverAs = "followUp", attachmentIds, seen }: ComposerSendOptions = {},
  target?: SessionRef,
): Promise<DesktopAppState> {
  await store.initialize();
  const text = textInput.trim();
  const sessionRef = target ?? store.selectedSessionRef();
  if (!sessionRef) {
    return text ? store.withError("Create or select a session before sending a message.") : store.emit();
  }

  const key = sessionKey(sessionRef);
  // What is sent leaves the box before anything is waited for: what he types or adds from now on is the next message.
  saveDraft(store, sessionRef, withUnseenChanges(store, sessionRef, "", seen));
  if (!store.sessionState.composerAttachmentsBySession.has(key)) {
    // Only when the thread could not be opened before. The text goes back alone: what is on the disk stays as it is.
    try {
      await store.ensureComposerAttachmentsLoaded(sessionRef);
      if (attachmentIds && store.sessionState.composerAttachmentsBySession.get(key)?.length) {
        throw new Error("The attachments saved with this message are back in the box now. Nothing was sent: look at them and send again.");
      }
    } catch (error) {
      recordDraftChange(store, sessionRef, { text: textInput });
      return store.withError(error, sessionRef, "opening");
    }
  }
  const attached = store.sessionState.composerAttachmentsBySession.get(key) ?? [];
  const attachments = attachmentIds ? attached.filter(({ id }) => attachmentIds.includes(id)) : attached;
  if (!text && attachments.length === 0) {
    return store.emit();
  }
  const runtime = store.runtimeByWorkspace.get(sessionRef.workspaceId);
  const sessionCommands = store.sessionState.sessionCommandsBySession.get(key) ?? [];
  const runtimeSlashCommand = hasRuntimeSlashCommand(text, runtime, sessionCommands);
  const resolvedRuntimeSlashCommand = runtimeSlashCommand
    ? resolveRuntimeSlashCommand(text, runtime, sessionCommands)
    : undefined;

  store.clearSessionError(sessionRef);

  // Decided before any wait: a path such as /tmp/notes.md is a message, and takes its place among them.
  if (!runtimeSlashCommand && (parseComposerCommand(textInput) || incompleteComposerCommandMessage(textInput))) {
    // A host command that throws must surface in the banner, not vanish silently.
    try {
      await store.sessionState.sendsUnderWay.get(key);
      return await runComposerCommand(store, sessionRef, textInput);
    } catch (error) {
      await putInBox(store, sessionRef, textInput, []);
      return store.withError(error, sessionRef);
    }
  }

  setAttachments(store, sessionRef, attached.filter((attachment) => !attachments.includes(attachment)));
  const editingState = store.getQueuedComposerEditState(sessionRef);
  const messageId = editingState?.messageId ?? randomUUID();
  let attachmentsSaved: Promise<void> = Promise.resolve();
  try {
    if (store.sessionState.changesByHand.has(key)) {
      throw new Error("pi is still taking your last pick in this thread. Nothing was sent. Try again in a moment.");
    }
    if (resolvedRuntimeSlashCommand) {
      const learnedCompatibility = store.getLearnedRuntimeCommandCompatibility(sessionRef.workspaceId, resolvedRuntimeSlashCommand);
      if (learnedCompatibility?.status === "terminal-only") {
        throw new Error(learnedCompatibility.message);
      }
    }

    const endTurn = await takeTurn(store, key);
    try {
      await prepareForMessage(store, sessionRef);
    } finally {
      endTurn();
    }
    // Nothing is waited for between this and the driver, so of two messages sent one right after the other the second finds the thread busy.
    attachmentsSaved = store.persistComposerAttachments(key, store.sessionState.composerAttachmentsBySession.get(key) ?? []);
    const isRunning = store.sessionFromState(sessionRef)?.status === "running";

    // pi queues everything but the commands of extensions.
    if (isRunning && resolvedRuntimeSlashCommand?.source !== "extension") {
      const nextMessage = buildQueuedComposerMessage({
        id: messageId,
        existing: editingState
          ? store.getQueuedComposerMessages(sessionRef).find((message) => message.id === editingState.messageId)
          : undefined,
        text,
        attachments,
        mode: deliverAs,
      });
      // Both steer and follow-up are echoed immediately; otherwise a message typed
      // during a run disappears until (or unless) the driver reports it back.
      showUserMessage(store, sessionRef, nextMessage);
      if (editingState) {
        store.setQueuedComposerEditState(sessionRef, undefined);
        await store.driver.replaceQueuedMessages(
          sessionRef,
          toSessionQueuedMessages(replaceQueuedComposerMessage(store.getQueuedComposerMessages(sessionRef), messageId, nextMessage)),
        );
      } else {
        await sendAndEndOffer(store, sessionRef, {
          id: messageId,
          text,
          attachments: toSessionAttachments(attachments),
          deliverAs,
        });
      }
    } else {
      if (resolvedRuntimeSlashCommand) {
        store.beginRuntimeCommandExecution(sessionRef, resolvedRuntimeSlashCommand);
      }
      await sendMessageToSession(store, sessionRef, text, attachments, messageId);
    }
  } catch (error) {
    store.finishRuntimeCommandExecution(sessionRef);
    if (editingState) {
      store.setQueuedComposerEditState(sessionRef, editingState);
    }
    await attachmentsSaved.catch(() => undefined);
    await returnMessagesToBox(store, sessionRef, [{ id: messageId, text: textInput, attachments }]);
    return store.withError(error, sessionRef);
  }

  // The driver has the message. Whatever fails from here on is no refusal, so nothing goes back into the box.
  return store.withErrorHandling(async () => {
    await attachmentsSaved;
    store.finishRuntimeCommandExecution(sessionRef);
    if (runtimeSlashCommand) {
      await store.refreshSessionCommandsFor(sessionRef);
    }
    return store.refreshState({ markSelectedSessionViewed: false });
  }, sessionRef);
}

/**
 * Messages that never reached pi go back into their thread's box, before what he has written since, and their rows leave the thread.
 * The driver returns the waiting ones after a stop or a failure, and pi may refuse one later.
 */
export async function returnMessagesToBox(
  store: AppStoreInternals,
  sessionRef: SessionRef,
  messages: readonly Pick<SessionMessageInput, "id" | "text" | "attachments">[],
): Promise<void> {
  for (const { id } of messages) {
    takeBackRow(store, sessionRef, id);
  }
  const text = messages.reduce((texts, message) => joinDrafts(texts, message.text), "");
  await putInBox(store, sessionRef, text, messages.flatMap(toComposerAttachments));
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
  store.clearSessionError(sessionRef);

  return store.withErrorHandling(() => changeByHand(store, key, async () => {
    // Model controls can be used before the selected thread has been opened by
    // the RPC driver. Hydrate/open it first so the mutation is not sent to a
    // missing RPC session.
    await store.ensureSessionReady(sessionRef);

    const { label, decision } = await switchModel(store, sessionRef, provider, modelId, thinkingLevel);
    // The window knows what is in the message box now, and clears a typed /model itself.
    const next = finishComposerCommand(store, sessionRef, key, label);
    // The switch is allowed, but the user still needs to know what might bite.
    return decision.verdict === "warn" && decision.reason ? store.withError(new Error(decision.reason), sessionRef) : next;
  }), sessionRef);
}

/**
 * His click on "Continue with another model": the switch, then one message. Nothing is sent unless the model, and a preset's level
 * with it, are really set. What waits in the message box stays there, but for the message pi refused, which is the one that goes out.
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
  // A second click while the first one is under way must not send a second time. A message on its way ends the offer.
  if (!failed || store.sessionState.continuingSessions.has(key) || store.sessionState.sendsUnderWay.has(key)) {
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
      await prepareForMessage(store, sessionRef);
      appendLocalActivity(store, sessionRef, label);
      store.sessionState.sessionErrorsBySession.delete(key);
      if (failed.refusedMessage) {
        await sendRefusedMessage(store, sessionRef, failed.refusedMessage);
      } else {
        await sendMessageToSession(store, sessionRef, CONTINUE_SETTINGS.message, []);
      }
    } finally {
      store.sessionState.continuingSessions.delete(key);
      store.closeRestingArchivedThreads(sessionRef);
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
  store.clearSessionError(sessionRef);
  return store.withErrorHandling(() => changeByHand(store, key, async () => {
    await store.ensureSessionReady(sessionRef);
    const config = takeUpConfig(store, sessionRef, await store.driver.setSessionThinkingLevel(sessionRef, thinkingLevel));
    return finishComposerCommand(store, sessionRef, key, `Thinking set to ${config.thinkingLevel}`);
  }), sessionRef);
}

export async function cancelCurrentRun(store: AppStoreInternals, target?: SessionRef): Promise<DesktopAppState> {
  await store.initialize();
  const sessionRef = target ?? store.selectedSessionRef();
  if (!sessionRef) {
    return store.emit();
  }

  return store.withErrorHandling(async () => {
    store.clearSessionError(sessionRef);
    await store.driver.cancelCurrentRun(sessionRef);
    clearActiveAssistantMessage(store.sessionState.activeAssistantMessageBySession, sessionRef);
    store.schedulePersistUiState();
    return store.emit();
  }, sessionRef);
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

/** The messages of a thread leave in the order he sent them, also when it has to be made ready for the first. Ends with the returned function. */
async function takeTurn(store: AppStoreInternals, key: string): Promise<() => void> {
  const { sendsUnderWay } = store.sessionState;
  const earlier = sendsUnderWay.get(key);
  let endTurn = () => {};
  const turn = new Promise<void>((resolve) => {
    endTurn = () => {
      if (sendsUnderWay.get(key) === turn) sendsUnderWay.delete(key);
      resolve();
    };
  });
  sendsUnderWay.set(key, turn);
  await earlier;
  return endTurn;
}

/**
 * A model or level picked by hand. In one thread it and a click on the offer keep each other out until they are done, or the message
 * could go to a model he didn't choose for it. A message sent before the pick leaves before it.
 */
async function changeByHand<T>(store: AppStoreInternals, key: string, change: () => Promise<T>): Promise<T> {
  const { changesByHand, continuingSessions } = store.sessionState;
  if (continuingSessions.has(key)) {
    throw new Error("This thread is just going on with another model. Pick again when the message is out.");
  }
  changesByHand.set(key, (changesByHand.get(key) ?? 0) + 1);
  try {
    await store.sessionState.sendsUnderWay.get(key);
    return await change();
  } finally {
    const left = changesByHand.get(key)! - 1;
    if (left) changesByHand.set(key, left);
    else changesByHand.delete(key);
    store.closeRestingArchivedThreads();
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

/** The thread has to be ready for it. Throws when the message did not get out; its row is gone by then. */
export async function sendMessageToSession(
  store: AppStoreInternals,
  sessionRef: SessionRef,
  text: string,
  attachments: readonly ComposerAttachment[],
  id: string = randomUUID(),
): Promise<void> {
  showUserMessage(store, sessionRef, buildQueuedComposerMessage({ id, text, attachments, mode: "followUp" }));
  // A command sent into a running answer is refused, and the answer goes on in its row.
  if (store.sessionFromState(sessionRef)?.status !== "running") {
    clearActiveAssistantMessage(store.sessionState.activeAssistantMessageBySession, sessionRef);
  }
  try {
    await sendAndEndOffer(store, sessionRef, {
      id,
      text,
      attachments: toSessionAttachments(attachments),
    });
  } catch (error) {
    takeBackRow(store, sessionRef, id);
    throw error;
  }
}

async function prepareForMessage(store: AppStoreInternals, sessionRef: SessionRef): Promise<void> {
  const key = sessionKey(sessionRef);
  // An archived thread keeps its transcript, but not its pi.
  if (!store.sessionState.loadedTranscriptKeys.has(key) || !store.sessionState.sessionSubscriptions.has(key)) {
    await store.ensureSessionReady(sessionRef);
  }
  if (store.sessionFromState(sessionRef)?.archivedAt) {
    await store.driver.unarchiveSession(sessionRef);
  }
}

/** The message pi refused, sent again as it was. It has waited in the box since then and leaves it; what else is there stays. */
async function sendRefusedMessage(store: AppStoreInternals, sessionRef: SessionRef, message: SessionMessageInput): Promise<void> {
  const key = sessionKey(sessionRef);
  const draft = store.sessionState.composerDraftsBySession.get(key) ?? "";
  recordDraftChange(store, sessionRef, { text: message.text, taken: true });
  const waited = draft !== (store.sessionState.composerDraftsBySession.get(key) ?? "");
  const attachments = store.sessionState.composerAttachmentsBySession.get(key) ?? [];
  const itsAttachments = attachments.filter(({ id }) => id.startsWith(`${message.id}:`));
  setAttachments(store, sessionRef, attachments.filter((attachment) => !itsAttachments.includes(attachment)));
  store.emit();
  try {
    await store.persistComposerAttachments(key, store.sessionState.composerAttachmentsBySession.get(key) ?? []);
    await sendMessageToSession(store, sessionRef, message.text, toComposerAttachments(message));
  } catch (error) {
    await putInBox(store, sessionRef, waited ? message.text : "", itsAttachments);
    throw error;
  }
}

/** Shows his message in the thread at once, under the id the driver gets with it. */
function showUserMessage(store: AppStoreInternals, sessionRef: SessionRef, message: QueuedComposerMessage): void {
  const [row] = toSessionQueuedMessages([message]);
  if (row) appendQueuedUserMessage(store.sessionState.transcriptCache, sessionRef, row);
  store.publishSelectedTranscriptFor(sessionRef);
  store.persistTranscriptCacheForSession(sessionRef);
}

function takeBackRow(store: AppStoreInternals, sessionRef: SessionRef, messageId: string | undefined): void {
  const key = sessionKey(sessionRef);
  const transcript = store.sessionState.transcriptCache.get(key);
  if (!transcript?.some((message) => message.id === messageId)) {
    return;
  }
  store.sessionState.transcriptCache.set(
    key,
    transcript.filter((message) => message.id !== messageId),
  );
  store.publishSelectedTranscriptFor(sessionRef);
  store.persistTranscriptCacheForSession(sessionRef);
}

function saveDraft(store: AppStoreInternals, sessionRef: SessionRef, text: string): void {
  const drafts = store.sessionState.composerDraftsBySession;
  if (text) drafts.set(sessionKey(sessionRef), text);
  else drafts.delete(sessionKey(sessionRef));
  if (sameSession(store.selectedSessionRef(), sessionRef)) store.state = { ...store.state, composerDraft: text };
}

/** The store's own change of a draft, noted for the window. */
function recordDraftChange(store: AppStoreInternals, sessionRef: SessionRef, change: Pick<ComposerDraftChange, "text" | "taken">): void {
  const key = sessionKey(sessionRef);
  saveDraft(store, sessionRef, changeDraft(store.sessionState.composerDraftsBySession.get(key) ?? "", change));
  store.sessionState.draftChangeCount += 1;
  store.state = {
    ...store.state,
    composerDraftChanges: [...store.state.composerDraftChanges, { id: store.sessionState.draftChangeCount, sessionKey: key, ...change }],
  };
}

/** What the window sends was written before it had seen the later changes, so they come to it here. The earlier ones have done their work. */
function withUnseenChanges(store: AppStoreInternals, sessionRef: SessionRef, text: string, seen = Infinity): string {
  const key = sessionKey(sessionRef);
  const composerDraftChanges = store.state.composerDraftChanges.filter((change) => change.sessionKey !== key || change.id > seen);
  store.state = { ...store.state, composerDraftChanges };
  return composerDraftChanges.filter((change) => change.sessionKey === key).reduce(changeDraft, text);
}

function setAttachments(store: AppStoreInternals, sessionRef: SessionRef, attachments: readonly ComposerAttachment[]): void {
  // Also when there are none left, or those that were just sent would be read again from the disk.
  store.sessionState.composerAttachmentsBySession.set(sessionKey(sessionRef), [...attachments]);
  if (sameSession(store.selectedSessionRef(), sessionRef)) {
    store.state = { ...store.state, composerAttachments: cloneComposerAttachments(attachments), revision: store.state.revision + 1 };
  }
}

/** Before what is there now. */
async function putInBox(
  store: AppStoreInternals,
  sessionRef: SessionRef,
  text: string,
  attachments: readonly ComposerAttachment[],
): Promise<void> {
  const key = sessionKey(sessionRef);
  const nextAttachments = [...attachments, ...(store.sessionState.composerAttachmentsBySession.get(key) ?? [])];
  if (text) recordDraftChange(store, sessionRef, { text });
  setAttachments(store, sessionRef, nextAttachments);
  store.emit();
  await store.persistComposerAttachments(key, nextAttachments);
}

/** For the box, where each one has an id; it starts with that of its message. */
function toComposerAttachments({ id = randomUUID(), attachments = [] }: Pick<SessionMessageInput, "id" | "attachments">): ComposerAttachment[] {
  return attachments.map((attachment, index) => ({ ...attachment, id: `${id}:${index}`, name: attachment.name ?? `Image ${index + 1}` }));
}

function buildQueuedComposerMessage(options: {
  readonly id: string;
  readonly text: string;
  readonly attachments: readonly ComposerAttachment[];
  readonly mode: "steer" | "followUp";
  readonly existing?: QueuedComposerMessage;
}): QueuedComposerMessage {
  const timestamp = new Date().toISOString();
  return {
    id: options.id,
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

function sameSession(left: SessionRef | undefined, right: SessionRef): boolean {
  return left?.workspaceId === right.workspaceId && left.sessionId === right.sessionId;
}

async function runComposerCommand(
  store: AppStoreInternals,
  sessionRef: SessionRef,
  commandText: string,
): Promise<DesktopAppState> {
  const parsed = parseComposerCommand(commandText);
  if (!parsed) {
    throw new Error(incompleteComposerCommandMessage(commandText));
  }

  const key = sessionKey(sessionRef);

  if (parsed.type === "model") {
    const { label } = await changeByHand(store, key, () => switchModel(store, sessionRef, parsed.provider, parsed.modelId, undefined));
    return finishComposerCommand(store, sessionRef, key, label);
  }

  if (parsed.type === "thinking") {
    const config = await changeByHand(store, key, async () =>
      takeUpConfig(store, sessionRef, await store.driver.setSessionThinkingLevel(sessionRef, parsed.thinkingLevel)),
    );
    return finishComposerCommand(store, sessionRef, key, `Thinking set to ${config.thinkingLevel}`);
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
    // pi may still say no, and then he gets it back.
    store.sessionState.typedCompactions.set(key, commandText);
    return finishComposerCommand(store, sessionRef, key);
  }

  if (parsed.type === "reload") {
    // A busy pi goes on as it is, and its open question with it.
    if (store.sessionFromState(sessionRef)?.status !== "running" && !store.sessionState.extensionUiBySession.get(key)?.pendingDialogs.length) {
      store.clearExtensionUiForSession(sessionRef);
    }
    const isReloaded = await store.driver.reloadSession(sessionRef);
    await store.refreshSessionCommandsFor(sessionRef);
    return finishComposerCommand(
      store,
      sessionRef,
      key,
      isReloaded ? "Reloaded session resources" : "pi is busy in this thread. It reloads with your next message.",
    );
  }

  throw new Error(`Unsupported slash command: ${commandText}`);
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
): DesktopAppState {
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
    failedRunBySession: store.failedRunsShown(),
    revision: store.state.revision + 1,
  };
  store.schedulePersistUiState();
  const snapshot = store.emit();
  store.publishSelectedTranscriptFor(sessionRef);
  return snapshot;
}
