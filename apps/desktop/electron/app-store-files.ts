import { execFile } from "node:child_process";

/** Every file git knows or would add, but not those deleted since. */
export function listWorkspaceFiles(workspacePath: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(
      "git",
      // -z: names as they are, git puts accented ones in quotes otherwise. -t: "R " stands before a deleted file.
      ["ls-files", "-z", "-t", "--cached", "--others", "--deleted", "--exclude-standard"],
      { cwd: workspacePath, maxBuffer: 5 * 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          resolve([]);
          return;
        }
        const entries = stdout.split("\0").filter(Boolean);
        const files = new Set(entries.map((entry) => entry.slice(2)));
        for (const entry of entries) {
          if (entry.startsWith("R ")) files.delete(entry.slice(2));
        }
        resolve([...files].sort());
      },
    );
  });
}
