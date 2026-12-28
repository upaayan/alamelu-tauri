import { execFile } from "node:child_process";
import path from "node:path";

function validateFilePath(workspacePath: string, filePath: string): string {
  const resolved = path.resolve(workspacePath, filePath);
  if (!resolved.startsWith(workspacePath + path.sep) && resolved !== workspacePath) {
    throw new Error("Path escapes workspace");
  }
  return filePath;
}

export interface ChangedFileEntry {
  readonly path: string;
  readonly status: "added" | "modified" | "deleted" | "untracked";
  readonly staged: boolean;
}

/** The changes inside the opened folder, each new file on its own, named as seen from that folder. */
export async function getChangedFiles(workspacePath: string): Promise<ChangedFileEntry[]> {
  const run = (args: string[]) =>
    new Promise<string | undefined>((resolve) => {
      execFile("git", args, { cwd: workspacePath, maxBuffer: 20 * 1024 * 1024 }, (error, stdout) => resolve(error ? undefined : stdout));
    });
  // Git names files from the top of the repository, also when asked from a folder inside it.
  const [status, folder] = await Promise.all([
    run(["status", "--porcelain", "-z", "--untracked-files=all", "--", "."]),
    run(["rev-parse", "--show-prefix"]),
  ]);
  if (status === undefined || folder === undefined) return [];
  const prefix = folder.replace(/\r?\n$/, "");
  const entries: ChangedFileEntry[] = [];
  const fields = status.split("\0");
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (!field) continue;
    const xy = field.slice(0, 2);
    const filePath = field.slice(3);
    // A renamed or copied file is followed by its old name.
    if (/[RC]/.test(xy)) index += 1;
    entries.push({
      path: filePath.startsWith(prefix) ? filePath.slice(prefix.length) : filePath,
      status: parseStatus(xy),
      staged: isFullyStaged(xy),
    });
  }
  return entries;
}

export function getFileDiff(workspacePath: string, filePath: string): Promise<string> {
  validateFilePath(workspacePath, filePath);
  return new Promise((resolve) => {
    execFile(
      "git",
      // A name like [id].ts is that file, not a pattern.
      ["--literal-pathspecs", "diff", "--", filePath],
      { cwd: workspacePath, maxBuffer: 5 * 1024 * 1024 },
      (error, stdout) => {
        if (error || !stdout.trim()) {
          // Try staged diff
          execFile(
            "git",
            ["--literal-pathspecs", "diff", "--cached", "--", filePath],
            { cwd: workspacePath, maxBuffer: 5 * 1024 * 1024 },
            (error2, stdout2) => {
              if (!error2 && stdout2.trim()) {
                resolve(stdout2);
                return;
              }
              // Untracked file — show content as all-additions diff
              execFile(
                "git",
                ["diff", "--no-index", "--", "/dev/null", filePath],
                { cwd: workspacePath, maxBuffer: 5 * 1024 * 1024 },
                (_error3, stdout3) => {
                  // git diff --no-index exits 1 when files differ, which is expected
                  resolve(stdout3 || "");
                },
              );
            },
          );
          return;
        }
        resolve(stdout);
      },
    );
  });
}

export function stageFile(workspacePath: string, filePath: string): Promise<void> {
  validateFilePath(workspacePath, filePath);
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["--literal-pathspecs", "add", "--", filePath],
      { cwd: workspacePath },
      (error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      },
    );
  });
}

function parseStatus(xy: string): ChangedFileEntry["status"] {
  const x = xy[0] ?? " ";
  const y = xy[1] ?? " ";

  if (x === "?" && y === "?") {
    return "untracked";
  }
  if (x === "A" || y === "A") {
    return "added";
  }
  if (x === "D" || y === "D") {
    return "deleted";
  }
  return "modified";
}

function isFullyStaged(xy: string): boolean {
  const x = xy[0] ?? " ";
  const y = xy[1] ?? " ";
  if (x === "?" || x === " ") return false;
  return y === " ";
}
