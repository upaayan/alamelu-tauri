import type { RuntimeSnapshot } from "@alamelu-pi/session-driver/runtime-types";

/** A favourite: names only, never a login. The provider is the account. */
export interface ModelPreset {
  readonly name: string;
  readonly provider: string;
  readonly modelId: string;
  readonly thinkingLevel: string;
}

type ModelChoice = Pick<ModelPreset, "provider" | "modelId">;

/** The share of a model's window that a switch may use; the same as in model-switch-preflight.ts, which has the last word. */
const CONTEXT_SAFETY_FACTOR = 0.9;

/**
 * Why a preset can't be used now, or nothing. `selectable` are the models Settings > Models leaves on. What pi doesn't tell
 * (levels, window, context) is no reason.
 */
export function presetProblem(
  preset: Omit<ModelPreset, "name">,
  runtime: RuntimeSnapshot | undefined,
  selectable: readonly { readonly providerId: string; readonly modelId: string }[],
  contextTokens?: number,
): string | undefined {
  if (!runtime) return "The models are still loading";
  const model = modelOf(runtime, preset);
  if (!model?.available) {
    const provider = runtime.providers.find((entry) => entry.id === preset.provider);
    return provider?.hasAuth ? `pi no longer offers ${preset.modelId}` : `${provider?.name ?? preset.provider} is not connected`;
  }
  if (!selectable.some((entry) => entry.providerId === preset.provider && entry.modelId === preset.modelId)) {
    return `${preset.modelId} is switched off in Settings > Models`;
  }
  if (model.thinkingLevels && !model.thinkingLevels.includes(preset.thinkingLevel)) {
    return `${preset.modelId} has no thinking level "${preset.thinkingLevel}"`;
  }
  if (contextTokens !== undefined && model.contextWindow && contextTokens > model.contextWindow * CONTEXT_SAFETY_FACTOR) {
    return `This thread is too long for ${preset.modelId}`;
  }
  return undefined;
}

/**
 * The level a new preset gets, or why there is none: the only level of a model that has one, else the level shown if the model
 * has it. `offered` are the levels the app lets him pick.
 */
export function levelToSave(
  choice: ModelChoice,
  shown: string | undefined,
  runtime: RuntimeSnapshot | undefined,
  offered: readonly string[],
): { readonly level: string } | { readonly problem: string } {
  const levels = runtime && modelOf(runtime, choice)?.thinkingLevels;
  if (levels?.length === 1 && levels[0]) return { level: levels[0] };
  if (!shown) return { problem: "Choose a thinking level first, with /thinking" };
  if (levels && !levels.includes(shown)) {
    return { problem: `${choice.modelId} has no thinking level "${shown}". Pick another one first: ${levels.filter((level) => offered.includes(level)).join(", ")}` };
  }
  return { level: shown };
}

/** Why this name can't be used, or nothing. Capitals make no difference. */
export function nameProblem(name: string, others: readonly ModelPreset[]): string | undefined {
  if (!name.trim()) return "Give it a name";
  return others.some((preset) => sameName(preset.name, name)) ? `"${name.trim()}" exists already` : undefined;
}

export function movePreset(presets: readonly ModelPreset[], from: number, to: number): readonly ModelPreset[] {
  const next = [...presets];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** The list as it may be stored: only whole entries, each name once. */
export function toModelPresets(value: unknown): readonly ModelPreset[] {
  const presets: ModelPreset[] = [];
  for (const entry of Array.isArray(value) ? value : []) {
    const { name, provider, modelId, thinkingLevel } = (entry ?? {}) as Partial<Record<keyof ModelPreset, unknown>>;
    if (typeof name !== "string" || typeof provider !== "string" || typeof modelId !== "string" || typeof thinkingLevel !== "string") continue;
    if (!provider || !modelId || !thinkingLevel || nameProblem(name, presets)) continue;
    presets.push({ name: name.trim(), provider, modelId, thinkingLevel });
  }
  return presets;
}

function modelOf(runtime: RuntimeSnapshot, { provider, modelId }: ModelChoice) {
  return runtime.models.find((model) => model.providerId === provider && model.modelId === modelId);
}

function sameName(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}
