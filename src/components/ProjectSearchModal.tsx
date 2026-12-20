import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FilePenLine,
  FileText,
  Globe,
  Highlighter,
  Image as ImageIcon,
  Search,
  StickyNote,
  Tag,
  Video,
  X,
} from 'lucide-react';
import type { Code, Draft, Memo, Quotation, Source } from '../types/qda';

interface SearchResultItem {
  id: string;
  kind: 'source' | 'quotation' | 'code' | 'memo' | 'draft';
  title: string;
  subtitle: string;
  color?: string;
  sourceId?: string;
}

interface ProjectSearchModalProps {
  open: boolean;
  sources: Source[];
  quotations: Quotation[];
  codes: Code[];
  memos: Memo[];
  drafts: Draft[];
  onClose: () => void;
  onJumpToSource: (sourceId: string) => void;
  onJumpToQuotation: (sourceId: string, quotationId: string) => void;
  onJumpToCodes: () => void;
  onJumpToMemos: () => void;
  onJumpToWriter: () => void;
}

const KIND_LABELS: Record<SearchResultItem['kind'], string> = {
  source: 'Fuente',
  quotation: 'Cita',
  code: 'Código',
  memo: 'Memo',
  draft: 'Borrador',
};

export function ProjectSearchModal({
  open,
  sources,
  quotations,
  codes,
  memos,
  drafts,
  onClose,
  onJumpToSource,
  onJumpToQuotation,
  onJumpToCodes,
  onJumpToMemos,
  onJumpToWriter,
}: ProjectSearchModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    window.setTimeout(() => inputRef.current?.focus(), 20);
  }, [open]);

  const sourceTitleById = useMemo(
    () => new Map(sources.map((s) => [s.id, s.title])),
    [sources]
  );

  const results = useMemo<SearchResultItem[]>(() => {
    const q = query.trim().toLowerCase();
    const items: SearchResultItem[] = [];

    for (const s of sources) {
      const transcriptMatch =
        q &&
        s.youtubeTranscript?.cues?.some((c) =>
          c.text.toLowerCase().includes(q)
        );
      if (
        !q ||
        s.title.toLowerCase().includes(q) ||
        (s.type !== 'pdf' && s.content.toLowerCase().includes(q)) ||
        (s.webMeta?.author && s.webMeta.author.toLowerCase().includes(q)) ||
        transcriptMatch
      ) {
        items.push({
          id: s.id,
          kind: 'source',
          title: s.title,
          subtitle: `${s.type.toUpperCase()}${
            s.webMeta?.siteName
              ? ` · ${s.webMeta.siteName}`
              : transcriptMatch
              ? ' · Coincidencia en transcripción'
              : ''
          }`,
          sourceId: s.id,
        });
      }
    }

    for (const qt of quotations) {
      if (!q || qt.selectedText.toLowerCase().includes(q)) {
        const srcTitle = sourceTitleById.get(qt.sourceId) ?? 'Fuente';
        items.push({
          id: qt.id,
          kind: 'quotation',
          title: qt.selectedText.slice(0, 120) || 'Cita seleccionada',
          subtitle: srcTitle,
          sourceId: qt.sourceId,
        });
      }
    }

    for (const c of codes) {
      if (
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
      ) {
        items.push({
          id: c.id,
          kind: 'code',
          title: c.name,
          subtitle: c.description || 'Código de análisis',
          color: c.color,
        });
      }
    }

    for (const m of memos) {
      if (
        !q ||
        (m.title ?? '').toLowerCase().includes(q) ||
        m.content.toLowerCase().includes(q)
      ) {
        items.push({
          id: m.id,
          kind: 'memo',
          title: m.title || 'Memo analítico',
          subtitle: m.content.slice(0, 110) || 'Sin texto',
        });
      }
    }

    for (const d of drafts) {
      if (
        !q ||
        d.title.toLowerCase().includes(q) ||
        d.markdownContent.toLowerCase().includes(q)
      ) {
        items.push({
          id: d.id,
          kind: 'draft',
          title: d.title,
          subtitle:
            d.markdownContent.replace(/[#>*_`]/g, '').trim().slice(0, 100) ||
            'Borrador vacío',
        });
      }
    }

    return items.slice(0, q ? 40 : 20);
  }, [query, sources, quotations, codes, memos, drafts, sourceTitleById]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const activateItem = (item: SearchResultItem) => {
    onClose();
    if (item.kind === 'source' && item.sourceId) {
      onJumpToSource(item.sourceId);
    } else if (item.kind === 'quotation' && item.sourceId) {
      onJumpToQuotation(item.sourceId, item.id);
    } else if (item.kind === 'code') {
      onJumpToCodes();
    } else if (item.kind === 'memo') {
      onJumpToMemos();
    } else if (item.kind === 'draft') {
      onJumpToWriter();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) =>
        results.length === 0 ? 0 : (prev + 1) % results.length
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        results.length === 0 ? 0 : (prev - 1 + results.length) % results.length
      );
    } else if (e.key === 'Enter' && results[activeIndex]) {
      e.preventDefault();
      activateItem(results[activeIndex]);
    }
  };

  const renderIcon = (item: SearchResultItem) => {
    if (item.kind === 'code') {
      return (
        <span
          className="w-2.5 h-2.5 rounded-full shrink-0"
          style={{ backgroundColor: item.color || '#2563eb' }}
        />
      );
    }
    if (item.kind === 'quotation') {
      return <Highlighter className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />;
    }
    if (item.kind === 'memo') {
      return <StickyNote className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
    }
    if (item.kind === 'draft') {
      return <FilePenLine className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />;
    }
    const src = sources.find((s) => s.id === item.id);
    if (src?.type === 'web') return <Globe className="w-4 h-4 text-slate-500 shrink-0" />;
    if (src?.type === 'image') return <ImageIcon className="w-4 h-4 text-slate-500 shrink-0" />;
    if (src?.type === 'video' || src?.type === 'youtube') {
      return <Video className="w-4 h-4 text-slate-500 shrink-0" />;
    }
    return <FileText className="w-4 h-4 text-slate-500 shrink-0" />;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] bg-slate-900/45 dark:bg-black/65 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Buscar en el proyecto"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl max-w-xl w-full overflow-hidden flex flex-col max-h-[72vh]"
        onKeyDown={handleKeyDown}
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3 shrink-0">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar fuentes, citas, códigos, memos o borradores..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar buscador"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto qda-scroll p-2 space-y-0.5">
          {results.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              No se encontraron resultados para «{query}».
            </div>
          ) : (
            results.map((item, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={`${item.kind}-${item.id}`}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => activateItem(item)}
                  className={`w-full px-3 py-2.5 rounded-lg flex items-center justify-between gap-3 text-left transition-colors ${
                    isSelected
                      ? 'bg-blue-50 dark:bg-blue-950/50 text-slate-900 dark:text-slate-100'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-5 flex items-center justify-center shrink-0">
                      {renderIcon(item)}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {item.subtitle}
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 uppercase tracking-wider shrink-0">
                    {KIND_LABELS[item.kind]}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50/50 dark:bg-slate-900/60 shrink-0 tabular-nums">
          <span>
            <kbd className="font-mono text-[10px] px-1 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              ↑↓
            </kbd>{' '}
            navegar ·{' '}
            <kbd className="font-mono text-[10px] px-1 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              Enter
            </kbd>{' '}
            abrir
          </span>
          <span className="inline-flex items-center gap-1">
            <Tag className="w-3 h-3" />
            {results.length} {results.length === 1 ? 'resultado' : 'resultados'}
          </span>
        </div>
      </div>
    </div>
  );
}
