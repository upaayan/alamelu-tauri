import type { ComposerImageAttachment, ReadAttachments } from "./desktop-state";

export const NATIVE_ATTACHMENTS_EVENT = "alamelu-native-attachments";

export async function requestNativeClipboardImage(): Promise<ComposerImageAttachment | null> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<ComposerImageAttachment | null>("native_read_clipboard_image");
  } catch {
    return null;
  }
}

export async function requestNativeClipboardFiles(): Promise<ReadAttachments | null> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<ReadAttachments>("native_read_clipboard_files");
  } catch {
    return null;
  }
}

/** null: no native file window here, use the browser's. */
export async function requestNativePickedAttachments(): Promise<ReadAttachments | null> {
  const { invoke, isTauri } = await import("@tauri-apps/api/core");
  return isTauri() ? invoke<ReadAttachments>("native_pick_attachments") : null;
}

/** At the drop itself, before the files are read: the window notes which box they were meant for. */
export function dispatchNativeAttachments(reading: Promise<ReadAttachments>): void {
  window.dispatchEvent(
    new CustomEvent(NATIVE_ATTACHMENTS_EVENT, { detail: reading }),
  );
}
