import React, { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  FilePenLine,
  FileText,
  GitBranch,
  Layers,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Search,
  Sun,
  Tag,
} from 'lucide-react';
import { db } from '../db/database';
import { useProjectGitHubStatus } from '../hooks/useGitHubRemoteStatus';
import {
  normalizeRepoTargetKey,
  resolveProjectGitHubConfig,
} from '../services/githubSync';
import { deriveSyncDisplayInfo } from '../services/githubSyncStatus';
import { sortDraftsByOrder } from '../utils/draftTree';
import { sortSourcesByOrder } from '../utils/sourceTree';
import { AnalysisPanel, type AnalysisTab } from './AnalysisPanel';
import { AnalysisView } from './AnalysisView';
import { ConceptMapView } from './ConceptMapView';
import { DocumentViewer } from './DocumentViewer';
import { GitHubSyncModal } from './GitHubSyncModal';
import { ImageViewer } from './ImageViewer';
import { MarkdownWriterView } from './MarkdownWriterView';
import { MediaViewer } from './MediaViewer';
import { PdfViewer } from './PdfViewer';
import {
  ProjectOverviewModal,
  type OverviewTab,
} from './ProjectOverviewModal';
import { ProjectSearchModal } from './ProjectSearchModal';
import { SourcesPanel } from './SourcesPanel';
import { useTheme } from './ThemeProvider';

const LEFT_COLLAPSED_KEY = 'serendipia_left_collapsed';
const RIGHT_COLLAPSED_KEY = 'serendipia_right_collapsed';

interface ProjectWorkspaceProps {
  projectId: string;
  onBackToProjects: () => void;
}

export function ProjectWorkspace({
  projectId,
  onBackToProjects,
}: ProjectWorkspaceProps) {
  const { theme, toggleTheme } = useTheme();

  const project = useLiveQuery(
    () => db.projects.get(projectId),
    [projectId]
  );
  const sources = useLiveQuery(
    async () => {
      const list = await db.sources
        .where('projectId')
        .equals(projectId)
        .toArray();
      return sortSourcesByOrder(list);
    },
    [projectId]
  );
  const sourceFolders = useLiveQuery(
    () => db.sourceFolders.where('projectId').equals(projectId).toArray(),
    [projectId]
  );
  const allQuotations = useLiveQuery(
    () => db.quotations.where('projectId').equals(projectId).toArray(),
    [projectId]
  );
  const codes = useLiveQuery(
    () => db.codes.where('projectId').equals(projectId).sortBy('name'),
    [projectId]
  );
  const quotationCodes = useLiveQuery(
    () => db.quotationCodes.where('projectId').equals(projectId).toArray(),
    [projectId]
  );
  const memos = useLiveQuery(
    async () => {
      const list = await db.memos
        .where('projectId')
        .equals(projectId)
        .toArray();
      return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    [projectId]
  );
  const graphNodes = useLiveQuery(
    () => db.graphNodes.where('projectId').equals(projectId).toArray(),
    [projectId]
  );
  const graphEdges = useLiveQuery(
    () => db.graphEdges.where('projectId').equals(projectId).toArray(),
    [projectId]
  );
  const drafts = useLiveQuery(
    async () => {
      const list = await db.drafts
        .where('projectId')
        .equals(projectId)
        .toArray();
      return sortDraftsByOrder(list);
    },
    [projectId]
  );
  const draftFolders = useLiveQuery(
    () => db.draftFolders.where('projectId').equals(projectId).toArray(),
    [projectId]
  );

  const [workspaceView, setWorkspaceView] = useState<
    'sources' | 'analysis' | 'concept-map' | 'writer'
  >('sources');
  const [activeSourceId, setActiveSourceId] = useState<string | null>(null);
  const [selectedQuotationId, setSelectedQuotationId] = useState<string | null>(
    null
  );
  const [scrollTrigger, setScrollTrigger] = useState(0);
  const [analysisTab, setAnalysisTab] = useState<AnalysisTab>('codes');
  const [githubModalOpen, setGithubModalOpen] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [overviewModalOpen, setOverviewModalOpen] = useState(false);
  const [overviewInitialTab, setOverviewInitialTab] =
    useState<OverviewTab>('summary');

  // Mobile responsive column switcher (<1024px)
  const [mobilePane, setMobilePane] = useState<'sources' | 'reader' | 'analysis'>(
    'reader'
  );

  // Desktop collapsible sidebars (lg+)
  const [leftCollapsed, setLeftCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(LEFT_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [rightCollapsed, setRightCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(RIGHT_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(LEFT_COLLAPSED_KEY, String(leftCollapsed));
    } catch {
      // ignore storage restrictions
    }
  }, [leftCollapsed]);

  useEffect(() => {
    try {
      window.localStorage.setItem(RIGHT_COLLAPSED_KEY, String(rightCollapsed));
    } catch {
      // ignore storage restrictions
    }
  }, [rightCollapsed]);

  // Auto-select first source when opening project or if active source was deleted
  useEffect(() => {
    if (!sources) return;
    if (sources.length === 0) {
      setActiveSourceId(null);
      return;
    }
    const stillExists = sources.some((s) => s.id === activeSourceId);
    if (!activeSourceId || !stillExists) {
      setActiveSourceId(sources[0].id);
    }
  }, [sources, activeSourceId]);

  const activeSource =
    sources?.find((s) => s.id === activeSourceId) ?? null;

  const docQuotations = React.useMemo(() => {
    if (!allQuotations || !activeSource) return [];
    return allQuotations.filter((q) => q.sourceId === activeSource.id);
  }, [allQuotations, activeSource]);

  const hasUnsyncedChanges = React.useMemo(() => {
    if (!project) return false;
    if (!project.lastSyncSha || project.syncStatus === 'modified') return true;
    if (
      sources?.some((s) => s.syncable && s.syncStatus === 'modified') ||
      sourceFolders?.some((f) => f.syncStatus === 'modified') ||
      allQuotations?.some((q) => q.syncStatus === 'modified') ||
      codes?.some((c) => c.syncStatus === 'modified') ||
      quotationCodes?.some((l) => l.syncStatus === 'modified') ||
      memos?.some((m) => m.syncStatus === 'modified') ||
      graphNodes?.some((n) => n.syncStatus === 'modified') ||
      graphEdges?.some((e) => e.syncStatus === 'modified') ||
      drafts?.some((d) => d.syncStatus === 'modified') ||
      draftFolders?.some((f) => f.syncStatus === 'modified')
    ) {
      return true;
    }
    return false;
  }, [
    project,
    sources,
    sourceFolders,
    allQuotations,
    codes,
    quotationCodes,
    memos,
    graphNodes,
    graphEdges,
    drafts,
    draftFolders,
  ]);

  const [resolvedGitHub, setResolvedGitHub] = useState(() =>
    resolveProjectGitHubConfig(projectId)
  );

  useEffect(() => {
    setResolvedGitHub(resolveProjectGitHubConfig(projectId));
  }, [projectId, githubModalOpen]);

  const currentTargetKey =
    resolvedGitHub.owner && resolvedGitHub.repo
      ? normalizeRepoTargetKey({
          owner: resolvedGitHub.owner,
          repo: resolvedGitHub.repo,
          branch: resolvedGitHub.branch,
        })
      : null;

  const projectTargetChanged = Boolean(
    resolvedGitHub.lastSyncedTarget &&
      currentTargetKey &&
      resolvedGitHub.lastSyncedTarget !== currentTargetKey
  );

  const { remoteState } = useProjectGitHubStatus(
    projectId,
    resolvedGitHub.config,
    {
      enabled: Boolean(resolvedGitHub.config) && !projectTargetChanged,
      targetChanged: projectTargetChanged,
    }
  );

  const syncDisplay = React.useMemo(
    () =>
      deriveSyncDisplayInfo({
        isConfigured: Boolean(resolvedGitHub.config),
        targetChanged: projectTargetChanged,
        hasLocalChanges: hasUnsyncedChanges,
        isFirstPush: !project?.lastSyncSha,
        lastSyncSha: project?.lastSyncSha,
        remoteState,
      }),
    [
      resolvedGitHub.config,
      projectTargetChanged,
      hasUnsyncedChanges,
      project?.lastSyncSha,
      remoteState,
    ]
  );

  // Global keyboard shortcuts (Ctrl/Cmd+K search, ? overview/shortcuts)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchModalOpen((prev) => !prev);
        return;
      }
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
        const isEditable =
          tag === 'input' ||
          tag === 'textarea' ||
          tag === 'select' ||
          (e.target as HTMLElement | null)?.isContentEditable;
        if (!isEditable && !githubModalOpen && !searchModalOpen) {
          e.preventDefault();
          setOverviewInitialTab('shortcuts');
          setOverviewModalOpen(true);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [githubModalOpen, searchModalOpen]);

  const handleSelectSource = (sourceId: string) => {
    setWorkspaceView('sources');
    setActiveSourceId(sourceId);
    setSelectedQuotationId(null);
    setMobilePane('reader');
  };

  const handleSelectQuotationFromReader = (quotationId: string | null) => {
    setSelectedQuotationId(quotationId);
    if (quotationId) {
      setRightCollapsed(false);
      setMobilePane('analysis');
    }
  };

  const handleSelectAndScrollQuotation = (quotationId: string) => {
    setWorkspaceView('sources');
    setSelectedQuotationId(quotationId);
    setScrollTrigger((n) => n + 1);
    setMobilePane('reader');
  };

  const handleNavigateToQuotation = (sourceId: string, quotationId: string) => {
    setWorkspaceView('sources');
    setActiveSourceId(sourceId);
    setSelectedQuotationId(quotationId);
    setScrollTrigger((n) => n + 1);
    setMobilePane('reader');
  };

  if (project === undefined) {
    return (
      <div className="h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Cargando proyecto...
        </p>
      </div>
    );
  }

  if (project === null) {
    return (
      <div className="h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 p-6 text-center">
        <p className="text-base font-semibold text-slate-900 dark:text-slate-100">
          No se encontró el proyecto solicitado
        </p>
        <button
          type="button"
          onClick={onBackToProjects}
          className="mt-4 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
        >
          Volver a Proyectos
        </button>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-slate-50 dark:bg-slate-950 overflow-hidden">
      {/* Top Bar: Clean 3-zone header */}
      <header className="h-12 md:h-14 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-2.5 sm:px-5 flex items-center justify-between gap-2 sm:gap-4 shrink-0 z-20">
        {/* Zone 1: Left Sidebar Toggle + Back + Project Breadcrumb */}
        <div className="flex items-center gap-1 sm:gap-2 min-w-0">
          {workspaceView === 'sources' && (
            <button
              type="button"
              onClick={() => setLeftCollapsed((v) => !v)}
              title={
                leftCollapsed
                  ? 'Mostrar panel de fuentes'
                  : 'Ocultar panel de fuentes'
              }
              aria-label={
                leftCollapsed
                  ? 'Mostrar panel de fuentes'
                  : 'Ocultar panel de fuentes'
              }
              aria-pressed={!leftCollapsed}
              className={`hidden lg:inline-flex items-center justify-center p-1.5 rounded-md border transition-colors shrink-0 ${
                leftCollapsed
                  ? 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800'
                  : 'text-slate-500 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {leftCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onBackToProjects}
            aria-label="Volver a Proyectos"
            title="Volver a Proyectos"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white p-1.5 sm:px-2 sm:py-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            <span className="hidden sm:inline">Proyectos</span>
          </button>
          <span
            className="hidden sm:inline text-slate-300 dark:text-slate-700 shrink-0"
            aria-hidden="true"
          >
            /
          </span>
          <h1
            className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate"
            title={project.name}
          >
            {project.name}
          </h1>
        </div>

        {/* Zone 2: Module Navigation */}
        <nav className="hidden md:flex items-center gap-5 text-xs font-medium">
          <button
            type="button"
            onClick={() => setWorkspaceView('sources')}
            className={`inline-flex items-center gap-1.5 py-4 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              workspaceView === 'sources'
                ? 'text-blue-600 dark:text-blue-400 border-blue-600 dark:border-blue-400'
                : 'text-slate-500 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            Fuentes
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceView('analysis')}
            className={`inline-flex items-center gap-1.5 py-4 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              workspaceView === 'analysis'
                ? 'text-blue-600 dark:text-blue-400 border-blue-600 dark:border-blue-400'
                : 'text-slate-500 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Análisis</span>
            {(allQuotations?.length ?? 0) > 0 && (
              <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                {allQuotations?.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceView('concept-map')}
            className={`inline-flex items-center gap-1.5 py-4 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              workspaceView === 'concept-map'
                ? 'text-blue-600 dark:text-blue-400 border-blue-600 dark:border-blue-400'
                : 'text-slate-500 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Network className="w-3.5 h-3.5" />
            <span>Mapa Conceptual</span>
            {(graphNodes?.length ?? 0) > 0 && (
              <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                {graphNodes?.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceView('writer')}
            className={`inline-flex items-center gap-1.5 py-4 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              workspaceView === 'writer'
                ? 'text-blue-600 dark:text-blue-400 border-blue-600 dark:border-blue-400'
                : 'text-slate-500 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <FilePenLine className="w-3.5 h-3.5" />
            <span>Redactor</span>
            {(drafts?.length ?? 0) > 0 && (
              <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                {drafts?.length}
              </span>
            )}
          </button>
        </nav>

        {/* Zone 3: Quick Search + Overview + Theme Toggle + GitHub Sync + Right Sidebar Toggle */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSearchModalOpen(true)}
            title="Buscar en el proyecto (Ctrl+K)"
            aria-label="Buscar en el proyecto"
            className="inline-flex items-center gap-1.5 p-1.5 sm:px-2.5 sm:py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">Buscar</span>
            <kbd className="hidden xl:inline text-[10px] font-mono text-slate-400 dark:text-slate-500">
              ⌘K
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => {
              setOverviewInitialTab('summary');
              setOverviewModalOpen(true);
            }}
            title="Resumen del proyecto y atajos (?)"
            aria-label="Resumen del proyecto"
            className="inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors shrink-0"
          >
            <BarChart3 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            title={
              theme === 'dark'
                ? 'Cambiar a tema claro'
                : 'Cambiar a tema oscuro'
            }
            aria-label={
              theme === 'dark'
                ? 'Cambiar a tema claro'
                : 'Cambiar a tema oscuro'
            }
            className="inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors shrink-0"
          >
            {theme === 'dark' ? (
              <Sun className="w-3.5 h-3.5 text-amber-400" />
            ) : (
              <Moon className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setGithubModalOpen(true)}
            aria-label={
              syncDisplay.status === 'unconfigured'
                ? 'Sincronizar GitHub'
                : `GitHub · ${syncDisplay.label}`
            }
            title={syncDisplay.description}
            className={`inline-flex items-center gap-1.5 p-1.5 sm:px-3 sm:py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              syncDisplay.status === 'conflict'
                ? 'text-red-900 dark:text-red-200 bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 hover:bg-red-100/70 dark:hover:bg-red-900/50'
                : syncDisplay.status === 'remote_ahead'
                ? 'text-blue-900 dark:text-blue-200 bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 hover:bg-blue-100/70 dark:hover:bg-blue-900/50'
                : syncDisplay.status === 'local_pending' ||
                  syncDisplay.status === 'target_changed'
                ? 'text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 hover:bg-amber-100/70 dark:hover:bg-amber-900/50'
                : syncDisplay.status === 'synced_verified'
                ? 'text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/50'
                : 'text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
            }`}
          >
            {syncDisplay.status === 'checking' ? (
              <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin text-slate-500 dark:text-slate-400" />
            ) : syncDisplay.status === 'synced_verified' ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <GitBranch className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="hidden sm:inline">
              {syncDisplay.status === 'unconfigured'
                ? 'Sincronizar GitHub'
                : `GitHub · ${syncDisplay.label}`}
            </span>
          </button>

          {workspaceView === 'sources' && (
            <button
              type="button"
              onClick={() => setRightCollapsed((v) => !v)}
              title={
                rightCollapsed
                  ? 'Mostrar panel de códigos y memos'
                  : 'Ocultar panel de códigos y memos'
              }
              aria-label={
                rightCollapsed
                  ? 'Mostrar panel de códigos y memos'
                  : 'Ocultar panel de códigos y memos'
              }
              aria-pressed={!rightCollapsed}
              className={`hidden lg:inline-flex items-center justify-center p-1.5 rounded-md border transition-colors shrink-0 ${
                rightCollapsed
                  ? 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800'
                  : 'text-slate-500 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {rightCollapsed ? (
                <PanelRightOpen className="w-4 h-4" />
              ) : (
                <PanelRightClose className="w-4 h-4" />
              )}
            </button>
          )}
        </div>
      </header>

      {/* Mobile Module & Pane Switcher */}
      <div className="md:hidden bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-2 py-1 grid grid-cols-4 gap-1 shrink-0">
        <button
          type="button"
          onClick={() => setWorkspaceView('sources')}
          className={`inline-flex items-center justify-center gap-1 py-1 text-[11px] font-medium rounded-md whitespace-nowrap ${
            workspaceView === 'sources'
              ? 'bg-blue-600 text-white'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <FileText className="w-3 h-3 shrink-0" />
          Fuentes
        </button>
        <button
          type="button"
          onClick={() => setWorkspaceView('analysis')}
          className={`inline-flex items-center justify-center gap-1 py-1 text-[11px] font-medium rounded-md whitespace-nowrap ${
            workspaceView === 'analysis'
              ? 'bg-blue-600 text-white'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Layers className="w-3 h-3 shrink-0" />
          Análisis
        </button>
        <button
          type="button"
          onClick={() => setWorkspaceView('concept-map')}
          className={`inline-flex items-center justify-center gap-1 py-1 text-[11px] font-medium rounded-md whitespace-nowrap ${
            workspaceView === 'concept-map'
              ? 'bg-blue-600 text-white'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Network className="w-3 h-3 shrink-0" />
          Mapa
        </button>
        <button
          type="button"
          onClick={() => setWorkspaceView('writer')}
          className={`inline-flex items-center justify-center gap-1 py-1 text-[11px] font-medium rounded-md whitespace-nowrap ${
            workspaceView === 'writer'
              ? 'bg-blue-600 text-white'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <FilePenLine className="w-3 h-3 shrink-0" />
          Redactor
        </button>
      </div>

      {/* Mobile Pane Switcher (<lg) inside Fuentes view */}
      {workspaceView === 'sources' && (
        <div className="lg:hidden bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-2 py-1 grid grid-cols-3 gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setMobilePane('sources')}
            className={`inline-flex items-center justify-center gap-1 py-1 text-[11px] font-medium rounded-md whitespace-nowrap ${
              mobilePane === 'sources'
                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <FileText className="w-3 h-3 shrink-0" />
            Fuentes
          </button>
          <button
            type="button"
            onClick={() => setMobilePane('reader')}
            className={`inline-flex items-center justify-center gap-1 py-1 text-[11px] font-medium rounded-md whitespace-nowrap ${
              mobilePane === 'reader'
                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Layers className="w-3 h-3 shrink-0" />
            Lector
          </button>
          <button
            type="button"
            onClick={() => setMobilePane('analysis')}
            className={`inline-flex items-center justify-center gap-1 py-1 text-[11px] font-medium rounded-md whitespace-nowrap ${
              mobilePane === 'analysis'
                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Tag className="w-3 h-3 shrink-0" />
            <span className="sm:hidden">Códigos</span>
            <span className="hidden sm:inline">Códigos y Memos</span>
          </button>
        </div>
      )}

      {/* Main Workspace Area */}
      {workspaceView === 'analysis' ? (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <AnalysisView
            projectName={project.name}
            sources={sources ?? []}
            codes={codes ?? []}
            quotations={allQuotations ?? []}
            quotationCodes={quotationCodes ?? []}
            memos={memos ?? []}
            onNavigateToQuotation={handleNavigateToQuotation}
            onNavigateToSource={handleSelectSource}
          />
        </div>
      ) : workspaceView === 'concept-map' ? (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <ConceptMapView
            projectId={projectId}
            projectName={project.name}
            sources={sources ?? []}
            codes={codes ?? []}
            quotations={allQuotations ?? []}
            quotationCodes={quotationCodes ?? []}
            memos={memos ?? []}
            graphNodes={graphNodes ?? []}
            graphEdges={graphEdges ?? []}
            onNavigateToQuotation={handleNavigateToQuotation}
            onNavigateToSource={handleSelectSource}
          />
        </div>
      ) : workspaceView === 'writer' ? (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <MarkdownWriterView
            projectId={projectId}
            projectName={project.name}
            projectDescription={project.description}
            sources={sources ?? []}
            codes={codes ?? []}
            quotations={allQuotations ?? []}
            quotationCodes={quotationCodes ?? []}
            memos={memos ?? []}
            graphNodes={graphNodes ?? []}
            graphEdges={graphEdges ?? []}
            drafts={drafts ?? []}
            draftFolders={draftFolders ?? []}
            onNavigateToQuotation={handleNavigateToQuotation}
            onNavigateToSource={handleSelectSource}
          />
        </div>
      ) : (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Left Column: Sources (collapsible on desktop) */}
          <div
            className={`${
              mobilePane === 'sources' ? 'flex w-full' : 'hidden'
            } ${
              leftCollapsed
                ? 'lg:hidden'
                : 'lg:flex lg:w-[270px] xl:w-[290px]'
            } shrink-0 h-full min-h-0 flex-col`}
          >
            <SourcesPanel
              projectId={projectId}
              sources={sources ?? []}
              sourceFolders={sourceFolders ?? []}
              quotations={allQuotations ?? []}
              activeSourceId={activeSourceId}
              onSelectSource={handleSelectSource}
            />
          </div>

          {/* Center Column: Document / PDF Reader & Highlighter */}
          <div
            className={`${
              mobilePane === 'reader' ? 'flex w-full' : 'hidden'
            } lg:flex flex-1 min-w-0 h-full min-h-0`}
          >
            {activeSource?.type === 'pdf' ? (
              <PdfViewer
                key={activeSource.id}
                projectId={projectId}
                source={activeSource}
                quotations={docQuotations}
                codes={codes ?? []}
                quotationCodes={quotationCodes ?? []}
                memos={memos ?? []}
                selectedQuotationId={selectedQuotationId}
                scrollTrigger={scrollTrigger}
                onSelectQuotation={handleSelectQuotationFromReader}
              />
            ) : activeSource?.type === 'image' ? (
              <ImageViewer
                key={activeSource.id}
                projectId={projectId}
                source={activeSource}
                quotations={docQuotations}
                codes={codes ?? []}
                selectedQuotationId={selectedQuotationId}
                scrollTrigger={scrollTrigger}
                onSelectQuotation={handleSelectQuotationFromReader}
              />
            ) : activeSource?.type === 'audio' ||
              activeSource?.type === 'video' ||
              activeSource?.type === 'youtube' ? (
              <MediaViewer
                key={activeSource.id}
                projectId={projectId}
                source={activeSource}
                quotations={docQuotations}
                codes={codes ?? []}
                selectedQuotationId={selectedQuotationId}
                scrollTrigger={scrollTrigger}
                onSelectQuotation={handleSelectQuotationFromReader}
              />
            ) : (
              <DocumentViewer
                projectId={projectId}
                source={activeSource}
                quotations={docQuotations}
                codes={codes ?? []}
                selectedQuotationId={selectedQuotationId}
                scrollTrigger={scrollTrigger}
                onSelectQuotation={handleSelectQuotationFromReader}
              />
            )}
          </div>

          {/* Right Column: Codes, Quotations & Memos (collapsible on desktop) */}
          <div
            className={`${
              mobilePane === 'analysis' ? 'flex w-full' : 'hidden'
            } ${
              rightCollapsed
                ? 'lg:hidden'
                : 'lg:flex lg:w-[340px] xl:w-[380px]'
            } shrink-0 h-full min-h-0`}
          >
            <AnalysisPanel
              projectId={projectId}
              projectName={project.name}
              activeSource={activeSource}
              sources={sources ?? []}
              docQuotations={docQuotations}
              allProjectQuotations={allQuotations ?? []}
              codes={codes ?? []}
              quotationCodes={quotationCodes ?? []}
              memos={memos ?? []}
              selectedQuotationId={selectedQuotationId}
              activeTab={analysisTab}
              onChangeTab={setAnalysisTab}
              onSelectAndScrollQuotation={handleSelectAndScrollQuotation}
              onNavigateToQuotation={handleNavigateToQuotation}
              onNavigateToSource={handleSelectSource}
              onClearSelectedQuotation={() => setSelectedQuotationId(null)}
            />
          </div>
        </div>
      )}

      <GitHubSyncModal
        open={githubModalOpen}
        projectId={projectId}
        projectName={project.name}
        onClose={() => setGithubModalOpen(false)}
      />

      <ProjectSearchModal
        open={searchModalOpen}
        sources={sources ?? []}
        quotations={allQuotations ?? []}
        codes={codes ?? []}
        memos={memos ?? []}
        drafts={drafts ?? []}
        onClose={() => setSearchModalOpen(false)}
        onJumpToSource={(sourceId) => handleSelectSource(sourceId)}
        onJumpToQuotation={(sourceId, quotationId) =>
          handleNavigateToQuotation(sourceId, quotationId)
        }
        onJumpToCodes={() => {
          setWorkspaceView('sources');
          setAnalysisTab('codes');
          setRightCollapsed(false);
          setMobilePane('analysis');
        }}
        onJumpToMemos={() => {
          setWorkspaceView('sources');
          setAnalysisTab('memos');
          setRightCollapsed(false);
          setMobilePane('analysis');
        }}
        onJumpToWriter={() => setWorkspaceView('writer')}
      />

      <ProjectOverviewModal
        open={overviewModalOpen}
        initialTab={overviewInitialTab}
        projectId={projectId}
        projectName={project.name}
        sources={sources ?? []}
        quotations={allQuotations ?? []}
        codes={codes ?? []}
        quotationCodes={quotationCodes ?? []}
        memos={memos ?? []}
        drafts={drafts ?? []}
        onClose={() => setOverviewModalOpen(false)}
      />
    </div>
  );
}
