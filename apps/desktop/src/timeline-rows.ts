import type { TranscriptMessage } from "./desktop-state";

/**
 * The saved rows as the thread shows them. Earlier versions wrote "Stopped" under every thread each time the app was
 * closed; one is left out where the turn before it had ended already. After a half answer or a cut-off tool it stays.
 * A tool saved as running, with the end of its turn after it, was cut off.
 */
export function rowsToShow(transcript: readonly TranscriptMessage[]): readonly TranscriptMessage[] {
  const lastEnd = transcript.map(endsTurn).lastIndexOf(true);
  let ended = false;
  let changed = false;
  const rows = transcript.flatMap((item, index): TranscriptMessage[] => {
    if (ended && item.kind === "activity" && item.label === "Stopped") {
      changed = true;
      return [];
    }
    if (endsTurn(item)) ended = true;
    else if (item.kind === "message" || item.kind === "tool") ended = false;
    if (item.kind === "tool" && item.status === "running" && index < lastEnd) {
      changed = true;
      return [{ ...item, status: "error", detail: "Interrupted" }];
    }
    return [item];
  });
  return changed ? rows : transcript;
}

function endsTurn(item: TranscriptMessage): boolean {
  return item.kind === "summary" ? item.presentation === "divider" : item.kind === "activity" && (item.label === "Stopped" || item.label === "Stopped by you");
}
