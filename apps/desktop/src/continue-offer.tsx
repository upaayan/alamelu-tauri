import { useMemo, useState } from "react";
import type { RuntimeSnapshot } from "@alamelu-pi/session-driver/runtime-types";
import { buildModelOptions } from "./composer-commands";
import { mayContinueWith, type FailedRun } from "./continue-after-failure";
import FLAT_PLAN_PROVIDERS from "./flat-plan-providers.json";
import { presetProblem, type ModelPreset } from "./model-presets";
import { describePreset } from "./model-presets-bar";
import { ModelSelector } from "./model-selector";
import { planProviders } from "./thread-usage";

interface Choice {
  readonly provider: string;
  readonly modelId: string;
  readonly thinkingLevel?: string;
}

interface ContinueOfferProps {
  readonly failed: FailedRun;
  readonly presets: readonly ModelPreset[];
  readonly runtime: RuntimeSnapshot | undefined;
  /** How full the thread is, by pi's count. */
  readonly contextTokens?: number;
  readonly disabled?: boolean;
  readonly onContinue: (provider: string, modelId: string, thinkingLevel?: string) => void;
}

/** After a used-up limit, a failed login or a model at capacity: one click goes on with another model in the same thread. */
export function ContinueOffer({ failed, presets, runtime, contextTokens, disabled, onContinue }: ContinueOfferProps) {
  const [asking, setAsking] = useState<Choice>();
  const plans = useMemo(() => planProviders(runtime, FLAT_PLAN_PROVIDERS), [runtime]);
  const selectable = useMemo(() => buildModelOptions(runtime), [runtime]);
  const others = useMemo(
    () => runtime && { ...runtime, models: runtime.models.filter((model) => mayContinueWith(failed, { provider: model.providerId, modelId: model.modelId })) },
    [failed, runtime],
  );

  const go = ({ provider, modelId, thinkingLevel }: Choice) => {
    setAsking(undefined);
    onContinue(provider, modelId, thinkingLevel);
  };
  const choose = (choice: Choice) => (plans.has(choice.provider) ? go(choice) : setAsking(choice));

  if (asking) {
    const provider = runtime?.providers.find((entry) => entry.id === asking.provider)?.name ?? asking.provider;
    return (
      <div className="continue-offer" data-testid="continue-offer" role="group">
        <span>{asking.modelId} on {provider} may charge per use. Continue with it?</span>
        <button className="model-presets__item" disabled={disabled} type="button" onClick={() => go(asking)}>Yes, continue</button>
        <button className="model-presets__item" type="button" onClick={() => setAsking(undefined)}>No</button>
      </div>
    );
  }
  return (
    <div className="continue-offer" data-testid="continue-offer" role="group">
      <span>Continue with another model:</span>
      {presets.filter((preset) => mayContinueWith(failed, preset)).map((preset) => {
        const reason = presetProblem(preset, runtime, selectable, contextTokens);
        return (
          <button
            aria-disabled={Boolean(reason)}
            className="model-presets__item"
            disabled={disabled}
            key={preset.name}
            title={reason ?? describePreset(preset, runtime)}
            type="button"
            onClick={() => {
              if (!reason) choose(preset);
            }}
          >
            {preset.name}
          </button>
        );
      })}
      <ModelSelector
        runtime={others}
        provider={undefined}
        modelId={undefined}
        thinkingLevel={undefined}
        disabled={disabled}
        unselectedModelLabel="Another model…"
        onSetModel={(provider, modelId) => choose({ provider, modelId })}
        onSetThinking={() => undefined}
      />
    </div>
  );
}
