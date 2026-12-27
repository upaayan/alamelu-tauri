import { useEffect, useState } from "react";
import type { RuntimeSnapshot } from "@alamelu-pi/session-driver/runtime-types";
import { buildModelOptions } from "./composer-commands";
import { movePreset, nameProblem, presetProblem, type ModelPreset } from "./model-presets";
import { describePreset } from "./model-presets-bar";
import { SettingsGroup } from "./settings-utils";

interface SettingsPresetsGroupProps {
  readonly presets: readonly ModelPreset[];
  readonly runtime?: RuntimeSnapshot;
  readonly onChange: (presets: readonly ModelPreset[]) => void;
}

export function SettingsPresetsGroup({ presets, runtime, onChange }: SettingsPresetsGroupProps) {
  const selectable = buildModelOptions(runtime);
  return (
    <SettingsGroup title="Presets" description="Your favourites at the message box. Changing them here changes no thread.">
      {presets.length === 0 ? (
        <div className="settings-row">
          <span className="settings-hint">None yet. “Save as preset” beside the model name at the message box makes one.</span>
        </div>
      ) : (
        presets.map((preset, index) => (
          <PresetRow
            key={index}
            detail={describePreset(preset, runtime)}
            first={index === 0}
            last={index === presets.length - 1}
            others={presets.filter((entry) => entry !== preset)}
            preset={preset}
            problem={presetProblem(preset, runtime, selectable)}
            onDelete={() => onChange(presets.filter((entry) => entry !== preset))}
            onMove={(step) => onChange(movePreset(presets, index, index + step))}
            onRename={(name) => onChange(presets.map((entry) => (entry === preset ? { ...entry, name } : entry)))}
          />
        ))
      )}
    </SettingsGroup>
  );
}

interface PresetRowProps {
  readonly preset: ModelPreset;
  readonly detail: string;
  readonly problem: string | undefined;
  readonly others: readonly ModelPreset[];
  readonly first: boolean;
  readonly last: boolean;
  readonly onRename: (name: string) => void;
  readonly onMove: (step: -1 | 1) => void;
  readonly onDelete: () => void;
}

function PresetRow({ preset, detail, problem, others, first, last, onRename, onMove, onDelete }: PresetRowProps) {
  const [name, setName] = useState(preset.name);
  const [refused, setRefused] = useState<string>();
  useEffect(() => {
    setName(preset.name);
    setRefused(undefined);
  }, [preset.name]);

  const rename = () => {
    if (name.trim() === preset.name) {
      setName(preset.name);
      return setRefused(undefined);
    }
    const reason = nameProblem(name, others);
    setRefused(reason);
    if (reason) setName(preset.name);
    else onRename(name.trim());
  };

  return (
    <div className="settings-row" data-testid="settings-preset">
      <div className="settings-row__label">
        <input
          aria-label={`Name of preset ${preset.name}`}
          className="settings-search"
          value={name}
          onBlur={rename}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
        <div className="settings-row__description">{detail}</div>
        {refused ?? problem ? <div className="settings-warning">{refused ?? problem}</div> : null}
      </div>
      <div className="settings-row__actions">
        <button aria-label={`Move ${preset.name} up`} className="button" disabled={first} type="button" onClick={() => onMove(-1)}>↑</button>
        <button aria-label={`Move ${preset.name} down`} className="button" disabled={last} type="button" onClick={() => onMove(1)}>↓</button>
        <button aria-label={`Delete preset ${preset.name}`} className="button" type="button" onClick={onDelete}>Delete</button>
      </div>
    </div>
  );
}
