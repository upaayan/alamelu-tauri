import type { SessionContextUsage, SessionUsage, SessionUsageRow } from "@alamelu-pi/session-driver";
import type { RuntimeSnapshot } from "@alamelu-pi/session-driver/runtime-types";

type Cost = "plan" | "no price" | "price";
/** Providers whose use a subscription or flat plan covers. */
export type PlanProviders = ReadonlySet<string>;

export interface ThreadUsageRow {
  readonly name: string;
  readonly replies: string;
  readonly tokens: string;
  readonly cost: string;
}

export function planProviders(runtime: RuntimeSnapshot | undefined, flatPlans: readonly string[]): PlanProviders {
  const subscriptions = runtime?.providers.filter((provider) => provider.authSource === "oauth").map((provider) => provider.id) ?? [];
  return new Set([...flatPlans, ...subscriptions]);
}

/** The quiet line at the message box; none before the first reply. */
export function usageLine(usage: SessionUsage, plans: PlanProviders): string | undefined {
  if (!usage.rows.some((row) => row.replies > 0)) return undefined;
  return [contextShort(usage.context), `${short(total(usage))} tokens in all`, costLine(usage.rows, plans)].filter(Boolean).join(" · ");
}

export function usageTable(usage: SessionUsage, plans: PlanProviders): readonly ThreadUsageRow[] {
  return usage.rows.map((row) => {
    const cost = costOf(row, usage.rows, plans);
    return {
      name: row.provider ? `${row.provider}/${row.modelId}` : "Tools and summaries",
      replies: row.provider ? full(row.replies) : "",
      tokens: full(total(row)),
      cost: cost === "plan" ? "covered by your plan" : cost === "price" ? estimate(row.cost) : cost,
    };
  });
}

export function contextInFull(context: SessionContextUsage | undefined): string | undefined {
  if (!context) return undefined;
  if (context.tokens === undefined) return "known after the next reply";
  return `${full(context.tokens)} of ${full(context.window)} tokens (${percent(context.tokens, context.window)})`;
}

export function full(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

function contextShort(context: SessionContextUsage | undefined): string | undefined {
  if (!context) return undefined;
  if (context.tokens === undefined) return "Context known after the next reply";
  return `Context ${short(context.tokens)} / ${short(context.window)} (${percent(context.tokens, context.window)})`;
}

/** Adds up only what a price applies to; what a plan covers or has no price is named beside it. */
function costLine(rows: readonly SessionUsageRow[], plans: PlanProviders): string {
  const costs = rows.map((row) => costOf(row, rows, plans));
  const priced = rows.reduce((sum, row, index) => (costs[index] === "price" ? sum + row.cost : sum), 0);
  const parts = [
    ...(costs.includes("price") ? [estimate(priced)] : []),
    ...(costs.includes("plan") ? [costs.every((cost) => cost === "plan") ? "covered by your plan" : "your plan"] : []),
    ...(costs.includes("no price") ? ["no price"] : []),
  ];
  return parts.join(" + ");
}

/** Tools and summaries have no model of their own, so they count as covered when all the thread's models are. */
function costOf(row: SessionUsageRow, rows: readonly SessionUsageRow[], plans: PlanProviders): Cost {
  const models = rows.filter((entry) => entry.provider);
  const covered = row.provider ? plans.has(row.provider) : models.length > 0 && models.every((entry) => plans.has(entry.provider ?? ""));
  return covered ? "plan" : row.cost > 0 ? "price" : "no price";
}

function total(counts: Pick<SessionUsage, "input" | "output" | "cacheRead" | "cacheWrite">): number {
  return counts.input + counts.output + counts.cacheRead + counts.cacheWrite;
}

function percent(part: number, whole: number): string {
  return `${Math.round((part / whole) * 100)}%`;
}

/** 950, 7.6k, 76k, 1.2M */
function short(value: number): string {
  if (value < 1_000) return full(value);
  const [scaled, unit] = value < 999_500 ? [value / 1_000, "k"] : [value / 1_000_000, "M"];
  return `${scaled < 10 ? Number(scaled.toFixed(1)) : Math.round(scaled)}${unit}`;
}

function estimate(cost: number): string {
  return cost < 0.01 ? "less than $0.01" : `about $${cost.toFixed(2)}`;
}
