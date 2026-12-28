import { randomUUID } from "node:crypto";
import { chmod, mkdir, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const lastEdits = new Map<string, Promise<void>>();

/** The edits of one settings file go one after the other: each reads what the one before has saved. */
export function editSettingsFile(
  filePath: string,
  edit: () => Promise<Record<string, unknown>>,
  newFileMode?: number,
): Promise<void> {
  const turn = (lastEdits.get(filePath) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => replaceFile(filePath, `${JSON.stringify(await edit(), null, 2)}\n`, newFileMode));
  lastEdits.set(filePath, turn);
  return turn;
}

/** Writes beside the file and then puts it in its place, so that a save that fails leaves the file as it was. */
async function replaceFile(filePath: string, text: string, newFileMode?: number): Promise<void> {
  // A link stays a link: what it leads to is replaced.
  const target = await realpath(filePath).catch(() => filePath);
  const mode = await stat(target).then(
    (saved) => saved.mode,
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return newFileMode;
    },
  );
  const beside = `${target}.${randomUUID()}.tmp`;
  await mkdir(dirname(target), { recursive: true });
  try {
    await writeFile(beside, text, { encoding: "utf8", mode });
    // The mode of a new file is cut down by the system's own rule for new files.
    if (mode !== undefined) await chmod(beside, mode).catch(() => undefined);
    await rename(beside, target);
  } catch (error) {
    await unlink(beside).catch(() => undefined);
    throw error;
  }
}
