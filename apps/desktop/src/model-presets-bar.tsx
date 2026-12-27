import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { RuntimeSnapshot } from "@alamelu-pi/session-driver/runtime-types";
import { buildModelOptions, THINKING_OPTIONS } from "./composer-commands";
import { levelToSave, nameProblem, presetProblem, type ModelPreset } from "./model-presets";

interface ModelPresetsBarProps {
  readonly presets: readonly ModelPreset[];
  readonly runtime: RuntimeSnapshot | undefined;
  readonly provider: string | undefined;
  readonly modelId: string | undefined;
  readonly thinkingLevel: string | undefined;
  /** How full the open thread is, by pi's count. */
  readonly contextTokens?: number;
  readonly disabled?: boolean;
  readonly onApply: (preset: ModelPreset) => void;
  readonly onChange: (presets: readonly ModelPreset[]) => void;
}

/** The favourites beside the model name: a click sets account, model and thinking level together. */
export function ModelPresetsBar({
  presets,
  runtime,
  provider,
  modelId,
  thinkingLevel,
  contextTokens,
  disabled,
  onApply,
  onChange,
}: ModelPresetsBarProps) {
  const [name, setName] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const selectable = useMemo(() => buildModelOptions(runtime), [runtime]);
  const level =
    provider && modelId
      ? levelToSave({ provider, modelId }, thinkingLevel, runtime, THINKING_OPTIONS.map((option) => option.value))
      : undefined;
  const effectiveLevel = level && "level" in level ? level.level : undefined;

  const close = () => {
    setName(undefined);
    setProblem(undefined);
  };
  // An open field, its suggested name and a refusal belong to the choice they were made for.
  useEffect(close, [provider, modelId, thinkingLevel, disabled]);

  const shown = (): Omit<ModelPreset, "name"> | undefined => {
    if (!provider || !modelId || !level) return undefined;
    if ("problem" in level) {
      setProblem(level.problem);
      return undefined;
    }
    const choice = { provider, modelId, thinkingLevel: level.level };
    const unusable = presetProblem(choice, runtime, selectable);
    setProblem(unusable);
    return unusable ? undefined : choice;
  };

  const startSaving = () => {
    if (problem) return close();
    const choice = shown();
    if (!choice) return;
    const label = runtime?.models.find((model) => model.providerId === provider && model.modelId === modelId)?.label ?? choice.modelId;
    setName(`${label} ${choice.thinkingLevel}`);
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    const refused = nameProblem(name ?? "", presets);
    if (refused) return setProblem(refused);
    const choice = shown();
    if (!choice) return;
    onChange([...presets, { name: (name ?? "").trim(), ...choice }]);
    close();
  };

  return (
    <span className="model-presets" data-testid="model-presets">
      {presets.map((preset) => {
        const reason = presetProblem(preset, runtime, selectable, contextTokens);
        const active = preset.provider === provider && preset.modelId === modelId && preset.thinkingLevel === effectiveLevel;
        return (
          <button
            aria-disabled={Boolean(reason)}
            aria-pressed={active}
            className={`model-presets__item${active ? " model-presets__item--active" : ""}`}
            disabled={disabled}
            key={preset.name}
            title={reason ?? describePreset(preset, runtime)}
            type="button"
            onClick={() => {
              if (!reason) onApply(preset);
            }}
          >
            {preset.name}
          </button>
        );
      })}
      {name !== undefined ? (
        <form
          className="model-presets__save"
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape") close();
          }}
          onSubmit={save}
        >
          <input
            aria-label="Preset name"
            autoFocus
            className="model-presets__name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            onFocus={(event) => event.target.select()}
          />
          <button className="model-presets__add" type="submit">Save</button>
          <button className="model-presets__add" type="button" onClick={close}>Cancel</button>
        </form>
      ) : provider && modelId ? (
        <button className="model-presets__add" disabled={disabled} type="button" onClick={startSaving}>Save as preset</button>
      ) : null}
      {problem ? <span className="model-presets__problem" role="alert">{problem}</span> : null}
    </span>
  );
}

export function describePreset(preset: ModelPreset, runtime: RuntimeSnapshot | undefined): string {
  const provider = runtime?.providers.find((entry) => entry.id === preset.provider)?.name ?? preset.provider;
  return `${provider} · ${preset.modelId} · thinking ${preset.thinkingLevel}`;
}
