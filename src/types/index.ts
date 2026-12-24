export type SyncStatus =
  | 'IN_SYNC'
  | 'LOCAL_AHEAD'
  | 'REMOTE_AHEAD'
  | 'LOCAL_ONLY'
  | 'REMOTE_ONLY'
  | 'CONFLICT'
  /** The share has the file but it can't be read or decrypted; `error` says why. */
  | 'UNREADABLE';

export interface FileSyncItem {
  relativePath: string;
  localExists: boolean;
  remoteExists: boolean;
  localHash?: string;
  remoteHash?: string;
  localMtime?: string;
  remoteMtime?: string;
  localSize?: number;
  remoteSize?: number;
  status: SyncStatus;
  /** Why the share copy is `UNREADABLE`, and what to do about it. */
  error?: string;
}

export type SyncDirection = 'push' | 'pull' | 'sync';

/** Where a share is in turning encryption on, off, or replacing its key. */
export type ShareState = 'off' | 'enabling' | 'on' | 'rotating' | 'disabling';

/** Why secrets on the share can't be read or written right now. */
export type BlockReason =
  'needs-passphrase' | 'change-in-progress' | 'key-file-missing' | 'confirm-plain';

/** The private half of the share's master key: the text of the master key file, as PEM. */
export interface MasterSecret {
  masterKey: string;
}

/** Either of the two things that open an encrypted share. */
export type ShareSecret = { passphrase: string } | MasterSecret;

export interface EncryptionStatus {
  /** What the share's key file says; `off` when there is none. */
  state: ShareState;
  blocked: BlockReason | null;
  /**
   * Folders older versions left unencrypted, by path relative to the share; only while `on` and
   * unlocked.
   */
  plainFolders: string[];
  /**
   * Tells which master key the share has, whenever it has a key file. While `off`, turning encryption on
   * uses that master key again.
   */
  masterKeyFingerprint?: string;
  /** Why the share could not be checked for `plainFolders`. */
  plainFoldersError?: string;
  change?: { by: string; startedAt: string };
}

export interface ChangeProgress {
  done: number;
  total: number;
}

export interface ChangeResult {
  success: boolean;
  /**
   * Set when an unsuccessful change is recorded on the share, so its new secrets are the ones in use
   * and it has to be finished; `unknown` when the share could not be read to find out; `replaced` when
   * another PC began a change at the same moment and that one was kept. Absent when nothing was started.
   */
  started?: true | 'unknown' | 'replaced';
  /** A new master key file was saved for this change. */
  savedMasterKey?: true;
  /** What stopped a started change, when it was not a problem with particular files. */
  error?: string;
  /** Files or folders left as they were, by path relative to the share. */
  failures: { path: string; error: string }[];
  /**
   * Folders left alone because nothing shows they are Hangar projects: those with a plain `secrets`
   * folder, when encrypting, and those this user can't open.
   */
  skipped: string[];
}

/** Which side wins for one conflicting variable. */
export type SecretResolution = 'local' | 'remote';

/** One variable both sides changed, with each side's value (undefined = deleted on that side). */
export interface SecretConflict {
  key: string;
  local?: string;
  remote?: string;
}

export interface FileSyncResult {
  success: boolean;
  conflict?: boolean;
  conflictingKeys?: string[];
  conflictDetails?: SecretConflict[];
  action?: 'pushed' | 'pulled' | 'merged' | 'already-synced';
  error?: string;
}

export interface SyncAllResult {
  success: boolean;
  conflicts: string[];
  errors: Array<{ path: string; error: string }>;
}

export interface ProjectLink {
  id: string;
  title: string;
  url: string;
  category?: string;
  updatedAt?: string;
  updatedBy?: string;
}

/** The editable fields of a bookmark (what the editor dialog returns). */
export type BookmarkFields = Pick<ProjectLink, 'title' | 'url' | 'category'>;

export type ConflictResolution = 'local' | 'remote' | 'both';

export interface LinkConflict {
  id: string;
  local?: ProjectLink;
  remote?: ProjectLink;
}

export interface LinkSyncResult {
  success: boolean;
  serverSynced: boolean;
  links: ProjectLink[];
  conflict?: boolean;
  conflicts?: LinkConflict[];
  error?: string;
}

/** Which part of the working tree a change sits in. A file staged and then edited again is in both. */
export type GitChangeArea = 'conflicted' | 'staged' | 'unstaged' | 'untracked';

export interface GitChange {
  path: string;
  /** Path before a rename or copy. */
  fromPath?: string;
  area: GitChangeArea;
  /** Porcelain status letter: M, A, D, R, C, T, U or ? (untracked). */
  code: string;
}

export interface GitStatus {
  branch: string;
  isClean: boolean;
  /** Distinct paths with any change, staged or not. */
  modifiedCount: number;
  remoteUrl?: string | null;
  /** Tracking branch, e.g. origin/main; null when the branch has none. */
  upstream?: string | null;
  /** Commits ahead of / behind the upstream as of the last fetch. */
  ahead?: number;
  behind?: number;
  changes?: GitChange[];
  /** When this clone last fetched (FETCH_HEAD's time); null if it never has. */
  lastFetchedAt?: string | null;
}

export interface ProjectScript {
  name: string;
  command: string;
}

export interface ProjectManifest {
  projectId: string;
  remoteFolder: string;
  files: Array<{ pattern: string; description?: string }>;
  exclude?: string[];
}

export interface ProjectEntry {
  id: string;
  name: string;
  localPath: string;
  remoteFolder?: string;
  gitRemote?: string;
  gitFingerprint?: string;
  lastSynced?: string;
  isRemoteOnly?: boolean;
  /** Team-wide labels such as "web" or "unity", shared through the registry like the name. */
  tags?: string[];
}

export interface AppConfig {
  globalNetworkRoot: string;
  projects: ProjectEntry[];
  /** Set on load when the share's projects.json exists but couldn't be read; never saved. */
  registryError?: string;
}

export interface SaveConfigResult {
  /** The config as saved, after id and share-folder normalisation. */
  config: AppConfig;
  /** Saved on this machine, but updating the share failed. */
  shareError?: string;
}

export interface ProjectScanResult {
  projectId: string;
  localRoot: string;
  remoteRoot: string;
  files: FileSyncItem[];
  /** Something on the share needs attention, though the files could be read. */
  shareWarning?: string;
}

export interface DiffResult {
  localContent: string;
  remoteContent: string;
}

/** What the window's close button does. 'ask' prompts once, then remembers the answer. */
export type CloseBehavior = 'ask' | 'tray' | 'quit';

export type UpdateStatus =
  'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'ready' | 'error';

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  /** Newest published release, once a check has found one. */
  latestVersion?: string;
  /** GitHub release page for the newest release. */
  releaseUrl?: string;
  /** Only installed builds can download and install; dev runs can still check. */
  canInstall: boolean;
  error?: string;
}

/** The floorplan committed in a project's clone (`floorplan/map.html`). */
export interface FloorplanInfo {
  available: boolean;
  /** Commit date, or the file's modified time when it isn't committed. */
  updatedAt?: string;
  commit?: string;
  author?: string;
  /** New or changed since the last commit, so teammates don't have this version. */
  uncommitted?: boolean;
  /** Git could not read the clone, so the commit state is unknown. */
  gitUnavailable?: boolean;
}
