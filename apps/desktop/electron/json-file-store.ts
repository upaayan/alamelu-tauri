import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

export class JsonFileStore<T> {
  private readonly rootDir: string;
  /** The last write of each file, until it has ended. */
  private readonly writes = new Map<string, Promise<void>>();
  /** What was asked for and is not on the disk yet, also because it was refused. */
  private readonly unsaved = new Map<string, string>();

  constructor(userDataDir: string, subdir: string) {
    this.rootDir = join(userDataDir, subdir);
  }

  /** Undefined only if nothing was saved yet; a file that can't be read throws, so that nobody takes it for a missing one. */
  async read(sessionKey: string): Promise<T | undefined> {
    let raw: string;
    try {
      raw = await readFile(this.filePath(sessionKey), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    return raw.trim() ? (JSON.parse(raw) as T) : undefined;
  }

  /** Writes of one file end in the order they were asked for, and each replaces the file in one step. */
  write(sessionKey: string, data: T): Promise<void> {
    return this.save(sessionKey, `${JSON.stringify(data, null, 2)}\n`);
  }

  private save(sessionKey: string, text: string): Promise<void> {
    this.unsaved.set(sessionKey, text);
    const write = (this.writes.get(sessionKey) ?? Promise.resolve()).then(async () => {
      await this.replaceFile(this.filePath(sessionKey), text);
      if (this.unsaved.get(sessionKey) === text) this.unsaved.delete(sessionKey);
    });
    const ended = write.then(
      () => undefined,
      () => undefined,
    );
    this.writes.set(sessionKey, ended);
    void ended.then(() => {
      if (this.writes.get(sessionKey) === ended) this.writes.delete(sessionKey);
    });
    return write;
  }

  /** Keeps the file as it is, in the same folder under another name, and leaves its place free for a new one. */
  async setAside(sessionKey: string): Promise<void> {
    const filePath = this.filePath(sessionKey);
    await rename(filePath, `${filePath}.damaged-${Date.now()}`);
  }

  /** Resolves when everything asked for so far has been written. What was refused is tried once more; throws if some of it is refused again. */
  async settled(): Promise<void> {
    await Promise.all(this.writes.values());
    throwWhatFailed(await Promise.allSettled([...this.unsaved].map(([sessionKey, text]) => this.save(sessionKey, text))));
  }

  private async replaceFile(filePath: string, text: string): Promise<void> {
    await mkdir(this.rootDir, { recursive: true });
    const tmpPath = join(this.rootDir, `${randomUUID()}.tmp`);
    try {
      await writeFile(tmpPath, text, "utf8");
      await rename(tmpPath, filePath);
    } catch (error) {
      await unlink(tmpPath).catch(() => undefined);
      throw error;
    }
  }

  private filePath(sessionKey: string): string {
    return join(this.rootDir, `${encodeURIComponent(sessionKey)}.json`);
  }
}

/** For several things that each had to be tried: one error with all the reasons. */
export function throwWhatFailed(results: readonly PromiseSettledResult<unknown>[]): void {
  const reasons = results.flatMap((result) =>
    result.status === "rejected" ? [result.reason instanceof Error ? result.reason.message : String(result.reason)] : [],
  );
  if (reasons.length > 0) throw new Error([...new Set(reasons)].join("\n"));
}
