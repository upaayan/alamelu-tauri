import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PiDesktopApi } from "./ipc";
import { InlineDiff } from "./diff-inline";
import { RefreshIcon } from "./icons";
import { extensionToLanguage } from "./syntax-highlight";
import { loadReviewed, pruneReviewed, saveReviewed } from "./reviewed-files-store";

interface ChangedFile {
  readonly path: string;
  readonly status: "added" | "modified" | "deleted" | "untracked";
  readonly staged: boolean;
}

export interface DiffPanelFileRequest {
  readonly path: string;
  readonly nonce: number;
}

interface DiffPanelProps {
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly api: PiDesktopApi;
  readonly sessionStatus: string | undefined;
  readonly fileRequest?: DiffPanelFileRequest | null;
}

/** A Windows path as Linux sees it, where pi runs: C:\work is /mnt/c/work, \\wsl.localhost\Ubuntu\home is /home. Others stay. */
function pathForPi(name: string): string {
  if (!/^([A-Za-z]:|\\\\)/.test(name)) return name;
  return name.replace(/\\/g, "/").replace(/^\/\/[^/]+\/[^/]+/, "").replace(/^([A-Za-z]):/, (_, drive: string) => `/mnt/${drive.toLowerCase()}`);
}

/** pi names a file as "src/a.ts", "./src/a.ts" or with its whole path. */
export function isSameFile(folder: string, listed: string, named: string): boolean {
  const start = `${pathForPi(folder).replace(/\/$/, "")}/`;
  const file = pathForPi(named);
  return listed === (file.startsWith(start) ? file.slice(start.length) : file.replace(/^\.\//, ""));
}

export function DiffPanel({
  workspaceId,
  sessionId,
  api,
  sessionStatus,
  fileRequest,
}: DiffPanelProps) {
  const [files, setFiles] = useState<readonly ChangedFile[]>([]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [diff, setDiff] = useState({ file: "", text: "" });
  const [loading, setLoading] = useState(false);
  const [listVersion, setListVersion] = useState(0);
  const [stageError, setStageError] = useState("");
  const latestRefresh = useRef(0);
  const wantedFile = useRef<string | undefined>(undefined);
  const [reviewed, setReviewed] = useState<ReadonlySet<string>>(() =>
    loadReviewed(workspaceId, sessionId),
  );

  useEffect(() => {
    setReviewed(loadReviewed(workspaceId, sessionId));
  }, [workspaceId, sessionId]);

  const refresh = useCallback(() => {
    setLoading(true);
    const refreshId = ++latestRefresh.current;
    void api.getChangedFiles(workspaceId).then((result) => {
      if (refreshId !== latestRefresh.current) return;
      const wanted = wantedFile.current;
      wantedFile.current = undefined;
      setFiles(result);
      setListVersion(refreshId);
      setSelectedFile((current) =>
        wanted
          ? (result.find((f) => isSameFile(workspaceId, f.path, wanted))?.path ?? null)
          : current && !result.some((f) => f.path === current)
            ? null
            : current,
      );
      setReviewed((current) => {
        const pruned = pruneReviewed(current, result.map((f) => f.path));
        if (pruned !== current) {
          saveReviewed(workspaceId, sessionId, pruned);
        }
        return pruned;
      });
      setLoading(false);
    });
  }, [api, workspaceId, sessionId]);

  const prevStatusRef = useRef(sessionStatus);
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = sessionStatus;
    if (prev === "running" && sessionStatus !== "running") {
      refresh();
    }
  }, [sessionStatus, refresh]);

  useEffect(() => {
    refresh();
  }, [workspaceId, sessionId]);

  useEffect(() => {
    if (!fileRequest) return;
    wantedFile.current = fileRequest.path;
    refresh();
  }, [fileRequest]);

  useEffect(() => {
    setStageError("");
  }, [selectedFile]);

  // Again after each new list: the file may have changed once more.
  useEffect(() => {
    if (!selectedFile) return undefined;
    let current = true;
    void api.getFileDiff(workspaceId, selectedFile).then((text) => {
      if (current) setDiff({ file: selectedFile, text });
    });
    return () => {
      current = false;
    };
  }, [api, workspaceId, selectedFile, listVersion]);

  const fileListRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!selectedFile) return;
    const row = fileListRef.current?.querySelector<HTMLElement>(
      `[data-file-path="${CSS.escape(selectedFile)}"]`,
    );
    row?.scrollIntoView({ block: "nearest", behavior: "auto" });
  }, [selectedFile, files]);

  const handleStage = (filePath: string) => {
    setStageError("");
    void api.stageFile(workspaceId, filePath).then(refresh, (error) => {
      setStageError(`${filePath} could not be staged: ${error instanceof Error ? error.message : String(error)}`);
    });
  };

  const toggleReviewed = useCallback(
    (filePath: string) => {
      setReviewed((current) => {
        const next = new Set(current);
        if (next.has(filePath)) {
          next.delete(filePath);
        } else {
          next.add(filePath);
        }
        saveReviewed(workspaceId, sessionId, next);
        return next;
      });
    },
    [workspaceId, sessionId],
  );

  const reviewedCount = useMemo(
    () => files.reduce((acc, f) => acc + (reviewed.has(f.path) ? 1 : 0), 0),
    [files, reviewed],
  );

  return (
    <aside className="diff-panel">
      <div className="diff-panel__header">
        <h2 className="diff-panel__title">Changes</h2>
        {files.length > 0 ? (
          <span className="diff-panel__counter" data-testid="diff-panel-counter">
            {`Reviewed ${reviewedCount} of ${files.length}`}
          </span>
        ) : null}
        <button
          className="icon-button"
          type="button"
          onClick={refresh}
          aria-label="Refresh"
          disabled={loading}
        >
          <RefreshIcon />
        </button>
      </div>

      {files.length === 0 ? (
        <div className="diff-panel__empty">No changes</div>
      ) : (
        <>
          <div className="diff-panel__file-list" ref={fileListRef}>
            {files.map((file) => {
              const isReviewed = reviewed.has(file.path);
              const isSelected = selectedFile === file.path;
              const className = [
                "diff-panel__file",
                isSelected ? "diff-panel__file--selected" : "",
                isReviewed ? "diff-panel__file--reviewed" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <div className={className} key={file.path} data-file-path={file.path}>
                  <input
                    aria-label={`Mark ${file.path} reviewed`}
                    className="diff-panel__reviewed-checkbox"
                    data-testid={`diff-panel-reviewed-${file.path}`}
                    type="checkbox"
                    checked={isReviewed}
                    onChange={() => toggleReviewed(file.path)}
                  />
                  <button
                    className="diff-panel__file-name"
                    type="button"
                    onClick={() => {
                      // His click counts more than a file asked for before it.
                      wantedFile.current = undefined;
                      setSelectedFile(file.path === selectedFile ? null : file.path);
                    }}
                  >
                    <span className={`diff-panel__status-dot diff-panel__status-dot--${file.status}`} />
                    <span>{file.path}</span>
                  </button>
                  <button
                    className="diff-panel__stage-btn"
                    type="button"
                    onClick={() => handleStage(file.path)}
                    disabled={file.staged}
                  >
                    {file.staged ? "Staged" : "Stage"}
                  </button>
                </div>
              );
            })}
          </div>

          {stageError ? (
            <div className="diff-panel__empty" role="alert">
              {stageError}
            </div>
          ) : null}

          {selectedFile && diff.file === selectedFile && diff.text ? (
            <div className="diff-panel__viewer">
              <div className="diff-panel__viewer-header">{selectedFile}</div>
              <InlineDiff diff={diff.text} language={extensionToLanguage(selectedFile)} />
            </div>
          ) : null}
        </>
      )}
    </aside>
  );
}
