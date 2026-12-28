import { sessionKey } from "@alamelu-pi/session-driver";
import type { SessionDriverEvent, SessionQueuedMessage, SessionRef } from "@alamelu-pi/session-driver";
import type { TranscriptMessage } from "../src/desktop-state";
import {
  formatElapsedDuration,
  makeActivityItem,
  makeSummaryItem,
  makeToolItem,
  makeTranscriptMessage,
} from "./app-store-utils";
import { describeError } from "./user-facing-errors";

export interface RunMetrics {
  readonly startedAt: string;
  toolCount: number;
  searchCount: number;
  fileCount: number;
}

interface TimelineRuntimeState {
  readonly runMetricsBySession: Map<string, RunMetrics>;
  readonly runningSinceBySession: Map<string, string>;
  readonly activeAssistantMessageBySession: Map<string, string>;
  readonly activeWorkingActivityBySession: Map<string, string>;
  readonly compactingSinceBySession: Map<string, string>;
  readonly activeCompactionActivityBySession: Map<string, string>;
}

const COMPACTING_LABEL = "Compacting conversation…";
/** The same word the driver uses for a cut-off tool of a stored thread. */
const INTERRUPTED_DETAIL = "Interrupted";

export function appendQueuedUserMessage(
  transcriptCache: Map<string, TranscriptMessage[]>,
  sessionRef: SessionRef,
  message: SessionQueuedMessage,
): void {
  const key = sessionKey(sessionRef);
  const transcript = [...(transcriptCache.get(key) ?? [])];
  const existingIndex = transcript.findIndex((item) => item.kind === "message" && item.id === message.id);
  const nextMessage = {
    kind: "message" as const,
    id: message.id,
    role: "user" as const,
    text: message.text,
    createdAt: message.createdAt,
    ...(message.attachments?.length
      ? {
          attachments: message.attachments.map((attachment) => ({ ...attachment })),
        }
      : {}),
  };

  if (existingIndex >= 0) {
    transcript[existingIndex] = nextMessage;
  } else {
    transcript.push(nextMessage);
  }
  transcriptCache.set(key, transcript);
}

export function appendAssistantDelta(
  transcriptCache: Map<string, TranscriptMessage[]>,
  activeAssistantMessageBySession: Map<string, string>,
  sessionRef: SessionRef,
  text: string,
): void {
  const key = sessionKey(sessionRef);
  const transcript = [...(transcriptCache.get(key) ?? [])];
  const activeId = activeAssistantMessageBySession.get(key);

  if (activeId) {
    const index = transcript.findIndex((message) => message.id === activeId);
    const current = index >= 0 ? transcript[index] : undefined;
    if (current?.kind === "message") {
      transcript[index] = {
        ...current,
        text: `${current.text}${text}`,
      };
    } else {
      const message = makeTranscriptMessage("assistant", text);
      transcript.push(message);
      activeAssistantMessageBySession.set(key, message.id);
    }
  } else {
    const message = makeTranscriptMessage("assistant", text);
    transcript.push(message);
    activeAssistantMessageBySession.set(key, message.id);
  }

  transcriptCache.set(key, transcript);
}

export function clearActiveAssistantMessage(
  activeAssistantMessageBySession: Map<string, string>,
  sessionRef: SessionRef,
): void {
  activeAssistantMessageBySession.delete(sessionKey(sessionRef));
}

export function applyTimelineEvent(
  transcriptCache: Map<string, TranscriptMessage[]>,
  event: SessionDriverEvent,
  state: TimelineRuntimeState,
): void {
  if (event.type === "assistantDelta") {
    return;
  }

  const key = sessionKey(event.sessionRef);
  const transcript = [...(transcriptCache.get(key) ?? [])];
  const currentMetrics = state.runMetricsBySession.get(key);

  switch (event.type) {
    case "assistantMessageCompleted": {
      const answerId = state.activeAssistantMessageBySession.get(key);
      if (event.discarded && answerId) {
        const index = transcript.findIndex((item) => item.id === answerId);
        if (index >= 0) transcript.splice(index, 1);
      }
      clearActiveAssistantMessage(state.activeAssistantMessageBySession, event.sessionRef);
      break;
    }
    case "sessionOpened":
      transcript.push(makeActivityItem("Resumed session", { metadata: relativeDetail(event.timestamp) }));
      // Returning to a thread that is still compacting shows that state, not only the original start event.
      if (event.snapshot.compacting && !state.activeCompactionActivityBySession.has(key)) {
        beginCompactionRow(transcript, key, event.snapshot.compacting.reason, event.snapshot.compacting.startedAt, state);
      }
      break;
    case "compactionStarted":
      beginCompactionRow(transcript, key, event.reason, event.startedAt, state);
      break;
    case "compactionEnded": {
      const activityId = state.activeCompactionActivityBySession.get(key);
      const index = activityId ? transcript.findIndex((item) => item.kind === "activity" && item.id === activityId) : -1;
      const finished = compactionEndedItem(event);
      if (index >= 0) {
        transcript[index] = { ...finished, id: activityId as string, createdAt: transcript[index]?.createdAt ?? finished.createdAt };
      } else {
        transcript.push(finished);
      }
      state.activeCompactionActivityBySession.delete(key);
      state.compactingSinceBySession.delete(key);
      break;
    }
    case "sessionUpdated":
      // A run is named from his Enter on, also before the agent has the message. One named here while the thread is at rest ended without a reply.
      if (event.runId && event.snapshot.status !== "running") {
        clearRunState(transcript, key, event.sessionRef, state);
      }
      if (event.snapshot.status === "running" && event.runId && !state.runningSinceBySession.has(key)) {
        state.runningSinceBySession.set(key, event.timestamp);
        state.runMetricsBySession.set(key, {
          startedAt: event.timestamp,
          toolCount: 0,
          searchCount: 0,
          fileCount: 0,
        });        
        const activity = makeActivityItem("Working…", { pending: true });
        state.activeWorkingActivityBySession.set(key, activity.id);
        transcript.push(activity);
      }
      break;
    case "queuedMessageStarted":
      clearActiveAssistantMessage(state.activeAssistantMessageBySession, event.sessionRef);
      appendQueuedUserMessage(transcriptCache, event.sessionRef, event.message);
      return;
    case "toolStarted": {
      clearActiveAssistantMessage(state.activeAssistantMessageBySession, event.sessionRef);
      const metrics = currentMetrics ?? {
        startedAt: event.timestamp,
        toolCount: 0,
        searchCount: 0,
        fileCount: 0,
      };
      metrics.toolCount += 1;
      if (looksLikeSearch(event.toolName, event.input)) {
        metrics.searchCount += 1;
      }
      if (looksLikeFileExplore(event.toolName, event.input)) {
        metrics.fileCount += 1;
      }
      state.runMetricsBySession.set(key, metrics);
      upsertToolRow(transcript, event.callId, event.toolName, "running", toolLabel(event.toolName, event.input), undefined, event.input);
      break;
    }
    case "toolUpdated":
      upsertToolRow(transcript, event.callId, undefined, "running", undefined, event.text ?? progressLabel(event.progress));
      break;
    case "toolFinished":
      upsertToolRow(
        transcript,
        event.callId,
        undefined,
        event.success ? "success" : "error",
        undefined,
        detailFromOutput(event.output),
        undefined,
        event.output,
      );
      break;
    case "runCompleted": {
      const metrics = currentMetrics;
      clearRunState(transcript, key, event.sessionRef, state);
      if (metrics) {
        const label = summaryLabel(metrics);
        if (label) {
          transcript.push(makeSummaryItem(label, { presentation: "inline" }));
        }
        transcript.push(makeSummaryItem(workedForLabel(metrics.startedAt, event.timestamp), { presentation: "divider" }));
      } else {
        transcript.push(makeSummaryItem("Completed", {
          presentation: "divider",
          metadata: relativeDetail(event.timestamp),
        }));
      }
      break;
    }
    case "runFailed": {
      const metrics = currentMetrics;
      clearRunState(transcript, key, event.sessionRef, state);
      const described = describeError(event.error.message);
      transcript.push(
        makeActivityItem(described.headline, {
          tone: "error",
          metadata: metrics ? workedForLabel(metrics.startedAt, event.timestamp) : undefined,
          detail: described.detail ?? event.error.code,
        }),
      );
      break;
    }
    case "runCancelled": {
      const metrics = currentMetrics;
      clearRunState(transcript, key, event.sessionRef, state);
      transcript.push(
        makeActivityItem("Stopped by you", {
          metadata: metrics ? workedForLabel(metrics.startedAt, event.timestamp) : relativeDetail(event.timestamp),
        }),
      );
      break;
    }
    case "sessionClosed": {
      // Closing a thread at rest stops nothing.
      if (!state.runningSinceBySession.has(key) && !state.compactingSinceBySession.has(key)) return;
      clearRunState(transcript, key, event.sessionRef, state);
      transcript.push(makeActivityItem("Stopped", { metadata: relativeDetail(event.timestamp) }));
      break;
    }
    case "hostUiRequest":
      if (event.request.kind === "notify") {
        const failure = event.request.level === "error" ? describeError(event.request.message) : undefined;
        transcript.push(
          makeActivityItem(failure?.headline ?? event.request.message, {
            ...(failure ? { tone: "error" as const, detail: failure.detail } : {}),
            metadata: relativeDetail(event.timestamp),
          }),
        );
      }
      break;
    default:
      break;
  }

  transcriptCache.set(key, transcript);
}

function upsertToolRow(
  transcript: TranscriptMessage[],
  callId: string,
  toolName?: string,
  status?: "running" | "success" | "error",
  label?: string,
  detail?: string,
  input?: unknown,
  output?: unknown,
) {
  const index = transcript.findIndex((item) => item.kind === "tool" && item.callId === callId);
  const existing = index >= 0 ? transcript[index] : undefined;
  const existingTool = existing?.kind === "tool" ? existing : undefined;
  const next = makeToolItem(
    callId,
    toolName ?? (existingTool?.toolName ?? "tool"),
    status ?? (existingTool?.status ?? "running"),
    label ?? (existingTool?.label ?? "Working"),
    {
      detail: detail ?? existingTool?.detail,
      metadata: existingTool?.metadata,
      input: input ?? existingTool?.input,
      output: output ?? existingTool?.output,
    },
  );

  if (index >= 0) {
    transcript[index] = {
      ...next,
      createdAt: existing?.createdAt ?? next.createdAt,
    };
    return;
  }

  transcript.push(next);
}

function removeWorkingActivity(transcript: TranscriptMessage[], activityId: string | undefined): void {
  if (!activityId) {
    return;
  }
  const index = transcript.findIndex((item) => item.kind === "activity" && item.id === activityId);
  if (index >= 0) {
    transcript.splice(index, 1);
  }
}

function clearRunState(
  transcript: TranscriptMessage[],
  key: string,
  sessionRef: SessionRef,
  state: TimelineRuntimeState,
): void {
  clearActiveAssistantMessage(state.activeAssistantMessageBySession, sessionRef);
  removeWorkingActivity(transcript, state.activeWorkingActivityBySession.get(key));
  state.activeWorkingActivityBySession.delete(key);
  state.runningSinceBySession.delete(key);
  state.runMetricsBySession.delete(key);
  // Nobody will say how a tool ended that was cut off.
  transcript.forEach((item, index) => {
    if (item.kind === "tool" && item.status === "running") transcript[index] = { ...item, status: "error", detail: INTERRUPTED_DETAIL };
  });
  // A terminal outcome must not leave a compaction row spinning.
  const compactionActivityId = state.activeCompactionActivityBySession.get(key);
  if (compactionActivityId) {
    const index = transcript.findIndex((item) => item.kind === "activity" && item.id === compactionActivityId);
    if (index >= 0) {
      const current = transcript[index];
      if (current?.kind === "activity") {
        transcript[index] = { ...current, label: "Compaction interrupted", pending: false };
      }
    }
    state.activeCompactionActivityBySession.delete(key);
  }
  state.compactingSinceBySession.delete(key);
}

function beginCompactionRow(
  transcript: TranscriptMessage[],
  key: string,
  reason: string,
  startedAt: string,
  state: TimelineRuntimeState,
): void {
  state.compactingSinceBySession.set(key, startedAt);
  if (state.activeCompactionActivityBySession.has(key)) {
    return;
  }
  const activity = makeActivityItem(COMPACTING_LABEL, { pending: true, metadata: compactionReasonLabel(reason) });
  state.activeCompactionActivityBySession.set(key, activity.id);
  transcript.push(activity);
}

function compactionEndedItem(event: Extract<SessionDriverEvent, { type: "compactionEnded" }>): TranscriptMessage {
  const duration = `Took ${formatElapsedDuration(event.startedAt, event.endedAt)}`;
  if (event.outcome === "cancelled") {
    return makeActivityItem("Compaction cancelled", { metadata: duration });
  }
  if (event.outcome === "failed") {
    return makeActivityItem("Compaction failed", { tone: "error", detail: event.error, metadata: duration });
  }
  const tokens =
    event.tokensBefore !== undefined && event.estimatedTokensAfter !== undefined
      ? `${event.tokensBefore.toLocaleString()} → ~${event.estimatedTokensAfter.toLocaleString()} tokens`
      : undefined;
  return makeActivityItem("Compacted conversation", {
    metadata: tokens ? `${duration} · ${tokens}` : duration,
  });
}

function compactionReasonLabel(reason: string): string {
  return reason === "manual" ? "manual" : reason === "unknown" ? "in progress" : "automatic";
}

function toolLabel(toolName: string, input: unknown): string {
  const detail = inputLabel(input);
  if (looksLikeSearch(toolName, input)) {
    return detail ? `Searched ${detail}` : `Searched with ${toolName}`;
  }
  if (looksLikeFileExplore(toolName, input)) {
    if (toolName.toLowerCase() === "read") {
      return detail ? `Read ${detail}` : "Read a file";
    }
    return detail ? `Explored ${detail}` : `Explored files with ${toolName}`;
  }
  return detail ? `Ran ${toolName}: ${detail}` : `Ran ${toolName}`;
}

function progressLabel(progress: number | undefined): string | undefined {
  if (progress === undefined) {
    return undefined;
  }
  if (progress <= 1) {
    return `${Math.round(progress * 100)}%`;
  }
  return String(progress);
}

function detailFromOutput(output: unknown): string | undefined {
  if (isRecord(output) && Array.isArray(output.content)) {
    const text = output.content
      .map((part) => (isRecord(part) && part.type === "text" && typeof part.text === "string" ? part.text : ""))
      .join(" ")
      .trim();
    if (text) {
      return truncate(text);
    }
  }
  if (typeof output === "string") {
    return truncate(output);
  }
  if (output === undefined || output === null) {
    return undefined;
  }
  return truncate(JSON.stringify(output));
}

function looksLikeSearch(toolName: string, input: unknown): boolean {
  if (toolName.toLowerCase().includes("search")) {
    return true;
  }
  return typeof input === "string" && /https?:\/\/|site:|query|search/i.test(input);
}

function looksLikeFileExplore(toolName: string, input: unknown): boolean {
  if (/(read|glob|ls|list|open)/i.test(toolName)) {
    return true;
  }
  return typeof input === "string" && /\/|\.md|\.ts|file/i.test(input);
}

function summaryLabel(metrics: RunMetrics): string | undefined {
  const parts: string[] = [];
  if (metrics.fileCount > 0) {
    parts.push(`Explored ${metrics.fileCount} file${metrics.fileCount === 1 ? "" : "s"}`);
  }
  if (metrics.searchCount > 0) {
    parts.push(`${metrics.searchCount} search${metrics.searchCount === 1 ? "" : "es"}`);
  }
  if (parts.length === 0 && metrics.toolCount > 0) {
    parts.push(`Used ${metrics.toolCount} tool${metrics.toolCount === 1 ? "" : "s"}`);
  }
  return parts.length > 0 ? parts.join(", ") : undefined;
}

function workedForLabel(startedAt: string, endedAt: string): string {
  return `Worked for ${formatElapsedDuration(startedAt, endedAt)}`;
}

function relativeDetail(timestamp: string): string {
  return new Date(timestamp).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function truncate(value: string, limit = 160): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= limit) {
    return normalized;
  }
  return `${normalized.slice(0, limit - 1)}…`;
}

function inputLabel(input: unknown): string | undefined {
  if (typeof input === "string") {
    return truncate(input, 80);
  }
  if (!isRecord(input)) {
    return undefined;
  }

  const candidates = ["path", "filePath", "query", "q", "url", "command", "text", "title"];
  for (const key of candidates) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) {
      return truncate(value, 80);
    }
  }

  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
