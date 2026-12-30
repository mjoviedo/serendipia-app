import {
  applyPulledProjectSnapshot,
  db,
  markProjectAsSynced,
  type MediaBlobRecord,
  type PulledProjectPayload,
} from '../db/database';
import type {
  Code,
  Draft,
  DraftFolder,
  GraphEdge,
  GraphNode,
  Memo,
  Project,
  Quotation,
  QuotationCode,
  Source,
  SourceFolder,
} from '../types/qda';
import type {
  GitHubConfig,
  GitHubRepoRef,
  ProjectGitHubOverride,
  PullProjectResult,
  PushProjectResult,
  RecentGitHubRepo,
  RemoteCommitInfo,
  RemoteProjectCheckState,
  RemoteProjectSummary,
  ResolvedGitHubConfig,
} from '../types/sync';
import {
  extractYouTubeVideoId,
  inferImageMimeType,
} from '../utils/mediaUtils';

const GITHUB_CONFIG_KEY = 'serendipia_github_config';
const GITHUB_PROJECT_CONFIGS_KEY = 'serendipia_github_project_configs';
const GITHUB_RECENT_REPOS_KEY = 'serendipia_github_recent_repos';
const MAX_RECENT_REPOS = 12;
const MAX_SYNCABLE_BYTES = 25 * 1024 * 1024;
const GITHUB_API_BASE = 'https://api.github.com';

export function normalizeRepoTargetKey(ref: {
  owner: string;
  repo: string;
  branch?: string;
}): string {
  const owner = ref.owner.trim().toLowerCase();
  const repo = ref.repo.trim().toLowerCase();
  const branch = (ref.branch ?? '').trim() || 'main';
  return `${owner}/${repo}@${branch}`;
}

export function formatRepoDisplay(ref: {
  owner: string;
  repo: string;
  branch?: string;
}): string {
  const owner = ref.owner.trim();
  const repo = ref.repo.trim();
  const branch = (ref.branch ?? '').trim() || 'main';
  return `${owner}/${repo} · ${branch}`;
}

export function parseGitHubRepoInput(
  rawOwnerOrPath: string,
  rawRepo = ''
): { owner: string; repo: string } {
  const cleanedFirst = rawOwnerOrPath
    .trim()
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, '')
    .replace(/^git@github\.com:/i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

  const cleanedSecond = rawRepo
    .trim()
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, '')
    .replace(/^git@github\.com:/i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

  if (cleanedFirst.includes('/')) {
    const parts = cleanedFirst.split('/').filter(Boolean);
    if (parts.length >= 2) {
      return { owner: parts[0], repo: parts[1] };
    }
  }

  if (cleanedSecond.includes('/')) {
    const parts = cleanedSecond.split('/').filter(Boolean);
    if (parts.length >= 2) {
      return { owner: parts[0], repo: parts[1] };
    }
  }

  return {
    owner: cleanedFirst,
    repo: cleanedSecond,
  };
}

export function loadGitHubConfig(): GitHubConfig | null {
  try {
    const raw = window.localStorage.getItem(GITHUB_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GitHubConfig>;
    if (!parsed.token || !parsed.owner || !parsed.repo) return null;
    return {
      token: parsed.token,
      owner: parsed.owner,
      repo: parsed.repo,
      branch: parsed.branch || 'main',
    };
  } catch {
    return null;
  }
}

export function saveGitHubConfig(config: GitHubConfig): void {
  const parsed = parseGitHubRepoInput(config.owner, config.repo);
  const cleaned: GitHubConfig = {
    token: config.token.trim(),
    owner: parsed.owner,
    repo: parsed.repo,
    branch: config.branch.trim() || 'main',
  };
  window.localStorage.setItem(GITHUB_CONFIG_KEY, JSON.stringify(cleaned));
  if (cleaned.owner && cleaned.repo) {
    recordRecentGitHubRepo({
      owner: cleaned.owner,
      repo: cleaned.repo,
      branch: cleaned.branch,
    });
  }
}

export function clearGitHubConfig(): void {
  window.localStorage.removeItem(GITHUB_CONFIG_KEY);
}

function readAllProjectOverrides(): Record<string, ProjectGitHubOverride> {
  try {
    const raw = window.localStorage.getItem(GITHUB_PROJECT_CONFIGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ProjectGitHubOverride>;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed;
  } catch {
    return {};
  }
}

function writeAllProjectOverrides(
  map: Record<string, ProjectGitHubOverride>
): void {
  window.localStorage.setItem(GITHUB_PROJECT_CONFIGS_KEY, JSON.stringify(map));
}

export function loadProjectGitHubOverride(
  projectId: string
): ProjectGitHubOverride | null {
  const all = readAllProjectOverrides();
  return all[projectId] ?? null;
}

export function saveProjectGitHubOverride(
  projectId: string,
  override: ProjectGitHubOverride | null
): void {
  const all = readAllProjectOverrides();
  if (!override) {
    delete all[projectId];
    writeAllProjectOverrides(all);
    return;
  }

  const parsedRepo =
    override.owner && override.repo
      ? parseGitHubRepoInput(override.owner, override.repo)
      : { owner: override.owner?.trim() ?? '', repo: override.repo?.trim() ?? '' };

  const cleaned: ProjectGitHubOverride = {};
  if (parsedRepo.owner && parsedRepo.repo) {
    cleaned.owner = parsedRepo.owner;
    cleaned.repo = parsedRepo.repo;
    cleaned.branch = override.branch?.trim() || 'main';
  }
  if (override.token?.trim()) {
    cleaned.token = override.token.trim();
  }
  if (override.lastSyncedTarget?.trim()) {
    cleaned.lastSyncedTarget = override.lastSyncedTarget.trim();
  }

  if (
    !cleaned.owner &&
    !cleaned.repo &&
    !cleaned.branch &&
    !cleaned.token &&
    !cleaned.lastSyncedTarget
  ) {
    delete all[projectId];
  } else {
    all[projectId] = cleaned;
  }
  writeAllProjectOverrides(all);
}

export function clearProjectRepoOverride(
  projectId: string,
  options?: { clearLastSyncedTarget?: boolean }
): void {
  const existing = loadProjectGitHubOverride(projectId);
  if (!existing) return;
  if (options?.clearLastSyncedTarget || !existing.lastSyncedTarget) {
    saveProjectGitHubOverride(projectId, null);
  } else {
    saveProjectGitHubOverride(projectId, {
      lastSyncedTarget: existing.lastSyncedTarget,
    });
  }
}

export function setProjectLastSyncedTarget(
  projectId: string,
  ref: GitHubRepoRef
): void {
  const existing = loadProjectGitHubOverride(projectId) ?? {};
  const nextTarget = normalizeRepoTargetKey(ref);
  saveProjectGitHubOverride(projectId, {
    ...existing,
    lastSyncedTarget: nextTarget,
  });
}

export function resolveProjectGitHubConfig(
  projectId?: string
): ResolvedGitHubConfig {
  const globalCfg = loadGitHubConfig();
  const override = projectId ? loadProjectGitHubOverride(projectId) : null;

  const hasCustomRepo = Boolean(override?.owner && override?.repo);
  const hasGlobalRepo = Boolean(globalCfg?.owner && globalCfg?.repo);
  const owner = hasCustomRepo
    ? override!.owner!
    : hasGlobalRepo
    ? globalCfg!.owner
    : '';
  const repo = hasCustomRepo
    ? override!.repo!
    : hasGlobalRepo
    ? globalCfg!.repo
    : '';
  const branch = hasCustomRepo
    ? override!.branch || 'main'
    : hasGlobalRepo
    ? globalCfg!.branch || 'main'
    : 'main';

  const hasCustomToken = Boolean(override?.token?.trim());
  const hasGlobalToken = Boolean(globalCfg?.token?.trim());
  const token = hasCustomToken
    ? override!.token!.trim()
    : hasGlobalToken
    ? globalCfg!.token.trim()
    : '';

  const repoSource = hasCustomRepo
    ? 'project'
    : hasGlobalRepo
    ? 'global'
    : 'none';
  const tokenSource = hasCustomToken
    ? 'project'
    : hasGlobalToken
    ? 'global'
    : 'none';

  const config =
    owner && repo && token ? { owner, repo, branch, token } : null;

  return {
    config,
    owner,
    repo,
    branch,
    token,
    isCustomRepo: hasCustomRepo,
    isCustomToken: hasCustomToken,
    repoSource,
    tokenSource,
    lastSyncedTarget: override?.lastSyncedTarget,
  };
}

export function countProjectOverrideUsage(allProjectIds: string[]): {
  customRepoCount: number;
  globalCount: number;
} {
  const all = readAllProjectOverrides();
  let customRepoCount = 0;
  let globalCount = 0;
  for (const id of allProjectIds) {
    const entry = all[id];
    if (entry?.owner && entry?.repo) {
      customRepoCount++;
    } else {
      globalCount++;
    }
  }
  return { customRepoCount, globalCount };
}

export function loadRecentGitHubRepos(): RecentGitHubRepo[] {
  try {
    const raw = window.localStorage.getItem(GITHUB_RECENT_REPOS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecentGitHubRepo =>
          Boolean(item) &&
          typeof (item as RecentGitHubRepo).owner === 'string' &&
          typeof (item as RecentGitHubRepo).repo === 'string' &&
          (item as RecentGitHubRepo).owner.trim().length > 0 &&
          (item as RecentGitHubRepo).repo.trim().length > 0
      )
      .map((item) => ({
        owner: item.owner.trim(),
        repo: item.repo.trim(),
        branch: item.branch?.trim() || 'main',
        lastUsedAt: item.lastUsedAt || new Date().toISOString(),
      }))
      .sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))
      .slice(0, MAX_RECENT_REPOS);
  } catch {
    return [];
  }
}

export function recordRecentGitHubRepo(ref: GitHubRepoRef): RecentGitHubRepo[] {
  const parsed = parseGitHubRepoInput(ref.owner, ref.repo);
  if (!parsed.owner || !parsed.repo) return loadRecentGitHubRepos();
  const branch = ref.branch.trim() || 'main';
  const key = normalizeRepoTargetKey({
    owner: parsed.owner,
    repo: parsed.repo,
    branch,
  });

  const existing = loadRecentGitHubRepos().filter(
    (entry) => normalizeRepoTargetKey(entry) !== key
  );
  const next: RecentGitHubRepo[] = [
    {
      owner: parsed.owner,
      repo: parsed.repo,
      branch,
      lastUsedAt: new Date().toISOString(),
    },
    ...existing,
  ].slice(0, MAX_RECENT_REPOS);

  window.localStorage.setItem(GITHUB_RECENT_REPOS_KEY, JSON.stringify(next));
  return next;
}

export function removeRecentGitHubRepo(ref: GitHubRepoRef): RecentGitHubRepo[] {
  const key = normalizeRepoTargetKey(ref);
  const next = loadRecentGitHubRepos().filter(
    (entry) => normalizeRepoTargetKey(entry) !== key
  );
  window.localStorage.setItem(GITHUB_RECENT_REPOS_KEY, JSON.stringify(next));
  return next;
}

export class GitHubSyncError extends Error {
  status?: number;
  code?: 'REMOTE_CONFLICT' | 'AUTH' | 'NOT_FOUND' | 'EMPTY_REPO' | 'NETWORK';

  constructor(
    message: string,
    options?: {
      status?: number;
      code?: 'REMOTE_CONFLICT' | 'AUTH' | 'NOT_FOUND' | 'EMPTY_REPO' | 'NETWORK';
    }
  ) {
    super(message);
    this.name = 'GitHubSyncError';
    this.status = options?.status;
    this.code = options?.code;
  }
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToUtf8(b64: string): string {
  const clean = b64.replace(/\s/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

async function githubFetch<T>(
  config: GitHubConfig,
  path: string,
  init?: RequestInit
): Promise<T> {
  const url = path.startsWith('http') ? path : `${GITHUB_API_BASE}${path}`;
  let response: Response;

  try {
    response = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${config.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new GitHubSyncError(
      'No hay conexión a internet o no se pudo contactar con GitHub.',
      { code: 'NETWORK' }
    );
  }

  if (response.status === 401) {
    throw new GitHubSyncError(
      'El Token PAT de GitHub es inválido o expiró. Verificá tus credenciales.',
      { status: 401, code: 'AUTH' }
    );
  }

  if (response.status === 403) {
    throw new GitHubSyncError(
      'Permisos insuficientes en GitHub. Asegurate de que el Token tenga permiso de escritura sobre el repositorio (scope "repo" o Contents: Read & Write).',
      { status: 403, code: 'AUTH' }
    );
  }

  if (response.status === 404) {
    throw new GitHubSyncError(
      'No se encontró el repositorio, la rama o la ruta en GitHub.',
      { status: 404, code: 'NOT_FOUND' }
    );
  }

  if (response.status === 409) {
    const bodyText = await response.text().catch(() => '');
    if (bodyText.toLowerCase().includes('empty')) {
      throw new GitHubSyncError('El repositorio está vacío.', {
        status: 409,
        code: 'EMPTY_REPO',
      });
    }
    throw new GitHubSyncError(
      'Conflicto en la rama de GitHub. Intentá descargar los cambios remotos primero.',
      { status: 409, code: 'REMOTE_CONFLICT' }
    );
  }

  if (!response.ok) {
    let detail = '';
    try {
      const json = (await response.json()) as { message?: string };
      if (json.message) detail = ` (${json.message})`;
    } catch {
      // ignore
    }
    throw new GitHubSyncError(
      `Error de GitHub (${response.status})${detail}.`,
      { status: response.status }
    );
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

interface GitHubRepoInfo {
  full_name: string;
  private: boolean;
  default_branch: string;
}

interface GitHubRef {
  ref: string;
  object: { sha: string; type: string };
}

interface GitHubCommit {
  sha: string;
  tree: { sha: string };
}

interface GitHubTreeEntry {
  path: string;
  mode: string;
  type: 'blob' | 'tree';
  sha: string;
  size?: number;
}

interface GitHubTreeResponse {
  sha: string;
  tree: GitHubTreeEntry[];
  truncated: boolean;
}

interface GitHubBlobResponse {
  sha: string;
  content: string;
  encoding: 'base64' | 'utf-8';
}

export async function testGitHubConnection(
  config: GitHubConfig
): Promise<{
  fullName: string;
  isPrivate: boolean;
  branchExists: boolean;
  isEmptyRepo: boolean;
}> {
  const owner = encodeURIComponent(config.owner.trim());
  const repo = encodeURIComponent(config.repo.trim());
  const branch = encodeURIComponent(config.branch.trim() || 'main');

  const repoInfo = await githubFetch<GitHubRepoInfo>(
    config,
    `/repos/${owner}/${repo}`
  );

  try {
    await githubFetch<GitHubRef>(
      config,
      `/repos/${owner}/${repo}/git/ref/heads/${branch}`
    );
    recordRecentGitHubRepo({
      owner: config.owner,
      repo: config.repo,
      branch: config.branch || 'main',
    });
    return {
      fullName: repoInfo.full_name,
      isPrivate: repoInfo.private,
      branchExists: true,
      isEmptyRepo: false,
    };
  } catch (err) {
    if (err instanceof GitHubSyncError && err.code === 'EMPTY_REPO') {
      return {
        fullName: repoInfo.full_name,
        isPrivate: repoInfo.private,
        branchExists: false,
        isEmptyRepo: true,
      };
    }
    if (err instanceof GitHubSyncError && err.status === 404) {
      return {
        fullName: repoInfo.full_name,
        isPrivate: repoInfo.private,
        branchExists: false,
        isEmptyRepo: false,
      };
    }
    throw err;
  }
}

async function ensureBranchExists(config: GitHubConfig): Promise<{
  headCommitSha: string;
  baseTreeSha: string;
}> {
  const owner = encodeURIComponent(config.owner);
  const repo = encodeURIComponent(config.repo);
  const branchName = config.branch.trim() || 'main';
  const branchEncoded = encodeURIComponent(branchName);

  try {
    const ref = await githubFetch<GitHubRef>(
      config,
      `/repos/${owner}/${repo}/git/ref/heads/${branchEncoded}`
    );
    const commit = await githubFetch<GitHubCommit>(
      config,
      `/repos/${owner}/${repo}/git/commits/${ref.object.sha}`
    );
    return {
      headCommitSha: ref.object.sha,
      baseTreeSha: commit.tree.sha,
    };
  } catch (err) {
    if (
      err instanceof GitHubSyncError &&
      (err.code === 'EMPTY_REPO' || err.status === 404)
    ) {
      // Check if repo is empty and initialize README.md on branch via Contents API
      const repoInfo = await githubFetch<GitHubRepoInfo>(
        config,
        `/repos/${owner}/${repo}`
      );
      try {
        // Try getting default branch first in case user typed a new branch name on a non-empty repo
        const defaultRef = await githubFetch<GitHubRef>(
          config,
          `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(
            repoInfo.default_branch
          )}`
        );
        // Create the requested branch from default branch
        await githubFetch(config, `/repos/${owner}/${repo}/git/refs`, {
          method: 'POST',
          body: JSON.stringify({
            ref: `refs/heads/${branchName}`,
            sha: defaultRef.object.sha,
          }),
        });
        const commit = await githubFetch<GitHubCommit>(
          config,
          `/repos/${owner}/${repo}/git/commits/${defaultRef.object.sha}`
        );
        return {
          headCommitSha: defaultRef.object.sha,
          baseTreeSha: commit.tree.sha,
        };
      } catch (innerErr) {
        if (
          innerErr instanceof GitHubSyncError &&
          (innerErr.code === 'EMPTY_REPO' || innerErr.status === 404)
        ) {
          // Repo is genuinely empty -> initialize via Contents API
          const initRes = await githubFetch<{
            commit: { sha: string; tree: { sha: string } };
          }>(config, `/repos/${owner}/${repo}/contents/README.md`, {
            method: 'PUT',
            body: JSON.stringify({
              message: 'Inicializar repositorio de Serendipia QDA',
              content: utf8ToBase64(
                '# Serendipia QDA\n\nRepositorio de sincronización para proyectos de análisis cualitativo.\n'
              ),
              branch: branchName,
            }),
          });
          return {
            headCommitSha: initRes.commit.sha,
            baseTreeSha: initRes.commit.tree.sha,
          };
        }
        throw innerErr;
      }
    }
    throw err;
  }
}

interface GitHubCommitListItem {
  sha: string;
  commit?: {
    message?: string;
    author?: { name?: string; date?: string };
    committer?: { name?: string; date?: string };
  };
  author?: { login?: string } | null;
}

export async function getLatestRemoteProjectCommitInfo(
  config: GitHubConfig,
  projectId: string
): Promise<RemoteCommitInfo | null> {
  const owner = encodeURIComponent(config.owner);
  const repo = encodeURIComponent(config.repo);
  const branch = encodeURIComponent(config.branch || 'main');
  const path = encodeURIComponent(`projects/${projectId}`);

  const commits = await githubFetch<GitHubCommitListItem[]>(
    config,
    `/repos/${owner}/${repo}/commits?sha=${branch}&path=${path}&per_page=1`
  );
  const latest = commits[0];
  if (!latest?.sha) return null;

  const firstLine = (latest.commit?.message ?? '')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean);

  return {
    sha: latest.sha,
    shortSha: latest.sha.slice(0, 7),
    message: firstLine || 'Actualización en GitHub',
    date: latest.commit?.author?.date || latest.commit?.committer?.date,
    author:
      latest.commit?.author?.name || latest.author?.login || undefined,
  };
}

export async function checkRemoteProjectStatus(
  config: GitHubConfig,
  projectId: string
): Promise<Omit<RemoteProjectCheckState, 'checking'>> {
  const targetKey = normalizeRepoTargetKey(config);
  const checkedAt = new Date().toISOString();

  try {
    const commit = await getLatestRemoteProjectCommitInfo(config, projectId);
    if (!commit) {
      return {
        projectId,
        targetKey,
        outcome: 'missing',
        checkedAt,
      };
    }
    return {
      projectId,
      targetKey,
      outcome: 'ok',
      commit,
      checkedAt,
    };
  } catch (err) {
    if (err instanceof GitHubSyncError && err.code === 'EMPTY_REPO') {
      return {
        projectId,
        targetKey,
        outcome: 'missing',
        checkedAt,
      };
    }
    return {
      projectId,
      targetKey,
      outcome: 'error',
      checkedAt,
      errorMessage:
        err instanceof Error
          ? err.message
          : 'No se pudo verificar el estado en GitHub.',
    };
  }
}

async function getLatestRemoteProjectCommitSha(
  config: GitHubConfig,
  projectId: string
): Promise<string | null> {
  try {
    const info = await getLatestRemoteProjectCommitInfo(config, projectId);
    return info?.sha ?? null;
  } catch {
    return null;
  }
}

async function createBlob(
  config: GitHubConfig,
  content: string,
  alreadyBase64 = false
): Promise<string> {
  const owner = encodeURIComponent(config.owner);
  const repo = encodeURIComponent(config.repo);
  const res = await githubFetch<{ sha: string }>(
    config,
    `/repos/${owner}/${repo}/git/blobs`,
    {
      method: 'POST',
      body: JSON.stringify({
        content: alreadyBase64 ? content : utf8ToBase64(content),
        encoding: 'base64',
      }),
    }
  );
  return res.sha;
}

async function readBlobText(
  config: GitHubConfig,
  blobSha: string
): Promise<string> {
  const owner = encodeURIComponent(config.owner);
  const repo = encodeURIComponent(config.repo);
  const res = await githubFetch<GitHubBlobResponse>(
    config,
    `/repos/${owner}/${repo}/git/blobs/${blobSha}`
  );
  if (!res.content) return '';
  if (res.encoding === 'base64') {
    return base64ToUtf8(res.content);
  }
  return res.content;
}

async function readBlobRawBase64(
  config: GitHubConfig,
  blobSha: string
): Promise<string> {
  const owner = encodeURIComponent(config.owner);
  const repo = encodeURIComponent(config.repo);
  const res = await githubFetch<GitHubBlobResponse>(
    config,
    `/repos/${owner}/${repo}/git/blobs/${blobSha}`
  );
  if (!res.content) return '';
  if (res.encoding === 'base64') {
    return res.content.replace(/\s/g, '');
  }
  return utf8ToBase64(res.content);
}

function getSourceFileExtension(source: Source): string {
  if (source.type === 'md') return 'md';
  if (source.type === 'docx') return 'md';
  if (source.type === 'pdf') return 'pdf';
  if (source.type === 'txt') return 'txt';
  if (source.type === 'web') return 'md';
  if (source.type === 'youtube') return 'youtube.json';
  if (source.type === 'audio' || source.type === 'video') {
    const extMatch = /\.([a-z0-9]{2,5})$/i.exec(source.title);
    if (extMatch) return extMatch[1].toLowerCase();
    return source.type === 'audio' ? 'mp3' : 'mp4';
  }
  if (source.type === 'image') {
    const extMatch = /\.(png|jpe?g|webp|gif|svg|bmp|avif)$/i.exec(source.title);
    if (extMatch) return extMatch[1].toLowerCase();
    return 'png';
  }
  return 'txt';
}

function stripDataUrlBase64(content: string): string {
  const idx = content.indexOf('base64,');
  return idx >= 0 ? content.slice(idx + 7) : content;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBlob(b64: string, mimeType: string): Blob {
  const clean = b64.replace(/\s/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}

export async function pushProjectToGitHub(
  config: GitHubConfig,
  projectId: string,
  options?: { forceOverwrite?: boolean; ignoreRemoteConflict?: boolean }
): Promise<PushProjectResult> {
  const project = await db.projects.get(projectId);
  if (!project) {
    throw new GitHubSyncError('El proyecto no existe en la base local.');
  }

  const [
    sources,
    sourceFolders,
    quotations,
    codes,
    quotationCodes,
    memos,
    graphNodes,
    graphEdges,
    drafts,
    draftFolders,
  ] = await Promise.all([
    db.sources.where('projectId').equals(projectId).toArray(),
    db.sourceFolders.where('projectId').equals(projectId).toArray(),
    db.quotations.where('projectId').equals(projectId).toArray(),
    db.codes.where('projectId').equals(projectId).toArray(),
    db.quotationCodes.where('projectId').equals(projectId).toArray(),
    db.memos.where('projectId').equals(projectId).toArray(),
    db.graphNodes.where('projectId').equals(projectId).toArray(),
    db.graphEdges.where('projectId').equals(projectId).toArray(),
    db.drafts.where('projectId').equals(projectId).toArray(),
    db.draftFolders.where('projectId').equals(projectId).toArray(),
  ]);

  const owner = encodeURIComponent(config.owner);
  const repo = encodeURIComponent(config.repo);
  const branch = encodeURIComponent(config.branch || 'main');

  const { headCommitSha, baseTreeSha } = await ensureBranchExists(config);

  const currentTarget = normalizeRepoTargetKey(config);
  const existingOverride = loadProjectGitHubOverride(projectId);
  const targetChanged = Boolean(
    existingOverride?.lastSyncedTarget &&
      existingOverride.lastSyncedTarget !== currentTarget
  );

  // Conflict check against remote commits touching this project in the same repo/branch
  if (
    !options?.forceOverwrite &&
    !options?.ignoreRemoteConflict &&
    !targetChanged &&
    project.lastSyncSha
  ) {
    const remoteLatestProjectSha = await getLatestRemoteProjectCommitSha(
      config,
      projectId
    );
    if (
      remoteLatestProjectSha &&
      remoteLatestProjectSha !== project.lastSyncSha
    ) {
      throw new GitHubSyncError(
        'Hay cambios más recientes en GitHub para este proyecto realizados desde otro dispositivo.',
        { code: 'REMOTE_CONFLICT' }
      );
    }
  }

  const prefix = `projects/${projectId}/`;

  // Fetch existing recursive tree to detect obsolete files to delete atomically
  const existingTree = await githubFetch<GitHubTreeResponse>(
    config,
    `/repos/${owner}/${repo}/git/trees/${baseTreeSha}?recursive=1`
  );
  const existingProjectBlobPaths = existingTree.tree
    .filter((entry) => entry.type === 'blob' && entry.path.startsWith(prefix))
    .map((entry) => entry.path);

  // Prepare modular file map per PLAN.md §4
  const filesToWrite = new Map<string, { content: string; isBase64?: boolean }>();
  const setTextFile = (path: string, content: string) =>
    filesToWrite.set(path, { content, isBase64: false });
  const projectMeta = {
    id: project.id,
    name: project.name,
    description: project.description,
    githubPath: `projects/${project.id}`,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };

  setTextFile(
    `${prefix}project.json`,
    JSON.stringify(projectMeta, null, 2)
  );
  setTextFile(
    `${prefix}codes.json`,
    JSON.stringify(
      codes.map((c) => ({ ...c, syncStatus: 'synced' })),
      null,
      2
    )
  );
  setTextFile(
    `${prefix}source-folders.json`,
    JSON.stringify(
      sourceFolders.map((f) => ({ ...f, syncStatus: 'synced' })),
      null,
      2
    )
  );
  setTextFile(
    `${prefix}draft-folders.json`,
    JSON.stringify(
      draftFolders.map((f) => ({ ...f, syncStatus: 'synced' })),
      null,
      2
    )
  );
  setTextFile(
    `${prefix}memos.json`,
    JSON.stringify(
      memos.map((m) => ({ ...m, syncStatus: 'synced' })),
      null,
      2
    )
  );
  setTextFile(
    `${prefix}graph.json`,
    JSON.stringify(
      {
        nodes: graphNodes.map((n) => ({ ...n, syncStatus: 'synced' })),
        edges: graphEdges.map((e) => ({ ...e, syncStatus: 'synced' })),
      },
      null,
      2
    )
  );

  // Sources (skip >25MB)
  const skippedOversized: Array<{
    id: string;
    title: string;
    fileSize: number;
  }> = [];
  const syncedSourceIds = new Set<string>();

  for (const source of sources) {
    if (!source.syncable || source.fileSize > MAX_SYNCABLE_BYTES) {
      skippedOversized.push({
        id: source.id,
        title: source.title,
        fileSize: source.fileSize,
      });
      continue;
    }

    syncedSourceIds.add(source.id);
    const ext = getSourceFileExtension(source);
    const contentFile = `${source.id}.${ext}`;
    const mediaRecord =
      source.type === 'audio' ||
      source.type === 'video' ||
      source.type === 'image'
        ? await db.mediaBlobs.get(source.id)
        : undefined;

    const sourceMetadata = {
      id: source.id,
      projectId: source.projectId,
      title: source.title,
      type: source.type,
      url: source.url,
      webMeta: source.webMeta,
      mimeType: mediaRecord?.mimeType,
      fileSize: source.fileSize,
      syncable: true,
      folderId: source.folderId,
      order: source.order,
      contentFile,
      createdAt: source.createdAt,
      updatedAt: source.updatedAt,
    };

    setTextFile(
      `${prefix}sources/${source.id}.json`,
      JSON.stringify(sourceMetadata, null, 2)
    );
    if (source.type === 'pdf') {
      filesToWrite.set(`${prefix}sources/${contentFile}`, {
        content: stripDataUrlBase64(source.content),
        isBase64: true,
      });
    } else if (
      source.type === 'audio' ||
      source.type === 'video' ||
      source.type === 'image'
    ) {
      if (mediaRecord?.blob) {
        filesToWrite.set(`${prefix}sources/${contentFile}`, {
          content: await blobToBase64(mediaRecord.blob),
          isBase64: true,
        });
      }
    } else if (source.type === 'youtube') {
      setTextFile(
        `${prefix}sources/${contentFile}`,
        JSON.stringify(
          {
            url: source.url ?? source.content,
            ...(source.youtubeTranscript?.cues?.length
              ? { transcript: source.youtubeTranscript }
              : {}),
          },
          null,
          2
        )
      );
    } else {
      setTextFile(`${prefix}sources/${contentFile}`, source.content);
    }
  }

  // Quotations grouped per sourceId (<sourceId>.json)
  const quotationsBySource = new Map<string, Quotation[]>();
  for (const q of quotations) {
    if (!syncedSourceIds.has(q.sourceId)) continue;
    const list = quotationsBySource.get(q.sourceId) ?? [];
    list.push({ ...q, syncStatus: 'synced' });
    quotationsBySource.set(q.sourceId, list);
  }

  const linksByQuotation = new Map<string, QuotationCode[]>();
  for (const link of quotationCodes) {
    const list = linksByQuotation.get(link.quotationId) ?? [];
    list.push({ ...link, syncStatus: 'synced' });
    linksByQuotation.set(link.quotationId, list);
  }

  for (const [sourceId, sourceQuotes] of quotationsBySource.entries()) {
    const sourceLinks: QuotationCode[] = [];
    for (const q of sourceQuotes) {
      const qLinks = linksByQuotation.get(q.id);
      if (qLinks) sourceLinks.push(...qLinks);
    }

    setTextFile(
      `${prefix}quotations/${sourceId}.json`,
      JSON.stringify(
        {
          sourceId,
          quotations: sourceQuotes,
          quotationCodes: sourceLinks,
        },
        null,
        2
      )
    );
  }

  // Drafts
  for (const draft of drafts) {
    setTextFile(`${prefix}drafts/${draft.id}.md`, draft.markdownContent);
    setTextFile(
      `${prefix}drafts/${draft.id}.json`,
      JSON.stringify(
        {
          id: draft.id,
          projectId: draft.projectId,
          title: draft.title,
          folderId: draft.folderId,
          order: draft.order,
          createdAt: draft.createdAt,
          updatedAt: draft.updatedAt,
        },
        null,
        2
      )
    );
  }

  // Upload blobs in controlled batches
  const treeEntries: Array<{
    path: string;
    mode: '100644';
    type: 'blob';
    sha: string | null;
  }> = [];

  const fileItems = Array.from(filesToWrite.entries());
  const BATCH_SIZE = 6;
  for (let i = 0; i < fileItems.length; i += BATCH_SIZE) {
    const batch = fileItems.slice(i, i + BATCH_SIZE);
    const shas = await Promise.all(
      batch.map(([, fileObj]) =>
        createBlob(config, fileObj.content, fileObj.isBase64)
      )
    );
    batch.forEach(([path], idx) => {
      treeEntries.push({
        path,
        mode: '100644',
        type: 'blob',
        sha: shas[idx],
      });
    });
  }

  // Mark obsolete files in this project folder for deletion
  let filesDeleted = 0;
  for (const oldPath of existingProjectBlobPaths) {
    if (!filesToWrite.has(oldPath)) {
      treeEntries.push({
        path: oldPath,
        mode: '100644',
        type: 'blob',
        sha: null,
      });
      filesDeleted++;
    }
  }

  // Create atomic Git tree
  const newTree = await githubFetch<{ sha: string }>(
    config,
    `/repos/${owner}/${repo}/git/trees`,
    {
      method: 'POST',
      body: JSON.stringify({
        base_tree: baseTreeSha,
        tree: treeEntries,
      }),
    }
  );

  // Create atomic commit
  const newCommit = await githubFetch<{ sha: string }>(
    config,
    `/repos/${owner}/${repo}/git/commits`,
    {
      method: 'POST',
      body: JSON.stringify({
        message: `Serendipia: sincronizar "${project.name}"`,
        tree: newTree.sha,
        parents: [headCommitSha],
      }),
    }
  );

  // Advance branch reference
  await githubFetch(config, `/repos/${owner}/${repo}/git/refs/heads/${branch}`, {
    method: 'PATCH',
    body: JSON.stringify({
      sha: newCommit.sha,
      force: false,
    }),
  });

  await markProjectAsSynced(projectId, newCommit.sha, `projects/${projectId}`);
  setProjectLastSyncedTarget(projectId, {
    owner: config.owner,
    repo: config.repo,
    branch: config.branch || 'main',
  });
  recordRecentGitHubRepo({
    owner: config.owner,
    repo: config.repo,
    branch: config.branch || 'main',
  });

  return {
    commitSha: newCommit.sha,
    filesWritten: filesToWrite.size,
    filesDeleted,
    skippedOversized,
  };
}

export async function listRemoteProjects(
  config: GitHubConfig
): Promise<RemoteProjectSummary[]> {
  const owner = encodeURIComponent(config.owner);
  const repo = encodeURIComponent(config.repo);
  const branch = encodeURIComponent(config.branch || 'main');

  let ref: GitHubRef;
  try {
    ref = await githubFetch<GitHubRef>(
      config,
      `/repos/${owner}/${repo}/git/ref/heads/${branch}`
    );
  } catch (err) {
    if (
      err instanceof GitHubSyncError &&
      (err.code === 'EMPTY_REPO' || err.status === 404)
    ) {
      return [];
    }
    throw err;
  }

  const commit = await githubFetch<GitHubCommit>(
    config,
    `/repos/${owner}/${repo}/git/commits/${ref.object.sha}`
  );
  const tree = await githubFetch<GitHubTreeResponse>(
    config,
    `/repos/${owner}/${repo}/git/trees/${commit.tree.sha}?recursive=1`
  );

  const projectJsonEntries = tree.tree.filter(
    (entry) =>
      entry.type === 'blob' && /^projects\/[^/]+\/project\.json$/.test(entry.path)
  );

  if (projectJsonEntries.length === 0) return [];

  const localProjects = await db.projects.toArray();
  const localById = new Map(localProjects.map((p) => [p.id, p]));

  const summaries: RemoteProjectSummary[] = [];

  for (const entry of projectJsonEntries) {
    try {
      const raw = await readBlobText(config, entry.sha);
      const parsed = JSON.parse(raw) as Partial<Project>;
      if (!parsed.id || !parsed.name) continue;
      const local = localById.get(parsed.id);
      let localTarget: string | undefined;
      if (local) {
        const resolvedLocal = resolveProjectGitHubConfig(local.id);
        if (resolvedLocal.lastSyncedTarget) {
          localTarget = resolvedLocal.lastSyncedTarget;
        } else if (resolvedLocal.owner && resolvedLocal.repo) {
          localTarget = normalizeRepoTargetKey({
            owner: resolvedLocal.owner,
            repo: resolvedLocal.repo,
            branch: resolvedLocal.branch,
          });
        }
      }
      summaries.push({
        id: parsed.id,
        name: parsed.name,
        description: parsed.description ?? '',
        updatedAt: parsed.updatedAt ?? new Date().toISOString(),
        githubPath: parsed.githubPath ?? `projects/${parsed.id}`,
        existsLocally: Boolean(local),
        localUpdatedAt: local?.updatedAt,
        localTarget,
      });
    } catch {
      // Skip malformed project metadata files
    }
  }

  recordRecentGitHubRepo({
    owner: config.owner,
    repo: config.repo,
    branch: config.branch || 'main',
  });

  return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function pullProjectFromGitHub(
  config: GitHubConfig,
  projectId: string
): Promise<PullProjectResult> {
  const owner = encodeURIComponent(config.owner);
  const repo = encodeURIComponent(config.repo);
  const branch = encodeURIComponent(config.branch || 'main');

  const ref = await githubFetch<GitHubRef>(
    config,
    `/repos/${owner}/${repo}/git/ref/heads/${branch}`
  );
  const commit = await githubFetch<GitHubCommit>(
    config,
    `/repos/${owner}/${repo}/git/commits/${ref.object.sha}`
  );
  const tree = await githubFetch<GitHubTreeResponse>(
    config,
    `/repos/${owner}/${repo}/git/trees/${commit.tree.sha}?recursive=1`
  );

  const prefix = `projects/${projectId}/`;
  const projectEntries = tree.tree.filter(
    (e) => e.type === 'blob' && e.path.startsWith(prefix)
  );

  if (projectEntries.length === 0) {
    throw new GitHubSyncError(
      'Este proyecto todavía no existe en el repositorio remoto de GitHub.',
      { code: 'NOT_FOUND' }
    );
  }

  const blobShaByPath = new Map<string, string>();
  for (const entry of projectEntries) {
    blobShaByPath.set(entry.path, entry.sha);
  }

  const readJson = async <T>(relPath: string): Promise<T | null> => {
    const sha = blobShaByPath.get(`${prefix}${relPath}`);
    if (!sha) return null;
    const raw = await readBlobText(config, sha);
    if (!raw.trim()) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      throw new GitHubSyncError(
        `El archivo ${relPath} en GitHub tiene formato JSON inválido.`
      );
    }
  };

  const remoteProjectMeta = await readJson<Project>('project.json');
  if (!remoteProjectMeta) {
    throw new GitHubSyncError(
      'Falta el archivo project.json en la carpeta del proyecto en GitHub.'
    );
  }

  const remoteProjectCommitSha =
    (await getLatestRemoteProjectCommitSha(config, projectId)) ?? ref.object.sha;

  const project: Project = {
    id: remoteProjectMeta.id || projectId,
    name: remoteProjectMeta.name || 'Proyecto sin nombre',
    description: remoteProjectMeta.description ?? '',
    githubPath: `projects/${projectId}`,
    lastSyncSha: remoteProjectCommitSha,
    createdAt: remoteProjectMeta.createdAt ?? new Date().toISOString(),
    updatedAt: remoteProjectMeta.updatedAt ?? new Date().toISOString(),
    syncStatus: 'synced',
  };

  const codes = ((await readJson<Code[]>('codes.json')) ?? [])
    .filter((c) => Boolean(c?.id))
    .map((c) => ({ ...c, projectId: c.projectId ?? projectId, syncStatus: 'synced' as const }));

  const sourceFolders = ((await readJson<SourceFolder[]>('source-folders.json')) ?? [])
    .filter((f) => Boolean(f?.id))
    .map((f) => ({ ...f, projectId: f.projectId ?? projectId, syncStatus: 'synced' as const }));

  const draftFolders = ((await readJson<DraftFolder[]>('draft-folders.json')) ?? [])
    .filter((f) => Boolean(f?.id))
    .map((f) => ({ ...f, projectId: f.projectId ?? projectId, syncStatus: 'synced' as const }));

  const memos = ((await readJson<Memo[]>('memos.json')) ?? [])
    .filter((m) => Boolean(m?.id))
    .map((m) => ({ ...m, projectId: m.projectId ?? projectId, syncStatus: 'synced' as const }));

  const graphData = (await readJson<{
    nodes?: GraphNode[];
    edges?: GraphEdge[];
  }>('graph.json')) ?? { nodes: [], edges: [] };

  const graphNodes = (graphData.nodes ?? [])
    .filter((n) => Boolean(n?.id))
    .map((n) => ({
      ...n,
      projectId: n.projectId ?? projectId,
      syncStatus: 'synced' as const,
    }));
  const graphEdges = (graphData.edges ?? [])
    .filter((e) => Boolean(e?.id))
    .map((e) => ({
      ...e,
      projectId: e.projectId ?? projectId,
      syncStatus: 'synced' as const,
    }));

  // Sources (exclude auxiliary *.youtube.json payload files from metadata list)
  const sourceJsonPaths = projectEntries
    .map((e) => e.path)
    .filter(
      (p) =>
        p.startsWith(`${prefix}sources/`) &&
        p.endsWith('.json') &&
        !p.endsWith('.youtube.json')
    );

  const sources: Source[] = [];
  const mediaBlobs: MediaBlobRecord[] = [];
  for (const fullPath of sourceJsonPaths) {
    const relPath = fullPath.slice(prefix.length);
    const meta = await readJson<
      Partial<Source> & { contentFile?: string; mimeType?: string }
    >(relPath);
    if (!meta) continue;

    // Recover source ID & YouTube type for projects pushed when youtube contentFile collided with <id>.json
    const filenameSourceId = relPath
      .replace(/^sources\//, '')
      .replace(/\.json$/i, '');
    const resolvedId = meta.id || filenameSourceId;
    if (!resolvedId) continue;

    const resolvedType =
      meta.type ?? (typeof meta.url === 'string' && meta.url ? 'youtube' : 'txt');

    let resolvedUrl = meta.url;
    let content = meta.content ?? '';
    let resolvedTranscript = meta.youtubeTranscript;

    if (meta.contentFile) {
      const contentSha = blobShaByPath.get(
        `${prefix}sources/${meta.contentFile}`
      );
      if (contentSha) {
        if (resolvedType === 'pdf') {
          const b64 = await readBlobRawBase64(config, contentSha);
          content = b64 ? `data:application/pdf;base64,${b64}` : '';
        } else if (
          resolvedType === 'audio' ||
          resolvedType === 'video' ||
          resolvedType === 'image'
        ) {
          const b64 = await readBlobRawBase64(config, contentSha);
          const fallbackMime =
            resolvedType === 'audio'
              ? 'audio/mpeg'
              : resolvedType === 'video'
              ? 'video/mp4'
              : inferImageMimeType(meta.contentFile);
          const mimeType = meta.mimeType || fallbackMime;
          if (b64) {
            mediaBlobs.push({
              sourceId: resolvedId,
              projectId: meta.projectId ?? projectId,
              mimeType,
              blob: base64ToBlob(b64, mimeType),
            });
          }
          content = '';
        } else if (resolvedType === 'youtube') {
          const rawYt = await readBlobText(config, contentSha);
          try {
            const parsedYt = JSON.parse(rawYt) as {
              url?: string;
              transcript?: Source['youtubeTranscript'];
            };
            resolvedUrl = resolvedUrl || parsedYt.url;
            if (
              parsedYt.transcript &&
              Array.isArray(parsedYt.transcript.cues)
            ) {
              resolvedTranscript = parsedYt.transcript;
            }
          } catch {
            // ignore
          }
          content = resolvedUrl ?? rawYt;
        } else {
          content = await readBlobText(config, contentSha);
        }
      }
    } else if (resolvedType === 'youtube' && resolvedUrl && !content) {
      content = resolvedUrl;
    }

    const ytId =
      resolvedType === 'youtube'
        ? extractYouTubeVideoId(resolvedUrl || content)
        : null;
    const resolvedTitle =
      meta.title?.trim() ||
      (resolvedType === 'youtube'
        ? ytId
          ? `Video de YouTube (${ytId})`
          : 'Video de YouTube'
        : `Fuente ${resolvedId.slice(0, 6)}`);

    const safeWebMeta = meta.webMeta
      ? {
          canonicalUrl:
            typeof meta.webMeta.canonicalUrl === 'string' &&
            /^https?:\/\//i.test(meta.webMeta.canonicalUrl)
              ? meta.webMeta.canonicalUrl
              : undefined,
          siteName:
            typeof meta.webMeta.siteName === 'string'
              ? meta.webMeta.siteName
              : undefined,
          author:
            typeof meta.webMeta.author === 'string'
              ? meta.webMeta.author
              : undefined,
          publishedAt:
            typeof meta.webMeta.publishedAt === 'string'
              ? meta.webMeta.publishedAt
              : undefined,
          capturedAt:
            typeof meta.webMeta.capturedAt === 'string'
              ? meta.webMeta.capturedAt
              : undefined,
          excerpt:
            typeof meta.webMeta.excerpt === 'string'
              ? meta.webMeta.excerpt
              : undefined,
          imageUrl:
            typeof meta.webMeta.imageUrl === 'string' &&
            /^https?:\/\//i.test(meta.webMeta.imageUrl)
              ? meta.webMeta.imageUrl
              : undefined,
        }
      : undefined;

    sources.push({
      id: resolvedId,
      projectId: meta.projectId ?? projectId,
      title: resolvedTitle,
      type: resolvedType,
      content,
      url: resolvedUrl,
      webMeta: safeWebMeta,
      youtubeTranscript: resolvedTranscript,
      fileSize: meta.fileSize ?? new Blob([content]).size,
      syncable: meta.syncable ?? true,
      folderId: meta.folderId || undefined,
      order: typeof meta.order === 'number' ? meta.order : undefined,
      createdAt: meta.createdAt ?? project.createdAt,
      updatedAt: meta.updatedAt ?? project.updatedAt,
      syncStatus: 'synced',
    });
  }

  // Quotations + QuotationCodes
  const quotationJsonPaths = projectEntries
    .map((e) => e.path)
    .filter(
      (p) =>
        p.startsWith(`${prefix}quotations/`) && p.endsWith('.json')
    );

  const quotations: Quotation[] = [];
  const quotationCodes: QuotationCode[] = [];

  for (const fullPath of quotationJsonPaths) {
    const relPath = fullPath.slice(prefix.length);
    const bundle = await readJson<{
      quotations?: Quotation[];
      quotationCodes?: QuotationCode[];
    }>(relPath);
    if (!bundle) continue;

    for (const q of bundle.quotations ?? []) {
      if (!q?.id) continue;
      quotations.push({
        ...q,
        projectId: q.projectId ?? projectId,
        syncStatus: 'synced',
      });
    }
    for (const link of bundle.quotationCodes ?? []) {
      if (!link?.id) continue;
      quotationCodes.push({
        ...link,
        projectId: link.projectId ?? projectId,
        syncStatus: 'synced',
      });
    }
  }

  // Drafts
  const draftJsonPaths = projectEntries
    .map((e) => e.path)
    .filter(
      (p) => p.startsWith(`${prefix}drafts/`) && p.endsWith('.json')
    );
  const drafts: Draft[] = [];
  for (const fullPath of draftJsonPaths) {
    const relPath = fullPath.slice(prefix.length);
    const meta = await readJson<Draft>(relPath);
    if (!meta?.id) continue;
    const mdSha = blobShaByPath.get(`${prefix}drafts/${meta.id}.md`);
    const markdownContent = mdSha ? await readBlobText(config, mdSha) : '';
    drafts.push({
      ...meta,
      projectId: meta.projectId ?? projectId,
      folderId: meta.folderId || undefined,
      order: typeof meta.order === 'number' ? meta.order : undefined,
      markdownContent,
      syncStatus: 'synced',
    });
  }

  const payload: PulledProjectPayload = {
    project,
    sources,
    sourceFolders,
    mediaBlobs,
    quotations,
    codes,
    quotationCodes,
    memos,
    graphNodes,
    graphEdges,
    drafts,
    draftFolders,
  };

  const { preservedOversizedCount } = await applyPulledProjectSnapshot(payload);
  setProjectLastSyncedTarget(projectId, {
    owner: config.owner,
    repo: config.repo,
    branch: config.branch || 'main',
  });
  recordRecentGitHubRepo({
    owner: config.owner,
    repo: config.repo,
    branch: config.branch || 'main',
  });

  return {
    projectName: project.name,
    commitSha: remoteProjectCommitSha,
    sourcesCount: sources.length,
    quotationsCount: quotations.length,
    codesCount: codes.length,
    memosCount: memos.length,
    preservedOversizedCount,
  };
}
