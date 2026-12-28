/** Why a reply failed, as far as another model could help. */
export type FailureReason = "limit" | "login" | "capacity";

/** The last run of a thread failed for such a reason, on this model of this account. */
export interface FailedRun {
  readonly reason: FailureReason;
  readonly provider: string;
  readonly modelId: string;
}

/** continue-after-failure.json: pieces of what pi and the providers say, as patterns; capitals make no difference. */
export type FailureWordings = Readonly<Record<FailureReason | "never" | "refused", readonly string[]>>;

/** The reason in pi's own text, or nothing: then another model is not offered. `never` has the last word. */
export function failureReason(text: string, wordings: FailureWordings): FailureReason | undefined {
  if (says(text, wordings.never)) return undefined;
  return (["capacity", "login", "limit"] as const).find((reason) => says(text, wordings[reason]));
}

/** Whether pi refused a message for certain because there is no login, so that the message is not in the thread. */
export function refusedForLogin(text: string, wordings: FailureWordings): boolean {
  return says(text, wordings.refused);
}

/** What just failed is not offered: the model on that account, or everything on it when its login failed. */
export function mayContinueWith(failed: FailedRun, choice: { readonly provider: string; readonly modelId: string }): boolean {
  return choice.provider !== failed.provider || (failed.reason !== "login" && choice.modelId !== failed.modelId);
}

function says(text: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => new RegExp(pattern, "is").test(text));
}
