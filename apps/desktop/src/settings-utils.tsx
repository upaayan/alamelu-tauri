import type { ReactNode } from "react";
import type {
  RuntimeAuthFailure,
  RuntimeProviderTest,
  RuntimeSettingsSnapshot,
  RuntimeSnapshot,
} from "@alamelu-pi/session-driver/runtime-types";

export type SettingsSection = "appearance" | "general" | "providers" | "models" | "notifications";

/** The bridge says "darwin" on a Mac and "linux" everywhere else, Windows included. */
export const isMac = () => window.piApp?.platform === "darwin";

export const THINKING_LEVELS: NonNullable<RuntimeSettingsSnapshot["defaultThinkingLevel"]>[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

export function settingsPill(active: boolean): string {
  return `settings-pill${active ? " settings-pill--active" : ""}`;
}

export function labelForThinking(level: NonNullable<RuntimeSettingsSnapshot["defaultThinkingLevel"]>): string {
  if (level === "xhigh") {
    return "Extra High";
  }
  return level.charAt(0).toUpperCase() + level.slice(1);
}

export function sectionTitle(section: SettingsSection): string {
  switch (section) {
    case "appearance":
      return "Appearance";
    case "providers":
      return "Providers";
    case "models":
      return "Models";
    case "notifications":
      return "Notifications";
    default:
      return "General";
  }
}

export function sectionDescription(section: SettingsSection, workspaceName: string): string {
  switch (section) {
    case "appearance":
      return "Choose between light, dark, or automatic system theme.";
    case "providers":
      return `Connect providers and manage auth for ${workspaceName}.`;
    case "models":
      return "Choose the default model and which models appear in pickers.";
    case "notifications":
      return "Choose which background events should alert you.";
    default:
      return "Keep the high-value app and runtime controls close to hand.";
  }
}

export function filterProviders(
  providers: readonly RuntimeSnapshot["providers"][number][],
  query: string,
): readonly RuntimeSnapshot["providers"][number][] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return providers;
  }
  return providers.filter((provider) =>
    [provider.id, provider.name, provider.authType].some((value) => value.toLowerCase().includes(normalized)),
  );
}

export function filterModels(
  models: readonly RuntimeSnapshot["models"][number][],
  query: string,
): readonly RuntimeSnapshot["models"][number][] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return models;
  }
  return models.filter((model) =>
    [model.providerId, model.providerName, model.modelId, model.label].some((value) =>
      value.toLowerCase().includes(normalized),
    ),
  );
}

/* ── Layout components ────────────────────────────────── */

export function SettingsGroup({
  title,
  description,
  children,
}: {
  readonly title?: string;
  readonly description?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="settings-section">
      {title ? <h3 className="settings-section__title">{title}</h3> : null}
      {description ? <p className="settings-section__description">{description}</p> : null}
      <div className="settings-group">{children}</div>
    </div>
  );
}

export function SettingsRow({
  title,
  description,
  children,
}: {
  readonly title: string;
  readonly description?: string;
  readonly children?: ReactNode;
}) {
  return (
    <div className="settings-row">
      <div className="settings-row__label">
        <div className="settings-row__title">{title}</div>
        {description ? <div className="settings-row__description">{description}</div> : null}
      </div>
      {children ? <div className="settings-row__control">{children}</div> : null}
    </div>
  );
}

export function SettingsInfoRow({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="settings-row">
      <div className="settings-row__label">
        <div className="settings-row__title">{label}</div>
      </div>
      <div className="settings-row__control">
        <span className="settings-row__value">{value}</span>
      </div>
    </div>
  );
}

export interface ProviderActions {
  /** Connect, or replace the saved login; pi asks for a subscription or a key. */
  readonly onLogin: (providerId: string) => void;
  readonly onLogout: (providerId: string) => void;
  /** Sends one short real message. */
  readonly onTest: (providerId: string) => void;
}

export function ProviderRow({
  provider,
  pendingLogin,
  testing,
  actions,
}: {
  readonly provider: RuntimeSnapshot["providers"][number];
  readonly pendingLogin: boolean;
  readonly testing: boolean;
  readonly actions: ProviderActions;
}) {
  return (
    <div className="settings-row">
      <div className="settings-row__label">
        <div className="settings-row__title">{provider.name}</div>
        <div className="settings-row__description">{testing ? "Testing with one short message…" : describeProviderStatus(provider)}</div>
      </div>
      <div className="settings-row__control settings-row__actions">
        {resolveProviderButtons(provider, pendingLogin, testing, actions).map((button) => (
          <button
            key={button.label}
            className="button button--secondary"
            disabled={button.onClick === undefined}
            type="button"
            onClick={button.onClick}
          >
            {button.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const TEST_FAILURES: Record<RuntimeAuthFailure, string> = {
  rejected: "login rejected",
  limit: "limit or credit used up",
  model: "model not available on this login",
  timeout: "no answer in time",
  network: "provider could not be reached or is too busy",
  other: "the provider returned an error",
};

function describeTest(test: RuntimeProviderTest | undefined, untested: string): string {
  if (!test) return untested;
  if (!test.working) {
    return test.reason === "model" && test.model
      ? `not working: ${test.model} is not available on this login`
      : `not working: ${TEST_FAILURES[test.reason ?? "other"]}`;
  }
  const at = new Date(test.testedAt);
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const today = at.toDateString() === new Date().toDateString();
  return `working, tested ${today ? "" : `${at.toLocaleDateString([], { day: "numeric", month: "short" })} `}${time}`;
}

function describeProviderStatus(provider: RuntimeSnapshot["providers"][number]): string {
  switch (provider.authSource) {
    case "oauth":
      return `Subscription · ${describeTest(provider.test, "saved, not tested")}`;
    case "auth_file":
      return `API key · ${describeTest(provider.test, "saved, not tested")}`;
    case "env":
      return `Environment variable · ${describeTest(provider.test, "not tested")}`;
    case "external":
      return provider.hasAuth ? `Configured externally · ${describeTest(provider.test, "not tested")}` : "Not set up";
    default:
      if (provider.oauthSupported && provider.apiKeySetupSupported) {
        return "Subscription or API key";
      }
      if (provider.oauthSupported) {
        return "Subscription";
      }
      return provider.apiKeySetupSupported ? "API key" : "Not set up";
  }
}

/** The same buttons for every provider. One without an action is shown disabled. */
function resolveProviderButtons(
  provider: RuntimeSnapshot["providers"][number],
  pendingLogin: boolean,
  testing: boolean,
  actions: ProviderActions,
): readonly { readonly label: string; readonly onClick?: () => void }[] {
  if (pendingLogin) return [{ label: "Signing in..." }];
  const saved = provider.authSource === "oauth" || provider.authSource === "auth_file";
  const offersLogin = provider.oauthSupported || provider.apiKeySetupSupported;
  if (!provider.hasAuth && !offersLogin) return [{ label: "Set up outside the app" }];
  return [
    ...(provider.hasAuth ? [testing ? { label: "Testing..." } : { label: "Test", onClick: () => actions.onTest(provider.id) }] : []),
    ...(offersLogin ? [{ label: saved ? "Change Auth" : "Connect", onClick: () => actions.onLogin(provider.id) }] : []),
    ...(saved ? [{ label: "Log out", onClick: () => actions.onLogout(provider.id) }] : []),
  ];
}
