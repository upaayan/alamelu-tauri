import type { SessionContextUsage, SessionUsage, SessionUsageRow } from "@alamelu-pi/session-driver";

type UsageCounts = Pick<SessionUsage, "input" | "output" | "cacheRead" | "cacheWrite" | "cost">;
type UsageRow = { -readonly [Key in keyof SessionUsageRow]: SessionUsageRow[Key] };

/** pi's answer to `get_session_stats`, without the rows. */
export function usageFromStats(data: unknown): Omit<SessionUsage, "rows"> | undefined {
  const stats = asRecord(data);
  const tokens = asRecord(stats?.tokens);
  if (!stats || !tokens) return undefined;
  const context = contextFrom(asRecord(stats.contextUsage));
  return { ...counts({ ...tokens, cost: { total: stats.cost } }), ...(context ? { context } : {}) };
}

/**
 * Splits a thread's file by model, by pi's own rule (getUsageCostBreakdown in usage-totals.js): what no model is recorded for,
 * tools and summaries, shares one row. pi's split has only cost and total tokens; the token kinds and the replies are added here.
 */
export function usageRows(file: string): readonly SessionUsageRow[] {
  const rows = new Map<string, UsageRow>();
  const add = (usage: unknown, model?: { readonly provider: string; readonly modelId: string }, isReply = false) => {
    const key = model ? `${model.provider}/${model.modelId}` : "";
    const row = rows.get(key) ?? { ...model, replies: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
    const added = counts(asRecord(usage) ?? {});
    row.input += added.input;
    row.output += added.output;
    row.cacheRead += added.cacheRead;
    row.cacheWrite += added.cacheWrite;
    row.cost += added.cost;
    if (isReply) row.replies += 1;
    rows.set(key, row);
  };

  for (const line of file.split("\n")) {
    if (!line.includes('"usage"')) continue;
    let entry: Record<string, unknown> | undefined;
    try {
      entry = asRecord(JSON.parse(line));
    } catch {
      continue;
    }
    const message = entry?.type === "message" ? asRecord(entry.message) : undefined;
    if (message?.role === "assistant") {
      add(message.usage, { provider: String(message.provider), modelId: String(message.responseModel ?? message.model) }, isReply(message));
    } else if (message?.role === "toolResult" && message.usage) {
      add(message.usage);
    } else if (entry?.type === "usage") {
      add(entry.usage, { provider: String(entry.provider), modelId: String(entry.model) });
    } else if ((entry?.type === "compaction" || entry?.type === "branch_summary") && entry.usage) {
      add(entry.usage);
    }
  }
  return [...rows.values()]
    .filter((row) => row.cost > 0 || row.input + row.output + row.cacheRead + row.cacheWrite > 0)
    .sort((left, right) => Number(Boolean(right.provider)) - Number(Boolean(left.provider)));
}

/** Whether the rows add up to pi's totals. They do not when pi added something between its answer and the reading of the file. */
export function addsUp(rows: readonly SessionUsageRow[], totals: UsageCounts): boolean {
  const sum = (kind: keyof UsageCounts) => rows.reduce((all, row) => all + row[kind], 0);
  return (
    sum("input") === totals.input &&
    sum("output") === totals.output &&
    sum("cacheRead") === totals.cacheRead &&
    sum("cacheWrite") === totals.cacheWrite &&
    Math.abs(sum("cost") - totals.cost) <= 1e-9 * Math.max(1, totals.cost)
  );
}

/** pi's own test for a reply (getLastAssistantText): it ended normally or has text; a step that only calls tools is none. */
function isReply(message: Record<string, unknown>): boolean {
  if (message.stopReason === "stop") return true;
  return Array.isArray(message.content) && message.content.some((part) => part?.type === "text" && Boolean(part.text?.trim()));
}

function contextFrom(context: Record<string, unknown> | undefined): SessionContextUsage | undefined {
  if (typeof context?.contextWindow !== "number") return undefined;
  return { window: context.contextWindow, ...(typeof context.tokens === "number" ? { tokens: context.tokens } : {}) };
}

function counts(usage: Record<string, unknown>): UsageCounts {
  const number = (value: unknown) => (typeof value === "number" ? value : 0);
  return {
    input: number(usage.input),
    output: number(usage.output),
    cacheRead: number(usage.cacheRead),
    cacheWrite: number(usage.cacheWrite),
    cost: number(asRecord(usage.cost)?.total),
  };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}
