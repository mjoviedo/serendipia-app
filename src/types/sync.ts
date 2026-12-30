export interface GitHubConfig {
  token: string;
  owner: string;
  repo: string;
  branch: string;
}

export interface GitHubRepoRef {
  owner: string;
  repo: string;
  branch: string;
}

export interface ProjectGitHubOverride {
  owner?: string;
  repo?: string;
  branch?: string;
  token?: string;
  lastSyncedTarget?: string;
}

export interface ResolvedGitHubConfig {
  config: GitHubConfig | null;
  owner: string;
  repo: string;
  branch: string;
  token: string;
  isCustomRepo: boolean;
  isCustomToken: boolean;
  repoSource: 'project' | 'global' | 'none';
  tokenSource: 'project' | 'global' | 'none';
  lastSyncedTarget?: string;
}

export interface RecentGitHubRepo {
  owner: string;
  repo: string;
  branch: string;
  lastUsedAt: string;
}

export interface LocalSyncSummary {
  hasChanges: boolean;
  isFirstPush: boolean;
  projectModified: boolean;
  modifiedSources: number;
  modifiedQuotations: number;
  modifiedCodes: number;
  modifiedMemos: number;
  totalModifiedItems: number;
  oversizedSources: Array<{ id: string; title: string; fileSize: number }>;
  lastSyncSha?: string;
}

export interface RemoteProjectSummary {
  id: string;
  name: string;
  description: string;
  updatedAt: string;
  githubPath: string;
  existsLocally: boolean;
  localUpdatedAt?: string;
  localTarget?: string;
}

export interface PushProjectResult {
  commitSha: string;
  filesWritten: number;
  filesDeleted: number;
  skippedOversized: Array<{ id: string; title: string; fileSize: number }>;
}

export interface PullProjectResult {
  projectName: string;
  commitSha: string;
  sourcesCount: number;
  quotationsCount: number;
  codesCount: number;
  memosCount: number;
  preservedOversizedCount: number;
}

export interface RemoteCommitInfo {
  sha: string;
  shortSha: string;
  message: string;
  date?: string;
  author?: string;
}

export type RemoteCheckOutcome = 'ok' | 'missing' | 'error';

export interface RemoteProjectCheckState {
  projectId: string;
  targetKey: string;
  checking: boolean;
  outcome?: RemoteCheckOutcome;
  commit?: RemoteCommitInfo;
  checkedAt?: string;
  errorMessage?: string;
}

export type SyncDisplayStatus =
  | 'unconfigured'
  | 'checking'
  | 'unverified'
  | 'synced_verified'
  | 'local_pending'
  | 'remote_ahead'
  | 'conflict'
  | 'target_changed';

export interface SyncDisplayInfo {
  status: SyncDisplayStatus;
  label: string;
  shortLabel: string;
  description: string;
  isRemoteAhead: boolean;
  isVerifiedSynced: boolean;
  hasConflict: boolean;
  checkedAt?: string;
  remoteCommit?: RemoteCommitInfo;
  errorMessage?: string;
}

