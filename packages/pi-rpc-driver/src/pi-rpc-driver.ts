import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  CreateSessionOptions,
  HostUiRequest,
  HostUiResponse,
  NavigateSessionTreeOptions,
  NavigateSessionTreeResult,
  SessionDriver,
  SessionDriverEvent,
  SessionEventListener,
  SessionAttachment,
  SessionConfig,
  SessionMessageDeliveryMode,
  SessionMessageInput,
  SessionModelSelection,
  SessionQueuedMessage,
  SessionRef,
  SessionSnapshot,
  SessionTreeSnapshot,
  SessionTreeNodeSnapshot,
  SessionTranscriptItem,
  SessionTranscriptToolCall,
  SessionUsage,
  Unsubscribe,
  WorkspaceRef,
} from "@alamelu-pi/session-driver";
import { isExtensionUiDialogRequest } from "@alamelu-pi/session-driver";
import type { RuntimeCommandRecord } from "@alamelu-pi/session-driver/runtime-types";
import { mapRpcEventToSessionDriverEvents } from "./event-mapper.js";
import type { RpcClient, RpcEvent, RpcResponse } from "./rpc-client.js";
import { isWslPiExecutable, NO_RPC_DEADLINE, spawnPiRpcClient, translateWindowsPathForWsl } from "./rpc-client.js";
import { canonicalizePath, pathContains, validateLabPaths, type LabPathInput, type ValidatedLabPaths } from "./path-guards.js";
import { addsUp, usageFromStats, usageRows } from "./session-usage.js";

export interface RpcClientLike {
  sendCommand<T extends RpcResponse = RpcResponse>(command: Record<string, unknown>, id?: string, timeoutMs?: number): Promise<T>;
  onEvent(listener: (event: RpcEvent) => void): Unsubscribe;
  close(): void | Promise<void>;
}

export interface PiRpcDriverOptions extends LabPathInput {
  readonly piBin: string;
  readonly provider?: string;
  readonly model?: string;
  readonly noTools?: boolean;
  readonly noContextFiles?: boolean;
  readonly noExtensions?: boolean;
  readonly noSkills?: boolean;
  readonly noPromptTemplates?: boolean;
  readonly noThemes?: boolean;
  readonly extensionPaths?: readonly string[];
  readonly now?: () => string;
  readonly rpcClientFactory?: (context: { workspace: WorkspaceRef; paths: ValidatedLabPaths; sessionId?: string }) => RpcClientLike;
  readonly onStderr?: (line: string) => void;
}

/** A message the user sent during work, and where it is: held here, written to Pi without an answer yet, or in Pi's own queue. */
interface QueuedEntry {
  readonly message: SessionQueuedMessage;
  at: "here" | "written" | "pi";
}

/** A prompt he sent that isn't written to Pi yet. */
interface PendingStart {
  readonly runId: string;
  readonly input: SessionMessageInput;
}

interface SessionRecord {
  readonly ref: SessionRef;
  readonly workspace: WorkspaceRef;
  client: RpcClientLike;
  unsubscribeClient: Unsubscribe;
  clientGeneration: number;
  snapshot: SessionSnapshot;
  transcriptText: string;
  /** Set from the call to the written prompt, for Pi may have to be started anew in between. The thread counts as running meanwhile. */
  pendingStart?: PendingStart;
  /** Whether Pi began a turn for the current run. A command that needs no model never does. */
  turnBegan?: boolean;
  /** Questions Pi waits for, with the timer of those that have a time limit. */
  readonly questions: Map<string, NodeJS.Timeout | undefined>;
  /** Accepted queue entries in order: held locally (a start, a manual compaction, a Stop under way) or handed to Pi. */
  queue: QueuedEntry[];
  /** The end of a run that came while Pi still owed an answer about a waiting message: the thread is busy until then. */
  heldEnd?: () => void;
  /** Last per-mode queue sizes reported by Pi's queue_update; decreases mean consumption. */
  piQueueCounts: Record<SessionMessageDeliveryMode, number>;
  /** Set from manual /compact acceptance until its terminal event, so failures before compaction_start still end it. */
  manualOperation?: { readonly token: string };
  /**
   * Frees the manual compaction's wait for Pi's response on a terminal failure, even after
   * compaction_end already cleared the marker (a fatal parse error can hit the response line
   * itself); cleared once that wait completes.
   */
  releaseManualWait?: () => void;
  childNeedsRotation?: boolean;
  restartingClient?: Promise<void>;
  idleOperationTail?: Promise<void>;
  closed?: boolean;
  cancellingRunId?: string;
  pendingAssistantError?: string;
  suppressRunEvents?: boolean;
}

/** Pi itself is at work. A prompt that waits for its start is not at Pi yet. */
function piIsWorking(record: SessionRecord): boolean {
  return Boolean(record.snapshot.runningRunId || record.snapshot.compacting || record.manualOperation);
}

/** Pi has yet to say what became of a waiting message: queued, dealt with by an extension, or refused. */
function awaitsAnswer(record: SessionRecord): boolean {
  return record.queue.some((entry) => entry.at === "written");
}

function emptyQueueCounts(): Record<SessionMessageDeliveryMode, number> {
  return { steer: 0, followUp: 0 };
}

export class PiRpcDriver implements SessionDriver {
  private readonly paths: ValidatedLabPaths;
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly opening = new Map<string, Promise<SessionSnapshot>>();
  private readonly listeners = new Map<string, Set<SessionEventListener>>();
  private readonly closingClients = new Set<Promise<void>>();

  constructor(private readonly options: PiRpcDriverOptions) {
    this.paths = validateLabPaths(options);
  }

  async createSession(workspace: WorkspaceRef, options?: CreateSessionOptions): Promise<SessionSnapshot> {
    this.assertWorkspacePathAllowed(workspace.path);
    const client = this.createClient(workspace);
    try {
      let state = await client.sendCommand({ type: "get_state" }, `get-state-${randomUUID()}`);
      if (!state.success) throw new Error(state.error ?? "RPC get_state failed");
      const sessionId = sessionIdFromState(state.data);
      if (!sessionId) throw new Error("RPC get_state did not return a Pi session ID");

      if (options?.initialModel) {
        const modelResponse = await client.sendCommand({ type: "set_model", provider: options.initialModel.provider, modelId: options.initialModel.modelId }, `set-model-${randomUUID()}`);
        if (!modelResponse.success) throw new Error(modelResponse.error ?? "RPC set_model failed");
      }
      if (options?.initialThinkingLevel) {
        const thinkingResponse = await client.sendCommand({ type: "set_thinking_level", level: options.initialThinkingLevel }, `set-thinking-${randomUUID()}`);
        if (!thinkingResponse.success) throw new Error(thinkingResponse.error ?? "RPC set_thinking_level failed");
      }
      if (options?.initialModel || options?.initialThinkingLevel) {
        // pi may use another level than the one asked for, or an extension another model; only get_state says so.
        state = await client.sendCommand({ type: "get_state" }, `chosen-state-${randomUUID()}`);
        if (!state.success) throw new Error(state.error ?? "RPC get_state failed");
      }

      const ref = { workspaceId: workspace.workspaceId, sessionId };
      const stateConfig = sessionConfigFromState(state.data);
      const compacting = compactingFromState(state.data, this.now());
      const snapshot = this.makeSnapshot(ref, workspace, {
        title: options?.title ?? sessionNameFromState(state.data) ?? "RPC Session",
        status: compacting ? "running" : "idle",
        ...(compacting ? { compacting } : {}),
        config: {
          ...(options?.initialModel ? { provider: options.initialModel.provider, modelId: options.initialModel.modelId } : {}),
          ...(stateConfig ?? {}),
        },
      });
      const record: SessionRecord = {
        ref,
        workspace,
        client,
        snapshot,
        transcriptText: "",
        queue: [],
        piQueueCounts: emptyQueueCounts(),
        questions: new Map(),
        clientGeneration: 0,
        unsubscribeClient: () => undefined,
      };
      this.sessions.set(this.key(ref), record);
      record.unsubscribeClient = this.subscribeToClient(record, client, record.clientGeneration);
      this.emit(ref, { type: "sessionOpened", sessionRef: ref, timestamp: this.now(), snapshot });
      return snapshot;
    } catch (error) {
      void this.closeClient(client);
      throw error;
    }
  }

  async openSession(sessionRef: SessionRef, storedUpdatedAt?: string): Promise<SessionSnapshot> {
    const existing = this.sessions.get(this.key(sessionRef));
    if (existing) {
      this.emit(sessionRef, { type: "sessionOpened", sessionRef, timestamp: this.now(), snapshot: existing.snapshot });
      return existing.snapshot;
    }
    // A second request waits for the first: a second pi would take the thread over in the middle of a message.
    const key = this.key(sessionRef);
    const opening = this.opening.get(key) ?? this.startSession(sessionRef, storedUpdatedAt).finally(() => this.opening.delete(key));
    this.opening.set(key, opening);
    return opening;
  }

  private async startSession(sessionRef: SessionRef, storedUpdatedAt?: string): Promise<SessionSnapshot> {
    this.assertExistingLabSessionId(sessionRef.sessionId);
    const workspacePath = this.options.allowRealWorkspace && path.isAbsolute(sessionRef.workspaceId)
      ? sessionRef.workspaceId
      : this.paths.labWorkspace;
    const workspace: WorkspaceRef = { workspaceId: sessionRef.workspaceId, path: workspacePath, displayName: path.basename(workspacePath) || "RPC Workspace" };
    const client = this.createClient(workspace, sessionRef.sessionId, { ensureSessionId: true });
    try {
      const state = await client.sendCommand({ type: "get_state" }, `open-state-${sessionRef.sessionId}`);
      if (!state.success) throw new Error(state.error ?? "RPC get_state failed");
      const stateConfig = sessionConfigFromState(state.data);
      const compacting = compactingFromState(state.data, this.now());

      const snapshot = this.makeSnapshot(sessionRef, workspace, {
        title: sessionNameFromState(state.data) ?? "RPC Session",
        status: compacting ? "running" : "idle",
        ...(compacting ? { compacting } : {}),
        // Opening a stored conversation is a read, not a new update.
        ...(storedUpdatedAt ? { updatedAt: storedUpdatedAt } : {}),
        ...(stateConfig ? { config: this.checkedAgainstFile(sessionRef.sessionId, stateConfig, isVirtualInState(state.data)) } : {}),
      });
      const record: SessionRecord = {
        ref: sessionRef,
        workspace,
        client,
        snapshot,
        transcriptText: "",
        queue: [],
        piQueueCounts: emptyQueueCounts(),
        questions: new Map(),
        clientGeneration: 0,
        unsubscribeClient: () => undefined,
      };
      this.sessions.set(this.key(sessionRef), record);
      record.unsubscribeClient = this.subscribeToClient(record, client, record.clientGeneration);
      this.emit(sessionRef, { type: "sessionOpened", sessionRef, timestamp: this.now(), snapshot });
      return snapshot;
    } catch (error) {
      void this.closeClient(client);
      throw error;
    }
  }

  archiveSession(_sessionRef: SessionRef): Promise<void> {
    return Promise.reject(new Error("archiveSession is not supported by the RPC prototype"));
  }

  unarchiveSession(_sessionRef: SessionRef): Promise<void> {
    return Promise.reject(new Error("unarchiveSession is not supported by the RPC prototype"));
  }

  async sendUserMessage(sessionRef: SessionRef, input: SessionMessageInput): Promise<void> {
    const record = this.requireSession(sessionRef);
    assertModelAvailable(record);
    if (input.deliverAs) {
      if (record.snapshot.status !== "running") throw new Error("RPC steering and follow-up messages require a running session");
      record.queue.push({ message: queuedMessageFromInput(input, input.deliverAs, this.now()), at: "here" });
      this.publishQueue(record);
      this.handWaitingToPi(record);
      return;
    }
    if (record.pendingStart || record.snapshot.runningRunId) {
      throw new Error("RPC session is already running; re-entrant prompts are not supported by the prototype");
    }
    const start = this.reserveStart(record, input);
    const failure = await this.runStart(record, start);
    if (!failure) return;
    this.endStart(record, start);
    throw failure;
  }

  /** The thread is busy from here on, before Pi has anything. */
  private reserveStart(record: SessionRecord, input: SessionMessageInput): PendingStart {
    const start: PendingStart = { runId: randomUUID(), input };
    record.pendingStart = start;
    record.snapshot = { ...record.snapshot, status: "running", updatedAt: this.now() };
    this.emitSnapshot(record);
    return start;
  }

  /** Resolves once the prompt is written, with the reason if it could not be. A start stopped or closed meanwhile was dealt with there. */
  private async runStart(record: SessionRecord, start: PendingStart): Promise<Error | undefined> {
    try {
      await this.enqueueIdleOperation(record, () => this.startPrompt(record, start));
    } catch (error) {
      if (record.pendingStart === start) return error instanceof Error ? error : new Error(String(error));
    }
    return undefined;
  }

  /** Takes a reservation back: what waited behind it goes back to him, and the thread is free. */
  private endStart(record: SessionRecord, start: PendingStart, options: { returnStart?: boolean } = {}): void {
    delete record.pendingStart;
    this.giveBack(record, options.returnStart ? start.input : undefined);
    record.snapshot = { ...record.snapshot, status: "idle", updatedAt: this.now() };
    this.emitSnapshot(record, start.runId);
  }

  /**
   * Normal prompt path. Resolves once the command is dispatched (app-level acceptance);
   * Pi acknowledges only after preflight, which may wait behind automatic compaction, so
   * that acknowledgement has no deadline and its failure surfaces as a runFailed event.
   */
  private async startPrompt(record: SessionRecord, start: PendingStart): Promise<void> {
    if (record.pendingStart !== start) return;
    await this.rotateChildBeforePrompt(record);
    // Stop may have come while Pi was started anew.
    if (record.pendingStart !== start) return;
    assertModelAvailable(record);
    if (record.snapshot.runningRunId) {
      throw new Error("RPC session became active while preparing a prompt");
    }
    const { runId, input } = start;
    const message = this.textForPi(input);
    delete record.pendingStart;
    record.turnBegan = false;
    // Only an agent_settled after Pi's agent_start ends this run: a late one of a failed run must not complete it.
    record.snapshot = { ...record.snapshot, status: "running", runningRunId: runId, updatedAt: this.now() };
    record.transcriptText += `${record.transcriptText ? "\n" : ""}User: ${input.text}\nAssistant: `;
    this.emitSnapshot(record);

    record.client
      .sendCommand({ type: "prompt", message, images: imageAttachments(input) }, `prompt-${runId}`, NO_RPC_DEADLINE)
      .then(
        (response) => {
          if (!response.success) this.failAcceptedRun(record, runId, response.error ?? "RPC prompt failed", input);
          else if ((response.data as { disposition?: unknown } | undefined)?.disposition === "handled") void this.endHandledRun(record, runId);
        },
        (error) => this.failAcceptedRun(record, runId, error instanceof Error ? error.message : String(error)),
      );
    this.handWaitingToPi(record);
  }

  /** Pi takes text and pictures only, so a file goes as its path, which it can open itself. */
  private textForPi(input: { readonly text: string; readonly attachments?: readonly SessionAttachment[] }): string {
    const files = (input.attachments ?? []).flatMap((attachment) => (attachment.kind === "file" ? [attachment.fsPath] : []));
    if (files.length === 0) return input.text;
    const { piBin } = this.options;
    const lines = files.map((file) => `Attached file: ${isWslPiExecutable(piBin) ? translateWindowsPathForWsl(piBin, file) : file}`);
    return [...(input.text ? [input.text, ""] : []), ...lines].join("\n");
  }

  /**
   * An extension dealt with the prompt, and Pi sends no end for that. If it started a turn of its own, that turn's end is
   * the end; Pi says so in its state, even when the turn begins only after this answer.
   */
  private async endHandledRun(record: SessionRecord, runId: string): Promise<void> {
    const state = await record.client.sendCommand({ type: "get_state" }, `handled-state-${randomUUID()}`).catch(() => undefined);
    const streaming = (state?.data as { isStreaming?: unknown } | undefined)?.isStreaming === true;
    if (record.snapshot.runningRunId !== runId || record.cancellingRunId === runId || record.turnBegan || streaming) return;
    if (awaitsAnswer(record)) {
      record.heldEnd = () => void this.endHandledRun(record, runId);
      return;
    }
    this.closeQuestions(record);
    const { runningRunId: _runningRunId, ...rest } = record.snapshot;
    record.snapshot = { ...rest, status: "idle", updatedAt: this.now() };
    this.emitSnapshot(record, runId);
    this.startNextWaiting(record);
  }

  /** Fails a run only while it is still the active one; a run ended by events is left alone. `refused` is what pi said no to. */
  private failAcceptedRun(record: SessionRecord, runId: string, message: string, refused?: SessionMessageInput): void {
    if (record.snapshot.runningRunId !== runId) {
      // His Stop was quicker than Pi's no, which still says that Pi never took the message.
      if (refused) this.emitReturned(record, [queuedMessageFromInput(refused, "followUp", this.now())]);
      return;
    }
    // Pi's no arriving in the middle of his own Stop is that stop, not a failure.
    if (record.cancellingRunId === runId) return this.endRun(record, runId, { cancelled: true, ...(refused ? { refused } : {}) });
    this.endRun(record, runId, { message, ...(refused ? { refused } : {}) });
  }

  /**
   * Hands what waits here to Pi's queue, of each kind the next one only after Pi's answer to the one before: Pi works on
   * several commands at once, so nothing else tells which got into its queue first.
   */
  private handWaitingToPi(record: SessionRecord): void {
    const { runningRunId } = record.snapshot;
    // Held while Pi is started or compacts by hand (its follow_up queue would park the message forever), and while a Stop takes effect.
    if (!runningRunId || record.cancellingRunId === runningRunId || record.heldEnd) return;
    const taken = new Set<SessionMessageDeliveryMode>();
    for (const entry of [...record.queue]) {
      const { mode } = entry.message;
      if (entry.at === "pi" || taken.has(mode)) continue;
      taken.add(mode);
      if (entry.at === "here") void this.handToPi(record, entry);
    }
  }

  /** An extension may ask him something before Pi answers, so there is no deadline. */
  private async handToPi(record: SessionRecord, entry: QueuedEntry): Promise<void> {
    entry.at = "written";
    const { message } = entry;
    const commandType = message.mode === "steer" ? "steer" : "follow_up";
    let refusal: string | undefined;
    let disposition: unknown;
    try {
      const command = { type: commandType, message: this.textForPi(message), images: imageAttachments(message) };
      const response = await record.client.sendCommand(command, `${commandType}-${message.id}`, NO_RPC_DEADLINE);
      if (!response.success) refusal = response.error ?? `RPC ${commandType} failed`;
      disposition = (response.data as { disposition?: unknown } | undefined)?.disposition;
    } catch (error) {
      refusal = error instanceof Error ? error.message : String(error);
    }
    // Otherwise it was taken up by Pi or given back meanwhile, and has its place already.
    if (record.queue.includes(entry)) {
      if (refusal !== undefined) this.rejectHandOff(record, entry, refusal);
      else if (disposition === "handled") this.takeOut(record, [entry]);
      else entry.at = "pi";
    }
    const { heldEnd } = record;
    if (heldEnd && !awaitsAnswer(record)) {
      delete record.heldEnd;
      heldEnd();
      return;
    }
    this.handWaitingToPi(record);
  }

  private rejectHandOff(record: SessionRecord, entry: QueuedEntry, message: string): void {
    this.emitReturned(record, [entry.message]);
    this.takeOut(record, [entry]);
    this.emit(record.ref, {
      type: "hostUiRequest",
      sessionRef: record.ref,
      timestamp: this.now(),
      ...(record.snapshot.runningRunId ? { runId: record.snapshot.runningRunId } : {}),
      request: { kind: "notify", requestId: randomUUID(), message: `Queued message was not accepted: ${message}`, level: "error" },
    });
  }

  /** These wait no longer. */
  private takeOut(record: SessionRecord, entries: readonly QueuedEntry[]): void {
    record.queue = record.queue.filter((entry) => !entries.includes(entry));
    this.publishQueue(record);
  }

  private emitReturned(record: SessionRecord, messages: readonly SessionQueuedMessage[]): void {
    if (messages.length > 0) this.emit(record.ref, { type: "messagesReturned", sessionRef: record.ref, timestamp: this.now(), messages });
  }

  /** Everything Pi hasn't taken goes back to him, once: nothing stays here that could still be sent. The caller publishes the snapshot. */
  private giveBack(record: SessionRecord, first?: SessionMessageInput): void {
    const messages = record.queue.map((entry) => entry.message);
    if (first) messages.unshift(queuedMessageFromInput(first, "followUp", this.now()));
    record.queue = [];
    record.piQueueCounts = emptyQueueCounts();
    const { queuedMessages: _queuedMessages, ...rest } = record.snapshot;
    record.snapshot = rest;
    this.emitReturned(record, messages);
  }

  private publishQueue(record: SessionRecord): void {
    const { queuedMessages: _queuedMessages, ...rest } = record.snapshot;
    record.snapshot =
      record.queue.length > 0
        ? { ...rest, queuedMessages: record.queue.map((entry) => entry.message), updatedAt: this.now() }
        : { ...rest, updatedAt: this.now() };
    this.emitSnapshot(record);
  }

  /** The run a reserved start will have is named by the event alone; `runId` also names a run that ends without a finished reply. */
  private emitSnapshot(record: SessionRecord, runId = record.snapshot.runningRunId ?? record.pendingStart?.runId): void {
    this.emit(record.ref, {
      type: "sessionUpdated",
      sessionRef: record.ref,
      timestamp: this.now(),
      ...(runId ? { runId } : {}),
      snapshot: record.snapshot,
    });
  }

  /** What still waits once Pi is at rest: the first goes out as the next prompt, the others follow it into Pi's queue. */
  private startNextWaiting(record: SessionRecord): void {
    if (record.closed || record.pendingStart || piIsWorking(record)) return;
    // What this Pi has parked is sent again, so its copies must end with it.
    if (record.queue.some((entry) => entry.at === "pi")) record.childNeedsRotation = true;
    for (const entry of record.queue) entry.at = "here";
    const first = record.queue.shift();
    if (!first) return;
    const { message } = first;
    const start = this.reserveStart(record, { id: message.id, text: message.text, ...(message.attachments ? { attachments: message.attachments } : {}) });
    this.publishQueue(record);
    this.emit(record.ref, { type: "queuedMessageStarted", sessionRef: record.ref, timestamp: this.now(), runId: start.runId, message });
    void this.runStart(record, start).then((failure) => {
      if (!failure) return;
      this.endStart(record, start, { returnStart: true });
      this.emit(record.ref, { type: "runFailed", sessionRef: record.ref, timestamp: this.now(), runId: start.runId, error: { message: failure.message } });
    });
  }

  replaceQueuedMessages(_sessionRef: SessionRef, _messages: readonly SessionQueuedMessage[]): Promise<void> {
    return Promise.reject(new Error("replaceQueuedMessages is not supported by the RPC prototype"));
  }

  async cancelCurrentRun(sessionRef: SessionRef): Promise<void> {
    let record = this.requireSession(sessionRef);
    const { pendingStart } = record;
    if (pendingStart && !piIsWorking(record)) {
      // Nothing ran yet, so no run is reported as stopped.
      this.endStart(record, pendingStart, { returnStart: true });
      return;
    }
    // Before any wait, so that nothing he sends from now on still goes to Pi.
    const runId = record.snapshot.runningRunId;
    if (runId) record.cancellingRunId = runId;
    else if (record.queue.length > 0) {
      this.giveBack(record);
      this.emitSnapshot(record);
    }
    record = await this.waitForClientRestart(record);
    const { client } = record;
    try {
      const response = await client.sendCommand({ type: "abort" }, `abort-${randomUUID()}`);
      if (!response.success) throw new Error(response.error ?? "RPC abort failed");
      if (runId && record.snapshot.runningRunId === runId) this.endRun(record, runId, { cancelled: true });
    } catch (error) {
      // The run has ended by itself, and he may have sent the next message already.
      if (runId && record.snapshot.runningRunId !== runId) return;
      const message = error instanceof Error ? error.message : String(error);
      if (runId) this.failRun(record, runId, message);
      void this.closeClient(client);
      throw error;
    }
  }

  async setSessionModel(sessionRef: SessionRef, selection: SessionModelSelection): Promise<SessionConfig> {
    const record = this.requireSession(sessionRef);
    return this.enqueueIdleOperation(record, async () => {
      const current = await this.prepareIdleClientForMutation(record);
      const response = await current.client.sendCommand({ type: "set_model", provider: selection.provider, modelId: selection.modelId }, `set-model-${randomUUID()}`);
      if (!response.success) throw new Error(response.error ?? "RPC set_model failed");
      return this.takeUpChange(current, { ...withoutUnavailableMark(current.snapshot.config), provider: selection.provider, modelId: selection.modelId });
    });
  }

  async setSessionThinkingLevel(sessionRef: SessionRef, thinkingLevel: string): Promise<SessionConfig> {
    const record = this.requireSession(sessionRef);
    return this.enqueueIdleOperation(record, async () => {
      const current = await this.prepareIdleClientForMutation(record);
      assertModelAvailable(current);
      const response = await current.client.sendCommand({ type: "set_thinking_level", level: thinkingLevel }, `set-thinking-${randomUUID()}`);
      if (!response.success) throw new Error(response.error ?? "RPC set_thinking_level failed");
      return this.takeUpChange(current, current.snapshot.config ?? {});
    });
  }

  /**
   * After pi took a model or level: what pi has now. It may be another level than the one asked for, or an extension may have
   * picked another model, and only get_state says so. Without that answer the change stands, with no level.
   */
  private async takeUpChange(record: SessionRecord, { thinkingLevel: _before, ...config }: SessionConfig): Promise<SessionConfig> {
    const state = await record.client.sendCommand({ type: "get_state" }, `changed-state-${randomUUID()}`).catch(() => undefined);
    const now: SessionConfig = { ...config, ...(state?.success ? sessionConfigFromState(state.data) : {}) };
    this.updateConfig(record, now);
    return now;
  }

  async renameSession(sessionRef: SessionRef, title: string): Promise<void> {
    const record = this.requireSession(sessionRef);
    const applyName = async (current: SessionRecord) => {
      const response = await current.client.sendCommand({ type: "set_session_name", name: title }, `set-name-${randomUUID()}`);
      if (!response.success) throw new Error(response.error ?? "RPC set_session_name failed");
      current.snapshot = { ...current.snapshot, title };
      this.emit(sessionRef, { type: "sessionUpdated", sessionRef, timestamp: this.now(), snapshot: current.snapshot });
    };
    // pi applies set_session_name at any time, also during a run (dist/modes/rpc/rpc-mode.js). Waiting for an
    // idle child made a rename during the first run fail ("must wait for it to finish"), losing the auto-title.
    if (record.snapshot.status === "running") {
      return applyName(await this.waitForClientRestart(record));
    }
    return this.enqueueIdleOperation(record, async () => applyName(await this.prepareIdleClientForMutation(record)));
  }

  /**
   * Manual compaction. Resolves at app-level acceptance; the session stays busy (no run id)
   * and the idle-operation tail stays occupied until Pi's response so a sequenced prompt
   * cannot reach Pi mid-compaction. Outcome, tokens and errors arrive via compaction_end.
   */
  compactSession(sessionRef: SessionRef, customInstructions?: string): Promise<void> {
    const record = this.requireSession(sessionRef);
    return new Promise<void>((resolveAccepted, rejectAccepted) => {
      void this.enqueueIdleOperation(record, async () => {
        const token = randomUUID();
        let current: SessionRecord;
        let pending: Promise<RpcResponse>;
        let release: () => void = () => undefined;
        const terminated = new Promise<void>((resolve) => {
          release = resolve;
        });
        try {
          current = await this.prepareIdleClientForMutation(record);
          assertModelAvailable(current);
          current.manualOperation = { token };
          current.releaseManualWait = release;
          current.snapshot = { ...current.snapshot, status: "running", updatedAt: this.now() };
          this.emitSnapshot(current);
          pending = current.client.sendCommand(
            { type: "compact", ...(customInstructions ? { customInstructions } : {}) },
            `compact-${token}`,
            NO_RPC_DEADLINE,
          );
        } catch (error) {
          rejectAccepted(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        resolveAccepted();
        let failure: string | undefined;
        try {
          // A terminal failure (transport closed, fatal parse error) releases this wait even
          // when the command promise can never settle, so later operations are not stuck.
          pending.catch(() => undefined);
          const response = await Promise.race([pending, terminated.then(() => undefined)]);
          if (response && !response.success) failure = response.error ?? "RPC compact failed";
        } catch (error) {
          failure = error instanceof Error ? error.message : String(error);
        } finally {
          if (current.releaseManualWait === release) delete current.releaseManualWait;
        }
        if (current.manualOperation?.token === token) {
          // No compaction_end (or transport failure) reported this operation: fail it exactly once.
          this.failRun(current, randomUUID(), failure ?? "RPC compact finished without a compaction_end event");
        }
      });
    });
  }

  async reloadSession(sessionRef: SessionRef): Promise<boolean> {
    const record = this.requireSession(sessionRef);
    const isLeftAlone = () => {
      // Pi reads prompts, skills and extensions when it starts.
      record.childNeedsRotation = true;
      return piIsWorking(record) || record.questions.size > 0;
    };
    // Before the queue too, where it would wait for the end of a compaction.
    if (isLeftAlone()) return false;
    return this.enqueueIdleOperation(record, async () => {
      if (isLeftAlone()) return false;
      const current = await this.prepareIdleClientForMutation(record);
      const state = await current.client.sendCommand({ type: "get_state" }, `reload-${randomUUID()}`);
      if (!state.success) throw new Error(state.error ?? "RPC get_state failed");
      current.snapshot = { ...current.snapshot, title: sessionNameFromState(state.data) ?? current.snapshot.title };
      this.emit(sessionRef, { type: "sessionUpdated", sessionRef, timestamp: this.now(), snapshot: current.snapshot });
      return true;
    });
  }

  async getSessionTree(sessionRef: SessionRef): Promise<SessionTreeSnapshot> {
    let record = this.requireSession(sessionRef);
    record = await this.waitForClientRestart(record);
    const response = await record.client.sendCommand({ type: "get_tree" }, `tree-${randomUUID()}`);
    if (!response.success) throw new Error(response.error ?? "RPC get_tree failed");
    const data = response.data as { tree?: unknown; leafId?: unknown } | undefined;
    return {
      roots: mapSessionTreeNodes(data?.tree),
      leafId: typeof data?.leafId === "string" ? data.leafId : null,
    };
  }

  async navigateSessionTree(
    sessionRef: SessionRef,
    targetId: string,
    _options?: NavigateSessionTreeOptions,
  ): Promise<NavigateSessionTreeResult> {
    const record = this.requireSession(sessionRef);
    return this.enqueueIdleOperation(record, async () => {
      const current = await this.prepareIdleClientForMutation(record);
      const response = await current.client.sendCommand({ type: "fork", entryId: targetId }, `fork-${randomUUID()}`);
      if (!response.success) throw new Error(response.error ?? "RPC fork failed");
      const data = response.data as { text?: unknown; cancelled?: unknown } | undefined;
      const cancelled = data?.cancelled === true;
      if (!cancelled) {
        current.snapshot = { ...current.snapshot, updatedAt: this.now() };
        this.emit(sessionRef, { type: "sessionUpdated", sessionRef, timestamp: this.now(), snapshot: current.snapshot });
      }
      return {
        cancelled,
        ...(typeof data?.text === "string" ? { editorText: data.text } : {}),
      };
    });
  }

  async getSessionCommands(sessionRef: SessionRef): Promise<readonly RuntimeCommandRecord[]> {
    let record = this.requireSession(sessionRef);
    record = await this.waitForClientRestart(record);
    const response = await record.client.sendCommand({ type: "get_commands" }, `commands-${randomUUID()}`);
    if (!response.success) throw new Error(response.error ?? "RPC get_commands failed");
    const commands = (response.data as { commands?: RuntimeCommandRecord[] } | undefined)?.commands;
    return Array.isArray(commands) ? commands : [];
  }

  async respondToHostUiRequest(sessionRef: SessionRef, response: HostUiResponse): Promise<void> {
    let record = this.requireSession(sessionRef);
    record = await this.waitForClientRestart(record);
    const rpcResponse = await record.client.sendCommand({ type: "extension_ui_response", id: response.requestId, ...response }, response.requestId);
    if (!rpcResponse.success) throw new Error(rpcResponse.error ?? "RPC extension_ui_response failed");
    clearTimeout(record.questions.get(response.requestId));
    record.questions.delete(response.requestId);
  }

  subscribe(sessionRef: SessionRef, listener: SessionEventListener): Unsubscribe {
    const key = this.key(sessionRef);
    let listeners = this.listeners.get(key);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(key, listeners);
    }
    listeners.add(listener);
    return () => listeners?.delete(listener);
  }

  async closeSession(sessionRef: SessionRef): Promise<void> {
    const key = this.key(sessionRef);
    const record = this.sessions.get(key);
    if (!record) return;
    record.closed = true;
    record.clientGeneration += 1;
    record.unsubscribeClient();
    const closed = this.closeClient(record.client);
    this.sessions.delete(key);
    this.closeQuestions(record);
    const { pendingStart } = record;
    delete record.pendingStart;
    this.giveBack(record, pendingStart?.input);
    this.emit(sessionRef, { type: "sessionClosed", sessionRef, timestamp: this.now(), reason: "manual" });
    await closed;
  }

  /** Resolves when every pi child this driver has closed has ended. */
  async waitForClosedClients(): Promise<void> {
    await Promise.all([...this.closingClients]);
  }

  /**
   * A login was saved, changed or removed. Every open thread gets a fresh pi child before its next message; a reply in
   * progress is left alone. Threads on a logged-out provider wait for a choice, and threads that were waiting for a
   * provider that is back are reopened now.
   */
  async applyLoginChange(change: { readonly providerId: string; readonly loggedOut: boolean }): Promise<void> {
    const reopened: Promise<unknown>[] = [];
    for (const record of this.sessions.values()) {
      record.childNeedsRotation = true;
      const config = record.snapshot.config;
      if (config?.provider !== change.providerId) continue;
      if (change.loggedOut) {
        this.updateConfig(record, { ...config, modelUnavailable: true });
      } else if (config.modelUnavailable) {
        this.updateConfig(record, withoutUnavailableMark(config));
        reopened.push(this.enqueueIdleOperation(record, () => this.prepareIdleClientForMutation(record)));
      }
    }
    await Promise.allSettled(reopened);
  }

  async getSessionContextMessages(sessionRef: SessionRef): Promise<readonly unknown[] | undefined> {
    try {
      const record = await this.waitForClientRestart(this.requireSession(sessionRef));
      const response = await record.client.sendCommand({ type: "get_messages" }, `context-${randomUUID()}`);
      const data = response.data as { messages?: unknown } | undefined;
      return response.success && Array.isArray(data?.messages) ? data.messages : undefined;
    } catch {
      // Missing context must not turn a speculative size check into a failed switch.
      return undefined;
    }
  }

  /** Tokens, cost and context of an open thread. No model call; `undefined` when pi or the thread's file gives nothing, or the two differ. */
  async getSessionUsage(sessionRef: SessionRef): Promise<SessionUsage | undefined> {
    try {
      const record = await this.waitForClientRestart(this.requireSession(sessionRef));
      const response = await record.client.sendCommand({ type: "get_session_stats" }, `usage-${randomUUID()}`);
      const usage = response.success ? usageFromStats(response.data) : undefined;
      const file = this.sessionFile(sessionRef.sessionId);
      if (!usage || !file) return undefined;
      const rows = usageRows(await fs.promises.readFile(file, "utf8"));
      if (!addsUp(rows, usage)) return undefined;
      // pi measures against the model it runs; that is another one while the thread's own is unavailable.
      const { context: _context, ...withoutContext } = usage;
      return { ...(record.snapshot.config?.modelUnavailable ? withoutContext : usage), rows };
    } catch {
      return undefined;
    }
  }

  /** What Pi's file has of the thread, without a Pi. */
  getSavedTranscript(sessionRef: SessionRef): readonly SessionTranscriptItem[] {
    return transcriptFromLocalSessionFile(this.paths.sessionDir, sessionRef.sessionId);
  }

  async getTranscript(sessionRef: SessionRef): Promise<readonly SessionTranscriptItem[]> {
    const localTranscript = this.getSavedTranscript(sessionRef);
    if (localTranscript.length > 0) return localTranscript;

    let record = this.sessions.get(this.key(sessionRef));
    if (!record) {
      await this.openSession(sessionRef);
      record = this.requireSession(sessionRef);
    }
    record = await this.waitForClientRestart(record);
    const messagesResponse = await record.client.sendCommand({ type: "get_messages" }, `messages-${randomUUID()}`);
    if (messagesResponse.success) {
      const transcript = transcriptFromRpcMessages(messagesResponse.data);
      if (transcript.length > 0) return transcript;
    }

    const response = await record.client.sendCommand({ type: "get_last_assistant_text" }, `last-${randomUUID()}`);
    const assistantText = response.success ? String((response.data as { text?: unknown } | undefined)?.text ?? "") : "";
    return assistantText
      ? [{ kind: "message", role: "assistant", text: assistantText, createdAt: new Date(0).toISOString(), id: randomUUID() }]
      : [];
  }

  private createClient(workspace: WorkspaceRef, sessionId?: string, options: { ensureSessionId?: boolean } = {}): RpcClientLike {
    if (this.options.rpcClientFactory) {
      return this.options.rpcClientFactory({ workspace, paths: this.paths, ...(sessionId ? { sessionId } : {}) });
    }
    const cwd = this.options.allowRealWorkspace ? workspace.path : this.paths.labWorkspace;
    // Starting Pi there would only say "ENOENT" or "EPIPE".
    if (folderIsGone(cwd)) throw new Error(`The folder ${cwd} isn't there. Put it back, or open the project from where it is now.`);
    return spawnPiRpcClient({
      piBin: this.options.piBin,
      cwd,
      agentDir: this.paths.agentDir,
      sessionDir: this.paths.sessionDir,
      // An exact session reopen must restore its own saved model/thinking
      // selection. Supplying launch-level defaults here can override that
      // state before Pi reads the session JSONL.
      ...(!options.ensureSessionId && this.options.provider ? { provider: this.options.provider } : {}),
      ...(!options.ensureSessionId && this.options.model ? { model: this.options.model } : {}),
      noTools: this.options.noTools ?? true,
      noContextFiles: this.options.noContextFiles ?? true,
      noExtensions: this.options.noExtensions ?? true,
      noSkills: this.options.noSkills ?? true,
      noPromptTemplates: this.options.noPromptTemplates ?? true,
      noThemes: this.options.noThemes ?? true,
      ...(this.options.noExtensions === false && this.options.extensionPaths?.length ? { extensionPaths: this.options.extensionPaths } : {}),
      ...(options.ensureSessionId && sessionId ? { sessionId } : {}),
      ...(this.options.onStderr ? { onStderr: this.options.onStderr } : {}),
    }) as RpcClient;
  }

  private subscribeToClient(record: SessionRecord, client: RpcClientLike, generation: number): Unsubscribe {
    return client.onEvent((event) => this.handleRpcEvent(record.ref, client, generation, event));
  }

  private enqueueIdleOperation<T>(record: SessionRecord, operation: () => Promise<T>): Promise<T> {
    const previous = record.idleOperationTail ?? Promise.resolve();
    const queued = previous.then(operation, operation);
    record.idleOperationTail = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  }

  private async waitForClientRestart(record: SessionRecord): Promise<SessionRecord> {
    if (record.restartingClient) await record.restartingClient;
    return this.requireSession(record.ref);
  }

  private async prepareIdleClientForMutation(record: SessionRecord): Promise<SessionRecord> {
    // A start reserved after this change waits behind it.
    if (!piIsWorking(record)) await this.rotateChildBeforePrompt(record);
    const current = await this.waitForClientRestart(record);
    if (piIsWorking(current)) {
      throw new Error("RPC session is running; session configuration changes must wait for it to finish");
    }
    return current;
  }

  private async rotateChildBeforePrompt(record: SessionRecord): Promise<void> {
    if (!record.childNeedsRotation) return;
    if (!record.restartingClient) {
      const restart = this.replaceIdleClient(record);
      record.restartingClient = restart;
      void restart.then(
        () => {
          if (record.restartingClient === restart) delete record.restartingClient;
        },
        () => {
          if (record.restartingClient === restart) delete record.restartingClient;
        },
      );
    }
    await record.restartingClient;
  }

  private async replaceIdleClient(record: SessionRecord): Promise<void> {
    if (piIsWorking(record)) {
      throw new Error("Cannot replace an active Pi RPC child");
    }

    const replacement = this.createClient(record.workspace, record.ref.sessionId, { ensureSessionId: true });
    try {
      const state = await replacement.sendCommand({ type: "get_state" }, `replace-state-${randomUUID()}`);
      if (!state.success) throw new Error(state.error ?? "Replacement Pi RPC get_state failed");
      const restoredSessionId = sessionIdFromState(state.data);
      if (restoredSessionId !== record.ref.sessionId) {
        throw new Error(`Replacement Pi RPC session mismatch: expected ${record.ref.sessionId}, got ${restoredSessionId ?? "none"}`);
      }
      const restoredConfig = await this.configForReplacement(record, replacement, sessionConfigFromState(state.data), isVirtualInState(state.data));

      if (this.sessions.get(this.key(record.ref)) !== record || record.closed) {
        throw new Error("RPC session closed while replacing its Pi child");
      }
      if (record.snapshot.runningRunId) {
        throw new Error("RPC session became active while replacing its Pi child");
      }

      const previousClient = record.client;
      const previousUnsubscribe = record.unsubscribeClient;
      const replacementGeneration = record.clientGeneration + 1;
      const replacementUnsubscribe = this.subscribeToClient(record, replacement, replacementGeneration);
      record.client = replacement;
      record.unsubscribeClient = replacementUnsubscribe;
      record.clientGeneration = replacementGeneration;
      record.piQueueCounts = emptyQueueCounts();
      delete record.childNeedsRotation;
      // Late events can only come from the previous child; the new one may ask something before its first turn.
      delete record.suppressRunEvents;
      this.closeQuestions(record);
      const markChanged = record.snapshot.config?.modelUnavailable !== restoredConfig?.modelUnavailable;
      if (restoredConfig) {
        record.snapshot = { ...record.snapshot, config: restoredConfig };
      }
      previousUnsubscribe();
      void this.closeClient(previousClient);
      if (markChanged) this.emitSnapshot(record);
    } catch (error) {
      void this.closeClient(replacement);
      throw error;
    }
  }

  /**
   * The model a thread has after its pi child was replaced. pi quietly opens a thread on another model when the
   * thread's own one is gone, so what it reports is compared with what the thread had.
   */
  private async configForReplacement(
    record: SessionRecord,
    replacement: RpcClientLike,
    restored: SessionConfig | undefined,
    restoredIsVirtual: boolean,
  ): Promise<SessionConfig | undefined> {
    const previous = record.snapshot.config;
    // Marked by a log-out: stays marked, even if a key outside pi's logins could still run the same model.
    if (previous?.modelUnavailable) return previous;
    if (!restored) return previous;
    if (!this.sessionFile(record.ref.sessionId)) {
      return this.restoreUnsentChoice(replacement, previous, restored);
    }
    if (sameModel(previous, restored)) return { ...previous, ...restored };
    return this.checkedAgainstFile(record.ref.sessionId, { ...previous, ...restored }, restoredIsVirtual, previous?.thinkingLevel);
  }

  /** pi keeps no file for a thread before its first reply, so the model and thinking level picked in it are set again. */
  private async restoreUnsentChoice(
    replacement: RpcClientLike,
    previous: SessionConfig | undefined,
    restored: SessionConfig,
  ): Promise<SessionConfig> {
    if (!previous?.provider || !previous.modelId) return { ...previous, ...restored };
    const isBack = (config: SessionConfig | undefined) =>
      sameModel(previous, config) && (!previous.thinkingLevel || previous.thinkingLevel === config?.thinkingLevel);
    if (isBack(restored)) return previous;
    if (!sameModel(previous, restored)) {
      const response = await replacement.sendCommand(
        { type: "set_model", provider: previous.provider, modelId: previous.modelId },
        `restore-model-${randomUUID()}`,
      );
      if (!response.success) return { ...previous, modelUnavailable: true };
    }
    if (previous.thinkingLevel) {
      await replacement.sendCommand(
        { type: "set_thinking_level", level: previous.thinkingLevel },
        `restore-thinking-${randomUUID()}`,
      );
    }
    // Only pi's state says what it has now; the message must not go to another model.
    const state = await replacement.sendCommand({ type: "get_state" }, `restored-state-${randomUUID()}`);
    return isBack(state.success ? sessionConfigFromState(state.data) : undefined) ? previous : { ...previous, modelUnavailable: true };
  }

  /** Compares the model pi reports with the one the thread's file records; if they differ, the thread's own is kept and marked. */
  private checkedAgainstFile(sessionId: string, reported: SessionConfig, isVirtual: boolean, thinkingLevel?: string): SessionConfig {
    const file = this.sessionFile(sessionId);
    const { own, chosenBefore } = file ? recordedModels(file) : {};
    if (!own || sameModel(own, reported) || (isVirtual && sameModel(chosenBefore, reported))) return reported;
    return { ...reported, ...own, ...(thinkingLevel ? { thinkingLevel } : {}), modelUnavailable: true };
  }

  private sessionFile(sessionId: string): string | undefined {
    try {
      const name = fs.readdirSync(this.paths.sessionDir).find((entry) => entry.endsWith(`_${sessionId}.jsonl`));
      return name ? path.join(this.paths.sessionDir, name) : undefined;
    } catch {
      return undefined;
    }
  }

  private updateConfig(record: SessionRecord, config: SessionConfig): void {
    record.snapshot = { ...record.snapshot, config };
    this.emitSnapshot(record);
  }

  private trackQuestion(record: SessionRecord, request: HostUiRequest): void {
    if (!isExtensionUiDialogRequest(request)) return;
    const { requestId } = request;
    const timeoutMs = "timeoutMs" in request ? request.timeoutMs : undefined;
    record.questions.set(requestId, timeoutMs ? setTimeout(() => this.closeQuestions(record, requestId), timeoutMs) : undefined);
  }

  /** Nobody waits for the answer any more: one question, or all of a thread. */
  private closeQuestions(record: SessionRecord, only?: string): void {
    for (const [requestId, timer] of [...record.questions]) {
      if (only && requestId !== only) continue;
      clearTimeout(timer);
      record.questions.delete(requestId);
      this.emit(record.ref, { type: "hostUiRequestClosed", sessionRef: record.ref, timestamp: this.now(), requestId });
    }
  }

  private closeClient(client: RpcClientLike): Promise<void> {
    const closing = Promise.resolve(client.close()).finally(() => this.closingClients.delete(closing));
    this.closingClients.add(closing);
    return closing;
  }

  private handleRpcEvent(sessionRef: SessionRef, client: RpcClientLike, generation: number, event: RpcEvent): void {
    const record = this.sessions.get(this.key(sessionRef));
    if (!record || record.closed || record.client !== client || record.clientGeneration !== generation) return;
    if (event.type === "agent_start") {
      if (record.suppressRunEvents && !record.snapshot.runningRunId) return;
      delete record.suppressRunEvents;
      delete record.heldEnd;
      record.turnBegan = true;
      // Without a run: a command that is already done started this turn.
      const runId = record.snapshot.runningRunId ?? (record.pendingStart ? undefined : randomUUID());
      if (!runId) return;
      record.snapshot = { ...record.snapshot, status: "running", runningRunId: runId, updatedAt: this.now() };
      this.emit(sessionRef, { type: "sessionUpdated", sessionRef, timestamp: this.now(), runId, snapshot: record.snapshot });
      return;
    }
    // Session-level state that outlives any single run is handled ahead of the stale-run gate:
    // a /compact after a stopped run, or preflight compaction of the next prompt, must be visible.
    if (event.type === "compaction_start") {
      this.handleCompactionStart(record, event);
      return;
    }
    if (event.type === "compaction_end") {
      this.handleCompactionEnd(record, event);
      return;
    }
    if (event.type === "queue_update") {
      this.handleQueueUpdate(record, event);
      return;
    }
    const streamFailure = streamFailureMessage(event);
    if (streamFailure && (record.manualOperation || record.releaseManualWait) && !record.snapshot.runningRunId) {
      // Accepted manual work — including a compact still waiting for Pi's acknowledgement after
      // compaction_end — must terminate on a transport/parse failure while the stale-run gate
      // of a previous Stop/failure is active.
      this.failRun(record, randomUUID(), streamFailure);
      return;
    }
    if (record.suppressRunEvents) return;

    if (record.cancellingRunId && record.snapshot.runningRunId === record.cancellingRunId) {
      // A stream failure arriving mid-cancel is the user's own stop landing, not an error.
      if (streamFailure) this.endRun(record, record.cancellingRunId, { cancelled: true });
      return;
    }

    const activeRunId = record.snapshot.runningRunId;
    if (streamFailure) {
      // Accepted manual work counts as active: a dead child can never send its compaction_end.
      if (!activeRunId && !record.manualOperation && (record.pendingStart || isBenignInactiveStreamFailure(streamFailure))) {
        record.childNeedsRotation = true;
        this.closeQuestions(record);
        return;
      }
      this.failRun(record, activeRunId ?? randomUUID(), streamFailure);
      return;
    }

    const finalizedAssistantError = finalizedAssistantMessageFailure(event);
    if (finalizedAssistantError) {
      record.pendingAssistantError = finalizedAssistantError;
      return;
    }
    // The error counts unless Pi tries that answer again or gives a later one.
    if ((event.type === "agent_end" && event.willRetry === true) || isAssistantMessageEnd(event)) delete record.pendingAssistantError;
    if (event.type === "auto_retry_start") {
      this.emit(sessionRef, { type: "assistantMessageCompleted", sessionRef, timestamp: this.now(), ...(activeRunId ? { runId: activeRunId } : {}), discarded: true });
      return;
    }

    if (event.type === "agent_settled") {
      // agent_end may be followed by retry, compaction retry or queued continuations; only
      // Pi's session-level agent_settled ends the run.
      if (!activeRunId || !record.turnBegan) return;
      if (record.pendingAssistantError) {
        this.failRun(record, activeRunId, record.pendingAssistantError);
        return;
      }
      if (awaitsAnswer(record)) {
        record.heldEnd = () => this.handleRpcEvent(sessionRef, client, generation, event);
        return;
      }
      this.closeQuestions(record);
      const { runningRunId: _runningRunId, ...snapshotWithoutRunId } = record.snapshot;
      record.snapshot = { ...snapshotWithoutRunId, status: "idle", updatedAt: this.now() };
      record.childNeedsRotation = true;
    }
    const events = mapRpcEventToSessionDriverEvents(event, {
      sessionRef,
      snapshot: record.snapshot,
      ...(activeRunId ? { runId: activeRunId } : {}),
      now: () => this.now(),
    });
    for (const mapped of events) {
      if (mapped.type === "assistantDelta") record.transcriptText += mapped.text;
      if (mapped.type === "hostUiRequest") this.trackQuestion(record, mapped.request);
      this.emit(sessionRef, mapped);
    }
    // Pi only parks a follow-up that reaches it after the last turn.
    if (event.type === "agent_settled") this.startNextWaiting(record);
  }

  private handleCompactionStart(record: SessionRecord, event: RpcEvent): void {
    const startedAt = this.now();
    const reason = typeof event.reason === "string" ? event.reason : "unknown";
    record.snapshot = { ...record.snapshot, status: "running", compacting: { reason, startedAt }, updatedAt: startedAt };
    this.emitSnapshot(record);
    this.emit(record.ref, {
      type: "compactionStarted",
      sessionRef: record.ref,
      timestamp: startedAt,
      ...(record.snapshot.runningRunId ? { runId: record.snapshot.runningRunId } : {}),
      reason,
      startedAt,
    });
  }

  private handleCompactionEnd(record: SessionRecord, event: RpcEvent): void {
    const endedAt = this.now();
    const compacting = record.snapshot.compacting;
    const reason = typeof event.reason === "string" ? event.reason : compacting?.reason ?? "unknown";
    const startedAt = compacting?.startedAt ?? endedAt;
    const errorMessage = typeof event.errorMessage === "string" ? event.errorMessage : undefined;
    const outcome = event.aborted === true ? "cancelled" : errorMessage ? "failed" : "completed";
    const result = typeof event.result === "object" && event.result !== null ? (event.result as Record<string, unknown>) : undefined;
    const tokensBefore = typeof result?.tokensBefore === "number" ? result.tokensBefore : undefined;
    const estimatedTokensAfter = typeof result?.estimatedTokensAfter === "number" ? result.estimatedTokensAfter : undefined;
    delete record.manualOperation;
    if (outcome !== "completed" && !record.snapshot.runningRunId) {
      const { pendingStart } = record;
      delete record.pendingStart;
      this.giveBack(record, pendingStart?.input);
    }
    const { compacting: _compacting, ...rest } = record.snapshot;
    record.snapshot = { ...rest, status: rest.runningRunId || record.pendingStart ? "running" : "idle", updatedAt: endedAt };
    this.emit(record.ref, {
      type: "compactionEnded",
      sessionRef: record.ref,
      timestamp: endedAt,
      ...(record.snapshot.runningRunId ? { runId: record.snapshot.runningRunId } : {}),
      reason,
      startedAt,
      endedAt,
      outcome,
      ...(errorMessage ? { error: errorMessage } : {}),
      ...(tokensBefore !== undefined ? { tokensBefore } : {}),
      ...(estimatedTokensAfter !== undefined ? { estimatedTokensAfter } : {}),
    });
    this.emitSnapshot(record);
    this.startNextWaiting(record);
  }

  /** Consumption is a decrease in Pi's per-mode count; insertions (increases) remove nothing. */
  private handleQueueUpdate(record: SessionRecord, event: RpcEvent): void {
    const counts: Record<SessionMessageDeliveryMode, number> = {
      steer: Array.isArray(event.steering) ? event.steering.length : 0,
      followUp: Array.isArray(event.followUp) ? event.followUp.length : 0,
    };
    const consumed: QueuedEntry[] = [];
    for (const mode of ["steer", "followUp"] as const) {
      const decrease = record.piQueueCounts[mode] - counts[mode];
      record.piQueueCounts[mode] = counts[mode];
      if (decrease > 0) consumed.push(...record.queue.filter((entry) => entry.at !== "here" && entry.message.mode === mode).slice(0, decrease));
    }
    if (consumed.length === 0) return;
    if (record.pendingAssistantError) {
      // Pi gave up on the message before and goes on with this one: the run doesn't fail, so it is told here.
      this.emit(record.ref, {
        type: "hostUiRequest",
        sessionRef: record.ref,
        timestamp: this.now(),
        ...(record.snapshot.runningRunId ? { runId: record.snapshot.runningRunId } : {}),
        request: { kind: "notify", requestId: randomUUID(), message: record.pendingAssistantError, level: "error" },
      });
      delete record.pendingAssistantError;
    }
    for (const { message } of consumed) {
      this.emit(record.ref, {
        type: "queuedMessageStarted",
        sessionRef: record.ref,
        timestamp: this.now(),
        ...(record.snapshot.runningRunId ? { runId: record.snapshot.runningRunId } : {}),
        message,
      });
    }
    this.takeOut(record, consumed);
  }

  private failRun(record: SessionRecord, runId: string, message: string): void {
    this.endRun(record, runId, { message });
  }

  /**
   * Terminates a run. `cancelled` runs are the user's own stop: same teardown, but
   * reported as `runCancelled` so the UI never paints them as an error.
   */
  private endRun(record: SessionRecord, runId: string, outcome: ({ message: string } | { cancelled: true }) & { refused?: SessionMessageInput }): void {
    // Stale events after a terminated run are ignored, but accepted manual work (marker, or a
    // compact still awaiting its acknowledgement) is live and must end.
    if (record.suppressRunEvents && !record.snapshot.runningRunId && !record.manualOperation && !record.releaseManualWait) return;
    const { pendingStart } = record;
    delete record.pendingStart;
    this.closeQuestions(record);
    this.giveBack(record, "cancelled" in outcome && outcome.refused ? outcome.refused : pendingStart?.input);
    const { runningRunId: _runningRunId, compacting: _compacting, ...snapshotWithoutRunId } = record.snapshot;
    delete record.cancellingRunId;
    delete record.heldEnd;
    delete record.pendingAssistantError;
    delete record.manualOperation;
    record.releaseManualWait?.();
    delete record.releaseManualWait;
    record.suppressRunEvents = true;
    record.snapshot = { ...snapshotWithoutRunId, status: "idle", updatedAt: this.now() };
    record.childNeedsRotation = true;
    this.emit(record.ref, { type: "sessionUpdated", sessionRef: record.ref, timestamp: this.now(), snapshot: record.snapshot });
    this.emit(
      record.ref,
      "cancelled" in outcome
        ? { type: "runCancelled", sessionRef: record.ref, timestamp: this.now(), runId }
        : {
            type: "runFailed",
            sessionRef: record.ref,
            timestamp: this.now(),
            runId,
            error: { message: outcome.message },
            ...(outcome.refused ? { refusedMessage: outcome.refused } : {}),
          },
    );
  }

  private emit(sessionRef: SessionRef, event: SessionDriverEvent): void {
    const listeners = this.listeners.get(this.key(sessionRef));
    if (!listeners) return;
    for (const listener of listeners) void listener(event);
  }

  private requireSession(sessionRef: SessionRef): SessionRecord {
    const record = this.sessions.get(this.key(sessionRef));
    if (!record || record.closed) throw new Error(`RPC session is not open: ${this.key(sessionRef)}`);
    return record;
  }

  private assertWorkspacePathAllowed(workspacePath: string): void {
    if (this.options.allowRealWorkspace) return;
    const resolvedWorkspacePath = canonicalizePath(workspacePath);
    if (!pathContains(this.paths.labWorkspace, resolvedWorkspacePath)) {
      throw new Error(`Workspace path is outside the RPC lab workspace: ${resolvedWorkspacePath}`);
    }
  }

  private assertExistingLabSessionId(sessionId: string): void {
    if (!/^[A-Za-z0-9._-]+$/.test(sessionId) || sessionId.includes("..")) {
      throw new Error(`Invalid RPC lab session id: ${sessionId}`);
    }
    // pi 1.9.0 creates the folder itself only with the first saved thread.
    if (!fs.existsSync(this.paths.sessionDir)) return;
    const files = fs.readdirSync(this.paths.sessionDir, { withFileTypes: true });
    const expectedSuffix = `_${sessionId}.jsonl`;
    const match = files.find((entry) => entry.isFile() && entry.name.endsWith(expectedSuffix));
    // pi writes a thread's file only when its first message is sent, so a thread that never sent one
    // has no file yet. `--session-id` with `--session-dir` opens it, or creates it in this folder.
    if (!match) return;
    const resolved = fs.realpathSync.native(path.join(this.paths.sessionDir, match.name));
    if (!resolved.startsWith(`${this.paths.sessionDir}${path.sep}`)) {
      throw new Error(`RPC lab session resolves outside isolated session dir: ${resolved}`);
    }
  }

  private makeSnapshot(
    ref: SessionRef,
    workspace: WorkspaceRef,
    values: Pick<SessionSnapshot, "title" | "status"> & Partial<Pick<SessionSnapshot, "config" | "runningRunId" | "updatedAt" | "compacting">>,
  ): SessionSnapshot {
    return {
      ref,
      workspace,
      title: values.title,
      status: values.status,
      updatedAt: values.updatedAt ?? this.now(),
      ...(values.config ? { config: values.config } : {}),
      ...(values.runningRunId ? { runningRunId: values.runningRunId } : {}),
      ...(values.compacting ? { compacting: values.compacting } : {}),
    };
  }

  private key(sessionRef: SessionRef): string {
    return `${sessionRef.workspaceId}:${sessionRef.sessionId}`;
  }

  private now(): string {
    return this.options.now?.() ?? new Date().toISOString();
  }
}

export function createPiRpcDriver(options: PiRpcDriverOptions): PiRpcDriver {
  return new PiRpcDriver(options);
}

function sameModel(left: SessionConfig | undefined, right: SessionConfig | undefined): boolean {
  return left?.provider === right?.provider && left?.modelId === right?.modelId;
}

function withoutUnavailableMark(config: SessionConfig | undefined): SessionConfig {
  const { modelUnavailable: _modelUnavailable, ...rest } = config ?? {};
  return rest;
}

function assertModelAvailable(record: SessionRecord): void {
  const config = record.snapshot.config;
  if (!config?.modelUnavailable) return;
  throw new Error(
    `${config.provider}/${config.modelId} isn't available. Reconnect ${config.provider}, or pick another model. Your message was not sent.`,
  );
}

/**
 * The model a thread's file records on its current branch, by pi's own rule (getBranchSelection in virtual-models.js):
 * the later of the last model change and the last answer. A virtual model answers through others, so the choice before
 * the last answer is given too; it counts only for a virtual model.
 */
function recordedModels(file: string): { readonly own?: SessionConfig; readonly chosenBefore?: SessionConfig } {
  let lines: string[];
  try {
    lines = fs.readFileSync(file, "utf8").split("\n");
  } catch {
    return {};
  }
  let own: SessionConfig | undefined;
  let wanted: string | null | undefined;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (!line?.trim() || (wanted && !line.includes(wanted))) continue;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (entry.type === "session" || typeof entry.id !== "string" || (wanted && entry.id !== wanted)) continue;
    if (entry.type === "model_change") {
      const chosen = { provider: String(entry.provider), modelId: String(entry.modelId) };
      return own ? { own, chosenBefore: chosen } : { own: chosen };
    }
    const message = entry.type === "message" ? (entry.message as Record<string, unknown> | undefined) : undefined;
    if (!own && message?.role === "assistant" && message.api !== "pi-virtual") {
      own = { provider: String(message.provider), modelId: String(message.model) };
    }
    if (typeof entry.parentId !== "string") break;
    wanted = entry.parentId;
  }
  return own ? { own } : {};
}

/**
 * Rebuilds a stored session into timeline items. pi records an assistant turn's tool
 * calls as `toolCall` content parts and their results as separate `toolResult`
 * messages keyed by `toolCallId`, so the two are paired here — otherwise a resumed
 * thread shows bare text where the live view showed tool cards and diffs.
 */
function transcriptFromLocalSessionFile(sessionDir: string, sessionId: string): SessionTranscriptItem[] {
  try {
    const entries = fs.readdirSync(sessionDir, { withFileTypes: true });
    const match = entries.find((entry) => entry.isFile() && entry.name.endsWith(`_${sessionId}.jsonl`));
    if (!match) return [];
    const filePath = path.join(sessionDir, match.name);
    const resolved = fs.realpathSync.native(filePath);
    if (!resolved.startsWith(`${sessionDir}${path.sep}`)) return [];

    const items: SessionTranscriptItem[] = [];
    const toolIndexByCallId = new Map<string, number>();
    // Calls whose result was never recorded: their turn's stopReason decides whether
    // they finished or were interrupted. Defaulting them to success would present
    // aborted and failed calls as if they had worked.
    const unresolvedByCallId = new Map<string, string | undefined>();

    for (const line of fs.readFileSync(resolved, "utf8").split(/\n/)) {
      if (!line.trim()) continue;
      let event: unknown;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof event !== "object" || event === null) continue;
      const record = event as Record<string, unknown>;
      if (record.type !== "message" || typeof record.message !== "object" || record.message === null) continue;

      const message = record.message as Record<string, unknown>;
      const entryId = typeof record.id === "string" ? record.id : randomUUID();
      const timestamp = typeof record.timestamp === "string" ? record.timestamp : new Date(0).toISOString();

      if (message.role === "toolResult") {
        const callId = typeof message.toolCallId === "string" ? message.toolCallId : undefined;
        if (!callId) continue;
        const index = toolIndexByCallId.get(callId);
        if (index === undefined) continue;
        unresolvedByCallId.delete(callId);
        const existing = items[index] as SessionTranscriptToolCall;
        // Keep the whole result object, exactly as the live tool_execution_end path
        // does: edit diffs live in `details.diff`, not in the text content, and the
        // renderer reads them from there.
        const output: Record<string, unknown> = {};
        if (message.content !== undefined) output.content = message.content;
        if (message.details !== undefined) output.details = message.details;
        const failed = message.isError === true;
        items[index] = {
          ...existing,
          status: failed ? "error" : "success",
          ...(Object.keys(output).length > 0 ? { output } : {}),
        };
        continue;
      }

      if (message.role === "bashExecution") {
        const command = typeof message.command === "string" ? message.command : "";
        const cancelled = message.cancelled === true;
        const exitCode = typeof message.exitCode === "number" ? message.exitCode : undefined;
        // Namespaced so a pi entry id can never collide with a model-provided
        // tool-call id and produce two rows sharing a key.
        const bashCallId = `bash-exec:${entryId}`;
        const truncated = message.truncated === true;
        items.push({
          kind: "tool",
          id: bashCallId,
          callId: bashCallId,
          toolName: "bash",
          status: cancelled || (exitCode !== undefined && exitCode !== 0) ? "error" : "success",
          label: command ? `bash ${command}`.slice(0, 120) : "bash",
          createdAt: timestamp,
          ...(cancelled
            ? { detail: truncated ? "Cancelled · output truncated" : "Cancelled" }
            : exitCode
              ? { detail: truncated ? `exit ${exitCode} · output truncated` : `exit ${exitCode}` }
              : truncated
                ? { detail: "Output truncated" }
                : {}),
          ...(command ? { input: { command } } : {}),
          ...(message.output !== undefined
            ? {
                output: {
                  content: message.output,
                  ...(truncated ? { truncated: true } : {}),
                  ...(typeof message.fullOutputPath === "string" ? { fullOutputPath: message.fullOutputPath } : {}),
                },
              }
            : {}),
        });
        continue;
      }

      const role = normalizeTranscriptRole(message.role);
      if (!role) continue;

      const text = textFromJsonlContent(message.content).trim();
      if (text) {
        items.push({ kind: "message", role, text, createdAt: timestamp, id: entryId });
      }

      if (role === "assistant" && Array.isArray(message.content)) {
        for (const part of message.content) {
          if (typeof part !== "object" || part === null) continue;
          const partRecord = part as Record<string, unknown>;
          if (partRecord.type !== "toolCall") continue;
          const callId = typeof partRecord.id === "string" ? partRecord.id : randomUUID();
          const toolName = typeof partRecord.name === "string" ? partRecord.name : "tool";
          toolIndexByCallId.set(callId, items.length);
          unresolvedByCallId.set(callId, typeof message.stopReason === "string" ? message.stopReason : undefined);
          items.push({
            kind: "tool",
            id: callId,
            callId,
            toolName,
            // A call with no stored result never reported one; "running" would imply
            // it is still in flight, which it is not on a resumed thread.
            status: "success",
            label: toolName,
            createdAt: timestamp,
            ...(partRecord.arguments !== undefined ? { input: partRecord.arguments } : {}),
          });
        }
      }
    }

    for (const [callId, stopReason] of unresolvedByCallId) {
      const index = toolIndexByCallId.get(callId);
      if (index === undefined) continue;
      const existing = items[index] as SessionTranscriptToolCall;
      const interrupted = stopReason === "aborted" || stopReason === "error";
      items[index] = {
        ...existing,
        status: interrupted ? "error" : existing.status,
        ...(interrupted ? { detail: stopReason === "aborted" ? "Interrupted" : "Failed" } : {}),
      };
    }

    return items;
  } catch {
    return [];
  }
}

function transcriptRowFromJsonlEvent(event: unknown): { role: "user" | "assistant"; text: string } | undefined {
  if (typeof event !== "object" || event === null) return undefined;
  const record = event as Record<string, unknown>;
  if (record.type !== "message" || typeof record.message !== "object" || record.message === null) return undefined;
  const message = record.message as Record<string, unknown>;
  const role = normalizeTranscriptRole(message.role);
  if (!role) return undefined;
  const text = textFromJsonlContent(message.content).trim();
  return text ? { role, text } : undefined;
}

function textFromJsonlContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => {
    if (typeof part === "string") return part;
    if (typeof part !== "object" || part === null) return "";
    const record = part as Record<string, unknown>;
    if (record.type === "thinking" || record.type === "reasoning") return "";
    if (record.type === "toolCall") return "";
    if (typeof record.text === "string") return record.text;
    if (typeof record.content === "string") return record.content;
    return "";
  }).filter(Boolean).join("\n");
}

function transcriptFromRpcMessages(data: unknown): SessionTranscriptItem[] {
  const messages = typeof data === "object" && data !== null && Array.isArray((data as { messages?: unknown }).messages)
    ? (data as { messages: unknown[] }).messages
    : [];
  return messages
    .map((message) => transcriptRowFromRpcMessage(message))
    .filter((row): row is SessionTranscriptItem => Boolean(row));
}

function transcriptRowFromRpcMessage(message: unknown): SessionTranscriptItem | undefined {
  if (typeof message !== "object" || message === null) return undefined;
  const record = message as Record<string, unknown>;
  const role = normalizeTranscriptRole(record.role ?? record.type);
  if (!role) return undefined;
  const text = textFromRpcMessage(record).trim();
  return text
    ? { kind: "message", role, text, createdAt: new Date(0).toISOString(), id: randomUUID() }
    : undefined;
}

function normalizeTranscriptRole(value: unknown): "user" | "assistant" | undefined {
  if (value === "user" || value === "assistant") return value;
  if (value === "user_message") return "user";
  if (value === "assistant_message") return "assistant";
  return undefined;
}

function textFromRpcMessage(record: Record<string, unknown>): string {
  for (const key of ["text", "message", "contentText"] as const) {
    if (typeof record[key] === "string") return record[key];
  }
  return textFromRpcContent(record.content);
}

function textFromRpcContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => {
    if (typeof part === "string") return part;
    if (typeof part !== "object" || part === null) return "";
    const record = part as Record<string, unknown>;
    if (typeof record.text === "string") return record.text;
    if (typeof record.content === "string") return record.content;
    return "";
  }).filter(Boolean).join("\n");
}

const SESSION_TREE_KINDS = new Set<SessionTreeNodeSnapshot["kind"]>([
  "message",
  "thinking_level_change",
  "model_change",
  "compaction",
  "branch_summary",
  "custom",
  "custom_message",
  "label",
  "session_info",
]);

/**
 * Maps pi's session tree to the desktop snapshot shape. Pi's entry `type` values are the
 * same nine literals the UI knows; a node of an unrecognised kind is skipped and its
 * children are hoisted to its parent, so a future pi entry type cannot hide a branch.
 */
function mapSessionTreeNodes(nodes: unknown): readonly SessionTreeNodeSnapshot[] {
  if (!Array.isArray(nodes)) return [];
  const mapped: SessionTreeNodeSnapshot[] = [];
  for (const node of nodes) {
    if (typeof node !== "object" || node === null) continue;
    const record = node as { entry?: unknown; children?: unknown; label?: unknown };
    const children = mapSessionTreeNodes(record.children);
    const entry = record.entry as Record<string, unknown> | undefined;
    const kind = typeof entry?.type === "string" ? entry.type : undefined;
    if (!entry || !kind || !SESSION_TREE_KINDS.has(kind as SessionTreeNodeSnapshot["kind"])) {
      mapped.push(...children);
      continue;
    }
    const role = typeof (entry.message as { role?: unknown } | undefined)?.role === "string"
      ? String((entry.message as { role?: unknown }).role)
      : undefined;
    const preview = sessionTreePreview(entry);
    mapped.push({
      id: String(entry.id ?? ""),
      parentId: typeof entry.parentId === "string" ? entry.parentId : null,
      kind: kind as SessionTreeNodeSnapshot["kind"],
      timestamp: typeof entry.timestamp === "string" ? entry.timestamp : "",
      title: typeof record.label === "string" && record.label ? record.label : sessionTreeTitle(kind, entry),
      ...(typeof record.label === "string" && record.label ? { label: record.label } : {}),
      ...(role ? { role } : {}),
      ...(typeof entry.customType === "string" ? { customType: entry.customType } : {}),
      ...(preview ? { preview } : {}),
      children,
    });
  }
  return mapped;
}

function sessionTreeTitle(kind: string, entry: Record<string, unknown>): string {
  switch (kind) {
    case "model_change":
      return `Model: ${String(entry.provider ?? "")}/${String(entry.modelId ?? "")}`;
    case "thinking_level_change":
      return `Thinking: ${String(entry.thinkingLevel ?? "")}`;
    case "compaction":
      return "Compacted";
    case "branch_summary":
      return "Branch summary";
    case "session_info":
      return typeof entry.name === "string" && entry.name ? entry.name : "Session";
    case "label":
      return typeof entry.label === "string" ? entry.label : "Label";
    default:
      return kind.replace(/_/g, " ");
  }
}

function sessionTreePreview(entry: Record<string, unknown>): string | undefined {
  const message = entry.message as Record<string, unknown> | undefined;
  if (!message) return undefined;
  const text = textFromJsonlContent(message.content).trim();
  return text ? text.slice(0, 160) : undefined;
}

function isBenignInactiveStreamFailure(message: string): boolean {
  return /EPIPE|RPC transport closed|RPC stdout ended|RPC client closed|stdout_error/i.test(message);
}

function streamFailureMessage(event: RpcEvent): string | undefined {
  if (event.type === "rpc_transport_closed") return `RPC transport closed: ${String(event.reason ?? "unknown")}`;
  if (event.type === "rpc_parse_error") return String(event.error ?? "RPC parse error");
  if (event.type !== "message_update") return undefined;
  const assistantMessageEvent = event.assistantMessageEvent as Record<string, unknown> | undefined;
  if (assistantMessageEvent?.type !== "error") return undefined;
  return String(assistantMessageEvent.error ?? assistantMessageEvent.reason ?? "Assistant message failed");
}

/** Only a folder that isn't there; any other trouble with it is left to Pi. */
function folderIsGone(folder: string): boolean {
  try {
    return fs.statSync(folder, { throwIfNoEntry: false }) === undefined;
  } catch {
    return false;
  }
}

function isAssistantMessageEnd(event: RpcEvent): boolean {
  return event.type === "message_end" && (event.message as Record<string, unknown> | undefined)?.role === "assistant";
}

function finalizedAssistantMessageFailure(event: RpcEvent): string | undefined {
  if (event.type !== "message_end") return undefined;
  const message = event.message as Record<string, unknown> | undefined;
  if (message?.role !== "assistant" || message.stopReason !== "error") return undefined;
  return String(message.errorMessage ?? message.error ?? "Assistant message failed");
}

function sessionIdFromState(data: unknown): string | undefined {
  return typeof data === "object" && data !== null && typeof (data as { sessionId?: unknown }).sessionId === "string"
    ? (data as { sessionId: string }).sessionId
    : undefined;
}

function compactingFromState(data: unknown, startedAt: string): SessionSnapshot["compacting"] | undefined {
  return typeof data === "object" && data !== null && (data as { isCompacting?: unknown }).isCompacting === true
    ? { reason: "unknown", startedAt }
    : undefined;
}

function queuedMessageFromInput(input: SessionMessageInput, mode: SessionMessageDeliveryMode, timestamp: string): SessionQueuedMessage {
  return {
    id: input.id ?? randomUUID(),
    mode,
    text: input.text,
    ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function sessionNameFromState(data: unknown): string | undefined {
  return typeof data === "object" && data !== null && typeof (data as { sessionName?: unknown }).sessionName === "string"
    ? (data as { sessionName: string }).sessionName
    : undefined;
}

/** Whether the model pi reports is one of its virtual ones, which answer through other models. */
function isVirtualInState(data: unknown): boolean {
  return (data as { model?: { api?: unknown } } | undefined)?.model?.api === "pi-virtual";
}

function sessionConfigFromState(data: unknown): SessionSnapshot["config"] | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const state = data as { model?: { provider?: unknown; id?: unknown }; thinkingLevel?: unknown };
  const provider = typeof state.model?.provider === "string" ? state.model.provider : undefined;
  const modelId = typeof state.model?.id === "string" ? state.model.id : undefined;
  const thinkingLevel = typeof state.thinkingLevel === "string" ? state.thinkingLevel : undefined;
  if (!provider && !modelId && !thinkingLevel) return undefined;
  return {
    ...(provider ? { provider } : {}),
    ...(modelId ? { modelId } : {}),
    ...(thinkingLevel ? { thinkingLevel } : {}),
  };
}

type SessionImageLike = Extract<SessionAttachment, { kind: "image" }>;

function imageAttachments(input: { readonly attachments?: readonly SessionAttachment[] }): unknown[] | undefined {
  const images = input.attachments?.filter((attachment): attachment is SessionImageLike => attachment.kind === "image");
  if (!images || images.length === 0) return undefined;
  return images.map((image) => ({ type: "image", data: image.data, mimeType: image.mimeType }));
}
