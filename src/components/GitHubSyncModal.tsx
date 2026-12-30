import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  DownloadCloud,
  Eye,
  EyeOff,
  FolderGit2,
  GitBranch,
  History,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  db,
  getProjectLocalSyncSummary,
  resetProjectSyncBaseline,
} from '../db/database';
import { useProjectGitHubStatus } from '../hooks/useGitHubRemoteStatus';
import {
  clearGitHubConfig,
  clearProjectRepoOverride,
  countProjectOverrideUsage,
  formatRepoDisplay,
  GitHubSyncError,
  listRemoteProjects,
  loadGitHubConfig,
  loadProjectGitHubOverride,
  loadRecentGitHubRepos,
  normalizeRepoTargetKey,
  parseGitHubRepoInput,
  pullProjectFromGitHub,
  pushProjectToGitHub,
  removeRecentGitHubRepo,
  resolveProjectGitHubConfig,
  saveGitHubConfig,
  saveProjectGitHubOverride,
  testGitHubConnection,
} from '../services/githubSync';
import {
  clearRemoteSyncState,
  deriveSyncDisplayInfo,
  recordVerifiedSync,
} from '../services/githubSyncStatus';
import type {
  GitHubConfig,
  GitHubRepoRef,
  LocalSyncSummary,
  RecentGitHubRepo,
  RemoteProjectSummary,
  ResolvedGitHubConfig,
} from '../types/sync';
import { formatBytes, formatRelativeDateEs } from '../utils/formatters';
import { useToast } from './ToastProvider';

interface GitHubSyncModalProps {
  open: boolean;
  projectId?: string;
  projectName?: string;
  onClose: () => void;
  onOpenProject?: (projectId: string) => void;
}

type ModalTab = 'sync' | 'config';
type ConfigScope = 'project' | 'global';

function formatAuthErrorWithSource(
  err: unknown,
  tokenSourceLabel: string
): string {
  if (err instanceof GitHubSyncError) {
    if (err.code === 'AUTH') {
      if (err.status === 401) {
        return `El ${tokenSourceLabel} de GitHub es inválido o expiró. Verificá tus credenciales.`;
      }
      if (err.status === 403) {
        return `El ${tokenSourceLabel} no tiene permisos suficientes sobre este repositorio (scope "repo" o Contents: Read & Write).`;
      }
    }
    return err.message;
  }
  return 'No se pudo completar la operación con GitHub.';
}

export function GitHubSyncModal({
  open,
  projectId,
  projectName,
  onClose,
  onOpenProject,
}: GitHubSyncModalProps) {
  const { showToast } = useToast();

  // Global & resolved state
  const [globalConfig, setGlobalConfig] = useState<GitHubConfig | null>(() =>
    loadGitHubConfig()
  );
  const [resolvedProject, setResolvedProject] =
    useState<ResolvedGitHubConfig>(() => resolveProjectGitHubConfig(projectId));
  const [recentRepos, setRecentRepos] = useState<RecentGitHubRepo[]>(() =>
    loadRecentGitHubRepos()
  );
  const [usageStats, setUsageStats] = useState({
    customRepoCount: 0,
    globalCount: 0,
  });

  // Navigation tabs
  const [activeTab, setActiveTab] = useState<ModalTab>('sync');
  const [configScope, setConfigScope] = useState<ConfigScope>(
    projectId ? 'project' : 'global'
  );

  // Global form inputs
  const [globalOwner, setGlobalOwner] = useState('');
  const [globalRepo, setGlobalRepo] = useState('');
  const [globalBranch, setGlobalBranch] = useState('main');
  const [globalToken, setGlobalToken] = useState('');
  const [showGlobalToken, setShowGlobalToken] = useState(false);
  const [confirmDisconnectGlobal, setConfirmDisconnectGlobal] = useState(false);
  const [testingGlobal, setTestingGlobal] = useState(false);
  const [globalTestResult, setGlobalTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Project override form inputs
  const [projectMode, setProjectMode] = useState<'global' | 'custom'>('global');
  const [projOwner, setProjOwner] = useState('');
  const [projRepo, setProjRepo] = useState('');
  const [projBranch, setProjBranch] = useState('main');
  const [projTokenMode, setProjTokenMode] = useState<'global' | 'custom'>(
    'global'
  );
  const [projToken, setProjToken] = useState('');
  const [showProjToken, setShowProjToken] = useState(false);
  const [testingProject, setTestingProject] = useState(false);
  const [projectTestResult, setProjectTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [confirmSwitchRepo, setConfirmSwitchRepo] = useState(false);
  const [confirmRevertToGlobal, setConfirmRevertToGlobal] = useState(false);

  // Project sync state
  const [localSummary, setLocalSummary] = useState<LocalSyncSummary | null>(
    null
  );
  const [syncingAction, setSyncingAction] = useState<
    'push' | 'pull' | 'list' | null
  >(null);
  const [conflictPrompt, setConflictPrompt] = useState(false);
  const [confirmPullOverwrite, setConfirmPullOverwrite] = useState(false);

  // Discovery mode state (no projectId)
  const [browseRepo, setBrowseRepo] = useState<GitHubRepoRef | null>(null);
  const [browseOrigin, setBrowseOrigin] = useState<
    'global' | 'recent' | 'custom'
  >('global');
  const [browseTempToken, setBrowseTempToken] = useState('');
  const [showBrowseForm, setShowBrowseForm] = useState(false);
  const [browseFormOwner, setBrowseFormOwner] = useState('');
  const [browseFormRepo, setBrowseFormRepo] = useState('');
  const [browseFormBranch, setBrowseFormBranch] = useState('main');
  const [browseFormToken, setBrowseFormToken] = useState('');
  const [showBrowseToken, setShowBrowseToken] = useState(false);
  const [remoteProjects, setRemoteProjects] = useState<RemoteProjectSummary[]>(
    []
  );
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [pullingProjectId, setPullingProjectId] = useState<string | null>(null);
  const [confirmRebindProjectId, setConfirmRebindProjectId] = useState<
    string | null
  >(null);

  const refreshUsageStats = useCallback(async () => {
    try {
      const projects = await db.projects.toArray();
      setUsageStats(countProjectOverrideUsage(projects.map((p) => p.id)));
    } catch {
      // ignore
    }
  }, []);

  const refreshLocalSummary = useCallback(async () => {
    if (!projectId) return;
    const summary = await getProjectLocalSyncSummary(projectId);
    setLocalSummary(summary);
  }, [projectId]);

  const syncProjectFormFromStorage = useCallback(
    (id: string, gCfg: GitHubConfig | null) => {
      const override = loadProjectGitHubOverride(id);
      const hasCustomRepo = Boolean(override?.owner && override?.repo);
      setProjectMode(hasCustomRepo ? 'custom' : 'global');
      setProjOwner(hasCustomRepo ? override!.owner! : gCfg?.owner ?? '');
      setProjRepo(hasCustomRepo ? override!.repo! : gCfg?.repo ?? '');
      setProjBranch(
        hasCustomRepo ? override!.branch || 'main' : gCfg?.branch ?? 'main'
      );
      const hasCustomToken = Boolean(override?.token?.trim());
      setProjTokenMode(hasCustomToken ? 'custom' : 'global');
      setProjToken(hasCustomToken ? override!.token!.trim() : '');
      setProjectTestResult(null);
      setConfirmSwitchRepo(false);
      setConfirmRevertToGlobal(false);
    },
    []
  );

  const reloadConfigs = useCallback(
    (targetProjectId?: string) => {
      const gCfg = loadGitHubConfig();
      setGlobalConfig(gCfg);
      const resolved = resolveProjectGitHubConfig(targetProjectId);
      setResolvedProject(resolved);
      setRecentRepos(loadRecentGitHubRepos());
      return { gCfg, resolved };
    },
    []
  );

  const fetchRemoteList = useCallback(
    async (
      ref: GitHubRepoRef,
      origin: 'global' | 'recent' | 'custom',
      tempToken?: string
    ) => {
      const gCfg = loadGitHubConfig();
      const effectiveToken = tempToken?.trim() || gCfg?.token?.trim() || '';
      if (!effectiveToken) {
        setRemoteProjects([]);
        setRemoteError(
          'Necesitás un Token PAT global o ingresar un token temporal para explorar este repositorio.'
        );
        return;
      }

      const cfg: GitHubConfig = {
        owner: ref.owner.trim(),
        repo: ref.repo.trim(),
        branch: ref.branch.trim() || 'main',
        token: effectiveToken,
      };

      setSyncingAction('list');
      setRemoteError(null);
      setConfirmRebindProjectId(null);
      setBrowseRepo({
        owner: cfg.owner,
        repo: cfg.repo,
        branch: cfg.branch,
      });
      setBrowseOrigin(origin);
      setBrowseTempToken(tempToken?.trim() ?? '');

      try {
        const items = await listRemoteProjects(cfg);
        setRemoteProjects(items);
        setRecentRepos(loadRecentGitHubRepos());
      } catch (err) {
        setRemoteProjects([]);
        setRemoteError(
          formatAuthErrorWithSource(
            err,
            tempToken?.trim() ? 'token temporal' : 'token global'
          )
        );
      } finally {
        setSyncingAction(null);
      }
    },
    []
  );

  useEffect(() => {
    if (!open) return;
    const { gCfg, resolved } = reloadConfigs(projectId);
    setGlobalOwner(gCfg?.owner ?? '');
    setGlobalRepo(gCfg?.repo ?? '');
    setGlobalBranch(gCfg?.branch ?? 'main');
    setGlobalToken(gCfg?.token ?? '');
    setGlobalTestResult(null);
    setConfirmDisconnectGlobal(false);
    setConflictPrompt(false);
    setConfirmPullOverwrite(false);
    setRemoteError(null);
    setConfirmRebindProjectId(null);
    void refreshUsageStats();

    if (projectId) {
      setConfigScope('project');
      syncProjectFormFromStorage(projectId, gCfg);
      setActiveTab(resolved.config ? 'sync' : 'config');
      void refreshLocalSummary();
    } else {
      setConfigScope('global');
      const recents = loadRecentGitHubRepos();
      setActiveTab(gCfg || recents.length > 0 ? 'sync' : 'config');
      setBrowseFormOwner('');
      setBrowseFormRepo('');
      setBrowseFormBranch('main');
      setBrowseFormToken('');
      setShowBrowseForm(!gCfg);

      if (gCfg) {
        void fetchRemoteList(
          { owner: gCfg.owner, repo: gCfg.repo, branch: gCfg.branch },
          'global'
        );
      } else {
        setBrowseRepo(null);
        setRemoteProjects([]);
      }
    }
  }, [
    open,
    projectId,
    reloadConfigs,
    refreshUsageStats,
    syncProjectFormFromStorage,
    refreshLocalSummary,
    fetchRemoteList,
  ]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !syncingAction) onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, syncingAction, onClose]);

  const currentProjectTargetKey = useMemo(() => {
    if (!resolvedProject.owner || !resolvedProject.repo) return null;
    return normalizeRepoTargetKey({
      owner: resolvedProject.owner,
      repo: resolvedProject.repo,
      branch: resolvedProject.branch,
    });
  }, [resolvedProject.owner, resolvedProject.repo, resolvedProject.branch]);

  const projectTargetChanged = useMemo(() => {
    if (!projectId || !resolvedProject.lastSyncedTarget || !currentProjectTargetKey) {
      return false;
    }
    return resolvedProject.lastSyncedTarget !== currentProjectTargetKey;
  }, [projectId, resolvedProject.lastSyncedTarget, currentProjectTargetKey]);

  const draftedCustomTargetDiffers = useMemo(() => {
    if (!projectId || !resolvedProject.lastSyncedTarget) return false;
    const parsed = parseGitHubRepoInput(projOwner, projRepo);
    if (!parsed.owner || !parsed.repo) return false;
    const nextKey = normalizeRepoTargetKey({
      owner: parsed.owner,
      repo: parsed.repo,
      branch: projBranch || 'main',
    });
    return nextKey !== resolvedProject.lastSyncedTarget;
  }, [
    projectId,
    resolvedProject.lastSyncedTarget,
    projOwner,
    projRepo,
    projBranch,
  ]);

  const revertToGlobalChangesTarget = useMemo(() => {
    if (!projectId || !resolvedProject.lastSyncedTarget || !globalConfig) {
      return false;
    }
    const globalKey = normalizeRepoTargetKey(globalConfig);
    return globalKey !== resolvedProject.lastSyncedTarget;
  }, [projectId, resolvedProject.lastSyncedTarget, globalConfig]);

  const visibleRecentRepos = useMemo(() => {
    const globalKey = globalConfig
      ? normalizeRepoTargetKey(globalConfig)
      : null;
    return recentRepos.filter(
      (r) => !globalKey || normalizeRepoTargetKey(r) !== globalKey
    );
  }, [recentRepos, globalConfig]);

  const { remoteState, verifyNow } = useProjectGitHubStatus(
    projectId,
    resolvedProject.config,
    {
      enabled: open && Boolean(projectId) && !projectTargetChanged,
      targetChanged: projectTargetChanged,
    }
  );

  const syncDisplay = useMemo(
    () =>
      deriveSyncDisplayInfo({
        isConfigured: Boolean(resolvedProject.config),
        targetChanged: projectTargetChanged,
        hasLocalChanges: Boolean(localSummary?.hasChanges),
        isFirstPush: Boolean(localSummary?.isFirstPush),
        lastSyncSha: localSummary?.lastSyncSha,
        remoteState,
      }),
    [
      resolvedProject.config,
      projectTargetChanged,
      localSummary,
      remoteState,
    ]
  );

  if (!open) return null;

  const handleSmartOwnerInput = (
    raw: string,
    setOwnerFn: (v: string) => void,
    setRepoFn: (v: string) => void
  ) => {
    if (raw.includes('/') || raw.toLowerCase().includes('github.com')) {
      const parsed = parseGitHubRepoInput(raw);
      if (parsed.owner && parsed.repo) {
        setOwnerFn(parsed.owner);
        setRepoFn(parsed.repo);
        return;
      }
    }
    setOwnerFn(raw);
  };

  const buildGlobalFormConfig = (): GitHubConfig => {
    const parsed = parseGitHubRepoInput(globalOwner, globalRepo);
    return {
      owner: parsed.owner,
      repo: parsed.repo,
      branch: globalBranch.trim() || 'main',
      token: globalToken.trim(),
    };
  };

  const validateGlobalForm = (cfg: GitHubConfig): string | null => {
    if (!cfg.owner) return 'Ingresá tu usuario u organización de GitHub.';
    if (!cfg.repo) return 'Ingresá el nombre del repositorio.';
    if (!cfg.token) return 'Ingresá tu Token de Acceso Personal (PAT).';
    return null;
  };

  const handleTestGlobalConnection = async () => {
    const cfg = buildGlobalFormConfig();
    const errMsg = validateGlobalForm(cfg);
    if (errMsg) {
      setGlobalTestResult({ ok: false, message: errMsg });
      return;
    }

    setTestingGlobal(true);
    setGlobalTestResult(null);
    try {
      const info = await testGitHubConnection(cfg);
      setRecentRepos(loadRecentGitHubRepos());
      let detail = `Conexión exitosa con ${info.fullName} (${
        info.isPrivate ? 'privado' : 'público'
      }).`;
      if (info.isEmptyRepo) {
        detail += ' El repositorio está vacío; se inicializará en el primer Push.';
      } else if (!info.branchExists) {
        detail += ` La rama «${cfg.branch}» se creará en el primer Push.`;
      }
      setGlobalTestResult({ ok: true, message: detail });
    } catch (err) {
      setGlobalTestResult({
        ok: false,
        message: formatAuthErrorWithSource(err, 'token global'),
      });
    } finally {
      setTestingGlobal(false);
    }
  };

  const handleSaveGlobalConfig = (e: React.FormEvent) => {
    e.preventDefault();
    const cfg = buildGlobalFormConfig();
    const errMsg = validateGlobalForm(cfg);
    if (errMsg) {
      showToast(errMsg, { variant: 'error' });
      return;
    }
    saveGitHubConfig(cfg);
    clearRemoteSyncState();
    const { gCfg, resolved } = reloadConfigs(projectId);
    setGlobalOwner(cfg.owner);
    setGlobalRepo(cfg.repo);
    setGlobalBranch(cfg.branch);
    setGlobalToken(cfg.token);
    setConfirmDisconnectGlobal(false);
    void refreshUsageStats();
    showToast('Configuración global de GitHub guardada en este dispositivo', {
      variant: 'success',
    });

    if (projectId) {
      if (resolved.config) setActiveTab('sync');
      void refreshLocalSummary();
      if (projectMode === 'global') {
        syncProjectFormFromStorage(projectId, gCfg);
      }
    } else {
      setActiveTab('sync');
      setShowBrowseForm(false);
      void fetchRemoteList(
        { owner: cfg.owner, repo: cfg.repo, branch: cfg.branch },
        'global'
      );
    }
  };

  const handleDisconnectGlobal = () => {
    clearGitHubConfig();
    clearRemoteSyncState();
    reloadConfigs(projectId);
    setGlobalOwner('');
    setGlobalRepo('');
    setGlobalBranch('main');
    setGlobalToken('');
    setGlobalTestResult(null);
    setConfirmDisconnectGlobal(false);
    void refreshUsageStats();
    if (!projectId) {
      setRemoteProjects([]);
      setBrowseRepo(null);
      setShowBrowseForm(true);
    }
    showToast('Configuración global de GitHub eliminada de este dispositivo', {
      variant: 'info',
    });
  };

  const buildProjectFormConfig = (): {
    cfg: GitHubConfig | null;
    error: string | null;
    parsed: { owner: string; repo: string };
    effectiveBranch: string;
    customToken: string;
  } => {
    const parsed = parseGitHubRepoInput(projOwner, projRepo);
    const effectiveBranch = projBranch.trim() || 'main';
    const customToken = projTokenMode === 'custom' ? projToken.trim() : '';
    const effectiveToken =
      projTokenMode === 'custom'
        ? customToken
        : globalConfig?.token?.trim() ?? '';

    if (!parsed.owner) {
      return {
        cfg: null,
        error: 'Ingresá el usuario u organización del repositorio.',
        parsed,
        effectiveBranch,
        customToken,
      };
    }
    if (!parsed.repo) {
      return {
        cfg: null,
        error: 'Ingresá el nombre del repositorio.',
        parsed,
        effectiveBranch,
        customToken,
      };
    }
    if (!effectiveToken) {
      return {
        cfg: null,
        error:
          projTokenMode === 'custom'
            ? 'Ingresá el Token PAT propio para este proyecto.'
            : 'No hay un token global configurado. Configuralo en «Global por defecto» o usá un token propio.',
        parsed,
        effectiveBranch,
        customToken,
      };
    }

    return {
      cfg: {
        owner: parsed.owner,
        repo: parsed.repo,
        branch: effectiveBranch,
        token: effectiveToken,
      },
      error: null,
      parsed,
      effectiveBranch,
      customToken,
    };
  };

  const handleTestProjectConnection = async () => {
    const built = buildProjectFormConfig();
    if (!built.cfg) {
      setProjectTestResult({
        ok: false,
        message: built.error ?? 'Completá los campos requeridos.',
      });
      return;
    }

    setTestingProject(true);
    setProjectTestResult(null);
    try {
      const info = await testGitHubConnection(built.cfg);
      setRecentRepos(loadRecentGitHubRepos());
      let detail = `Conexión exitosa con ${info.fullName} (${
        info.isPrivate ? 'privado' : 'público'
      }).`;
      if (info.isEmptyRepo) {
        detail += ' El repositorio está vacío; se inicializará en el primer Push.';
      } else if (!info.branchExists) {
        detail += ` La rama «${built.cfg.branch}» se creará en el primer Push.`;
      }
      setProjectTestResult({ ok: true, message: detail });
    } catch (err) {
      setProjectTestResult({
        ok: false,
        message: formatAuthErrorWithSource(
          err,
          projTokenMode === 'custom'
            ? 'token propio del proyecto'
            : 'token global'
        ),
      });
    } finally {
      setTestingProject(false);
    }
  };

  const persistProjectCustomConfig = async (skipConfirm = false) => {
    if (!projectId) return;
    const built = buildProjectFormConfig();
    if (!built.parsed.owner || !built.parsed.repo) {
      showToast(built.error ?? 'Completá usuario y repositorio.', {
        variant: 'error',
      });
      return;
    }
    if (projTokenMode === 'custom' && !built.customToken) {
      showToast('Ingresá el Token PAT propio o elegí usar el token global.', {
        variant: 'error',
      });
      return;
    }

    if (draftedCustomTargetDiffers && !skipConfirm) {
      setConfirmSwitchRepo(true);
      return;
    }

    const existing = loadProjectGitHubOverride(projectId);
    const shouldResetBaseline = draftedCustomTargetDiffers;

    saveProjectGitHubOverride(projectId, {
      owner: built.parsed.owner,
      repo: built.parsed.repo,
      branch: built.effectiveBranch,
      token: projTokenMode === 'custom' ? built.customToken : undefined,
      lastSyncedTarget: shouldResetBaseline
        ? undefined
        : existing?.lastSyncedTarget,
    });

    if (shouldResetBaseline) {
      await resetProjectSyncBaseline(projectId);
    }

    clearRemoteSyncState(projectId);
    reloadConfigs(projectId);
    await refreshLocalSummary();
    await refreshUsageStats();
    setConfirmSwitchRepo(false);
    setProjectTestResult(null);
    setActiveTab('sync');
    showToast(
      shouldResetBaseline
        ? 'Repositorio del proyecto actualizado'
        : 'Configuración del proyecto guardada',
      {
        description: shouldResetBaseline
          ? 'El próximo Push se realizará como carga inicial en el nuevo repositorio.'
          : undefined,
        variant: 'success',
      }
    );
  };

  const handleSaveProjectForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (projectMode === 'global') {
      void handleRevertToGlobal(false);
    } else {
      void persistProjectCustomConfig(false);
    }
  };

  const handleRevertToGlobal = async (skipConfirm = false) => {
    if (!projectId) return;
    if (revertToGlobalChangesTarget && !skipConfirm) {
      setConfirmRevertToGlobal(true);
      return;
    }

    const shouldResetBaseline = revertToGlobalChangesTarget;
    clearProjectRepoOverride(projectId, {
      clearLastSyncedTarget: shouldResetBaseline,
    });

    if (shouldResetBaseline) {
      await resetProjectSyncBaseline(projectId);
    }

    clearRemoteSyncState(projectId);
    const { gCfg } = reloadConfigs(projectId);
    syncProjectFormFromStorage(projectId, gCfg);
    await refreshLocalSummary();
    await refreshUsageStats();
    setConfirmRevertToGlobal(false);
    setActiveTab('sync');
    showToast('El proyecto ahora usa el repositorio global', {
      variant: 'success',
    });
  };

  const handlePush = async (forceOverwrite = false) => {
    if (!resolvedProject.config || !projectId) return;
    setSyncingAction('push');
    setConflictPrompt(false);
    try {
      const res = await pushProjectToGitHub(resolvedProject.config, projectId, {
        forceOverwrite,
        ignoreRemoteConflict: projectTargetChanged,
      });
      recordVerifiedSync(
        projectId,
        resolvedProject.config,
        res.commitSha,
        'Actualización desde Serendipia'
      );
      reloadConfigs(projectId);
      await refreshLocalSummary();

      if (res.skippedOversized.length > 0) {
        showToast('Proyecto subido con archivos pesados omitidos', {
          description: `Commit ${res.commitSha.slice(
            0,
            7
          )} guardado en ${formatRepoDisplay(
            resolvedProject.config
          )}. Se omitieron ${res.skippedOversized.length} archivos mayores a 25 MB.`,
          variant: 'info',
          durationMs: 6000,
        });
      } else {
        showToast('Sincronización completada (Push)', {
          description: `${res.filesWritten} archivos guardados en ${formatRepoDisplay(
            resolvedProject.config
          )} (${res.commitSha.slice(0, 7)}).`,
          variant: 'success',
        });
      }
    } catch (err) {
      if (err instanceof GitHubSyncError && err.code === 'REMOTE_CONFLICT') {
        setConflictPrompt(true);
        void verifyNow(true);
      } else {
        showToast(
          formatAuthErrorWithSource(
            err,
            resolvedProject.isCustomToken
              ? 'token propio del proyecto'
              : 'token global'
          ),
          {
            description:
              !(err instanceof GitHubSyncError) && err instanceof Error
                ? err.message
                : undefined,
            variant: 'error',
          }
        );
      }
    } finally {
      setSyncingAction(null);
    }
  };

  const handlePullSingle = async (force = false) => {
    if (!resolvedProject.config || !projectId) return;
    if (
      !force &&
      localSummary?.hasChanges &&
      !localSummary.isFirstPush &&
      !projectTargetChanged
    ) {
      setConfirmPullOverwrite(true);
      return;
    }

    setConfirmPullOverwrite(false);
    setConflictPrompt(false);
    setSyncingAction('pull');
    try {
      const res = await pullProjectFromGitHub(resolvedProject.config, projectId);
      recordVerifiedSync(
        projectId,
        resolvedProject.config,
        res.commitSha,
        'Sincronizado desde GitHub'
      );
      reloadConfigs(projectId);
      await refreshLocalSummary();
      showToast(`Proyecto «${res.projectName}» descargado`, {
        description: `${res.sourcesCount} fuentes, ${res.quotationsCount} citas y ${res.codesCount} códigos actualizados.`,
        variant: 'success',
      });
    } catch (err) {
      showToast(
        formatAuthErrorWithSource(
          err,
          resolvedProject.isCustomToken
            ? 'token propio del proyecto'
            : 'token global'
        ),
        {
          description:
            !(err instanceof GitHubSyncError) && err instanceof Error
              ? err.message
              : undefined,
          variant: 'error',
        }
      );
    } finally {
      setSyncingAction(null);
    }
  };

  const handleBrowseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseGitHubRepoInput(browseFormOwner, browseFormRepo);
    if (!parsed.owner || !parsed.repo) {
      setRemoteError('Ingresá un propietario y repositorio válidos (o pegá la URL de GitHub).');
      return;
    }
    const targetRef: GitHubRepoRef = {
      owner: parsed.owner,
      repo: parsed.repo,
      branch: browseFormBranch.trim() || 'main',
    };
    const isSameAsGlobal =
      globalConfig &&
      normalizeRepoTargetKey(targetRef) === normalizeRepoTargetKey(globalConfig);
    void fetchRemoteList(
      targetRef,
      isSameAsGlobal ? 'global' : 'custom',
      browseFormToken.trim()
    );
  };

  const handleRemoveRecent = (entry: RecentGitHubRepo) => {
    const next = removeRecentGitHubRepo(entry);
    setRecentRepos(next);
  };

  const handlePullFromRemoteList = async (
    remote: RemoteProjectSummary,
    skipRebindConfirm = false
  ) => {
    if (!browseRepo) return;
    const browseTargetKey = normalizeRepoTargetKey(browseRepo);
    const localDiffers = Boolean(
      remote.existsLocally &&
        remote.localTarget &&
        remote.localTarget !== browseTargetKey
    );

    if (localDiffers && !skipRebindConfirm) {
      setConfirmRebindProjectId(remote.id);
      return;
    }

    const effectiveToken =
      browseTempToken.trim() || globalConfig?.token?.trim() || '';
    if (!effectiveToken) {
      showToast('Ingresá un token para descargar desde este repositorio.', {
        variant: 'error',
      });
      return;
    }

    const cfg: GitHubConfig = {
      owner: browseRepo.owner,
      repo: browseRepo.repo,
      branch: browseRepo.branch,
      token: effectiveToken,
    };

    setConfirmRebindProjectId(null);
    setPullingProjectId(remote.id);
    try {
      const res = await pullProjectFromGitHub(cfg, remote.id);
      recordVerifiedSync(
        remote.id,
        cfg,
        res.commitSha,
        'Sincronizado desde GitHub'
      );

      // Auto-bind cloned project locally if repo differs from global or custom token was used
      const isGlobalRepo =
        globalConfig &&
        normalizeRepoTargetKey(cfg) === normalizeRepoTargetKey(globalConfig);
      if (!isGlobalRepo || browseTempToken.trim()) {
        saveProjectGitHubOverride(remote.id, {
          owner: cfg.owner,
          repo: cfg.repo,
          branch: cfg.branch,
          token: browseTempToken.trim() || undefined,
          lastSyncedTarget: normalizeRepoTargetKey(cfg),
        });
      } else {
        clearProjectRepoOverride(remote.id, { clearLastSyncedTarget: false });
      }

      await fetchRemoteList(browseRepo, browseOrigin, browseTempToken);
      await refreshUsageStats();
      showToast(`Proyecto «${res.projectName}» sincronizado en este equipo`, {
        description: !isGlobalRepo
          ? `Vinculado automáticamente a ${formatRepoDisplay(cfg)}.`
          : `${res.sourcesCount} fuentes y ${res.quotationsCount} citas guardadas.`,
        variant: 'success',
      });
    } catch (err) {
      showToast(
        formatAuthErrorWithSource(
          err,
          browseTempToken.trim() ? 'token temporal' : 'token global'
        ),
        {
          description:
            !(err instanceof GitHubSyncError) && err instanceof Error
              ? err.message
              : undefined,
          variant: 'error',
        }
      );
    } finally {
      setPullingProjectId(null);
    }
  };

  const renderGlobalConfigForm = () => (
    <form onSubmit={handleSaveGlobalConfig} className="space-y-4">
      <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg px-3.5 py-2.5 tabular-nums">
        <span>
          Repositorio y token heredados por proyectos nuevos o sin configuración
          propia.
        </span>
        {(usageStats.globalCount > 0 || usageStats.customRepoCount > 0) && (
          <span className="font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0">
            {usageStats.globalCount} global · {usageStats.customRepoCount} propio
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label
            htmlFor="gh-global-owner"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Usuario u Organización
          </label>
          <input
            id="gh-global-owner"
            type="text"
            required
            value={globalOwner}
            onChange={(e) =>
              handleSmartOwnerInput(
                e.target.value,
                setGlobalOwner,
                setGlobalRepo
              )
            }
            placeholder="ej: maria o usuario/repo"
            className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
        </div>
        <div>
          <label
            htmlFor="gh-global-repo"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Repositorio
          </label>
          <input
            id="gh-global-repo"
            type="text"
            required
            value={globalRepo}
            onChange={(e) => setGlobalRepo(e.target.value)}
            placeholder="ej: serendipia-datos"
            className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
        </div>
      </div>

      <div>
        <label
          htmlFor="gh-global-branch"
          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
        >
          Rama
        </label>
        <input
          id="gh-global-branch"
          type="text"
          required
          value={globalBranch}
          onChange={(e) => setGlobalBranch(e.target.value)}
          placeholder="main"
          className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
        />
      </div>

      <div>
        <label
          htmlFor="gh-global-token"
          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
        >
          Personal Access Token (PAT) global
        </label>
        <div className="relative">
          <input
            id="gh-global-token"
            type={showGlobalToken ? 'text' : 'password'}
            required
            value={globalToken}
            onChange={(e) => setGlobalToken(e.target.value)}
            placeholder="ghp_... o github_pat_..."
            className="w-full pl-3 pr-10 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
          <button
            type="button"
            onClick={() => setShowGlobalToken((v) => !v)}
            aria-label={showGlobalToken ? 'Ocultar token' : 'Mostrar token'}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1"
          >
            {showGlobalToken ? (
              <EyeOff className="w-4 h-4" />
            ) : (
              <Eye className="w-4 h-4" />
            )}
          </button>
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
          Se guarda únicamente en este dispositivo (nunca se sube a GitHub).
          Requiere permisos de lectura y escritura (
          <span className="font-mono">repo</span> o Fine-grained{' '}
          <span className="font-mono">Contents: Read & Write</span>).
        </p>
      </div>

      {globalTestResult && (
        <div
          className={`rounded-lg px-3.5 py-2.5 text-xs border ${
            globalTestResult.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-900 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-900 dark:text-red-200'
          }`}
        >
          {globalTestResult.message}
        </div>
      )}

      {confirmDisconnectGlobal && (
        <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 rounded-lg p-3.5 space-y-2.5">
          <p className="text-xs text-red-900 dark:text-red-200 leading-relaxed">
            <strong>¿Desconectar configuración global?</strong> Se borrarán el
            repositorio por defecto y el token global de este dispositivo. Los
            proyectos con token y repositorio propios no se verán afectados.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmDisconnectGlobal(false)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md whitespace-nowrap"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleDisconnectGlobal}
              className="px-3 py-1.5 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-md whitespace-nowrap"
            >
              Confirmar desconexión
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleTestGlobalConnection()}
            disabled={testingGlobal}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {testingGlobal ? 'Probando...' : 'Probar conexión'}
          </button>

          {globalConfig && !confirmDisconnectGlobal && (
            <button
              type="button"
              onClick={() => setConfirmDisconnectGlobal(true)}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Desconectar
            </button>
          )}
        </div>

        <button
          type="submit"
          className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          Guardar global
        </button>
      </div>
    </form>
  );

  const renderProjectConfigForm = () => (
    <form onSubmit={handleSaveProjectForm} className="space-y-4">
      <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
        <button
          type="button"
          onClick={() => {
            setProjectMode('global');
            setProjectTestResult(null);
            setConfirmSwitchRepo(false);
          }}
          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
            projectMode === 'global'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          Usar repositorio global
        </button>
        <button
          type="button"
          onClick={() => {
            setProjectMode('custom');
            setProjectTestResult(null);
            setConfirmRevertToGlobal(false);
            if (!projOwner && !projRepo && globalConfig) {
              setProjOwner(globalConfig.owner);
              setProjRepo(globalConfig.repo);
              setProjBranch(globalConfig.branch);
            }
          }}
          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
            projectMode === 'custom'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          Repositorio propio
        </button>
      </div>

      {projectMode === 'global' ? (
        <div className="space-y-3">
          {globalConfig ? (
            <div className="border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 rounded-lg p-4 space-y-1.5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Heredará la configuración global
              </p>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-mono truncate">
                {formatRepoDisplay(globalConfig)}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                Token global activo · Ruta: /projects/{projectId}/
              </p>
            </div>
          ) : (
            <div className="border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 rounded-lg p-4 space-y-2">
              <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                Todavía no configuraste un repositorio global por defecto. Podés
                definirlo en <strong>Global por defecto</strong> o elegir{' '}
                <strong>Repositorio propio</strong> para este proyecto.
              </p>
              <button
                type="button"
                onClick={() => setConfigScope('global')}
                className="text-xs font-medium text-amber-800 dark:text-amber-300 underline hover:opacity-80"
              >
                Configurar repositorio global
              </button>
            </div>
          )}

          {resolvedProject.isCustomRepo && revertToGlobalChangesTarget && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-lg p-3.5 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              Este proyecto se sincronizó previamente con{' '}
              <span className="font-mono font-medium">
                {resolvedProject.lastSyncedTarget}
              </span>
              . Al volver al global, los datos en el repositorio anterior no se
              borrarán y el próximo Push se enviará como carga inicial al global.
            </div>
          )}

          {confirmRevertToGlobal && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-lg p-3.5 space-y-2.5">
              <p className="text-xs text-amber-950 dark:text-amber-200 leading-relaxed">
                Se quitará el repositorio propio de este proyecto y se
                reiniciará la referencia del último commit local para evitar
                conflictos con el repositorio global.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmRevertToGlobal(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md whitespace-nowrap"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void handleRevertToGlobal(true)}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-md whitespace-nowrap"
                >
                  Confirmar cambio
                </button>
              </div>
            </div>
          )}

          <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
            {resolvedProject.isCustomRepo ? (
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Volver al repositorio global
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('sync')}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Listo
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="gh-proj-owner"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Usuario u Organización
              </label>
              <input
                id="gh-proj-owner"
                type="text"
                required
                value={projOwner}
                onChange={(e) =>
                  handleSmartOwnerInput(
                    e.target.value,
                    setProjOwner,
                    setProjRepo
                  )
                }
                placeholder="ej: lab-social o usuario/repo"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
            <div>
              <label
                htmlFor="gh-proj-repo"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Repositorio
              </label>
              <input
                id="gh-proj-repo"
                type="text"
                required
                value={projRepo}
                onChange={(e) => setProjRepo(e.target.value)}
                placeholder="ej: tesis-2026"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="gh-proj-branch"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Rama
            </label>
            <input
              id="gh-proj-branch"
              type="text"
              required
              value={projBranch}
              onChange={(e) => setProjBranch(e.target.value)}
              placeholder="main"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          {/* Token selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Credenciales de acceso
              </span>
              <div className="inline-flex p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md border border-slate-200/70 dark:border-slate-700/70">
                <button
                  type="button"
                  onClick={() => setProjTokenMode('global')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    projTokenMode === 'global'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Token global
                </button>
                <button
                  type="button"
                  onClick={() => setProjTokenMode('custom')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    projTokenMode === 'custom'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Token propio
                </button>
              </div>
            </div>

            {projTokenMode === 'global' ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 leading-relaxed">
                {globalConfig?.token ? (
                  'Usará tu token global guardado en este dispositivo.'
                ) : (
                  <>
                    Aún no hay un token global configurado.{' '}
                    <button
                      type="button"
                      onClick={() => setConfigScope('global')}
                      className="text-blue-600 dark:text-blue-400 underline"
                    >
                      Configurarlo
                    </button>{' '}
                    o elegí <strong>Token propio</strong>.
                  </>
                )}
              </p>
            ) : (
              <div>
                <div className="relative">
                  <input
                    id="gh-proj-token"
                    type={showProjToken ? 'text' : 'password'}
                    required
                    value={projToken}
                    onChange={(e) => setProjToken(e.target.value)}
                    placeholder="ghp_... o github_pat_..."
                    className="w-full pl-3 pr-10 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowProjToken((v) => !v)}
                    aria-label={showProjToken ? 'Ocultar token' : 'Mostrar token'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1"
                  >
                    {showProjToken ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                  Se almacena solo en este navegador y nunca se sube al
                  repositorio.
                </p>
              </div>
            )}
          </div>

          {draftedCustomTargetDiffers && !confirmSwitchRepo && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-lg px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                El proyecto estaba vinculado a{' '}
                <span className="font-mono font-medium">
                  {resolvedProject.lastSyncedTarget}
                </span>
                . Al cambiar de repositorio o rama, los datos del destino
                anterior permanecerán intactos y el próximo Push será una carga
                inicial en el nuevo destino.
              </p>
            </div>
          )}

          {confirmSwitchRepo && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-lg p-3.5 space-y-2.5">
              <p className="text-xs text-amber-950 dark:text-amber-200 leading-relaxed">
                <strong>¿Confirmar cambio de repositorio?</strong> Se
                reiniciará el identificador de último commit local para evitar
                falsos conflictos con{' '}
                <span className="font-mono">
                  {resolvedProject.lastSyncedTarget}
                </span>
                .
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmSwitchRepo(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md whitespace-nowrap"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void persistProjectCustomConfig(true)}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-md whitespace-nowrap"
                >
                  Cambiar y guardar
                </button>
              </div>
            </div>
          )}

          {projectTestResult && (
            <div
              className={`rounded-lg px-3.5 py-2.5 text-xs border ${
                projectTestResult.ok
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-900 dark:text-emerald-200'
                  : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-900 dark:text-red-200'
              }`}
            >
              {projectTestResult.message}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleTestProjectConnection()}
                disabled={testingProject}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {testingProject ? 'Probando...' : 'Probar conexión'}
              </button>
              {resolvedProject.isCustomRepo && (
                <button
                  type="button"
                  onClick={() => {
                    setProjectMode('global');
                    void handleRevertToGlobal(false);
                  }}
                  className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Volver al global
                </button>
              )}
            </div>

            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Guardar en este proyecto
            </button>
          </div>
        </div>
      )}
    </form>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 dark:bg-black/65 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="github-modal-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-slate-800 text-white flex items-center justify-center shrink-0">
              <GitBranch className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="github-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate"
              >
                Sincronización con GitHub
              </h2>
              {projectName && (
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {projectName}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(syncingAction)}
            aria-label="Cerrar"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md transition-colors disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Segmented Tabs */}
        <div className="px-6 pt-3 pb-2 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('sync')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                activeTab === 'sync'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <FolderGit2 className="w-3.5 h-3.5" />
              {projectId ? 'Subir y Descargar' : 'Proyectos en GitHub'}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('config')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                activeTab === 'config'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              {projectId ? 'Configuración' : 'Configuración global'}
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto qda-scroll p-6 space-y-5">
          {activeTab === 'sync' ? (
            projectId ? (
              /* SINGLE PROJECT PUSH / PULL VIEW */
              !resolvedProject.config ? (
                <div className="text-center py-6 space-y-3">
                  <KeyRound className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Configurá el repositorio para este proyecto
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 max-w-sm mx-auto leading-relaxed">
                      {resolvedProject.owner && resolvedProject.repo
                        ? 'Falta un token de acceso (global o propio) para sincronizar con este repositorio.'
                        : 'Podés usar un repositorio global por defecto o asignar un repositorio específico para este proyecto.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setConfigScope('project');
                      setActiveTab('config');
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
                  >
                    Configurar conexión
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-3">
                    <div className="min-w-0">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {resolvedProject.isCustomRepo
                          ? 'Repositorio propio'
                          : 'Configuración global'}
                        {' · '}
                        {resolvedProject.isCustomToken
                          ? 'Token propio'
                          : 'Token global'}
                      </p>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate font-mono mt-0.5">
                        {formatRepoDisplay(resolvedProject.config)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setConfigScope('project');
                        setActiveTab('config');
                      }}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0 whitespace-nowrap"
                    >
                      Cambiar
                    </button>
                  </div>

                  {projectTargetChanged && (
                    <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-lg p-3.5 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <p className="leading-relaxed">
                        Este proyecto se sincronizó por última vez con{' '}
                        <span className="font-mono font-medium">
                          {resolvedProject.lastSyncedTarget}
                        </span>
                        . El próximo Push se enviará como carga inicial en el
                        nuevo destino sin modificar el repositorio anterior.
                      </p>
                    </div>
                  )}

                  {/* Local & Remote Sync Status */}
                  {localSummary && (
                    <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200/80 dark:divide-slate-800 bg-white dark:bg-slate-950/40 overflow-hidden">
                      {/* Local state */}
                      <div className="p-4 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            Estado local
                          </span>
                          {projectTargetChanged ? (
                            <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                              Destino nuevo (carga inicial)
                            </span>
                          ) : localSummary.hasChanges ? (
                            <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                              {localSummary.isFirstPush
                                ? 'Sin publicar en GitHub'
                                : 'Cambios locales pendientes'}
                            </span>
                          ) : (
                            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                              Sin cambios locales
                            </span>
                          )}
                        </div>

                        <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums space-y-1">
                          {localSummary.hasChanges || projectTargetChanged ? (
                            <p>
                              Elementos modificados pendientes:{' '}
                              <strong className="text-slate-900 dark:text-slate-100">
                                {localSummary.modifiedSources} fuentes
                              </strong>
                              {' · '}
                              <strong className="text-slate-900 dark:text-slate-100">
                                {localSummary.modifiedQuotations} citas
                              </strong>
                              {' · '}
                              <strong className="text-slate-900 dark:text-slate-100">
                                {localSummary.modifiedCodes} códigos
                              </strong>
                              {' · '}
                              <strong className="text-slate-900 dark:text-slate-100">
                                {localSummary.modifiedMemos} memos
                              </strong>
                            </p>
                          ) : (
                            <p>
                              No hay modificaciones locales desde la última
                              sincronización.
                            </p>
                          )}

                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono break-all">
                            {localSummary.lastSyncSha && !projectTargetChanged
                              ? `Commit local: ${localSummary.lastSyncSha.slice(
                                  0,
                                  7
                                )} · `
                              : ''}
                            Ruta: /projects/{projectId}/
                          </p>
                        </div>
                      </div>

                      {/* Remote GitHub state */}
                      <div className="p-4 space-y-2.5 bg-slate-50/70 dark:bg-slate-900/40">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            Estado en GitHub
                          </span>
                          <div className="flex items-center gap-2.5 shrink-0">
                            {!projectTargetChanged && (
                              <button
                                type="button"
                                onClick={() => void verifyNow(true)}
                                disabled={
                                  Boolean(remoteState?.checking) ||
                                  Boolean(syncingAction)
                                }
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50 whitespace-nowrap"
                              >
                                <RefreshCw
                                  className={`w-3 h-3 ${
                                    remoteState?.checking ? 'animate-spin' : ''
                                  }`}
                                />
                                Verificar ahora
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-xs font-medium">
                            {syncDisplay.status === 'checking' ? (
                              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                Verificando último commit en GitHub...
                              </span>
                            ) : syncDisplay.status === 'synced_verified' ? (
                              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Al día · Verificado
                                {syncDisplay.checkedAt
                                  ? ` ${formatRelativeDateEs(
                                      syncDisplay.checkedAt
                                    )}`
                                  : ''}
                              </span>
                            ) : syncDisplay.status === 'conflict' ? (
                              <span className="inline-flex items-center gap-1.5 text-red-700 dark:text-red-400">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                Cambios en ambos lados
                              </span>
                            ) : syncDisplay.status === 'remote_ahead' ? (
                              <span className="inline-flex items-center gap-1.5 text-blue-700 dark:text-blue-400">
                                <DownloadCloud className="w-3.5 h-3.5" />
                                Hay cambios nuevos en GitHub
                              </span>
                            ) : syncDisplay.status === 'target_changed' ? (
                              <span className="text-amber-700 dark:text-amber-400">
                                Se verificará en el nuevo destino tras el primer Push
                              </span>
                            ) : remoteState?.outcome === 'error' ? (
                              <span className="text-slate-600 dark:text-slate-400">
                                Sin verificar (error de consulta)
                              </span>
                            ) : remoteState?.outcome === 'missing' ? (
                              <span className="text-slate-600 dark:text-slate-400">
                                Carpeta no encontrada aún en esta rama
                              </span>
                            ) : (
                              <span className="text-slate-600 dark:text-slate-400">
                                Sin verificar todavía en esta sesión
                              </span>
                            )}
                          </div>
                        </div>

                        {syncDisplay.isRemoteAhead && syncDisplay.remoteCommit ? (
                          <div
                            className={`rounded-md border p-3 text-xs space-y-1 ${
                              syncDisplay.hasConflict
                                ? 'bg-red-50/80 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-950 dark:text-red-200'
                                : 'bg-blue-50/80 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800/70 text-blue-950 dark:text-blue-200'
                            }`}
                          >
                            <p className="font-medium leading-snug">
                              {syncDisplay.remoteCommit.message}
                            </p>
                            <p
                              className={`text-[11px] font-mono ${
                                syncDisplay.hasConflict
                                  ? 'text-red-800/90 dark:text-red-300/90'
                                  : 'text-blue-800/90 dark:text-blue-300/90'
                              }`}
                            >
                              Commit remoto: {syncDisplay.remoteCommit.shortSha}
                              {syncDisplay.remoteCommit.date
                                ? ` · ${formatRelativeDateEs(
                                    syncDisplay.remoteCommit.date
                                  )}`
                                : ''}
                              {syncDisplay.remoteCommit.author
                                ? ` · ${syncDisplay.remoteCommit.author}`
                                : ''}
                            </p>
                          </div>
                        ) : syncDisplay.errorMessage ? (
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                            {syncDisplay.errorMessage}
                          </p>
                        ) : syncDisplay.status === 'synced_verified' &&
                          syncDisplay.remoteCommit ? (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                            Commit remoto: {syncDisplay.remoteCommit.shortSha}
                            {syncDisplay.remoteCommit.date
                              ? ` · ${formatRelativeDateEs(
                                  syncDisplay.remoteCommit.date
                                )}`
                              : ''}
                          </p>
                        ) : (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {syncDisplay.description}
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {/* >25 MB Warning */}
                  {localSummary && localSummary.oversizedSources.length > 0 && (
                    <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-lg p-3.5 flex items-start gap-3">
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <div className="text-xs text-amber-900 dark:text-amber-200 space-y-1">
                        <p className="font-semibold">
                          {localSummary.oversizedSources.length}{' '}
                          {localSummary.oversizedSources.length === 1
                            ? 'archivo supera'
                            : 'archivos superan'}{' '}
                          el límite de 25 MB y se omitirán al subir
                        </p>
                        <ul className="list-disc pl-4 space-y-0.5 text-amber-800 dark:text-amber-300">
                          {localSummary.oversizedSources.map((s) => (
                            <li key={s.id}>
                              {s.title} ({formatBytes(s.fileSize)})
                            </li>
                          ))}
                        </ul>
                        <p className="text-amber-800 dark:text-amber-300">
                          Permanecerán guardados localmente en IndexedDB sin
                          perderse.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Conflict Warning */}
                  {conflictPrompt && (
                    <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-lg p-4 space-y-3">
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        <div className="text-xs text-amber-950 dark:text-amber-200 space-y-1">
                          <p className="font-semibold">
                            Se detectaron cambios más recientes en GitHub
                          </p>
                          <p className="leading-relaxed">
                            Otro dispositivo actualizó este proyecto en el
                            repositorio desde tu última sincronización. Podés
                            descargar la versión remota o sobrescribirla con tus
                            cambios actuales.
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => void handlePullSingle(true)}
                          disabled={Boolean(syncingAction)}
                          className="px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md whitespace-nowrap"
                        >
                          Descargar versión remota
                        </button>
                        <button
                          type="button"
                          onClick={() => void handlePush(true)}
                          disabled={Boolean(syncingAction)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-md whitespace-nowrap"
                        >
                          Sobrescribir en GitHub
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Confirm Pull Overwrite */}
                  {confirmPullOverwrite && (
                    <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 rounded-lg p-4 space-y-3">
                      <p className="text-xs text-red-900 dark:text-red-200 leading-relaxed">
                        <strong>Tenés cambios locales sin subir.</strong>{' '}
                        Descargar desde GitHub reemplazará las fuentes, citas,
                        códigos y memos locales de este proyecto con la versión
                        del repositorio.
                      </p>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmPullOverwrite(false)}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md whitespace-nowrap"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={() => void handlePullSingle(true)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-md whitespace-nowrap"
                        >
                          Sí, descargar y reemplazar
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Primary Push / Pull Action Buttons */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    {syncDisplay.isRemoteAhead ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handlePullSingle(false)}
                          disabled={Boolean(syncingAction)}
                          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          <DownloadCloud className="w-4 h-4" />
                          {syncingAction === 'pull'
                            ? 'Descargando...'
                            : 'Descargar (Pull)'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handlePush(false)}
                          disabled={Boolean(syncingAction)}
                          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          <UploadCloud className="w-4 h-4" />
                          {syncingAction === 'push'
                            ? 'Subiendo...'
                            : 'Subir (Push)'}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void handlePush(false)}
                          disabled={Boolean(syncingAction)}
                          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          <UploadCloud className="w-4 h-4" />
                          {syncingAction === 'push'
                            ? 'Subiendo...'
                            : 'Subir (Push)'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handlePullSingle(false)}
                          disabled={Boolean(syncingAction)}
                          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          <DownloadCloud className="w-4 h-4" />
                          {syncingAction === 'pull'
                            ? 'Descargando...'
                            : 'Descargar (Pull)'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )
            ) : (
              /* REMOTE PROJECTS DISCOVERY VIEW (FROM PROJECT SELECTOR) */
              <div className="space-y-4">
                {/* Active inspected repository header */}
                <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {browseRepo
                          ? browseOrigin === 'global'
                            ? 'Repositorio global'
                            : browseOrigin === 'recent'
                            ? 'Del historial reciente'
                            : 'Repositorio personalizado'
                          : 'Seleccioná un repositorio para explorar'}
                        {browseTempToken.trim() ? ' · Token temporal' : ''}
                      </p>
                      {browseRepo ? (
                        <p className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 truncate mt-0.5">
                          {formatRepoDisplay(browseRepo)}
                        </p>
                      ) : (
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                          Ingresá un repositorio o configurá el global.
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {browseRepo && (
                        <button
                          type="button"
                          onClick={() =>
                            void fetchRemoteList(
                              browseRepo,
                              browseOrigin,
                              browseTempToken
                            )
                          }
                          disabled={syncingAction === 'list'}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md disabled:opacity-50 whitespace-nowrap"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              syncingAction === 'list' ? 'animate-spin' : ''
                            }`}
                          />
                          Actualizar
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowBrowseForm((v) => !v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-md whitespace-nowrap"
                      >
                        <Search className="w-3.5 h-3.5" />
                        Otro repo
                        {showBrowseForm ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Quick-select history */}
                  {(globalConfig || visibleRecentRepos.length > 0) && (
                    <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/70 space-y-1.5">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                        <History className="w-3 h-3" />
                        Accesos rápidos
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {globalConfig && (
                          <button
                            type="button"
                            onClick={() => {
                              setShowBrowseForm(false);
                              void fetchRemoteList(
                                {
                                  owner: globalConfig.owner,
                                  repo: globalConfig.repo,
                                  branch: globalConfig.branch,
                                },
                                'global'
                              );
                            }}
                            className={`px-2.5 py-1 text-[11px] font-mono rounded-md border transition-colors whitespace-nowrap ${
                              browseRepo &&
                              normalizeRepoTargetKey(browseRepo) ===
                                normalizeRepoTargetKey(globalConfig)
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                            }`}
                          >
                            {globalConfig.owner}/{globalConfig.repo}
                            {globalConfig.branch !== 'main'
                              ? ` · ${globalConfig.branch}`
                              : ''}{' '}
                            (global)
                          </button>
                        )}
                        {visibleRecentRepos.map((entry) => {
                          const entryKey = normalizeRepoTargetKey(entry);
                          const isActive =
                            browseRepo &&
                            normalizeRepoTargetKey(browseRepo) === entryKey;
                          return (
                            <div
                              key={entryKey}
                              className={`inline-flex items-center rounded-md border overflow-hidden transition-colors ${
                                isActive
                                  ? 'bg-blue-600 text-white border-blue-600'
                                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setShowBrowseForm(false);
                                  void fetchRemoteList(
                                    {
                                      owner: entry.owner,
                                      repo: entry.repo,
                                      branch: entry.branch,
                                    },
                                    'recent'
                                  );
                                }}
                                className="px-2.5 py-1 text-[11px] font-mono whitespace-nowrap"
                              >
                                {entry.owner}/{entry.repo}
                                {entry.branch !== 'main'
                                  ? ` · ${entry.branch}`
                                  : ''}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveRecent(entry)}
                                title="Quitar del historial"
                                aria-label={`Quitar ${entry.owner}/${entry.repo} del historial`}
                                className={`pr-1.5 pl-0.5 py-1 opacity-60 hover:opacity-100 ${
                                  isActive
                                    ? 'text-white'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Free-form explore another repository */}
                {showBrowseForm && (
                  <form
                    onSubmit={handleBrowseSubmit}
                    className="border border-slate-200 dark:border-slate-700 rounded-lg p-4 space-y-3 bg-white dark:bg-slate-950/50"
                  >
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Explorar otro repositorio
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label
                          htmlFor="gh-browse-owner"
                          className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Usuario o URL
                        </label>
                        <input
                          id="gh-browse-owner"
                          type="text"
                          required
                          value={browseFormOwner}
                          onChange={(e) =>
                            handleSmartOwnerInput(
                              e.target.value,
                              setBrowseFormOwner,
                              setBrowseFormRepo
                            )
                          }
                          placeholder="usuario/repo"
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="gh-browse-repo"
                          className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Repositorio
                        </label>
                        <input
                          id="gh-browse-repo"
                          type="text"
                          required
                          value={browseFormRepo}
                          onChange={(e) => setBrowseFormRepo(e.target.value)}
                          placeholder="nombre-repo"
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="gh-browse-branch"
                          className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Rama
                        </label>
                        <input
                          id="gh-browse-branch"
                          type="text"
                          value={browseFormBranch}
                          onChange={(e) => setBrowseFormBranch(e.target.value)}
                          placeholder="main"
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="gh-browse-token"
                        className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                      >
                        Token opcional (si difiere del global)
                      </label>
                      <div className="relative">
                        <input
                          id="gh-browse-token"
                          type={showBrowseToken ? 'text' : 'password'}
                          value={browseFormToken}
                          onChange={(e) => setBrowseFormToken(e.target.value)}
                          placeholder={
                            globalConfig?.token
                              ? 'Vacío = usar token global'
                              : 'ghp_... o github_pat_...'
                          }
                          className="w-full pl-2.5 pr-9 py-1.5 text-xs font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                        <button
                          type="button"
                          onClick={() => setShowBrowseToken((v) => !v)}
                          aria-label={
                            showBrowseToken ? 'Ocultar token' : 'Mostrar token'
                          }
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-0.5"
                        >
                          {showBrowseToken ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex justify-end gap-2">
                      {browseRepo && (
                        <button
                          type="button"
                          onClick={() => setShowBrowseForm(false)}
                          className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 rounded-md whitespace-nowrap"
                        >
                          Cerrar
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={syncingAction === 'list'}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50 whitespace-nowrap"
                      >
                        <Search className="w-3.5 h-3.5" />
                        Explorar
                      </button>
                    </div>
                  </form>
                )}

                {remoteError ? (
                  <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 rounded-lg p-4 text-xs text-red-900 dark:text-red-200">
                    {remoteError}
                  </div>
                ) : syncingAction === 'list' ? (
                  <div className="space-y-2.5">
                    {[1, 2].map((n) => (
                      <div
                        key={n}
                        className="h-20 border border-slate-200 dark:border-slate-800 rounded-lg p-4 animate-pulse bg-slate-50 dark:bg-slate-800/60"
                      />
                    ))}
                  </div>
                ) : !browseRepo ? (
                  <div className="text-center py-6 border border-slate-200 dark:border-slate-800 rounded-lg px-4 space-y-2">
                    <KeyRound className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      Ingresá un repositorio o configurá el global
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-sm mx-auto">
                      Podés explorar proyectos en cualquier repositorio usando
                      el formulario superior o guardar una conexión global.
                    </p>
                  </div>
                ) : remoteProjects.length === 0 ? (
                  <div className="text-center py-8 border border-slate-200 dark:border-slate-800 rounded-lg px-4">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      Aún no hay proyectos en este repositorio
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      Abrí cualquiera de tus proyectos locales y usá el botón
                      «GitHub» en la barra superior para subirlo a{' '}
                      <span className="font-mono">
                        {browseRepo.owner}/{browseRepo.repo}
                      </span>
                      .
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {remoteProjects.map((rp) => {
                      const isPullingThis = pullingProjectId === rp.id;
                      const browseKey = normalizeRepoTargetKey(browseRepo);
                      const hasDifferentLocalBinding = Boolean(
                        rp.existsLocally &&
                          rp.localTarget &&
                          rp.localTarget !== browseKey
                      );
                      const isConfirmingRebind =
                        confirmRebindProjectId === rp.id;

                      return (
                        <div
                          key={rp.id}
                          className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2.5 bg-white dark:bg-slate-950/50"
                        >
                          <div className="flex items-center justify-between gap-4">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {rp.name}
                              </p>
                              {rp.description && (
                                <p className="text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5">
                                  {rp.description}
                                </p>
                              )}
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                                {rp.existsLocally
                                  ? 'Presente en este dispositivo'
                                  : 'Solo en GitHub'}
                                {' · '}
                                Actualizado {formatRelativeDateEs(rp.updatedAt)}
                              </p>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {rp.existsLocally && onOpenProject && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onOpenProject(rp.id);
                                  }}
                                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md whitespace-nowrap"
                                >
                                  Abrir
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  void handlePullFromRemoteList(rp, false)
                                }
                                disabled={Boolean(pullingProjectId)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50 whitespace-nowrap"
                              >
                                <DownloadCloud className="w-3.5 h-3.5" />
                                {isPullingThis
                                  ? 'Descargando...'
                                  : rp.existsLocally
                                  ? 'Actualizar'
                                  : 'Clonar'}
                              </button>
                            </div>
                          </div>

                          {hasDifferentLocalBinding && !isConfirmingRebind && (
                            <p className="text-[11px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/60 rounded-md px-2.5 py-1.5 font-mono">
                              Vinculado localmente a {rp.localTarget}
                            </p>
                          )}

                          {isConfirmingRebind && (
                            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-md p-3 space-y-2">
                              <p className="text-xs text-amber-950 dark:text-amber-200 leading-relaxed">
                                La copia local está vinculada a{' '}
                                <span className="font-mono">
                                  {rp.localTarget}
                                </span>
                                . Descargar desde este repositorio reemplazará
                                tus datos locales y vinculará el proyecto aquí.
                              </p>
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmRebindProjectId(null)
                                  }
                                  className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded whitespace-nowrap"
                                >
                                  Cancelar
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handlePullFromRemoteList(rp, true)
                                  }
                                  className="px-2.5 py-1 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 rounded whitespace-nowrap"
                                >
                                  Descargar y revincular
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )
          ) : projectId ? (
            /* CONFIGURATION TAB IN PROJECT MODE */
            <div className="space-y-4">
              <div className="flex items-center gap-4 border-b border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setConfigScope('project')}
                  className={`pb-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                    configScope === 'project'
                      ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Este proyecto
                </button>
                <button
                  type="button"
                  onClick={() => setConfigScope('global')}
                  className={`pb-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                    configScope === 'global'
                      ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Global por defecto
                </button>
              </div>
              {configScope === 'project'
                ? renderProjectConfigForm()
                : renderGlobalConfigForm()}
            </div>
          ) : (
            /* CONFIGURATION TAB IN DISCOVERY MODE */
            renderGlobalConfigForm()
          )}
        </div>
      </div>
    </div>
  );
}
