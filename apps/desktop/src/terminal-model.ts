export const TERMINAL_REPLAY_BUFFER_LENGTH = 1_000_000;
/** The most a terminal takes in one write. */
export const MAX_TERMINAL_WRITE_LENGTH = 128 * 1024;

/** What he typed or pasted, in pieces a terminal takes; no character is cut in two. */
export function terminalInputPieces(data: string): readonly string[] {
  const pieces: string[] = [];
  for (let start = 0; start < data.length; ) {
    let end = start + MAX_TERMINAL_WRITE_LENGTH;
    if (end < data.length && /[\uD800-\uDBFF]/.test(data.charAt(end - 1))) end -= 1;
    pieces.push(data.slice(start, end));
    start = end;
  }
  return pieces;
}

export interface TerminalReplayUpdate {
  readonly replay: string;
  readonly truncated: boolean;
}

export function appendTerminalReplay(
  replay: string,
  data: string,
  alreadyTruncated = false,
): TerminalReplayUpdate {
  const nextReplay = replay + data;
  if (nextReplay.length <= TERMINAL_REPLAY_BUFFER_LENGTH) {
    return { replay: nextReplay, truncated: alreadyTruncated };
  }

  return {
    replay: nextReplay.slice(-TERMINAL_REPLAY_BUFFER_LENGTH),
    truncated: true,
  };
}
