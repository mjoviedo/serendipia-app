import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Download,
  FileCode2,
  FileDown,
  FileText,
  FileType,
  Filter,
  Grid3x3,
  ListFilter,
  Palette,
  Quote,
  Search,
  StickyNote,
  Tag,
  X,
} from 'lucide-react';
import {
  HIGHLIGHT_COLORS,
  getHighlightColorOption,
  type Code,
  type HighlightColorId,
  type Memo,
  type Quotation,
  type QuotationCode,
  type Source,
} from '../types/qda';
import { flattenCodeTree } from '../utils/codeHierarchy';
import {
  downloadMarkdownAsDoc,
  downloadMarkdownAsOdt,
} from '../utils/documentExport';
import { formatRelativeDateEs } from '../utils/formatters';
import {
  buildStandaloneHtmlReport,
  downloadMarkdownAsPdf,
  downloadTextFile,
  formatQuotationLocationLabel,
  slugifyFilename,
} from '../utils/markdownReport';
import { useToast } from './ToastProvider';

type AnalysisSubTab = 'list' | 'matrix';
type ItemKindFilter = 'all' | 'quotations' | 'memos';
type LogicOperator = 'OR' | 'AND';
type SortOrder = 'newest' | 'oldest' | 'source';

interface AnalysisViewProps {
  projectName: string;
  sources: Source[];
  codes: Code[];
  quotations: Quotation[];
  quotationCodes: QuotationCode[];
  memos: Memo[];
  onNavigateToQuotation: (sourceId: string, quotationId: string) => void;
  onNavigateToSource: (sourceId: string) => void;
}

const MEMO_TARGET_LABELS: Record<Memo['targetType'], string> = {
  project: 'Proyecto',
  source: 'Fuente',
  code: 'Código',
  quotation: 'Cita',
};

function highlightMatch(text: string, query: string): React.ReactNode {
  const trimmed = query.trim();
  if (!trimmed) return text;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  if (parts.length <= 1) return text;
  const lowerQuery = trimmed.toLowerCase();
  return parts.map((part, idx) =>
    part.toLowerCase() === lowerQuery ? (
      <mark
        key={idx}
        className="bg-amber-200/80 dark:bg-amber-500/35 text-slate-900 dark:text-amber-100 rounded-xs px-0.5"
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

function escapeMdCell(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

export function AnalysisView({
  projectName,
  sources,
  codes,
  quotations,
  quotationCodes,
  memos,
  onNavigateToQuotation,
  onNavigateToSource,
}: AnalysisViewProps) {
  const { showToast } = useToast();

  const [subTab, setSubTab] = useState<AnalysisSubTab>('list');
  const [searchQuery, setSearchQuery] = useState('');
  const [itemKind, setItemKind] = useState<ItemKindFilter>('all');
  const [sortOrder, setSortOrder] = useState<SortOrder>('newest');

  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [selectedColors, setSelectedColors] = useState<HighlightColorId[]>([]);
  const [selectedCodeIds, setSelectedCodeIds] = useState<string[]>([]);
  const [codeLogic, setCodeLogic] = useState<LogicOperator>('OR');
  const [colorLogic, setColorLogic] = useState<LogicOperator>('OR');

  const [onlyCooccurring, setOnlyCooccurring] = useState(false);
  const [matrixCodeSearch, setMatrixCodeSearch] = useState('');
  const [codeFilterSearch, setCodeFilterSearch] = useState('');
  const [sourceFilterSearch, setSourceFilterSearch] = useState('');

  const [openDropdown, setOpenDropdown] = useState<
    'sources' | 'colors' | 'codes' | 'export' | null
  >(null);
  const filterAreaRef = useRef<HTMLDivElement | null>(null);
  const exportAreaRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openDropdown) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !filterAreaRef.current?.contains(target) &&
        !exportAreaRef.current?.contains(target)
      ) {
        setOpenDropdown(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenDropdown(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [openDropdown]);

  // Lookup maps
  const sourceById = useMemo(
    () => new Map(sources.map((s) => [s.id, s])),
    [sources]
  );
  const codeById = useMemo(
    () => new Map(codes.map((c) => [c.id, c])),
    [codes]
  );
  const quotationById = useMemo(
    () => new Map(quotations.map((q) => [q.id, q])),
    [quotations]
  );
  const flatCodes = useMemo(() => flattenCodeTree(codes), [codes]);

  const codeIdsByQuotation = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const link of quotationCodes) {
      if (!codeById.has(link.codeId)) continue;
      const arr = map.get(link.quotationId) ?? [];
      if (!arr.includes(link.codeId)) {
        arr.push(link.codeId);
      }
      map.set(link.quotationId, arr);
    }
    return map;
  }, [quotationCodes, codeById]);

  const memosByQuotation = useMemo(() => {
    const map = new Map<string, Memo[]>();
    for (const m of memos) {
      if (m.targetType !== 'quotation') continue;
      const arr = map.get(m.targetId) ?? [];
      arr.push(m);
      map.set(m.targetId, arr);
    }
    return map;
  }, [memos]);

  const quotationCountByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const link of quotationCodes) {
      if (!quotationById.has(link.quotationId) || !codeById.has(link.codeId)) {
        continue;
      }
      map.set(link.codeId, (map.get(link.codeId) ?? 0) + 1);
    }
    return map;
  }, [quotationCodes, quotationById, codeById]);

  const quotationCountBySource = useMemo(() => {
    const map = new Map<string, number>();
    for (const q of quotations) {
      map.set(q.sourceId, (map.get(q.sourceId) ?? 0) + 1);
    }
    return map;
  }, [quotations]);

  const quotationCountByColor = useMemo(() => {
    const map = new Map<HighlightColorId, number>();
    for (const q of quotations) {
      map.set(q.color, (map.get(q.color) ?? 0) + 1);
    }
    return map;
  }, [quotations]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  // Matches helper for codes (supports OR / AND)
  const matchesSelectedCodes = (itemCodeIds: string[]): boolean => {
    if (selectedCodeIds.length === 0) return true;
    if (codeLogic === 'AND') {
      return selectedCodeIds.every((cid) => itemCodeIds.includes(cid));
    }
    return selectedCodeIds.some((cid) => itemCodeIds.includes(cid));
  };

  // Matches helper for colors (supports OR / AND on quotation color set)
  const matchesSelectedColors = (
    color: HighlightColorId | null
  ): boolean => {
    if (selectedColors.length === 0) return true;
    if (!color) return false;
    if (colorLogic === 'AND') {
      // A single quotation has one highlight color, so AND with >1 distinct colors yields no single quotation
      return selectedColors.length === 1 && selectedColors[0] === color;
    }
    return selectedColors.includes(color);
  };

  // Quotations filtered by Source + Color (also used to optionally scope the co-occurrence matrix)
  const contextQuotations = useMemo(() => {
    return quotations.filter((q) => {
      if (
        selectedSourceIds.length > 0 &&
        !selectedSourceIds.includes(q.sourceId)
      ) {
        return false;
      }
      if (!matchesSelectedColors(q.color)) {
        return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotations, selectedSourceIds, selectedColors, colorLogic]);

  // Filtered quotations (Source + Color + Codes + Search)
  const filteredQuotations = useMemo(() => {
    const list = contextQuotations.filter((q) => {
      const qCodeIds = codeIdsByQuotation.get(q.id) ?? [];
      if (!matchesSelectedCodes(qCodeIds)) return false;

      if (normalizedQuery) {
        const srcTitle = sourceById.get(q.sourceId)?.title ?? '';
        const codeNames = qCodeIds
          .map((cid) => codeById.get(cid)?.name ?? '')
          .join(' ');
        const qMemoText = (memosByQuotation.get(q.id) ?? [])
          .map((m) => `${m.title ?? ''} ${m.content}`)
          .join(' ');
        const haystack = `${q.selectedText} ${srcTitle} ${codeNames} ${qMemoText}`.toLowerCase();
        if (!haystack.includes(normalizedQuery)) return false;
      }
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortOrder === 'oldest') return a.createdAt.localeCompare(b.createdAt);
      if (sortOrder === 'source') {
        const sa = sourceById.get(a.sourceId)?.title ?? '';
        const sb = sourceById.get(b.sourceId)?.title ?? '';
        const cmp = sa.localeCompare(sb, 'es');
        return cmp !== 0 ? cmp : b.createdAt.localeCompare(a.createdAt);
      }
      return b.createdAt.localeCompare(a.createdAt);
    });
    return sorted;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    contextQuotations,
    selectedCodeIds,
    codeLogic,
    normalizedQuery,
    sortOrder,
    codeIdsByQuotation,
    sourceById,
    codeById,
    memosByQuotation,
  ]);

  // Filtered memos (all targetTypes: project, source, code, quotation)
  const filteredMemos = useMemo(() => {
    const list = memos.filter((memo) => {
      let relatedSourceId: string | undefined;
      let relatedColor: HighlightColorId | null = null;
      let relatedCodeIds: string[] = [];
      let targetLabel = '';
      let quotationSnippet = '';

      if (memo.targetType === 'project') {
        targetLabel = projectName;
      } else if (memo.targetType === 'source') {
        relatedSourceId = memo.targetId;
        targetLabel = sourceById.get(memo.targetId)?.title ?? 'Fuente eliminada';
      } else if (memo.targetType === 'code') {
        relatedCodeIds = [memo.targetId];
        targetLabel = codeById.get(memo.targetId)?.name ?? 'Código eliminado';
      } else if (memo.targetType === 'quotation') {
        const q = quotationById.get(memo.targetId);
        if (q) {
          relatedSourceId = q.sourceId;
          relatedColor = q.color;
          relatedCodeIds = codeIdsByQuotation.get(q.id) ?? [];
          quotationSnippet = q.selectedText;
          targetLabel = sourceById.get(q.sourceId)?.title ?? 'Fuente';
        } else {
          targetLabel = 'Cita eliminada';
        }
      }

      if (selectedSourceIds.length > 0) {
        if (!relatedSourceId || !selectedSourceIds.includes(relatedSourceId)) {
          return false;
        }
      }
      if (selectedColors.length > 0) {
        if (!matchesSelectedColors(relatedColor)) {
          return false;
        }
      }
      if (selectedCodeIds.length > 0) {
        if (!matchesSelectedCodes(relatedCodeIds)) {
          return false;
        }
      }

      if (normalizedQuery) {
        const codeNames = relatedCodeIds
          .map((cid) => codeById.get(cid)?.name ?? '')
          .join(' ');
        const haystack = `${memo.title ?? ''} ${memo.content} ${targetLabel} ${quotationSnippet} ${codeNames}`.toLowerCase();
        if (!haystack.includes(normalizedQuery)) return false;
      }

      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortOrder === 'oldest') return a.updatedAt.localeCompare(b.updatedAt);
      if (sortOrder === 'source') {
        const getSourceName = (m: Memo) => {
          if (m.targetType === 'source') return sourceById.get(m.targetId)?.title ?? 'zzz';
          if (m.targetType === 'quotation') {
            const q = quotationById.get(m.targetId);
            return q ? sourceById.get(q.sourceId)?.title ?? 'zzz' : 'zzz';
          }
          return m.targetType === 'project' ? '000' : 'yyy';
        };
        const cmp = getSourceName(a).localeCompare(getSourceName(b), 'es');
        return cmp !== 0 ? cmp : b.updatedAt.localeCompare(a.updatedAt);
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    });
    return sorted;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    memos,
    projectName,
    sourceById,
    codeById,
    quotationById,
    codeIdsByQuotation,
    selectedSourceIds,
    selectedColors,
    colorLogic,
    selectedCodeIds,
    codeLogic,
    normalizedQuery,
    sortOrder,
  ]);

  const visibleQuotations = itemKind === 'memos' ? [] : filteredQuotations;
  const visibleMemos = itemKind === 'quotations' ? [] : filteredMemos;

  // Co-occurrence matrix across contextQuotations (respects source & color filters)
  const cooccurrenceData = useMemo(() => {
    const counts = new Map<string, number>();
    const diagonal = new Map<string, number>();
    const hasOffDiag = new Set<string>();
    let maxOffDiag = 0;

    const pairKey = (a: string, b: string) => (a < b ? `${a}::${b}` : `${b}::${a}`);

    for (const q of contextQuotations) {
      const qCodes = (codeIdsByQuotation.get(q.id) ?? []).filter((cid) =>
        codeById.has(cid)
      );
      if (qCodes.length === 0) continue;

      for (const cid of qCodes) {
        diagonal.set(cid, (diagonal.get(cid) ?? 0) + 1);
      }

      if (qCodes.length >= 2) {
        for (let i = 0; i < qCodes.length; i++) {
          for (let j = i + 1; j < qCodes.length; j++) {
            const key = pairKey(qCodes[i], qCodes[j]);
            const next = (counts.get(key) ?? 0) + 1;
            counts.set(key, next);
            hasOffDiag.add(qCodes[i]);
            hasOffDiag.add(qCodes[j]);
            if (next > maxOffDiag) maxOffDiag = next;
          }
        }
      }
    }

    const qSearch = matrixCodeSearch.trim().toLowerCase();
    const matrixCodes = flatCodes
      .map((n) => n.code)
      .filter((c) => {
        if (onlyCooccurring && !hasOffDiag.has(c.id)) return false;
        if (qSearch && !c.name.toLowerCase().includes(qSearch)) return false;
        return true;
      });

    return {
      matrixCodes,
      diagonal,
      maxOffDiag,
      getCellCount: (rowId: string, colId: string) => {
        if (rowId === colId) return diagonal.get(rowId) ?? 0;
        return counts.get(pairKey(rowId, colId)) ?? 0;
      },
      totalPairs: Array.from(counts.values()).filter((v) => v > 0).length,
    };
  }, [
    contextQuotations,
    codeIdsByQuotation,
    codeById,
    flatCodes,
    onlyCooccurring,
    matrixCodeSearch,
  ]);

  const activeFilterCount =
    selectedSourceIds.length +
    selectedColors.length +
    selectedCodeIds.length +
    (searchQuery.trim() ? 1 : 0);

  const toggleSourceFilter = (id: string) => {
    setSelectedSourceIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleColorFilter = (colorId: HighlightColorId) => {
    setSelectedColors((prev) =>
      prev.includes(colorId)
        ? prev.filter((x) => x !== colorId)
        : [...prev, colorId]
    );
  };

  const toggleCodeFilter = (id: string) => {
    setSelectedCodeIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const clearAllFilters = () => {
    setSearchQuery('');
    setSelectedSourceIds([]);
    setSelectedColors([]);
    setSelectedCodeIds([]);
    setCodeLogic('OR');
    setColorLogic('OR');
    setItemKind('all');
  };

  const handleInspectCooccurrence = (rowCodeId: string, colCodeId: string) => {
    if (rowCodeId === colCodeId) {
      setSelectedCodeIds([rowCodeId]);
      setCodeLogic('OR');
    } else {
      setSelectedCodeIds([rowCodeId, colCodeId]);
      setCodeLogic('AND');
    }
    setItemKind('quotations');
    setSubTab('list');
  };

  // Build Markdown report for current filtered citations, memos (and co-occurrence matrix when on matrix tab)
  const buildFilteredExportMarkdown = (): string => {
    const lines: string[] = [
      `# Análisis — ${projectName}`,
      '',
      `Exportado el ${new Date().toLocaleDateString('es-AR', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })}.`,
    ];

    const filterLines: string[] = [];
    if (selectedSourceIds.length > 0) {
      const names = selectedSourceIds
        .map((id) => sourceById.get(id)?.title ?? id)
        .join(', ');
      filterLines.push(`- **Fuentes:** ${names}`);
    }
    if (selectedColors.length > 0) {
      const names = selectedColors
        .map((c) => getHighlightColorOption(c).label)
        .join(', ');
      filterLines.push(
        `- **Colores (${colorLogic === 'AND' ? 'Y' : 'O'}):** ${names}`
      );
    }
    if (selectedCodeIds.length > 0) {
      const names = selectedCodeIds
        .map((id) => codeById.get(id)?.name ?? id)
        .join(', ');
      filterLines.push(
        `- **Códigos (${codeLogic === 'AND' ? 'Y — todos' : 'O — cualquiera'}):** ${names}`
      );
    }
    if (searchQuery.trim()) {
      filterLines.push(`- **Búsqueda:** "${searchQuery.trim()}"`);
    }

    if (filterLines.length > 0) {
      lines.push('', '## Filtros aplicados', '', ...filterLines);
    }

    if (subTab === 'matrix' && cooccurrenceData.matrixCodes.length > 0) {
      const mCodes = cooccurrenceData.matrixCodes;
      const header = `| Código | ${mCodes.map((c) => escapeMdCell(c.name)).join(' | ')} |`;
      const sep = `| :--- | ${mCodes.map(() => ':---:').join(' | ')} |`;
      const rows = mCodes.map((rowCode) => {
        const vals = mCodes.map((colCode) => {
          const val = cooccurrenceData.getCellCount(rowCode.id, colCode.id);
          return rowCode.id === colCode.id ? `**${val}**` : `${val}`;
        });
        return `| ${escapeMdCell(rowCode.name)} | ${vals.join(' | ')} |`;
      });
      lines.push(
        '',
        '## Matriz de co-ocurrencia de códigos',
        '',
        `Basada en ${contextQuotations.length} ${
          contextQuotations.length === 1 ? 'cita' : 'citas'
        }. La diagonal indica el total de citas por código.`,
        '',
        header,
        sep,
        ...rows
      );
    }

    if (visibleQuotations.length > 0) {
      lines.push('', `## Citas (${visibleQuotations.length})`);
      for (const q of visibleQuotations) {
        const srcTitle = sourceById.get(q.sourceId)?.title ?? 'Fuente sin título';
        const loc = formatQuotationLocationLabel(q);
        const colorLabel = getHighlightColorOption(q.color).label;
        const qCodeNames = (codeIdsByQuotation.get(q.id) ?? [])
          .map((cid) => codeById.get(cid)?.name)
          .filter((name): name is string => Boolean(name));

        const quoted = q.selectedText
          .trim()
          .replace(/\r\n/g, '\n')
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n');

        const metaParts = [srcTitle, loc, `Color: ${colorLabel}`].filter(Boolean);
        const codesMeta =
          qCodeNames.length > 0 ? ` · Códigos: *${qCodeNames.join('*, *')}*` : '';

        lines.push('', `${quoted}\n>\n> — **${metaParts.join(' · ')}**${codesMeta}`);

        const attachedMemos = memosByQuotation.get(q.id) ?? [];
        for (const m of attachedMemos) {
          const memoHeading = m.title?.trim() ? `**${m.title.trim()}:** ` : '';
          lines.push('', `- *Nota:* ${memoHeading}${m.content.trim()}`);
        }
      }
    }

    if (visibleMemos.length > 0) {
      lines.push('', `## Memos y notas (${visibleMemos.length})`);
      for (const m of visibleMemos) {
        const typeLabel = MEMO_TARGET_LABELS[m.targetType];
        let targetName = projectName;
        if (m.targetType === 'source') {
          targetName = sourceById.get(m.targetId)?.title ?? 'Fuente';
        } else if (m.targetType === 'code') {
          targetName = codeById.get(m.targetId)?.name ?? 'Código';
        } else if (m.targetType === 'quotation') {
          const q = quotationById.get(m.targetId);
          targetName = q
            ? sourceById.get(q.sourceId)?.title ?? 'Cita'
            : 'Cita';
        }
        const titlePrefix = m.title?.trim() ? `**${m.title.trim()}** — ` : '';
        lines.push(
          '',
          `### ${typeLabel}: ${targetName}`,
          '',
          `${titlePrefix}${m.content.trim()}`
        );
      }
    }

    if (
      visibleQuotations.length === 0 &&
      visibleMemos.length === 0 &&
      !(subTab === 'matrix' && cooccurrenceData.matrixCodes.length > 0)
    ) {
      lines.push('', '*No hay citas ni memos que coincidan con los filtros actuales.*');
    }

    return lines.join('\n');
  };

  const handleExport = async (format: 'pdf' | 'doc' | 'odt' | 'md' | 'html') => {
    setOpenDropdown(null);
    const title =
      subTab === 'matrix'
        ? `Matriz de co-ocurrencia — ${projectName}`
        : `Citas y memos — ${projectName}`;
    const baseName = slugifyFilename(
      subTab === 'matrix'
        ? `matriz-coocurrencia-${projectName}`
        : `analisis-${projectName}`
    );
    const md = buildFilteredExportMarkdown();

    try {
      if (format === 'pdf') {
        const filename = `${baseName}.pdf`;
        downloadMarkdownAsPdf(title, projectName, md, filename);
        showToast(`Descargado ${filename}`, { variant: 'success' });
      } else if (format === 'doc') {
        const filename = `${baseName}.doc`;
        const res = await downloadMarkdownAsDoc(title, projectName, md, filename);
        if (!res.canceled) {
          showToast(`Descargado ${filename}`, { variant: 'success' });
        }
      } else if (format === 'odt') {
        const filename = `${baseName}.odt`;
        const res = await downloadMarkdownAsOdt(title, projectName, md, filename);
        if (!res.canceled) {
          showToast(`Descargado ${filename}`, { variant: 'success' });
        }
      } else if (format === 'md') {
        const filename = `${baseName}.md`;
        downloadTextFile(filename, md, 'text/markdown;charset=utf-8');
        showToast(`Descargado ${filename}`, { variant: 'success' });
      } else if (format === 'html') {
        const filename = `${baseName}.html`;
        const html = buildStandaloneHtmlReport(title, projectName, md);
        downloadTextFile(filename, html, 'text/html;charset=utf-8');
        showToast(`Descargado ${filename}`, { variant: 'success' });
      }
    } catch {
      showToast(`No se pudo exportar en formato .${format}`, {
        variant: 'error',
      });
    }
  };

  const filteredSourceOptions = useMemo(() => {
    const q = sourceFilterSearch.trim().toLowerCase();
    if (!q) return sources;
    return sources.filter((s) => s.title.toLowerCase().includes(q));
  }, [sources, sourceFilterSearch]);

  const filteredCodeOptions = useMemo(() => {
    const q = codeFilterSearch.trim().toLowerCase();
    if (!q) return flatCodes;
    return flatCodes.filter((node) => node.code.name.toLowerCase().includes(q));
  }, [flatCodes, codeFilterSearch]);

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-slate-50 dark:bg-slate-950 overflow-hidden">
      {/* Header Toolbar: Sub-tabs + Export */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="inline-flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200/80 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setSubTab('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === 'list'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <ListFilter className="w-3.5 h-3.5" />
              <span>Citas y Memos</span>
              <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                {visibleQuotations.length + visibleMemos.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('matrix')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === 'matrix'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Grid3x3 className="w-3.5 h-3.5" />
              <span>Matriz de co-ocurrencia</span>
            </button>
          </div>
        </div>

        {/* Export Dropdown */}
        <div ref={exportAreaRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() =>
              setOpenDropdown((prev) => (prev === 'export' ? null : 'export'))
            }
            aria-haspopup="menu"
            aria-expanded={openDropdown === 'export'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar</span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                openDropdown === 'export' ? 'rotate-180' : ''
              }`}
            />
          </button>

          {openDropdown === 'export' && (
            <div
              role="menu"
              aria-label="Exportar resultados filtrados"
              className="absolute right-0 mt-1.5 w-60 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl shadow-slate-900/10 dark:shadow-black/50 py-1.5 z-40"
            >
              <div className="px-3 py-1.5 border-b border-slate-100 dark:border-slate-800">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {subTab === 'matrix'
                    ? 'Exportar matriz y resultados filtrados'
                    : `Exportar ${visibleQuotations.length} ${
                        visibleQuotations.length === 1 ? 'cita' : 'citas'
                      } y ${visibleMemos.length} ${
                        visibleMemos.length === 1 ? 'memo' : 'memos'
                      }`}
                </p>
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleExport('pdf')}
                className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <FileDown className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>PDF (.pdf)</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleExport('doc')}
                className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <FileType className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>Word (.doc)</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleExport('odt')}
                className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span>OpenDocument (.odt)</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleExport('md')}
                className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <FileText className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                <span>Markdown (.md)</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleExport('html')}
                className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <FileCode2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>HTML (.html)</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Filters & Search Bar */}
      <div
        ref={filterAreaRef}
        className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 py-2.5 space-y-2 shrink-0 z-20"
      >
        <div className="flex flex-wrap items-center gap-2">
          {/* Search Input (for list tab) */}
          {subTab === 'list' && (
            <div className="relative flex-1 min-w-[200px] max-w-md">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar en citas, memos, fuentes o códigos..."
                className="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {/* Sources Multi-Select Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() =>
                setOpenDropdown((prev) =>
                  prev === 'sources' ? null : 'sources'
                )
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                selectedSourceIds.length > 0
                  ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Documentos</span>
              {selectedSourceIds.length > 0 && (
                <span className="text-[11px] font-semibold tabular-nums">
                  ({selectedSourceIds.length})
                </span>
              )}
              <ChevronDown className="w-3 h-3 opacity-60" />
            </button>

            {openDropdown === 'sources' && (
              <div className="absolute left-0 mt-1.5 w-72 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl shadow-slate-900/10 dark:shadow-black/50 p-2 z-40">
                <div className="flex items-center justify-between px-1 pb-1.5 mb-1.5 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Filtrar por documento
                  </span>
                  {selectedSourceIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedSourceIds([])}
                      className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Limpiar
                    </button>
                  )}
                </div>
                {sources.length > 6 && (
                  <input
                    type="text"
                    value={sourceFilterSearch}
                    onChange={(e) => setSourceFilterSearch(e.target.value)}
                    placeholder="Buscar documento..."
                    className="w-full mb-1.5 px-2.5 py-1 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 text-slate-800 dark:text-slate-100"
                  />
                )}
                <div className="max-h-60 overflow-y-auto space-y-0.5">
                  {filteredSourceOptions.length === 0 ? (
                    <p className="text-xs text-slate-400 px-2 py-3 text-center">
                      No hay documentos disponibles
                    </p>
                  ) : (
                    filteredSourceOptions.map((src) => {
                      const active = selectedSourceIds.includes(src.id);
                      const count = quotationCountBySource.get(src.id) ?? 0;
                      return (
                        <button
                          key={src.id}
                          type="button"
                          onClick={() => toggleSourceFilter(src.id)}
                          className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-xs transition-colors ${
                            active
                              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-100 font-medium'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                              active
                                ? 'bg-blue-600 border-blue-600 text-white'
                                : 'border-slate-300 dark:border-slate-600'
                            }`}
                          >
                            {active && <Check className="w-2.5 h-2.5" />}
                          </span>
                          <span className="truncate flex-1">{src.title}</span>
                          <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                            {count}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Colors Multi-Select Dropdown (with O / Y toggle) */}
          <div className="relative">
            <button
              type="button"
              onClick={() =>
                setOpenDropdown((prev) => (prev === 'colors' ? null : 'colors'))
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                selectedColors.length > 0
                  ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <Palette className="w-3.5 h-3.5" />
              <span>Color</span>
              {selectedColors.length > 0 && (
                <span className="inline-flex items-center gap-0.5 ml-0.5">
                  {selectedColors.slice(0, 3).map((cid) => (
                    <span
                      key={cid}
                      className="w-2.5 h-2.5 rounded-full border border-slate-400/40"
                      style={{
                        backgroundColor: getHighlightColorOption(cid).swatchHex,
                      }}
                    />
                  ))}
                  {selectedColors.length > 3 && (
                    <span className="text-[10px] tabular-nums">
                      +{selectedColors.length - 3}
                    </span>
                  )}
                </span>
              )}
              <ChevronDown className="w-3 h-3 opacity-60" />
            </button>

            {openDropdown === 'colors' && (
              <div className="absolute left-0 mt-1.5 w-64 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl shadow-slate-900/10 dark:shadow-black/50 p-2 z-40">
                <div className="flex items-center justify-between px-1 pb-1.5 mb-1.5 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Color de resaltado
                  </span>
                  <div className="flex items-center gap-1.5">
                    {selectedColors.length > 1 && (
                      <div className="inline-flex rounded border border-slate-200 dark:border-slate-700 overflow-hidden text-[10px] font-semibold">
                        <button
                          type="button"
                          onClick={() => setColorLogic('OR')}
                          className={`px-1.5 py-0.5 ${
                            colorLogic === 'OR'
                              ? 'bg-blue-600 text-white'
                              : 'bg-white dark:bg-slate-800 text-slate-500'
                          }`}
                          title="Mostrar citas con cualquiera de estos colores (O)"
                        >
                          O
                        </button>
                        <button
                          type="button"
                          onClick={() => setColorLogic('AND')}
                          className={`px-1.5 py-0.5 ${
                            colorLogic === 'AND'
                              ? 'bg-blue-600 text-white'
                              : 'bg-white dark:bg-slate-800 text-slate-500'
                          }`}
                          title="Exigir todos los colores seleccionados (Y)"
                        >
                          Y
                        </button>
                      </div>
                    )}
                    {selectedColors.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedColors([])}
                        className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Limpiar
                      </button>
                    )}
                  </div>
                </div>
                <div className="space-y-0.5">
                  {HIGHLIGHT_COLORS.map((opt) => {
                    const active = selectedColors.includes(opt.id);
                    const count = quotationCountByColor.get(opt.id) ?? 0;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => toggleColorFilter(opt.id)}
                        className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-xs transition-colors ${
                          active
                            ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-100 font-medium'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span
                          className="w-4 h-4 rounded-full border shrink-0 flex items-center justify-center"
                          style={{
                            backgroundColor: opt.swatchHex,
                            borderColor: opt.underlineHex,
                          }}
                        >
                          {active && (
                            <Check
                              className="w-2.5 h-2.5"
                              style={{ color: opt.underlineHex }}
                            />
                          )}
                        </span>
                        <span className="flex-1">{opt.label}</span>
                        <span className="text-[10px] text-slate-400 tabular-nums">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {selectedColors.length > 1 && colorLogic === 'AND' && (
                  <p className="mt-1.5 px-1.5 py-1 rounded bg-amber-50 dark:bg-amber-950/40 text-[10px] text-amber-800 dark:text-amber-300 leading-snug">
                    Cada cita tiene un único color; en modo Y con varios colores no habrá coincidencias.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Codes Multi-Select Dropdown (with O / Y toggle) */}
          {subTab === 'list' && (
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setOpenDropdown((prev) => (prev === 'codes' ? null : 'codes'))
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  selectedCodeIds.length > 0
                    ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                    : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                <Tag className="w-3.5 h-3.5" />
                <span>Códigos</span>
                {selectedCodeIds.length > 0 && (
                  <span className="text-[11px] font-semibold tabular-nums">
                    ({selectedCodeIds.length}
                    {selectedCodeIds.length > 1 ? ` · ${codeLogic === 'AND' ? 'Y' : 'O'}` : ''})
                  </span>
                )}
                <ChevronDown className="w-3 h-3 opacity-60" />
              </button>

              {openDropdown === 'codes' && (
                <div className="absolute left-0 mt-1.5 w-72 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl shadow-slate-900/10 dark:shadow-black/50 p-2 z-40">
                  <div className="flex items-center justify-between px-1 pb-1.5 mb-1.5 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Filtrar por código
                    </span>
                    <div className="flex items-center gap-1.5">
                      <div
                        className="inline-flex rounded border border-slate-200 dark:border-slate-700 overflow-hidden text-[10px] font-semibold"
                        role="group"
                        aria-label="Lógica de combinación de códigos"
                      >
                        <button
                          type="button"
                          onClick={() => setCodeLogic('OR')}
                          className={`px-1.5 py-0.5 ${
                            codeLogic === 'OR'
                              ? 'bg-blue-600 text-white'
                              : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                          }`}
                          title="Coincidir con al menos uno de los códigos (O)"
                        >
                          O
                        </button>
                        <button
                          type="button"
                          onClick={() => setCodeLogic('AND')}
                          className={`px-1.5 py-0.5 ${
                            codeLogic === 'AND'
                              ? 'bg-blue-600 text-white'
                              : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                          }`}
                          title="Coincidir con todos los códigos a la vez (Y)"
                        >
                          Y
                        </button>
                      </div>
                      {selectedCodeIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedCodeIds([])}
                          className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          Limpiar
                        </button>
                      )}
                    </div>
                  </div>
                  {flatCodes.length > 6 && (
                    <input
                      type="text"
                      value={codeFilterSearch}
                      onChange={(e) => setCodeFilterSearch(e.target.value)}
                      placeholder="Buscar código..."
                      className="w-full mb-1.5 px-2.5 py-1 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 text-slate-800 dark:text-slate-100"
                    />
                  )}
                  <div className="max-h-60 overflow-y-auto space-y-0.5">
                    {filteredCodeOptions.length === 0 ? (
                      <p className="text-xs text-slate-400 px-2 py-3 text-center">
                        No hay códigos disponibles
                      </p>
                    ) : (
                      filteredCodeOptions.map((node) => {
                        const active = selectedCodeIds.includes(node.code.id);
                        const count = quotationCountByCode.get(node.code.id) ?? 0;
                        const indentPx = Math.min(3, Math.max(0, node.level - 1)) * 12;
                        return (
                          <button
                            key={node.code.id}
                            type="button"
                            onClick={() => toggleCodeFilter(node.code.id)}
                            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-xs transition-colors ${
                              active
                                ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-100 font-medium'
                                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                            }`}
                          >
                            <span
                              className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                active
                                  ? 'bg-blue-600 border-blue-600 text-white'
                                  : 'border-slate-300 dark:border-slate-600'
                              }`}
                            >
                              {active && <Check className="w-2.5 h-2.5" />}
                            </span>
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{
                                backgroundColor: node.code.color,
                                marginLeft: `${indentPx}px`,
                              }}
                            />
                            <span className="truncate flex-1">
                              {node.code.name}
                            </span>
                            <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                              {count}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* List tab right-side controls: kind + sort */}
          {subTab === 'list' && (
            <div className="flex items-center gap-2 ml-auto flex-wrap">
              <div className="inline-flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200/80 dark:border-slate-700 text-[11px] font-medium">
                {(
                  [
                    { id: 'all', label: 'Todo' },
                    { id: 'quotations', label: `Citas (${filteredQuotations.length})` },
                    { id: 'memos', label: `Memos (${filteredMemos.length})` },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setItemKind(opt.id)}
                    className={`px-2 py-1 rounded-md transition-colors whitespace-nowrap tabular-nums ${
                      itemKind === opt.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as SortOrder)}
                aria-label="Ordenar resultados"
                className="text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              >
                <option value="newest">Más recientes</option>
                <option value="oldest">Más antiguos</option>
                <option value="source">Por documento</option>
              </select>
            </div>
          )}

          {/* Matrix tab controls */}
          {subTab === 'matrix' && (
            <div className="flex items-center gap-2 ml-auto flex-wrap">
              <div className="relative">
                <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={matrixCodeSearch}
                  onChange={(e) => setMatrixCodeSearch(e.target.value)}
                  placeholder="Filtrar códigos..."
                  className="pl-7 pr-2.5 py-1 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500 w-40"
                />
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={onlyCooccurring}
                  onChange={(e) => setOnlyCooccurring(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
                />
                Solo con co-ocurrencias
              </label>
            </div>
          )}
        </div>

        {/* Active filter chips */}
        {activeFilterCount > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-0.5">
              <Filter className="w-3 h-3" />
              Activos:
            </span>

            {selectedSourceIds.map((sid) => (
              <button
                key={`s-${sid}`}
                type="button"
                onClick={() => toggleSourceFilter(sid)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-200/70 dark:hover:bg-slate-700"
              >
                <FileText className="w-2.5 h-2.5 text-slate-400" />
                <span className="max-w-[160px] truncate">
                  {sourceById.get(sid)?.title ?? 'Fuente'}
                </span>
                <X className="w-2.5 h-2.5 opacity-60" />
              </button>
            ))}

            {selectedColors.map((cid) => {
              const opt = getHighlightColorOption(cid);
              return (
                <button
                  key={`c-${cid}`}
                  type="button"
                  onClick={() => toggleColorFilter(cid)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-200/70 dark:hover:bg-slate-700"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full border border-slate-400/40"
                    style={{ backgroundColor: opt.swatchHex }}
                  />
                  <span>{opt.label}</span>
                  <X className="w-2.5 h-2.5 opacity-60" />
                </button>
              );
            })}

            {selectedColors.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setColorLogic((prev) => (prev === 'OR' ? 'AND' : 'OR'))
                }
                className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800"
                title="Cambiar lógica entre colores"
              >
                Colores: {colorLogic === 'AND' ? 'Y' : 'O'}
              </button>
            )}

            {subTab === 'list' &&
              selectedCodeIds.map((codeId) => {
                const code = codeById.get(codeId);
                if (!code) return null;
                return (
                  <button
                    key={`code-${codeId}`}
                    type="button"
                    onClick={() => toggleCodeFilter(codeId)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-200/70 dark:hover:bg-slate-700"
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: code.color }}
                    />
                    <span className="max-w-[160px] truncate">{code.name}</span>
                    <X className="w-2.5 h-2.5 opacity-60" />
                  </button>
                );
              })}

            {subTab === 'list' && selectedCodeIds.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setCodeLogic((prev) => (prev === 'OR' ? 'AND' : 'OR'))
                }
                className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800"
                title="Cambiar entre exigir todos (Y) o al menos uno (O)"
              >
                Códigos: {codeLogic === 'AND' ? 'Y (todos)' : 'O (al menos uno)'}
              </button>
            )}

            <button
              type="button"
              onClick={clearAllFilters}
              className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline ml-1"
            >
              Limpiar filtros
            </button>
          </div>
        )}
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-5">
        {subTab === 'list' ? (
          <div className="max-w-5xl mx-auto space-y-6">
            {visibleQuotations.length === 0 && visibleMemos.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center">
                <Search className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  No se encontraron citas ni memos
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
                  {activeFilterCount > 0
                    ? 'Probá ajustar la búsqueda, cambiar el modo Y / O o quitar alguno de los filtros activos.'
                    : 'Resaltá fragmentos o creá notas en la sección Fuentes para analizarlos acá.'}
                </p>
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="mt-4 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
                  >
                    Limpiar filtros
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Quotations Section */}
                {visibleQuotations.length > 0 && (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                        <Quote className="w-3.5 h-3.5" />
                        <span>Citas ({visibleQuotations.length})</span>
                      </h2>
                    </div>

                    <div className="space-y-2.5">
                      {visibleQuotations.map((q) => {
                        const src = sourceById.get(q.sourceId);
                        const colorOpt = getHighlightColorOption(q.color);
                        const loc = formatQuotationLocationLabel(q);
                        const qCodes = (codeIdsByQuotation.get(q.id) ?? [])
                          .map((cid) => codeById.get(cid))
                          .filter((c): c is Code => Boolean(c));
                        const attachedMemos = memosByQuotation.get(q.id) ?? [];

                        return (
                          <article
                            key={q.id}
                            className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs overflow-hidden flex"
                          >
                            <div
                              className="w-1.5 shrink-0"
                              style={{ backgroundColor: colorOpt.underlineHex }}
                              title={`Color: ${colorOpt.label}`}
                            />
                            <div className="flex-1 min-w-0 p-3.5 sm:p-4 space-y-2.5">
                              {/* Meta row */}
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                <div className="flex flex-wrap items-center gap-2 min-w-0">
                                  <span className="font-semibold text-slate-700 dark:text-slate-200 truncate max-w-[260px]">
                                    {highlightMatch(
                                      src?.title ?? 'Fuente eliminada',
                                      searchQuery
                                    )}
                                  </span>
                                  {loc && (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-mono text-[10px]">
                                      {loc}
                                    </span>
                                  )}
                                  <span className="inline-flex items-center gap-1">
                                    <span
                                      className="w-2.5 h-2.5 rounded-full border border-slate-300 dark:border-slate-600"
                                      style={{
                                        backgroundColor: colorOpt.swatchHex,
                                      }}
                                    />
                                    <span>{colorOpt.label}</span>
                                  </span>
                                  <span className="text-slate-400">
                                    · {formatRelativeDateEs(q.createdAt)}
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  onClick={() =>
                                    onNavigateToQuotation(q.sourceId, q.id)
                                  }
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                                >
                                  <span>Ver en fuente</span>
                                  <ArrowUpRight className="w-3 h-3" />
                                </button>
                              </div>

                              {/* Quotation text */}
                              <blockquote className="font-serif text-[14.5px] leading-relaxed text-slate-800 dark:text-slate-100 whitespace-pre-wrap">
                                {highlightMatch(q.selectedText, searchQuery)}
                              </blockquote>

                              {/* Assigned codes */}
                              {qCodes.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {qCodes.map((code) => (
                                    <button
                                      key={code.id}
                                      type="button"
                                      onClick={() => {
                                        if (!selectedCodeIds.includes(code.id)) {
                                          toggleCodeFilter(code.id);
                                        }
                                      }}
                                      title="Filtrar por este código"
                                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700 hover:border-blue-300 dark:hover:border-blue-700 transition-colors"
                                    >
                                      <span
                                        className="w-2 h-2 rounded-full shrink-0"
                                        style={{ backgroundColor: code.color }}
                                      />
                                      <span>
                                        {highlightMatch(code.name, searchQuery)}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              )}

                              {/* Inline attached memos */}
                              {attachedMemos.length > 0 && (
                                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                                  {attachedMemos.map((memo) => (
                                    <div
                                      key={memo.id}
                                      className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/60 dark:border-amber-800/40 rounded-lg px-2.5 py-2"
                                    >
                                      <StickyNote className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                                      <div className="min-w-0 flex-1 whitespace-pre-wrap leading-relaxed">
                                        {memo.title && (
                                          <strong className="font-semibold text-slate-800 dark:text-slate-100 mr-1">
                                            {highlightMatch(memo.title, searchQuery)}:
                                          </strong>
                                        )}
                                        {highlightMatch(memo.content, searchQuery)}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Memos Section */}
                {visibleMemos.length > 0 && (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                        <StickyNote className="w-3.5 h-3.5" />
                        <span>Memos y notas ({visibleMemos.length})</span>
                      </h2>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {visibleMemos.map((memo) => {
                        const targetLabel = MEMO_TARGET_LABELS[memo.targetType];
                        let contextName = projectName;
                        let navAction: (() => void) | null = null;
                        let linkedSnippet = '';

                        if (memo.targetType === 'source') {
                          const src = sourceById.get(memo.targetId);
                          contextName = src?.title ?? 'Fuente eliminada';
                          if (src) {
                            navAction = () => onNavigateToSource(src.id);
                          }
                        } else if (memo.targetType === 'code') {
                          contextName =
                            codeById.get(memo.targetId)?.name ??
                            'Código eliminado';
                        } else if (memo.targetType === 'quotation') {
                          const q = quotationById.get(memo.targetId);
                          if (q) {
                            contextName =
                              sourceById.get(q.sourceId)?.title ?? 'Fuente';
                            linkedSnippet = q.selectedText;
                            navAction = () =>
                              onNavigateToQuotation(q.sourceId, q.id);
                          } else {
                            contextName = 'Cita eliminada';
                          }
                        }

                        return (
                          <article
                            key={memo.id}
                            className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2 flex flex-col justify-between"
                          >
                            <div className="space-y-2">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/60 font-medium text-[10px] shrink-0">
                                    {targetLabel}
                                  </span>
                                  <span className="text-slate-600 dark:text-slate-300 font-medium truncate">
                                    {highlightMatch(contextName, searchQuery)}
                                  </span>
                                </div>
                                {navAction && (
                                  <button
                                    type="button"
                                    onClick={navAction}
                                    className="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                                  >
                                    <span>Abrir</span>
                                    <ArrowUpRight className="w-3 h-3" />
                                  </button>
                                )}
                              </div>

                              {memo.title && (
                                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                  {highlightMatch(memo.title, searchQuery)}
                                </h3>
                              )}

                              <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200 whitespace-pre-wrap">
                                {highlightMatch(memo.content, searchQuery)}
                              </p>

                              {linkedSnippet && (
                                <p className="text-[11px] italic font-serif text-slate-500 dark:text-slate-400 border-l-2 border-slate-200 dark:border-slate-700 pl-2 line-clamp-2">
                                  «{highlightMatch(linkedSnippet, searchQuery)}»
                                </p>
                              )}
                            </div>

                            <p className="text-[10px] text-slate-400 pt-1">
                              Actualizado {formatRelativeDateEs(memo.updatedAt)}
                            </p>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        ) : (
          /* Co-occurrence Matrix Tab */
          <div className="max-w-6xl mx-auto space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Matriz de co-ocurrencia de códigos
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Cada celda indica cuántas citas comparten simultáneamente ambos códigos
                  {selectedSourceIds.length > 0 || selectedColors.length > 0
                    ? ' (según los filtros de documento y color activos).'
                    : '.'}{' '}
                  Hacé clic en un número para ver las citas correspondientes.
                </p>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                {contextQuotations.length}{' '}
                {contextQuotations.length === 1 ? 'cita analizada' : 'citas analizadas'}{' '}
                · {cooccurrenceData.totalPairs}{' '}
                {cooccurrenceData.totalPairs === 1 ? 'par con co-ocurrencia' : 'pares con co-ocurrencia'}
              </div>
            </div>

            {cooccurrenceData.matrixCodes.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center">
                <Grid3x3 className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  {codes.length === 0
                    ? 'Todavía no hay códigos creados'
                    : 'No hay códigos que coincidan con esta vista'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {onlyCooccurring
                    ? 'Probá desactivar "Solo con co-ocurrencias" o asigná dos o más códigos a una misma cita en Fuentes.'
                    : 'Asigná códigos a tus citas en Fuentes para ver cómo co-ocurren.'}
                </p>
              </div>
            ) : (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-auto shadow-2xs max-h-[calc(100vh-280px)]">
                <table className="border-collapse text-xs w-max min-w-full">
                  <thead>
                    <tr>
                      <th className="sticky top-0 left-0 z-30 bg-slate-50 dark:bg-slate-900 border-b border-r border-slate-200 dark:border-slate-800 px-3 py-2.5 text-left font-semibold text-slate-600 dark:text-slate-300 min-w-[160px] max-w-[220px]">
                        Código
                      </th>
                      {cooccurrenceData.matrixCodes.map((colCode) => (
                        <th
                          key={colCode.id}
                          className="sticky top-0 z-20 bg-slate-50 dark:bg-slate-900 border-b border-r border-slate-200 dark:border-slate-800 px-2.5 py-2.5 text-center font-medium text-slate-700 dark:text-slate-200 min-w-[92px] max-w-[130px] align-bottom"
                          title={colCode.name}
                        >
                          <div className="flex flex-col items-center gap-1">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: colCode.color }}
                            />
                            <span className="truncate max-w-[110px] leading-tight">
                              {colCode.name}
                            </span>
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {cooccurrenceData.matrixCodes.map((rowCode) => (
                      <tr key={rowCode.id}>
                        <th className="sticky left-0 z-10 bg-white dark:bg-slate-900 border-b border-r border-slate-200 dark:border-slate-800 px-3 py-2 text-left font-medium text-slate-800 dark:text-slate-100 max-w-[220px]">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: rowCode.color }}
                            />
                            <span className="truncate" title={rowCode.name}>
                              {rowCode.name}
                            </span>
                          </div>
                        </th>
                        {cooccurrenceData.matrixCodes.map((colCode) => {
                          const isDiag = rowCode.id === colCode.id;
                          const val = cooccurrenceData.getCellCount(
                            rowCode.id,
                            colCode.id
                          );
                          const ratio =
                            !isDiag && cooccurrenceData.maxOffDiag > 0
                              ? val / cooccurrenceData.maxOffDiag
                              : 0;

                          const cellBgClass = isDiag
                            ? 'bg-slate-100/90 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-semibold'
                            : val === 0
                            ? 'bg-white dark:bg-slate-950 text-slate-300 dark:text-slate-700'
                            : ratio >= 0.75
                            ? 'bg-blue-600 text-white font-semibold'
                            : ratio >= 0.45
                            ? 'bg-blue-400/85 dark:bg-blue-500/75 text-white font-semibold'
                            : ratio >= 0.2
                            ? 'bg-blue-200/80 dark:bg-blue-900/60 text-blue-950 dark:text-blue-100 font-semibold'
                            : 'bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200 font-medium';

                          return (
                            <td
                              key={colCode.id}
                              className="border-b border-r border-slate-200 dark:border-slate-800 p-0 text-center"
                            >
                              {val > 0 ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleInspectCooccurrence(
                                      rowCode.id,
                                      colCode.id
                                    )
                                  }
                                  title={
                                    isDiag
                                      ? `${rowCode.name}: ${val} ${
                                          val === 1 ? 'cita' : 'citas'
                                        }`
                                      : `${rowCode.name} + ${colCode.name}: ${val} ${
                                          val === 1 ? 'cita en común' : 'citas en común'
                                        }`
                                  }
                                  className={`w-full h-10 flex items-center justify-center tabular-nums transition-opacity hover:opacity-85 ${cellBgClass}`}
                                >
                                  {val}
                                </button>
                              ) : (
                                <div
                                  className={`w-full h-10 flex items-center justify-center tabular-nums ${cellBgClass}`}
                                >
                                  —
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
