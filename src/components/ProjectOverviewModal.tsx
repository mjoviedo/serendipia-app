import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Download, Keyboard, Loader2, X } from 'lucide-react';
import type {
  Code,
  Draft,
  Memo,
  Quotation,
  QuotationCode,
  Source,
} from '../types/qda';
import { countWords, formatBytes } from '../utils/formatters';
import { exportProjectBackup } from '../utils/projectBackup';
import { useToast } from './ToastProvider';

export type OverviewTab = 'summary' | 'shortcuts';

interface ProjectOverviewModalProps {
  open: boolean;
  initialTab?: OverviewTab;
  projectId: string;
  projectName: string;
  sources: Source[];
  quotations: Quotation[];
  codes: Code[];
  quotationCodes: QuotationCode[];
  memos: Memo[];
  drafts: Draft[];
  onClose: () => void;
}

const SHORTCUTS = [
  { keys: 'Ctrl / ⌘ + K', desc: 'Abrir buscador global del proyecto' },
  { keys: '?', desc: 'Ver resumen del proyecto y atajos' },
  { keys: 'Tab / Shift + Tab', desc: 'Anidar o desanidar listas en el Redactor' },
  { keys: 'Enter', desc: 'Continuar o salir de una lista en el Redactor' },
  { keys: 'Esc', desc: 'Cerrar modales o menú flotante de citas' },
];

export function ProjectOverviewModal({
  open,
  initialTab = 'summary',
  projectId,
  projectName,
  sources,
  quotations,
  codes,
  quotationCodes,
  memos,
  drafts,
  onClose,
}: ProjectOverviewModalProps) {
  const { showToast } = useToast();
  const [tab, setTab] = useState<OverviewTab>(initialTab);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, onClose]);

  const stats = useMemo(() => {
    const typeCounts: Record<string, number> = {};
    for (const s of sources) {
      typeCounts[s.type] = (typeCounts[s.type] ?? 0) + 1;
    }

    const codedQuotationIds = new Set(quotationCodes.map((l) => l.quotationId));
    const codedCount = quotations.filter((q) => codedQuotationIds.has(q.id)).length;
    const uncodedCount = quotations.length - codedCount;
    const codingRate =
      quotations.length > 0
        ? Math.round((codedCount / quotations.length) * 100)
        : 0;

    const countByCodeId = new Map<string, number>();
    for (const link of quotationCodes) {
      countByCodeId.set(link.codeId, (countByCodeId.get(link.codeId) ?? 0) + 1);
    }

    const topCodes = codes
      .map((c) => ({
        id: c.id,
        name: c.name,
        color: c.color,
        count: countByCodeId.get(c.id) ?? 0,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
    const maxCodeCount = Math.max(1, ...topCodes.map((c) => c.count));

    const draftWords = drafts.reduce(
      (sum, d) => sum + countWords(d.markdownContent || ''),
      0
    );

    return {
      typeCounts,
      codedCount,
      uncodedCount,
      codingRate,
      topCodes,
      maxCodeCount,
      draftWords,
    };
  }, [sources, quotations, codes, quotationCodes, drafts]);

  if (!open) return null;

  const handleExportBackup = async () => {
    setExporting(true);
    try {
      const res = await exportProjectBackup(projectId);
      if (res.canceled) return;
      showToast('Respaldo descargado', {
        description: `${res.filename} (${formatBytes(res.sizeBytes)})`,
        variant: 'success',
      });
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'No se pudo exportar el respaldo del proyecto',
        { variant: 'error' }
      );
    } finally {
      setExporting(false);
    }
  };

  const TYPE_LABELS: Record<string, string> = {
    pdf: 'PDF',
    web: 'Web',
    docx: 'DOCX',
    md: 'Markdown',
    txt: 'Texto',
    image: 'Imágenes',
    audio: 'Audio',
    video: 'Video',
    youtube: 'YouTube',
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 dark:bg-black/65 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Resumen del proyecto"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl max-w-xl w-full max-h-[88vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
              {projectName}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Resumen analítico, respaldo portátil y atajos
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 pt-3 pb-2 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('summary')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'summary'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              Resumen
            </button>
            <button
              type="button"
              onClick={() => setTab('shortcuts')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'shortcuts'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" />
              Atajos de teclado
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto qda-scroll p-6 space-y-5">
          {tab === 'summary' ? (
            <>
              {/* KPI Grid */}
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 tabular-nums">
                {[
                  { label: 'Fuentes', value: sources.length },
                  { label: 'Citas', value: quotations.length },
                  { label: 'Códigos', value: codes.length },
                  { label: 'Memos', value: memos.length },
                  { label: 'Borradores', value: drafts.length },
                  { label: 'Palabras', value: stats.draftWords },
                ].map((metric) => (
                  <div
                    key={metric.label}
                    className="border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2.5 text-center bg-slate-50/50 dark:bg-slate-950/40"
                  >
                    <p className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {metric.value}
                    </p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {metric.label}
                    </p>
                  </div>
                ))}
              </div>

              {/* Coding Coverage */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Cobertura de codificación
                  </span>
                  <span className="text-slate-600 dark:text-slate-400">
                    {stats.codingRate}% ({stats.codedCount} de {quotations.length} citas)
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-blue-600 transition-all"
                    style={{ width: `${stats.codingRate}%` }}
                  />
                </div>
                {stats.uncodedCount > 0 && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {stats.uncodedCount}{' '}
                    {stats.uncodedCount === 1
                      ? 'cita pendiente de codificar.'
                      : 'citas pendientes de codificar.'}
                  </p>
                )}
              </div>

              {/* Sources breakdown */}
              {sources.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Fuentes por tipo
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 tabular-nums leading-relaxed">
                    {Object.entries(stats.typeCounts)
                      .sort((a, b) => b[1] - a[1])
                      .map(([t, n]) => `${TYPE_LABELS[t] ?? t.toUpperCase()}: ${n}`)
                      .join(' · ')}
                  </p>
                </div>
              )}

              {/* Top Codes */}
              <div className="space-y-2.5">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Códigos más utilizados
                </p>
                {stats.topCodes.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Todavía no creaste códigos en este proyecto.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {stats.topCodes.map((c) => (
                      <div key={c.id} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                          <span className="truncate text-slate-800 dark:text-slate-200 inline-flex items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: c.color }}
                            />
                            <span className="truncate">{c.name}</span>
                          </span>
                          <span className="text-slate-500 dark:text-slate-400 font-mono text-[11px] shrink-0">
                            {c.count}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${Math.round((c.count / stats.maxCodeCount) * 100)}%`,
                              backgroundColor: c.color,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Backup CTA */}
              <div className="border-t border-slate-100 dark:border-slate-800 pt-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-600 dark:text-slate-400 max-w-xs leading-relaxed">
                  Descargá una copia completa en formato{' '}
                  <span className="font-mono">.serendipia.json</span> para
                  resguardar o mover este proyecto (sin credenciales).
                </div>
                <button
                  type="button"
                  onClick={() => void handleExportBackup()}
                  disabled={exporting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {exporting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  {exporting ? 'Exportando...' : 'Exportar respaldo'}
                </button>
              </div>
            </>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {SHORTCUTS.map((s) => (
                <div
                  key={s.keys}
                  className="py-3 flex items-center justify-between gap-4 text-xs"
                >
                  <span className="text-slate-700 dark:text-slate-300">
                    {s.desc}
                  </span>
                  <kbd className="font-mono text-[11px] px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0">
                    {s.keys}
                  </kbd>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
