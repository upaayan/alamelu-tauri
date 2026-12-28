import type { SessionSnapshot } from "@alamelu-pi/session-driver";

export const NEW_THREAD_PLACEHOLDER_TITLE = "New thread";

export function preserveExistingTitleOnGenericOpen(snapshot: SessionSnapshot, existingTitle: string | undefined): SessionSnapshot {
  const title = preserveExistingTitleOnGenericTitle(snapshot.title, existingTitle);
  return title === snapshot.title ? snapshot : { ...snapshot, title };
}

export function preserveExistingTitleOnGenericTitle(snapshotTitle: string, existingTitle: string | undefined): string {
  const title = existingTitle?.trim();
  if (!title || !isGenericRpcTitle(snapshotTitle)) {
    return snapshotTitle;
  }
  return title;
}

function isGenericRpcTitle(title: string): boolean {
  return /^rpc session\b/i.test(title.trim());
}
