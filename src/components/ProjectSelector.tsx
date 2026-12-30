import React, { useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowRight,
  BookOpen,
  Download,
  FolderPlus,
  GitBranch,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  createProject,
  db,
  deleteProject,
  seedSampleProject,
  updateProject,
} from '../db/database';
import { useProjectsListGitHubStatus } from '../hooks/useGitHubRemoteStatus';
import {
  normalizeRepoTargetKey,
  resolveProjectGitHubConfig,
  saveProjectGitHubOverride,
} from '../services/githubSync';
import { deriveSyncDisplayInfo } from '../services/githubSyncStatus';
import type { Project } from '../types/qda';
import { formatBytes, formatRelativeDateEs } from '../utils/formatters';
import {
  exportProjectBackup,
  importProjectBackup,
} from '../utils/projectBackup';
import { ConfirmDialog } from './ConfirmDialog';
import { GitHubSetupGuideModal } from './GitHubSetupGuideModal';
import { GitHubSyncModal } from './GitHubSyncModal';
import { useTheme } from './ThemeProvider';
import { useToast } from './ToastProvider';

interface ProjectSelectorProps {
  onOpenProject: (projectId: string) => void;
}

export function ProjectSelector({ onOpenProject }: ProjectSelectorProps) {
  const { showToast } = useToast();
  const { theme, toggleTheme } = useTheme();

  const projects = useLiveQuery(
    () => db.projects.orderBy('updatedAt').reverse().toArray(),
    []
  );
  const sources = useLiveQuery(() => db.sources.toArray(), []);
  const quotations = useLiveQuery(() => db.quotations.toArray(), []);
  const codes = useLiveQuery(() => db.codes.toArray(), []);
  const memos = useLiveQuery(() => db.memos.toArray(), []);

  const [searchQuery, setSearchQuery] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [descInput, setDescInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [githubModalOpen, setGithubModalOpen] = useState(false);
  const [githubGuideOpen, setGithubGuideOpen] = useState(false);
  const [statusRefreshToken, setStatusRefreshToken] = useState(0);
  const [importingBackup, setImportingBackup] = useState(false);
  const [exportingProjectId, setExportingProjectId] = useState<string | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  const {
    getStateForProject,
    isCheckingAny,
    hasAnyConfigured,
    verifyAll,
  } = useProjectsListGitHubStatus(projects, statusRefreshToken);

  const statsByProject = useMemo(() => {
    const map = new Map<
      string,
      {
        sources: number;
        quotations: number;
        codes: number;
        memos: number;
        hasModifiedItems: boolean;
      }
    >();
    const ensure = (pid: string) => {
      let entry = map.get(pid);
      if (!entry) {
        entry = {
          sources: 0,
          quotations: 0,
          codes: 0,
          memos: 0,
          hasModifiedItems: false,
        };
        map.set(pid, entry);
      }
      return entry;
    };
    sources?.forEach((s) => {
      const entry = ensure(s.projectId);
      entry.sources++;
      if (s.syncable && s.syncStatus === 'modified') {
        entry.hasModifiedItems = true;
      }
    });
    quotations?.forEach((q) => {
      const entry = ensure(q.projectId);
      entry.quotations++;
      if (q.syncStatus === 'modified') entry.hasModifiedItems = true;
    });
    codes?.forEach((c) => {
      const entry = ensure(c.projectId);
      entry.codes++;
      if (c.syncStatus === 'modified') entry.hasModifiedItems = true;
    });
    memos?.forEach((m) => {
      const entry = ensure(m.projectId);
      entry.memos++;
      if (m.syncStatus === 'modified') entry.hasModifiedItems = true;
    });
    return map;
  }, [sources, quotations, codes, memos]);

  const filteredProjects = useMemo(() => {
    if (!projects) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
    );
  }, [projects, searchQuery]);

  const openCreateModal = () => {
    setEditingProject(null);
    setNameInput('');
    setDescInput('');
    setModalOpen(true);
  };

  const openEditModal = (project: Project, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingProject(project);
    setNameInput(project.name);
    setDescInput(project.description);
    setModalOpen(true);
  };

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim()) {
      showToast('Ingresá un nombre para el proyecto', { variant: 'error' });
      return;
    }

    setSaving(true);
    try {
      if (editingProject) {
        await updateProject(editingProject.id, {
          name: nameInput,
          description: descInput,
        });
        showToast('Proyecto actualizado', { variant: 'success' });
        setModalOpen(false);
      } else {
        const created = await createProject({
          name: nameInput,
          description: descInput,
        });
        showToast('Proyecto creado y guardado localmente', {
          variant: 'success',
        });
        setModalOpen(false);
        onOpenProject(created.id);
      }
    } catch {
      showToast('No se pudo guardar el proyecto en la base local', {
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!projectToDelete) return;
    try {
      await deleteProject(projectToDelete.id);
      saveProjectGitHubOverride(projectToDelete.id, null);
      showToast(`Proyecto «${projectToDelete.name}» eliminado`, {
        variant: 'info',
      });
    } catch {
      showToast('No se pudo eliminar el proyecto', { variant: 'error' });
    } finally {
      setProjectToDelete(null);
    }
  };

  const handleExportProject = async (project: Project, e: React.MouseEvent) => {
    e.stopPropagation();
    setExportingProjectId(project.id);
    try {
      const res = await exportProjectBackup(project.id);
      if (res.canceled) return;
      showToast('Respaldo descargado', {
        description: `${res.filename} (${formatBytes(res.sizeBytes)})`,
        variant: 'success',
      });
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo exportar el respaldo',
        { variant: 'error' }
      );
    } finally {
      setExportingProjectId(null);
    }
  };

  const handleImportBackupFile = async (file: File) => {
    setImportingBackup(true);
    try {
      const res = await importProjectBackup(file);
      showToast(`Proyecto «${res.projectName}» importado`, {
        description: `${res.sourcesCount} fuentes, ${res.quotationsCount} citas y ${res.codesCount} códigos restaurados.`,
        variant: 'success',
      });
      onOpenProject(res.projectId);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo importar el respaldo',
        { variant: 'error' }
      );
    } finally {
      setImportingBackup(false);
    }
  };

  const handleSeedDemo = async () => {
    setSeedingDemo(true);
    try {
      const demo = await seedSampleProject();
      showToast('Proyecto de ejemplo cargado', {
        description: 'Incluye entrevista, nota de campo, citas, códigos y memo.',
        variant: 'success',
      });
      onOpenProject(demo.id);
    } catch {
      showToast('Error al crear el proyecto de ejemplo', { variant: 'error' });
    } finally {
      setSeedingDemo(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col">
      {/* Top Bar: 3-zone contract */}
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-6 h-16 flex items-center justify-between gap-8 sticky top-0 z-30">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <img
            src={`${import.meta.env.BASE_URL}icon.png`}
            alt=""
            className="w-7 h-7 object-contain shrink-0 select-none"
            draggable={false}
          />
          <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Serendipia
          </span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
          <span className="text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
            Proyectos locales
          </span>
          <button
            type="button"
            onClick={() => setGithubModalOpen(true)}
            className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Sincronizar GitHub
          </button>
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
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
            className="inline-flex items-center justify-center p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors shrink-0"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Nuevo proyecto
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-10">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-8 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
              Proyectos de análisis cualitativo
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 max-w-2xl leading-relaxed">
              Organizá fuentes de texto, resaltá citas clave, asigná códigos y
              redactá memos. Todo queda almacenado en tu navegador sin conexión.
            </p>
            <button
              type="button"
              onClick={() => setGithubGuideOpen(true)}
              className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline underline-offset-2 transition-colors"
            >
              <GitBranch className="w-3.5 h-3.5 shrink-0" />
              Tutorial: cómo crear y configurar un repositorio en GitHub
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              ref={backupInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportBackupFile(f);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => setGithubModalOpen(true)}
              className="md:hidden inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100/70 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
            >
              <GitBranch className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
              Sincronizar GitHub
            </button>

            <button
              type="button"
              onClick={() => backupInputRef.current?.click()}
              disabled={importingBackup}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100/70 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
              {importingBackup ? 'Importando...' : 'Importar respaldo'}
            </button>

            {projects && projects.length > 0 && (
              <button
                type="button"
                onClick={handleSeedDemo}
                disabled={seedingDemo}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100/70 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                Cargar proyecto de ejemplo
              </button>
            )}
          </div>
        </div>

        {/* Loading state */}
        {projects === undefined ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-8">
            {[1, 2].map((item) => (
              <div
                key={item}
                className="h-40 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 animate-pulse"
              >
                <div className="h-5 w-48 bg-slate-200 dark:bg-slate-800 rounded mb-3" />
                <div className="h-4 w-full bg-slate-100 dark:bg-slate-800/60 rounded mb-2" />
                <div className="h-4 w-2/3 bg-slate-100 dark:bg-slate-800/60 rounded" />
              </div>
            ))}
          </div>
        ) : projects.length === 0 ? (
          /* Empty State */
          <div className="mt-10 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center max-w-xl mx-auto">
            <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-100 dark:border-blue-900 flex items-center justify-center mx-auto text-blue-600 dark:text-blue-400">
              <BookOpen className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 mt-4">
              Todavía no tenés proyectos guardados
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
              Creá tu primer proyecto para subir documentos (.txt, .md, .pdf o
              .docx) y comenzar a codificar citas, o probá con un caso de
              ejemplo listo para explorar.
            </p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 mt-6">
              <button
                type="button"
                onClick={openCreateModal}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
              >
                <FolderPlus className="w-4 h-4" />
                Crear primer proyecto
              </button>
              <button
                type="button"
                onClick={handleSeedDemo}
                disabled={seedingDemo}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                Explorar proyecto de ejemplo
              </button>
            </div>
          </div>
        ) : (
          /* Populated Projects List */
          <div className="mt-6">
            <div className="flex items-center justify-between gap-4 mb-5">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar proyecto por nombre..."
                  className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-colors"
                />
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {hasAnyConfigured && (
                  <button
                    type="button"
                    onClick={() => void verifyAll(true)}
                    disabled={isCheckingAny}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                    title="Consultar en GitHub si hay commits nuevos en tus proyectos vinculados"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        isCheckingAny ? 'animate-spin' : ''
                      }`}
                    />
                    <span className="hidden sm:inline">
                      {isCheckingAny ? 'Verificando...' : 'Verificar con GitHub'}
                    </span>
                  </button>
                )}
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                  {filteredProjects.length}{' '}
                  {filteredProjects.length === 1 ? 'proyecto' : 'proyectos'}
                </p>
              </div>
            </div>

            {filteredProjects.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center">
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Ningún proyecto coincide con «{searchQuery}».
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredProjects.map((project) => {
                  const counts = statsByProject.get(project.id) ?? {
                    sources: 0,
                    quotations: 0,
                    codes: 0,
                    memos: 0,
                    hasModifiedItems: false,
                  };
                  return (
                    <div
                      key={project.id}
                      onClick={() => onOpenProject(project.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onOpenProject(project.id);
                        }
                      }}
                      className="group bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-700 rounded-xl p-5 flex flex-col justify-between transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors leading-snug">
                            {project.name}
                          </h2>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => void handleExportProject(project, e)}
                              disabled={exportingProjectId === project.id}
                              aria-label={`Exportar respaldo de ${project.name}`}
                              title="Exportar respaldo (.serendipia.json)"
                              className="p-1.5 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded-md transition-colors disabled:opacity-40"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => openEditModal(project, e)}
                              aria-label={`Editar ${project.name}`}
                              title="Editar nombre y descripción"
                              className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setProjectToDelete(project);
                              }}
                              aria-label={`Eliminar ${project.name}`}
                              title="Eliminar proyecto"
                              className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60 rounded-md transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 line-clamp-2 leading-relaxed">
                          {project.description || 'Sin descripción.'}
                        </p>
                      </div>

                      <div className="mt-5 pt-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          <span>
                            {counts.sources}{' '}
                            {counts.sources === 1 ? 'fuente' : 'fuentes'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {counts.quotations}{' '}
                            {counts.quotations === 1 ? 'cita' : 'citas'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {counts.codes}{' '}
                            {counts.codes === 1 ? 'código' : 'códigos'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatRelativeDateEs(project.updatedAt)}</span>
                          {(() => {
                            const resolved = resolveProjectGitHubConfig(project.id);
                            const targetKey =
                              resolved.owner && resolved.repo
                                ? normalizeRepoTargetKey({
                                    owner: resolved.owner,
                                    repo: resolved.repo,
                                    branch: resolved.branch,
                                  })
                                : undefined;
                            const targetChanged = Boolean(
                              resolved.lastSyncedTarget &&
                                targetKey &&
                                resolved.lastSyncedTarget !== targetKey
                            );
                            const hasLocalChanges =
                              !project.lastSyncSha ||
                              project.syncStatus === 'modified' ||
                              Boolean(counts.hasModifiedItems);
                            const remoteState = resolved.config
                              ? getStateForProject(project.id, targetKey)
                              : undefined;
                            const display = deriveSyncDisplayInfo({
                              isConfigured: Boolean(resolved.config),
                              targetChanged,
                              hasLocalChanges,
                              isFirstPush: !project.lastSyncSha,
                              lastSyncSha: project.lastSyncSha,
                              remoteState,
                            });

                            const statusClass =
                              display.status === 'conflict'
                                ? 'text-red-700 dark:text-red-400 font-medium'
                                : display.status === 'remote_ahead'
                                ? 'text-blue-700 dark:text-blue-400 font-medium'
                                : display.status === 'local_pending' ||
                                  display.status === 'target_changed'
                                ? 'text-amber-700 dark:text-amber-400'
                                : display.status === 'synced_verified'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400';

                            const showBadge =
                              Boolean(resolved.config) &&
                              (Boolean(project.lastSyncSha) ||
                                display.isRemoteAhead ||
                                display.status === 'checking');

                            return (
                              <>
                                {resolved.isCustomRepo && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span
                                      className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[160px]"
                                      title={`${resolved.owner}/${resolved.repo} · ${resolved.branch}`}
                                    >
                                      {resolved.owner}/{resolved.repo}
                                    </span>
                                  </>
                                )}
                                {showBadge && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span
                                      className={statusClass}
                                      title={display.description}
                                    >
                                      {display.shortLabel}
                                    </span>
                                  </>
                                )}
                              </>
                            );
                          })()}
                        </div>

                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 group-hover:translate-x-0.5 transition-transform whitespace-nowrap shrink-0">
                          Abrir
                          <ArrowRight className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Create / Edit Project Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-slate-950/70 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="project-modal-title"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl max-w-lg w-full p-6">
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
              <h2
                id="project-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                {editingProject ? 'Editar proyecto' : 'Nuevo proyecto de análisis'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Cerrar"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProject} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="project-name"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Nombre del proyecto
                </label>
                <input
                  id="project-name"
                  type="text"
                  autoFocus
                  required
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="Ej: Entrevistas sobre educación rural 2026"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div>
                <label
                  htmlFor="project-desc"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Descripción (opcional)
                </label>
                <textarea
                  id="project-desc"
                  rows={3}
                  value={descInput}
                  onChange={(e) => setDescInput(e.target.value)}
                  placeholder="Objetivo del estudio, muestra o preguntas de investigación..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-none"
                />
              </div>

              {!editingProject && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-start gap-2 min-w-0 text-xs text-slate-600 dark:text-slate-400">
                    <GitBranch className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5" />
                    <span>
                      ¿Querés sincronizar este proyecto con GitHub?{' '}
                      <button
                        type="button"
                        onClick={() => setGithubGuideOpen(true)}
                        className="font-medium text-blue-600 dark:text-blue-400 hover:underline underline-offset-2"
                      >
                        Ver tutorial paso a paso
                      </button>
                    </span>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50"
                >
                  {saving
                    ? 'Guardando...'
                    : editingProject
                    ? 'Guardar cambios'
                    : 'Crear proyecto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={projectToDelete !== null}
        title="Eliminar proyecto"
        description={`Se eliminará «${projectToDelete?.name ?? ''}» junto con todas sus fuentes, citas, códigos y memos guardados localmente. Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar proyecto"
        danger
        onConfirm={handleConfirmDelete}
        onCancel={() => setProjectToDelete(null)}
      />

      <GitHubSyncModal
        open={githubModalOpen}
        onClose={() => {
          setGithubModalOpen(false);
          setStatusRefreshToken((t) => t + 1);
        }}
        onOpenProject={onOpenProject}
      />

      <GitHubSetupGuideModal
        open={githubGuideOpen}
        onClose={() => setGithubGuideOpen(false)}
        onOpenGitHubSync={() => {
          setModalOpen(false);
          setGithubModalOpen(true);
        }}
      />
    </div>
  );
}
