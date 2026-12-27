import { useState } from "react";
import type { RuntimeSnapshot } from "@alamelu-pi/session-driver/runtime-types";
import { filterProviders, ProviderRow, SettingsGroup, type ProviderActions } from "./settings-utils";

interface SettingsProvidersSectionProps {
  readonly runtime?: RuntimeSnapshot;
  readonly pendingProviderLoginProviderId: string | undefined;
  readonly testingProviderIds: ReadonlySet<string>;
  readonly providerActions: ProviderActions;
}

export function SettingsProvidersSection({
  runtime,
  pendingProviderLoginProviderId,
  testingProviderIds,
  providerActions,
}: SettingsProvidersSectionProps) {
  const [providerQuery, setProviderQuery] = useState("");

  const providers = runtime?.providers ?? [];
  const configuredProviders = providers.filter((p) => p.hasAuth);
  const oauthProviders = providers.filter((p) => p.oauthSupported);
  const filteredProviders = filterProviders(providers, providerQuery);

  const row = (provider: RuntimeSnapshot["providers"][number]) => (
    <ProviderRow
      key={provider.id}
      provider={provider}
      pendingLogin={pendingProviderLoginProviderId === provider.id}
      testing={testingProviderIds.has(provider.id)}
      actions={providerActions}
    />
  );

  return (
    <>
      <SettingsGroup
        title="Configured"
        description="Used first for picking models. A saved login may have stopped working: Test sends one short message to check."
      >
        {configuredProviders.length > 0 ? (
          configuredProviders.map(row)
        ) : (
          <div className="settings-row">
            <span className="settings-row__description">No providers set up yet.</span>
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup title="Sign in" description="Providers that offer a subscription sign-in.">
        {oauthProviders.map(row)}
      </SettingsGroup>

      <SettingsGroup title="All providers" description="Browse the full provider inventory.">
        <details className="settings-disclosure">
          <summary className="settings-disclosure__summary">
            <span>Browse all providers</span>
            <span>{filteredProviders.length}</span>
          </summary>
          <div className="settings-disclosure__body">
            <input
              aria-label="Search providers"
              className="settings-search"
              placeholder="Search providers"
              value={providerQuery}
              onChange={(event) => setProviderQuery(event.target.value)}
            />
            <div className="settings-list">{filteredProviders.map(row)}</div>
          </div>
        </details>
      </SettingsGroup>
    </>
  );
}
