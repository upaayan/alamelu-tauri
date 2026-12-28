import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { sessionKey } from "@alamelu-pi/session-driver";
import type { CatalogStorage } from "./storage.js";
import type {
  SessionCatalogEntry,
  SessionCatalogSnapshot,
  SessionRef,
  WorkspaceCatalogEntry,
  WorkspaceCatalogSnapshot,
  WorkspaceId,
  WorktreeCatalogEntry,
  WorktreeCatalogSnapshot,
  WorktreeId,
} from "./types.js";

type CatalogFileState = {
  version: 2;
  workspaces: WorkspaceCatalogEntry[];
  sessions: SessionCatalogEntry[];
  worktrees: WorktreeCatalogEntry[];
  sessionFiles: Record<string, string>;
};

type ParsedCatalogFileState = Partial<Omit<CatalogFileState, "version">> & {
  version?: 1 | 2;
};

export interface JsonCatalogStoreOptions {
  readonly catalogFilePath?: string;
}

export interface SessionFileCatalogStorage extends CatalogStorage {
  getSessionFile(sessionRef: SessionRef): Promise<string | undefined>;
  setSessionFile(sessionRef: SessionRef, sessionFile: string): Promise<void>;
  deleteSessionFile(sessionRef: SessionRef): Promise<void>;
  replaceWorkspaceSessions(
    workspaceId: WorkspaceId,
    entries: readonly SessionCatalogEntry[],
    sessionFiles: Readonly<Record<string, string>>,
  ): Promise<void>;
}

interface OpenCatalogFile {
  state?: CatalogFileState;
  loadPromise?: Promise<void>;
  writeQueue: Promise<void>;
}

/** One copy of each file for the whole app: two stores with a copy each save over what the other has added. */
const openCatalogFiles = new Map<string, OpenCatalogFile>();

export class JsonCatalogStore implements SessionFileCatalogStorage {
  private readonly filePath: string;
  private readonly file: OpenCatalogFile;

  constructor(options: JsonCatalogStoreOptions = {}) {
    this.filePath = options.catalogFilePath ? resolve(options.catalogFilePath) : defaultCatalogFilePath();
    this.file = openCatalogFiles.get(this.filePath) ?? { writeQueue: Promise.resolve() };
    openCatalogFiles.set(this.filePath, this.file);
  }

  readonly workspaces = {
    listWorkspaces: async (): Promise<WorkspaceCatalogSnapshot> => {
      const state = await this.getState();
      return {
        workspaces: [...state.workspaces].sort(compareWorkspaceEntries).map(cloneWorkspaceEntry),
      };
    },
    getWorkspace: async (workspaceId: WorkspaceId): Promise<WorkspaceCatalogEntry | undefined> => {
      const state = await this.getState();
      const entry = state.workspaces.find((workspace) => workspace.workspaceId === workspaceId);
      return entry ? cloneWorkspaceEntry(entry) : undefined;
    },
    upsertWorkspace: async (entry: WorkspaceCatalogEntry): Promise<void> => {
      await this.mutateState((state) => {
        const index = state.workspaces.findIndex((workspace) => workspace.workspaceId === entry.workspaceId);
        const next = cloneWorkspaceEntry(entry);
        if (index >= 0) {
          state.workspaces[index] = next;
        } else {
          state.workspaces.push(next);
        }
      });
    },
    /** Its sessions stay in the file, unlisted, and are back when the workspace is added again. */
    deleteWorkspace: async (workspaceId: WorkspaceId): Promise<void> => {
      await this.mutateState((state) => {
        state.workspaces = state.workspaces.filter((workspace) => workspace.workspaceId !== workspaceId);
        state.worktrees = state.worktrees.filter(
          (worktree) => !(worktree.workspaceId === workspaceId && worktree.kind === "primary"),
        );
      });
    },
  };

  readonly worktrees = {
    listWorktrees: async (workspaceId?: WorkspaceId): Promise<WorktreeCatalogSnapshot> => {
      const state = await this.getState();
      return {
        worktrees: [...state.worktrees]
          .filter((entry) => (workspaceId ? entry.workspaceId === workspaceId : true))
          .sort(compareWorktreeEntries)
          .map(cloneWorktreeEntry),
      };
    },
    getWorktree: async (worktreeId: WorktreeId): Promise<WorktreeCatalogEntry | undefined> => {
      const state = await this.getState();
      const entry = state.worktrees.find((worktree) => worktree.worktreeId === worktreeId);
      return entry ? cloneWorktreeEntry(entry) : undefined;
    },
    upsertWorktree: async (entry: WorktreeCatalogEntry): Promise<void> => {
      await this.mutateState((state) => {
        const index = state.worktrees.findIndex((worktree) => worktree.worktreeId === entry.worktreeId);
        const next = cloneWorktreeEntry(entry);
        if (index >= 0) {
          state.worktrees[index] = next;
        } else {
          state.worktrees.push(next);
        }
      });
    },
    deleteWorktree: async (worktreeId: WorktreeId): Promise<void> => {
      await this.mutateState((state) => {
        state.worktrees = state.worktrees.filter((worktree) => worktree.worktreeId !== worktreeId);
      });
    },
    replaceWorkspaceWorktrees: async (
      workspaceId: WorkspaceId,
      entries: readonly WorktreeCatalogEntry[],
    ): Promise<void> => {
      await this.mutateState((state) => {
        const nextEntries = entries.map(cloneWorktreeEntry);
        const existingEntries = state.worktrees
          .filter((worktree) => worktree.workspaceId === workspaceId)
          .sort(compareWorktreeEntries);
        if (areWorktreeListsEqual(existingEntries, nextEntries)) {
          return false;
        }

        state.worktrees = [...state.worktrees.filter((worktree) => worktree.workspaceId !== workspaceId), ...nextEntries];
      });
    },
  };

  readonly sessions = {
    listSessions: async (workspaceId?: WorkspaceId): Promise<SessionCatalogSnapshot> => {
      const state = await this.getState();
      const workspaceIds = new Set(state.workspaces.map((workspace) => workspace.workspaceId));
      const sessions = state.sessions
        .filter((entry) => workspaceIds.has(entry.workspaceId) && (workspaceId ? entry.workspaceId === workspaceId : true))
        .sort(compareSessionEntries)
        .map(cloneSessionEntry);
      return { sessions };
    },
    getSession: async (sessionRef: SessionRef): Promise<SessionCatalogEntry | undefined> => {
      const state = await this.getState();
      const entry = state.sessions.find((session) => sessionKey(session.sessionRef) === sessionKey(sessionRef));
      return entry ? cloneSessionEntry(entry) : undefined;
    },
    upsertSession: async (entry: SessionCatalogEntry): Promise<void> => {
      await this.mutateState((state) => {
        const index = state.sessions.findIndex((session) => sessionKey(session.sessionRef) === sessionKey(entry.sessionRef));
        const next = cloneSessionEntry(entry);
        if (index >= 0) {
          state.sessions[index] = next;
        } else {
          state.sessions.push(next);
        }
      });
    },
    /** Changes the entry as it is at that moment, so that two changes at the same time both last. */
    updateSession: async (
      sessionRef: SessionRef,
      change: (entry: SessionCatalogEntry | undefined) => SessionCatalogEntry | undefined,
    ): Promise<void> => {
      await this.mutateState((state) => {
        const key = sessionKey(sessionRef);
        const index = state.sessions.findIndex((session) => sessionKey(session.sessionRef) === key);
        const next = change(index >= 0 ? cloneSessionEntry(state.sessions[index] as SessionCatalogEntry) : undefined);
        if (!next) {
          return false;
        }
        state.sessions.splice(index >= 0 ? index : state.sessions.length, index >= 0 ? 1 : 0, next);
      });
    },
    deleteSession: async (sessionRef: SessionRef): Promise<void> => {
      await this.mutateState((state) => {
        const key = sessionKey(sessionRef);
        state.sessions = state.sessions.filter((session) => sessionKey(session.sessionRef) !== key);
        delete state.sessionFiles[key];
      });
    },
  };

  async getSessionFile(sessionRef: SessionRef): Promise<string | undefined> {
    const state = await this.getState();
    return state.sessionFiles[sessionKey(sessionRef)];
  }

  async setSessionFile(sessionRef: SessionRef, sessionFile: string): Promise<void> {
    await this.mutateState((state) => {
      state.sessionFiles[sessionKey(sessionRef)] = sessionFile;
    });
  }

  async deleteSessionFile(sessionRef: SessionRef): Promise<void> {
    await this.mutateState((state) => {
      delete state.sessionFiles[sessionKey(sessionRef)];
    });
  }

  async replaceWorkspaceSessions(
    workspaceId: WorkspaceId,
    entries: readonly SessionCatalogEntry[],
    sessionFiles: Readonly<Record<string, string>>,
  ): Promise<void> {
    await this.mutateState((state) => {
      const nextEntries = entries.map(cloneSessionEntry);
      const nextKeys = new Set(nextEntries.map((entry) => sessionKey(entry.sessionRef)));

      state.sessions = [
        ...state.sessions.filter((session) => session.workspaceId !== workspaceId),
        ...nextEntries,
      ];

      for (const key of Object.keys(state.sessionFiles)) {
        if (key.startsWith(`${workspaceId}:`) && !nextKeys.has(key)) {
          delete state.sessionFiles[key];
        }
      }

      for (const [key, filePath] of Object.entries(sessionFiles)) {
        state.sessionFiles[key] = filePath;
      }
    });
  }

  /** With every change asked for so far that could be saved. */
  private async getState(): Promise<CatalogFileState> {
    await this.file.writeQueue;
    return this.getSavedState();
  }

  private async getSavedState(): Promise<CatalogFileState> {
    if (this.file.state) {
      return this.file.state;
    }
    if (!this.file.loadPromise) {
      this.file.loadPromise = this.loadState();
    }
    await this.file.loadPromise;
    if (!this.file.state) {
      this.file.state = createEmptyState();
    }
    return this.file.state;
  }

  private async loadState(): Promise<void> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      this.file.state = parseState(raw, this.filePath);
    } catch (error) {
      if (isMissingFileError(error)) {
        this.file.state = createEmptyState();
        return;
      }
      throw error;
    }
  }

  private async mutateState(mutator: (state: CatalogFileState) => void | false): Promise<void> {
    const operation = this.file.writeQueue.then(async () => {
      // A copy, which counts once it is saved: a change the disk refuses must not go out with the next one.
      const state = structuredClone(await this.getSavedState());
      if (mutator(state) === false) {
        return;
      }
      await mkdir(dirname(this.filePath), { recursive: true });
      const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
      const payload = `${JSON.stringify(state, null, 2)}\n`;
      await writeFile(tmpPath, payload, "utf8");
      // Replaces the old file in one step: there is no moment without a list.
      await rename(tmpPath, this.filePath);
      this.file.state = state;
    });

    this.file.writeQueue = operation.then(
      () => undefined,
      () => undefined,
    );

    await operation;
  }
}

function defaultCatalogFilePath(): string {
  return join(homedir(), ".pi-gui", "catalogs.json");
}

function createEmptyState(): CatalogFileState {
  return {
    version: 2,
    workspaces: [],
    sessions: [],
    worktrees: [],
    sessionFiles: {},
  };
}

function parseState(raw: string, filePath: string): CatalogFileState {
  const parsed = JSON.parse(raw) as ParsedCatalogFileState | undefined;
  if (!parsed || (parsed.version !== 1 && parsed.version !== 2)) {
    throw new Error(`Unsupported catalog file format in ${filePath}.`);
  }
  const { workspaces = [], sessions = [], worktrees = [], sessionFiles = {} } = parsed;
  if (![workspaces, sessions, worktrees].every(Array.isArray) || !isRecord(sessionFiles)) {
    throw new Error(`Damaged list in ${filePath}.`);
  }

  return {
    version: 2,
    workspaces: workspaces.map(cloneWorkspaceEntry),
    sessions: sessions.map(cloneSessionEntry),
    worktrees: worktrees.map(cloneWorktreeEntry),
    sessionFiles: { ...sessionFiles },
  };
}

function compareWorkspaceEntries(left: WorkspaceCatalogEntry, right: WorkspaceCatalogEntry): number {
  if (left.pinned && !right.pinned) return -1;
  if (!left.pinned && right.pinned) return 1;
  if (left.sortOrder !== right.sortOrder) return left.sortOrder - right.sortOrder;
  return right.lastOpenedAt.localeCompare(left.lastOpenedAt);
}

function compareSessionEntries(left: SessionCatalogEntry, right: SessionCatalogEntry): number {
  const archiveRank = rankSessionArchiveState(left) - rankSessionArchiveState(right);
  if (archiveRank !== 0) return archiveRank;
  const statusRank = rankSessionStatus(left.status) - rankSessionStatus(right.status);
  if (statusRank !== 0) return statusRank;
  return right.updatedAt.localeCompare(left.updatedAt);
}

function compareWorktreeEntries(left: WorktreeCatalogEntry, right: WorktreeCatalogEntry): number {
  if (left.kind !== right.kind) {
    return left.kind === "primary" ? -1 : 1;
  }
  if (left.pinned && !right.pinned) return -1;
  if (!left.pinned && right.pinned) return 1;
  if (left.updatedAt !== right.updatedAt) return right.updatedAt.localeCompare(left.updatedAt);
  return left.displayName.localeCompare(right.displayName);
}

function areWorktreeListsEqual(
  left: readonly WorktreeCatalogEntry[],
  right: readonly WorktreeCatalogEntry[],
): boolean {
  if (left.length !== right.length) {
    return false;
  }

  const sortedRight = [...right].sort(compareWorktreeEntries);
  return left.every((entry, index) => areWorktreeEntriesEqual(entry, sortedRight[index]));
}

function areWorktreeEntriesEqual(
  left: WorktreeCatalogEntry,
  right: WorktreeCatalogEntry | undefined,
): boolean {
  if (!right) {
    return false;
  }

  return (
    left.worktreeId === right.worktreeId &&
    left.workspaceId === right.workspaceId &&
    left.path === right.path &&
    left.displayName === right.displayName &&
    left.kind === right.kind &&
    left.status === right.status &&
    left.branchName === right.branchName &&
    left.headSha === right.headSha &&
    left.pinned === right.pinned &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt
  );
}

function rankSessionStatus(status: SessionCatalogEntry["status"]): number {
  if (status === "running") return 0;
  if (status === "idle") return 1;
  return 2;
}

function rankSessionArchiveState(session: SessionCatalogEntry): number {
  return session.archivedAt ? 1 : 0;
}

function cloneWorkspaceEntry(entry: WorkspaceCatalogEntry): WorkspaceCatalogEntry {
  return { ...entry };
}

function cloneSessionEntry(entry: SessionCatalogEntry): SessionCatalogEntry {
  return {
    ...entry,
    sessionRef: { ...entry.sessionRef },
  };
}

function cloneWorktreeEntry(entry: WorktreeCatalogEntry): WorktreeCatalogEntry {
  return { ...entry };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isMissingFileError(error: unknown): boolean {
  return (
    isRecord(error) &&
    typeof error.code === "string" &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}
