import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  FileText,
  Filter,
  GripVertical,
  MessageSquarePlus,
  Pencil,
  Plus,
  Search,
  StickyNote,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  createCode,
  createOrUpdateMemo,
  deleteCode,
  deleteMemo,
  deleteQuotation,
  toggleQuotationCode,
  updateCode,
  updateQuotationColor,
} from '../db/database';
import {
  CODE_SWATCH_COLORS,
  HIGHLIGHT_COLORS,
  getHighlightColorOption,
  isImageLocation,
  isMediaLocation,
  isPdfLocation,
  isTextLocation,
  type Code,
  type Memo,
  type MemoTargetType,
  type Quotation,
  type QuotationCode,
  type Source,
} from '../types/qda';
import {
  MAX_CODE_NESTING_LEVEL,
  buildCodeMaps,
  canAssignCodeParent,
  canCreateChildCode,
  flattenCodeTree,
  formatIndentedCodeLabel,
  getAncestorIds,
} from '../utils/codeHierarchy';
import { formatRelativeDateEs, formatTimestamp } from '../utils/formatters';
import { ConfirmDialog } from './ConfirmDialog';
import { useToast } from './ToastProvider';

export type AnalysisTab = 'codes' | 'quotations' | 'memos';
type ScopeFilter = 'all' | 'source' | 'project';

function ScopeFilterButtons({
  value,
  onChange,
  hasActiveSource,
}: {
  value: ScopeFilter;
  onChange: (next: ScopeFilter) => void;
  hasActiveSource: boolean;
}) {
  return (
    <div className="flex items-center gap-1 text-[11px] shrink-0">
      <button
        type="button"
        onClick={() => onChange('all')}
        className={`px-2 py-1 rounded transition-colors ${
          value === 'all'
            ? 'bg-slate-900 dark:bg-blue-600 text-white'
            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
      >
        Todos
      </button>
      <button
        type="button"
        disabled={!hasActiveSource}
        onClick={() => onChange('source')}
        title={
          hasActiveSource
            ? 'Filtrar por el documento actual'
            : 'Abrí un documento para usar este filtro'
        }
        className={`px-2 py-1 rounded transition-colors ${
          !hasActiveSource
            ? 'text-slate-400 dark:text-slate-600 opacity-50 cursor-not-allowed'
            : value === 'source'
              ? 'bg-slate-900 dark:bg-blue-600 text-white'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
      >
        Documento
      </button>
      <button
        type="button"
        onClick={() => onChange('project')}
        className={`px-2 py-1 rounded transition-colors ${
          value === 'project'
            ? 'bg-slate-900 dark:bg-blue-600 text-white'
            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
      >
        Proyecto
      </button>
    </div>
  );
}

interface AnalysisPanelProps {
  projectId: string;
  projectName: string;
  activeSource: Source | null;
  sources: Source[];
  docQuotations: Quotation[];
  allProjectQuotations: Quotation[];
  codes: Code[];
  quotationCodes: QuotationCode[];
  memos: Memo[];
  selectedQuotationId: string | null;
  activeTab: AnalysisTab;
  onChangeTab: (tab: AnalysisTab) => void;
  onSelectAndScrollQuotation: (quotationId: string) => void;
  onNavigateToQuotation: (sourceId: string, quotationId: string) => void;
  onNavigateToSource: (sourceId: string) => void;
  onClearSelectedQuotation: () => void;
}

export function AnalysisPanel({
  projectId,
  projectName,
  activeSource,
  sources,
  docQuotations,
  allProjectQuotations,
  codes,
  quotationCodes,
  memos,
  selectedQuotationId,
  activeTab,
  onChangeTab,
  onSelectAndScrollQuotation,
  onNavigateToQuotation,
  onNavigateToSource,
  onClearSelectedQuotation,
}: AnalysisPanelProps) {
  const { showToast } = useToast();

  // Codes state
  const [codeSearch, setCodeSearch] = useState('');
  const [codeFilter, setCodeFilter] = useState<ScopeFilter>('all');
  const [newCodeColor, setNewCodeColor] = useState<string>(CODE_SWATCH_COLORS[0]);
  const [newCodeDesc, setNewCodeDesc] = useState('');
  const [newCodeParentId, setNewCodeParentId] = useState<string>('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newCodeFocusTrigger, setNewCodeFocusTrigger] = useState(0);
  const newCodeNameInputRef = useRef<HTMLInputElement>(null);
  const [editingCode, setEditingCode] = useState<Code | null>(null);
  const [editCodeName, setEditCodeName] = useState('');
  const [editCodeColor, setEditCodeColor] = useState('');
  const [editCodeDesc, setEditCodeDesc] = useState('');
  const [editCodeParentId, setEditCodeParentId] = useState<string>('');
  const [movingCodeId, setMovingCodeId] = useState<string | null>(null);
  const [collapsedCodeIds, setCollapsedCodeIds] = useState<Set<string>>(
    () => new Set()
  );
  const [draggedCodeId, setDraggedCodeId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [codeToDelete, setCodeToDelete] = useState<Code | null>(null);

  // Quotations filter state
  const [quoteSearch, setQuoteSearch] = useState('');
  const [quoteFilter, setQuoteFilter] = useState<ScopeFilter>('all');
  const [filterCodeId, setFilterCodeId] = useState<string | null>(null);
  const [quotationToDelete, setQuotationToDelete] = useState<Quotation | null>(
    null
  );
  const quotationCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const handledNewQuotationFilterRef = useRef<Set<string>>(new Set());

  // Quotation inline memo state
  const [quoteMemoDraft, setQuoteMemoDraft] = useState('');
  const [memoSavedHint, setMemoSavedHint] = useState(false);
  const memoSavedTimerRef = useRef<number | null>(null);

  // General Memos tab state
  const memoFormRef = React.useRef<HTMLFormElement>(null);
  const [memoSearch, setMemoSearch] = useState('');
  const [memoTargetType, setMemoTargetType] =
    useState<MemoTargetType>('source');
  const [memoTitle, setMemoTitle] = useState('');
  const [memoContent, setMemoContent] = useState('');
  const [editingMemo, setEditingMemo] = useState<Memo | null>(null);
  const [memoFilter, setMemoFilter] = useState<ScopeFilter>('all');
  const [memoToDelete, setMemoToDelete] = useState<Memo | null>(null);

  // Lookup maps
  const codeById = useMemo(() => {
    const map = new Map<string, Code>();
    codes.forEach((c) => map.set(c.id, c));
    return map;
  }, [codes]);

  const sourceById = useMemo(() => {
    const map = new Map<string, Source>();
    sources.forEach((s) => map.set(s.id, s));
    return map;
  }, [sources]);

  const quotationById = useMemo(() => {
    const map = new Map<string, Quotation>();
    allProjectQuotations.forEach((q) => map.set(q.id, q));
    return map;
  }, [allProjectQuotations]);

  const codeIdsByQuotation = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const link of quotationCodes) {
      const list = map.get(link.quotationId) ?? [];
      list.push(link.codeId);
      map.set(link.quotationId, list);
    }
    return map;
  }, [quotationCodes]);

  const quotationCountByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const link of quotationCodes) {
      map.set(link.codeId, (map.get(link.codeId) ?? 0) + 1);
    }
    return map;
  }, [quotationCodes]);

  const selectedQuotation = useMemo(
    () => docQuotations.find((q) => q.id === selectedQuotationId) ?? null,
    [docQuotations, selectedQuotationId]
  );

  // Clear draft and saved hint when switching the selected quotation
  useEffect(() => {
    setQuoteMemoDraft('');
    setMemoSavedHint(false);
    if (memoSavedTimerRef.current !== null) {
      window.clearTimeout(memoSavedTimerRef.current);
      memoSavedTimerRef.current = null;
    }
  }, [selectedQuotation?.id]);

  useEffect(() => {
    return () => {
      if (memoSavedTimerRef.current !== null) {
        window.clearTimeout(memoSavedTimerRef.current);
      }
    };
  }, []);

  // Focus the new code name input whenever the create form is opened explicitly
  useEffect(() => {
    if (newCodeFocusTrigger === 0 || activeTab !== 'codes' || !showCreateForm) {
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      const input = newCodeNameInputRef.current;
      if (input) {
        input.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        input.focus();
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [newCodeFocusTrigger, activeTab, showCreateForm]);

  // Default memo target to 'project' if no activeSource, and fall back from 'source' filters
  useEffect(() => {
    if (!activeSource) {
      if (memoTargetType === 'source') setMemoTargetType('project');
      if (codeFilter === 'source') setCodeFilter('all');
      if (quoteFilter === 'source') setQuoteFilter('all');
      if (memoFilter === 'source') setMemoFilter('all');
    }
  }, [activeSource, memoTargetType, codeFilter, quoteFilter, memoFilter]);

  const docQuotationIdSet = useMemo(
    () => new Set(docQuotations.map((q) => q.id)),
    [docQuotations]
  );

  const docQuotationCountByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const link of quotationCodes) {
      if (docQuotationIdSet.has(link.quotationId)) {
        map.set(link.codeId, (map.get(link.codeId) ?? 0) + 1);
      }
    }
    return map;
  }, [quotationCodes, docQuotationIdSet]);

  const scopedCodesBase = useMemo(() => {
    if (codeFilter === 'source') {
      if (!activeSource) return [];
      return codes.filter(
        (c) => (docQuotationCountByCode.get(c.id) ?? 0) > 0
      );
    }
    return codes;
  }, [codes, codeFilter, activeSource, docQuotationCountByCode]);

  // Filtered Codes
  const filteredCodes = useMemo(() => {
    const q = codeSearch.trim().toLowerCase();
    if (!q) return scopedCodesBase;
    return scopedCodesBase.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
    );
  }, [scopedCodesBase, codeSearch]);

  const allCodesFlat = useMemo(() => flattenCodeTree(codes), [codes]);

  const validNewParentOptions = useMemo(
    () => allCodesFlat.filter((n) => n.level < MAX_CODE_NESTING_LEVEL),
    [allCodesFlat]
  );

  const visibleCodeNodes = useMemo(() => {
    const isFiltered =
      codeSearch.trim().length > 0 || codeFilter === 'source';

    if (!isFiltered) {
      return flattenCodeTree(codes, { collapsedIds: collapsedCodeIds });
    }

    const { codeById: hierarchyCodeMap } = buildCodeMaps(codes);
    const visibleIds = new Set<string>();
    for (const c of filteredCodes) {
      visibleIds.add(c.id);
      for (const ancId of getAncestorIds(c.id, hierarchyCodeMap)) {
        visibleIds.add(ancId);
      }
    }

    return flattenCodeTree(codes, { visibleIds });
  }, [codes, filteredCodes, codeSearch, codeFilter, collapsedCodeIds]);

  const directMatchCodeIds = useMemo(
    () => new Set(filteredCodes.map((c) => c.id)),
    [filteredCodes]
  );

  const exactCodeExists = useMemo(() => {
    const q = codeSearch.trim().toLowerCase();
    if (!q) return false;
    return codes.some((c) => c.name.toLowerCase() === q);
  }, [codes, codeSearch]);

  const formatQuotationLocation = (q: Quotation): string => {
    if (isMediaLocation(q.location)) {
      return `[${formatTimestamp(q.location.startTime)} - ${formatTimestamp(q.location.endTime)}]`;
    }
    if (isPdfLocation(q.location)) {
      return `Pág. ${q.location.page}`;
    }
    if (isImageLocation(q.location)) {
      return `Zona (${Math.round(q.location.x * 100)}%, ${Math.round(q.location.y * 100)}%)`;
    }
    if (isTextLocation(q.location)) {
      return `car. ${q.location.startOffset}–${q.location.endOffset}`;
    }
    return '';
  };

  const scopedQuotationsBase = useMemo(() => {
    if (quoteFilter === 'source') {
      return activeSource ? docQuotations : [];
    }
    return allProjectQuotations;
  }, [quoteFilter, activeSource, docQuotations, allProjectQuotations]);

  // Filtered Quotations according to scope, code filter & search
  const filteredQuotations = useMemo(() => {
    const qText = quoteSearch.trim().toLowerCase();
    return [...scopedQuotationsBase]
      .sort((a, b) => {
        if (a.sourceId !== b.sourceId) {
          const titleA = sourceById.get(a.sourceId)?.title ?? '';
          const titleB = sourceById.get(b.sourceId)?.title ?? '';
          return titleA.localeCompare(titleB);
        }
        if (isMediaLocation(a.location) && isMediaLocation(b.location)) {
          return a.location.startTime - b.location.startTime;
        }
        if (isPdfLocation(a.location) && isPdfLocation(b.location)) {
          if (a.location.page !== b.location.page) {
            return a.location.page - b.location.page;
          }
          const ay = a.location.rects[0]?.y ?? 0;
          const by = b.location.rects[0]?.y ?? 0;
          return ay - by;
        }
        if (isImageLocation(a.location) && isImageLocation(b.location)) {
          return a.location.y - b.location.y || a.location.x - b.location.x;
        }
        if (isTextLocation(a.location) && isTextLocation(b.location)) {
          return a.location.startOffset - b.location.startOffset;
        }
        return a.createdAt.localeCompare(b.createdAt);
      })
      .filter((q) => {
        if (filterCodeId) {
          const linked = codeIdsByQuotation.get(q.id) ?? [];
          if (!linked.includes(filterCodeId)) return false;
        }
        if (qText) {
          const inText = q.selectedText.toLowerCase().includes(qText);
          const inSource = (sourceById.get(q.sourceId)?.title ?? '')
            .toLowerCase()
            .includes(qText);
          if (!inText && !inSource) return false;
        }
        return true;
      });
  }, [scopedQuotationsBase, quoteSearch, filterCodeId, codeIdsByQuotation, sourceById]);

  // If a quotation was just created in the active document while an older search/code filter
  // excludes it, clear those stale filters so the new citation always appears in "Citas guardadas".
  useEffect(() => {
    if (!selectedQuotation) return;
    if (handledNewQuotationFilterRef.current.has(selectedQuotation.id)) return;
    const hasActiveFilter = Boolean(filterCodeId || quoteSearch.trim());
    if (!hasActiveFilter) {
      handledNewQuotationFilterRef.current.add(selectedQuotation.id);
      return;
    }

    const createdMs = Date.parse(selectedQuotation.createdAt);
    const isRecentlyCreated =
      Number.isFinite(createdMs) && Date.now() - createdMs < 10_000;
    if (!isRecentlyCreated) return;

    const isVisibleInList = filteredQuotations.some(
      (q) => q.id === selectedQuotation.id
    );
    if (isVisibleInList) {
      handledNewQuotationFilterRef.current.add(selectedQuotation.id);
      return;
    }

    const timer = window.setTimeout(() => {
      handledNewQuotationFilterRef.current.add(selectedQuotation.id);
      setFilterCodeId(null);
      setQuoteSearch('');
    }, 80);

    return () => window.clearTimeout(timer);
  }, [selectedQuotation, filteredQuotations, filterCodeId, quoteSearch]);

  // Scroll the selected quotation card into view when browsing the Citas tab
  useEffect(() => {
    if (activeTab !== 'quotations' || !selectedQuotationId) return;
    const el = quotationCardRefs.current[selectedQuotationId];
    if (el) {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activeTab, selectedQuotationId, filteredQuotations.length]);

  const scopedMemosBase = useMemo(() => {
    return memos.filter((m) => {
      if (memoFilter === 'project') return m.targetType === 'project';
      if (memoFilter === 'source') {
        if (!activeSource) return false;
        const isDirectSourceMemo =
          m.targetType === 'source' && m.targetId === activeSource.id;
        const isDocQuotationMemo =
          m.targetType === 'quotation' &&
          quotationById.get(m.targetId)?.sourceId === activeSource.id;
        return isDirectSourceMemo || isDocQuotationMemo;
      }
      return true;
    });
  }, [memos, memoFilter, activeSource, quotationById]);

  // Filtered Memos
  const filteredMemos = useMemo(() => {
    const q = memoSearch.trim().toLowerCase();
    if (!q) return scopedMemosBase;
    return scopedMemosBase.filter((m) => {
      const inTitle = (m.title ?? '').toLowerCase().includes(q);
      const inContent = m.content.toLowerCase().includes(q);
      const inTarget =
        m.targetType === 'quotation'
          ? (quotationById.get(m.targetId)?.selectedText ?? '')
              .toLowerCase()
              .includes(q)
          : m.targetType === 'source'
            ? (sourceById.get(m.targetId)?.title ?? '')
                .toLowerCase()
                .includes(q)
            : projectName.toLowerCase().includes(q);
      return inTitle || inContent || inTarget;
    });
  }, [scopedMemosBase, memoSearch, quotationById, sourceById, projectName]);

  const handleQuickCreateCode = async (nameOverride?: string) => {
    const finalName = (nameOverride ?? codeSearch).trim();
    if (!finalName) {
      showToast('Escribí un nombre para el código', { variant: 'error' });
      return;
    }
    if (codes.some((c) => c.name.toLowerCase() === finalName.toLowerCase())) {
      showToast('Ya existe un código con ese nombre', { variant: 'info' });
      return;
    }

    if (newCodeParentId) {
      const check = canCreateChildCode(newCodeParentId, codes);
      if (!check.allowed) {
        showToast(check.reason || 'No se puede anidar bajo este código', {
          variant: 'error',
        });
        return;
      }
    }

    try {
      const created = await createCode({
        projectId,
        name: finalName,
        color: newCodeColor,
        description: newCodeDesc,
        parentId: newCodeParentId || undefined,
      });

      if (newCodeParentId) {
        setCollapsedCodeIds((prev) => {
          if (!prev.has(newCodeParentId)) return prev;
          const next = new Set(prev);
          next.delete(newCodeParentId);
          return next;
        });
      }

      // If a quotation is currently selected, assign the newly created code automatically
      if (selectedQuotation) {
        await toggleQuotationCode(projectId, selectedQuotation.id, created.id);
        showToast(`Código «${created.name}» creado y asignado a la cita`, {
          variant: 'success',
        });
      } else {
        showToast(`Código «${created.name}» creado`, { variant: 'success' });
      }

      setCodeSearch('');
      setNewCodeDesc('');
      setNewCodeParentId('');
      setShowCreateForm(false);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo crear el código',
        { variant: 'error' }
      );
    }
  };

  const handleSaveEditCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCode || !editCodeName.trim()) return;

    const targetParent = editCodeParentId || null;
    const check = canAssignCodeParent(editingCode.id, targetParent, codes);
    if (!check.allowed) {
      showToast(check.reason || 'Jerarquía inválida', { variant: 'error' });
      return;
    }

    try {
      await updateCode(editingCode.id, {
        name: editCodeName,
        color: editCodeColor,
        description: editCodeDesc,
        parentId: targetParent,
      });
      if (targetParent) {
        setCollapsedCodeIds((prev) => {
          if (!prev.has(targetParent)) return prev;
          const next = new Set(prev);
          next.delete(targetParent);
          return next;
        });
      }
      setEditingCode(null);
      showToast('Código actualizado', { variant: 'success' });
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo actualizar el código',
        { variant: 'error' }
      );
    }
  };

  const handleReassignCodeParent = async (
    codeId: string,
    targetParentId: string | null
  ) => {
    const code = codeById.get(codeId);
    if (!code) return;
    if ((code.parentId ?? null) === targetParentId) {
      setMovingCodeId(null);
      return;
    }

    const check = canAssignCodeParent(codeId, targetParentId, codes);
    if (!check.allowed) {
      showToast(check.reason || 'No se pudo reasignar el código', {
        variant: 'error',
      });
      return;
    }

    try {
      await updateCode(codeId, { parentId: targetParentId });
      if (targetParentId) {
        setCollapsedCodeIds((prev) => {
          if (!prev.has(targetParentId)) return prev;
          const next = new Set(prev);
          next.delete(targetParentId);
          return next;
        });
        const parentName = codeById.get(targetParentId)?.name ?? 'padre';
        showToast(`«${code.name}» movido dentro de «${parentName}»`, {
          variant: 'success',
        });
      } else {
        showToast(`«${code.name}» movido a nivel raíz`, {
          variant: 'success',
        });
      }
      setMovingCodeId(null);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo mover el código',
        { variant: 'error' }
      );
    }
  };

  const toggleCodeCollapsed = (codeId: string) => {
    setCollapsedCodeIds((prev) => {
      const next = new Set(prev);
      if (next.has(codeId)) {
        next.delete(codeId);
      } else {
        next.add(codeId);
      }
      return next;
    });
  };

  const handleToggleCodeOnQuotation = async (
    quotationId: string,
    codeId: string
  ) => {
    try {
      await toggleQuotationCode(projectId, quotationId, codeId);
    } catch {
      showToast('No se pudo actualizar la codificación', { variant: 'error' });
    }
  };

  const handleSaveQuotationMemo = async () => {
    if (!selectedQuotation) return;
    const trimmed = quoteMemoDraft.trim();
    if (!trimmed) return;
    try {
      await createOrUpdateMemo({
        projectId,
        targetType: 'quotation',
        targetId: selectedQuotation.id,
        content: trimmed,
      });
      setQuoteMemoDraft('');
      setMemoSavedHint(true);
      if (memoSavedTimerRef.current !== null) {
        window.clearTimeout(memoSavedTimerRef.current);
      }
      memoSavedTimerRef.current = window.setTimeout(() => {
        setMemoSavedHint(false);
        memoSavedTimerRef.current = null;
      }, 2600);
    } catch {
      showToast('No se pudo guardar el memo de la cita', { variant: 'error' });
    }
  };

  const handleSaveMemo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memoContent.trim()) {
      showToast('Escribí el contenido del memo', { variant: 'error' });
      return;
    }

    let targetType: MemoTargetType = memoTargetType;
    let targetId = projectId;

    if (editingMemo) {
      targetType = editingMemo.targetType;
      targetId = editingMemo.targetId;
    } else if (memoTargetType === 'source') {
      if (!activeSource) {
        showToast('Seleccioná un documento o elegí Memo del proyecto', {
          variant: 'error',
        });
        return;
      }
      targetId = activeSource.id;
    } else if (memoTargetType === 'quotation') {
      if (!selectedQuotation) {
        showToast('Seleccioná una cita primero', { variant: 'error' });
        return;
      }
      targetId = selectedQuotation.id;
    }

    try {
      await createOrUpdateMemo({
        id: editingMemo?.id,
        projectId,
        targetType,
        targetId,
        title: memoTitle,
        content: memoContent,
      });
      setMemoTitle('');
      setMemoContent('');
      setEditingMemo(null);
      showToast('Memo guardado en IndexedDB', { variant: 'success' });
    } catch {
      showToast('No se pudo guardar el memo', { variant: 'error' });
    }
  };

  const describeMemoTarget = (memo: Memo): string => {
    if (memo.targetType === 'project') {
      return `Proyecto: ${projectName}`;
    }
    if (memo.targetType === 'source') {
      const src = sourceById.get(memo.targetId);
      return `Fuente: ${src?.title ?? 'Documento eliminado'}`;
    }
    if (memo.targetType === 'quotation') {
      const qt = quotationById.get(memo.targetId);
      if (!qt) return 'Cita';
      const snippet =
        qt.selectedText.length > 42
          ? `${qt.selectedText.slice(0, 42)}…`
          : qt.selectedText;
      return `Cita: «${snippet}»`;
    }
    const cd = codeById.get(memo.targetId);
    return `Código: ${cd?.name ?? 'Código'}`;
  };

  return (
    <aside className="flex flex-col h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 w-full min-w-0 overflow-hidden transition-colors">
      {/* Focused Quotation Inspector */}
      {selectedQuotation && (
        <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 p-4 space-y-3 shrink-0 max-h-[48%] overflow-y-auto qda-scroll">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-3 h-3 rounded-[3px] shrink-0 border border-black/10 dark:border-white/20"
                style={{
                  backgroundColor: getHighlightColorOption(
                    selectedQuotation.color
                  ).swatchHex,
                }}
              />
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Cita seleccionada
              </span>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {formatQuotationLocation(selectedQuotation)}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setQuotationToDelete(selectedQuotation)}
                title="Eliminar cita"
                aria-label="Eliminar cita"
                className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded hover:bg-white dark:hover:bg-slate-800 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onClearSelectedQuotation}
                title="Cerrar inspector"
                aria-label="Cerrar inspector de cita"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded hover:bg-white dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <p className="text-xs text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 line-clamp-3 leading-relaxed italic break-words">
            «{selectedQuotation.selectedText}»
          </p>

          {/* Highlight Color Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Color de resaltado
            </span>
            <div className="flex items-center gap-1.5">
              {HIGHLIGHT_COLORS.map((color) => {
                const isCurrent = selectedQuotation.color === color.id;
                return (
                  <button
                    key={color.id}
                    type="button"
                    onClick={() =>
                      updateQuotationColor(selectedQuotation.id, color.id)
                    }
                    title={color.label}
                    aria-label={`Cambiar color a ${color.label}`}
                    style={{ backgroundColor: color.swatchHex }}
                    className={`w-5 h-5 rounded-full border transition-transform ${
                      isCurrent
                        ? 'border-slate-900 dark:border-white scale-110'
                        : 'border-slate-300 dark:border-slate-600 hover:scale-105'
                    }`}
                  />
                );
              })}
            </div>
          </div>

          {/* Code Assignment */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Códigos asignados
              </span>
              <button
                type="button"
                onClick={() => {
                  onChangeTab('codes');
                  setShowCreateForm(true);
                  setNewCodeFocusTrigger((n) => n + 1);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md shadow-xs transition-colors shrink-0"
              >
                <Plus className="w-3 h-3" />
                Nuevo código
              </button>
            </div>

            {codes.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Creá códigos en la pestaña «Códigos» para etiquetar esta cita.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {allCodesFlat.map(({ code, pathLabel }) => {
                  const assigned = (
                    codeIdsByQuotation.get(selectedQuotation.id) ?? []
                  ).includes(code.id);
                  return (
                    <button
                      key={code.id}
                      type="button"
                      title={pathLabel}
                      onClick={() =>
                        handleToggleCodeOnQuotation(
                          selectedQuotation.id,
                          code.id
                        )
                      }
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors max-w-full ${
                        assigned
                          ? 'bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-[3px] shrink-0"
                        style={{ backgroundColor: code.color }}
                      />
                      <span className="truncate max-w-[140px]">
                        {code.name}
                      </span>
                      {assigned && <Check className="w-3 h-3 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Inline Quotation Memo */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label
                htmlFor="quote-inline-memo"
                className="text-[11px] font-medium text-slate-500 dark:text-slate-400"
              >
                Nota / Memo de la cita
              </label>
              {memoSavedHint && (
                <span
                  role="status"
                  aria-live="polite"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400"
                >
                  <Check className="w-3 h-3" />
                  Guardado
                </span>
              )}
            </div>
            <div className="flex gap-1.5">
              <input
                id="quote-inline-memo"
                type="text"
                value={quoteMemoDraft}
                onChange={(e) => {
                  setQuoteMemoDraft(e.target.value);
                  if (memoSavedHint) setMemoSavedHint(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSaveQuotationMemo();
                  }
                }}
                placeholder="Anotar interpretación sobre esta cita..."
                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
              <button
                type="button"
                disabled={!quoteMemoDraft.trim()}
                onClick={handleSaveQuotationMemo}
                className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-45 disabled:pointer-events-none rounded-md shrink-0 transition-opacity"
              >
                Guardar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Segmented Tabs Header */}
      <div className="px-4 pt-3 pb-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => onChangeTab('codes')}
            className={`px-1.5 sm:px-2 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center justify-center gap-1 whitespace-nowrap min-w-0 ${
              activeTab === 'codes'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Tag className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Códigos</span>
            <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
              {scopedCodesBase.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onChangeTab('quotations')}
            className={`px-1.5 sm:px-2 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center justify-center gap-1 whitespace-nowrap min-w-0 ${
              activeTab === 'quotations'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Citas</span>
            <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
              {scopedQuotationsBase.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onChangeTab('memos')}
            className={`px-1.5 sm:px-2 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center justify-center gap-1 whitespace-nowrap min-w-0 ${
              activeTab === 'memos'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <StickyNote className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Memos</span>
            <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
              {scopedMemosBase.length}
            </span>
          </button>
        </div>
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden qda-scroll p-4">
        {/* TAB 1: CODES */}
        {activeTab === 'codes' && (
          <div className="space-y-4 min-w-0">
            <div className="space-y-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={codeSearch}
                    onChange={(e) => setCodeSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (
                        e.key === 'Enter' &&
                        codeSearch.trim() &&
                        !exactCodeExists
                      ) {
                        e.preventDefault();
                        handleQuickCreateCode();
                      }
                    }}
                    placeholder="Buscar o escribir nuevo código..."
                    className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (showCreateForm) {
                      setShowCreateForm(false);
                      setNewCodeParentId('');
                    } else {
                      setShowCreateForm(true);
                      setNewCodeFocusTrigger((n) => n + 1);
                    }
                  }}
                  title="Crear código con detalles"
                  aria-label="Crear código nuevo"
                  className="p-2 text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors shrink-0"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>

              {/* Instant Create Banner when search term doesn't exist */}
              {(showCreateForm ||
                (codeSearch.trim().length > 0 && !exactCodeExists)) && (
                <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg p-3 space-y-2.5 min-w-0 overflow-hidden">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate min-w-0">
                      {codeSearch.trim()
                        ? `Crear código «${codeSearch.trim()}»`
                        : newCodeParentId
                          ? `Nuevo subcódigo de «${codeById.get(newCodeParentId)?.name ?? ''}»`
                          : 'Nuevo código'}
                    </span>
                    {(showCreateForm || newCodeParentId) && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowCreateForm(false);
                          setNewCodeParentId('');
                        }}
                        className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {showCreateForm && (
                    <input
                      ref={newCodeNameInputRef}
                      type="text"
                      value={codeSearch}
                      onChange={(e) => setCodeSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && codeSearch.trim()) {
                          e.preventDefault();
                          handleQuickCreateCode();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setShowCreateForm(false);
                          setNewCodeParentId('');
                        }
                      }}
                      placeholder="Nombre del código..."
                      className="w-full min-w-0 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  )}

                  <input
                    type="text"
                    value={newCodeDesc}
                    onChange={(e) => setNewCodeDesc(e.target.value)}
                    placeholder="Definición breve (opcional)..."
                    className="w-full min-w-0 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />

                  {validNewParentOptions.length > 0 && (
                    <div className="min-w-0">
                      <label
                        htmlFor="new-code-parent"
                        className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                      >
                        Código padre (máx. {MAX_CODE_NESTING_LEVEL} niveles)
                      </label>
                      <select
                        id="new-code-parent"
                        value={newCodeParentId}
                        onChange={(e) => setNewCodeParentId(e.target.value)}
                        className="w-full min-w-0 max-w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      >
                        <option value="">Ninguno (Nivel 1 · Raíz)</option>
                        {validNewParentOptions.map((opt) => (
                          <option key={opt.code.id} value={opt.code.id}>
                            {formatIndentedCodeLabel(opt)} (N{opt.level})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {CODE_SWATCH_COLORS.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => setNewCodeColor(hex)}
                          aria-label={`Color ${hex}`}
                          style={{ backgroundColor: hex }}
                          className={`w-4 h-4 rounded-[4px] transition-transform ${
                            newCodeColor === hex
                              ? 'ring-2 ring-offset-1 dark:ring-offset-slate-800 ring-slate-900 dark:ring-white scale-110'
                              : 'opacity-80 hover:opacity-100'
                          }`}
                        />
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleQuickCreateCode()}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md whitespace-nowrap ml-auto shrink-0"
                    >
                      {selectedQuotation ? 'Crear y asignar' : 'Crear código'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Codes Scope Filter */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Códigos guardados
              </span>
              <ScopeFilterButtons
                value={codeFilter}
                onChange={setCodeFilter}
                hasActiveSource={Boolean(activeSource)}
              />
            </div>

            {/* Root Drop Target while dragging a nested code */}
            {draggedCodeId && codeById.get(draggedCodeId)?.parentId && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverTarget('__root__');
                }}
                onDragLeave={() => {
                  if (dragOverTarget === '__root__') setDragOverTarget(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = draggedCodeId;
                  setDraggedCodeId(null);
                  setDragOverTarget(null);
                  if (id) void handleReassignCodeParent(id, null);
                }}
                className={`border-2 border-dashed rounded-lg px-3 py-2 text-center text-[11px] font-medium transition-colors ${
                  dragOverTarget === '__root__'
                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                    : 'border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                }`}
              >
                Soltar aquí para mover a nivel raíz (Nivel 1)
              </div>
            )}

            {codes.length === 0 ? (
              <div className="text-center py-8 px-3">
                <Tag className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto" />
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-2.5">
                  Todavía no hay códigos en este proyecto
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Escribí un nombre arriba para crear tu primer código
                  analítico.
                </p>
              </div>
            ) : filteredCodes.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                {codeSearch.trim()
                  ? `No se encontraron códigos con «${codeSearch.trim()}».`
                  : codeFilter === 'source'
                    ? 'Ningún código fue aplicado todavía en este documento.'
                    : 'No hay códigos guardados en esta vista.'}
              </p>
            ) : (
              <div className="space-y-2">
                {visibleCodeNodes.map((node) => {
                  const { code, level, depthIndex, hasChildren, descendantCount } =
                    node;
                  const totalUses = quotationCountByCode.get(code.id) ?? 0;
                  const docUses = docQuotationCountByCode.get(code.id) ?? 0;
                  const isDirectMatch = directMatchCodeIds.has(code.id);
                  const isCollapsed = collapsedCodeIds.has(code.id);
                  const canAddChild = level < MAX_CODE_NESTING_LEVEL;
                  const isAssignedToSelected = selectedQuotation
                    ? (
                        codeIdsByQuotation.get(selectedQuotation.id) ?? []
                      ).includes(code.id)
                    : false;

                  const validReassignParents = allCodesFlat.filter(
                    (candidate) =>
                      canAssignCodeParent(code.id, candidate.code.id, codes)
                        .allowed
                  );

                  const indentStyle =
                    depthIndex > 0
                      ? { marginLeft: `${depthIndex * 12}px` }
                      : undefined;

                  if (editingCode?.id === code.id) {
                    return (
                      <form
                        key={code.id}
                        style={indentStyle}
                        onSubmit={handleSaveEditCode}
                        className="border border-blue-200 dark:border-blue-800 bg-blue-50/30 dark:bg-blue-950/30 rounded-lg p-3 space-y-2 min-w-0 overflow-hidden"
                      >
                        <input
                          type="text"
                          required
                          value={editCodeName}
                          onChange={(e) => setEditCodeName(e.target.value)}
                          className="w-full min-w-0 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
                        />
                        <input
                          type="text"
                          value={editCodeDesc}
                          onChange={(e) => setEditCodeDesc(e.target.value)}
                          placeholder="Descripción..."
                          className="w-full min-w-0 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md"
                        />
                        <div className="min-w-0">
                          <label
                            htmlFor={`edit-parent-${code.id}`}
                            className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                          >
                            Código padre
                          </label>
                          <select
                            id={`edit-parent-${code.id}`}
                            value={editCodeParentId}
                            onChange={(e) =>
                              setEditCodeParentId(e.target.value)
                            }
                            className="w-full min-w-0 max-w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-md focus:outline-none"
                          >
                            <option value="">Ninguno (Nivel 1 · Raíz)</option>
                            {validReassignParents.map((opt) => (
                              <option key={opt.code.id} value={opt.code.id}>
                                {formatIndentedCodeLabel(opt)} (N{opt.level})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <div className="flex flex-wrap items-center gap-1">
                            {CODE_SWATCH_COLORS.map((hex) => (
                              <button
                                key={hex}
                                type="button"
                                onClick={() => setEditCodeColor(hex)}
                                style={{ backgroundColor: hex }}
                                className={`w-4 h-4 rounded-[3px] ${
                                  editCodeColor === hex
                                    ? 'ring-2 ring-offset-1 dark:ring-offset-slate-900 ring-slate-900 dark:ring-white'
                                    : ''
                                }`}
                              />
                            ))}
                          </div>
                          <div className="flex items-center gap-1.5 ml-auto shrink-0">
                            <button
                              type="button"
                              onClick={() => setEditingCode(null)}
                              className="px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 rounded whitespace-nowrap"
                            >
                              Cancelar
                            </button>
                            <button
                              type="submit"
                              className="px-2.5 py-1 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded whitespace-nowrap"
                            >
                              Guardar
                            </button>
                          </div>
                        </div>
                      </form>
                    );
                  }

                  const isBeingDragged = draggedCodeId === code.id;
                  const dropValidation =
                    draggedCodeId && draggedCodeId !== code.id
                      ? canAssignCodeParent(draggedCodeId, code.id, codes)
                      : null;
                  const isDropHighlighted =
                    dragOverTarget === code.id && dropValidation?.allowed;
                  const isDropInvalid =
                    dragOverTarget === code.id &&
                    dropValidation &&
                    !dropValidation.allowed;

                  return (
                    <div
                      key={code.id}
                      style={indentStyle}
                      draggable
                      onDragStart={(e) => {
                        setDraggedCodeId(code.id);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', code.id);
                      }}
                      onDragEnd={() => {
                        setDraggedCodeId(null);
                        setDragOverTarget(null);
                      }}
                      onDragOver={(e) => {
                        if (!draggedCodeId || draggedCodeId === code.id) return;
                        e.preventDefault();
                        const check = canAssignCodeParent(
                          draggedCodeId,
                          code.id,
                          codes
                        );
                        e.dataTransfer.dropEffect = check.allowed
                          ? 'move'
                          : 'none';
                        if (dragOverTarget !== code.id) {
                          setDragOverTarget(code.id);
                        }
                      }}
                      onDragLeave={() => {
                        if (dragOverTarget === code.id) {
                          setDragOverTarget(null);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const sourceId = draggedCodeId;
                        setDraggedCodeId(null);
                        setDragOverTarget(null);
                        if (!sourceId || sourceId === code.id) return;
                        void handleReassignCodeParent(sourceId, code.id);
                      }}
                      className={`group rounded-lg p-3 border transition-colors min-w-0 overflow-hidden ${
                        isDropHighlighted
                          ? 'border-blue-500 ring-2 ring-blue-500/20 bg-blue-50/50 dark:bg-blue-950/40'
                          : isDropInvalid
                            ? 'border-red-400 dark:border-red-700 bg-red-50/40 dark:bg-red-950/30'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-950/50'
                      } ${isBeingDragged ? 'opacity-50' : ''} ${
                        !isDirectMatch ? 'opacity-65' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1.5 min-w-0">
                        <div className="flex items-start gap-1.5 flex-1 min-w-0">
                          <span
                            title="Arrastrá para mover dentro de otro código"
                            className="mt-0.5 text-slate-300 dark:text-slate-600 group-hover:text-slate-400 dark:group-hover:text-slate-500 cursor-grab active:cursor-grabbing shrink-0"
                          >
                            <GripVertical className="w-3.5 h-3.5" />
                          </span>

                          {hasChildren ? (
                            <button
                              type="button"
                              onClick={() => toggleCodeCollapsed(code.id)}
                              aria-label={
                                isCollapsed
                                  ? 'Expandir subcódigos'
                                  : 'Contraer subcódigos'
                              }
                              className="mt-0.5 p-0.5 -ml-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded shrink-0"
                            >
                              {isCollapsed ? (
                                <ChevronRight className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                          ) : depthIndex > 0 ? (
                            <CornerDownRight className="w-3 h-3 mt-1 text-slate-300 dark:text-slate-600 shrink-0" />
                          ) : null}

                          <span
                            className="w-3 h-3 rounded-[3px] mt-0.5 shrink-0"
                            style={{ backgroundColor: code.color }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug break-words">
                                {code.name}
                              </p>
                              {level > 1 && (
                                <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                                  N{level}
                                </span>
                              )}
                              {isCollapsed && descendantCount > 0 && (
                                <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                                  +{descendantCount}
                                </span>
                              )}
                            </div>
                            {code.description && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed break-words">
                                {code.description}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            disabled={!canAddChild}
                            onClick={() => {
                              setNewCodeParentId(code.id);
                              setNewCodeColor(code.color);
                              setShowCreateForm(true);
                              setNewCodeFocusTrigger((n) => n + 1);
                            }}
                            title={
                              canAddChild
                                ? `Crear subcódigo dentro de «${code.name}»`
                                : `Máximo ${MAX_CODE_NESTING_LEVEL} niveles alcanzado`
                            }
                            aria-label="Crear subcódigo"
                            className="p-1 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-30 disabled:pointer-events-none rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setMovingCodeId((curr) =>
                                curr === code.id ? null : code.id
                              )
                            }
                            title="Reasignar código padre"
                            aria-label="Mover código de nivel"
                            className={`p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 ${
                              movingCodeId === code.id
                                ? 'text-blue-600 dark:text-blue-400'
                                : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                            }`}
                          >
                            <ArrowRightLeft className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMovingCodeId(null);
                              setEditingCode(code);
                              setEditCodeName(code.name);
                              setEditCodeColor(code.color);
                              setEditCodeDesc(code.description);
                              setEditCodeParentId(code.parentId ?? '');
                            }}
                            title="Editar código"
                            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setCodeToDelete(code)}
                            title="Eliminar código"
                            className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded hover:bg-red-50 dark:hover:bg-red-950/50"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      {movingCodeId === code.id && (
                        <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center gap-1.5 min-w-0 overflow-hidden">
                          <select
                            value={code.parentId ?? ''}
                            onChange={(e) => {
                              const nextParent = e.target.value || null;
                              void handleReassignCodeParent(code.id, nextParent);
                            }}
                            aria-label={`Mover «${code.name}» a otro código padre`}
                            className="flex-1 min-w-0 max-w-full px-2 py-1 text-[11px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200 focus:outline-none"
                          >
                            <option value="">Nivel 1 · Raíz (sin padre)</option>
                            {validReassignParents.map((opt) => (
                              <option key={opt.code.id} value={opt.code.id}>
                                {formatIndentedCodeLabel(opt)} (N{opt.level})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => setMovingCodeId(null)}
                            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
                            aria-label="Cerrar selector"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      )}

                      <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {codeFilter === 'source'
                            ? `${docUses} en doc · ${totalUses} total`
                            : `${totalUses} ${totalUses === 1 ? 'cita' : 'citas'}`}
                        </span>

                        <div className="flex items-center gap-2 ml-auto shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setFilterCodeId(code.id);
                              setQuoteFilter(codeFilter);
                              onChangeTab('quotations');
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                          >
                            <Filter className="w-3 h-3" />
                            Filtrar
                          </button>

                          {selectedQuotation && (
                            <button
                              type="button"
                              onClick={() =>
                                handleToggleCodeOnQuotation(
                                  selectedQuotation.id,
                                  code.id
                                )
                              }
                              className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                                isAssignedToSelected
                                  ? 'bg-slate-900 dark:bg-blue-600 text-white'
                                  : 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60'
                              }`}
                            >
                              {isAssignedToSelected ? 'Asignado' : '+ Asignar'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: QUOTATIONS */}
        {activeTab === 'quotations' && (
          <div className="space-y-4">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={quoteSearch}
                onChange={(e) => setQuoteSearch(e.target.value)}
                placeholder={
                  quoteFilter === 'source'
                    ? 'Buscar en citas del documento...'
                    : 'Buscar en citas del proyecto...'
                }
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            {/* Quotations Scope Filter */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Citas guardadas
              </span>
              <ScopeFilterButtons
                value={quoteFilter}
                onChange={setQuoteFilter}
                hasActiveSource={Boolean(activeSource)}
              />
            </div>

            {filterCodeId && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 rounded-md text-xs text-blue-900 dark:text-blue-200">
                <span className="truncate">
                  Código:{' '}
                  <strong>
                    {codeById.get(filterCodeId)?.name ?? 'Filtro'}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => setFilterCodeId(null)}
                  className="text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:underline shrink-0"
                >
                  Limpiar
                </button>
              </div>
            )}

            {scopedQuotationsBase.length === 0 ? (
              <div className="text-center py-8 px-3">
                <FileText className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto" />
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-2.5">
                  {quoteFilter === 'source'
                    ? 'Sin citas en este documento'
                    : 'Todavía no hay citas en este proyecto'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Seleccioná cualquier fragmento en el lector central para crear
                  una cita.
                </p>
              </div>
            ) : filteredQuotations.length === 0 ? (
              <div className="text-center py-6 space-y-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Ninguna cita coincide con los filtros actuales.
                </p>
                {(filterCodeId || quoteSearch.trim()) && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterCodeId(null);
                      setQuoteSearch('');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded-md transition-colors"
                  >
                    Limpiar filtros
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredQuotations.map((q) => {
                  const colorOpt = getHighlightColorOption(q.color);
                  const assignedIds = codeIdsByQuotation.get(q.id) ?? [];
                  const isSelected = q.id === selectedQuotationId;
                  const hasMemo = memos.some(
                    (m) => m.targetType === 'quotation' && m.targetId === q.id
                  );
                  const quoteSource = sourceById.get(q.sourceId);

                  const handleQuotationCardClick = () => {
                    if (activeSource && q.sourceId === activeSource.id) {
                      onSelectAndScrollQuotation(q.id);
                    } else {
                      onNavigateToQuotation(q.sourceId, q.id);
                    }
                  };

                  return (
                    <div
                      key={q.id}
                      ref={(el) => {
                        quotationCardRefs.current[q.id] = el;
                      }}
                      onClick={handleQuotationCardClick}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleQuotationCardClick();
                        }
                      }}
                      className={`group rounded-lg p-3 border transition-colors text-left overflow-hidden min-w-0 ${
                        isSelected
                          ? 'border-blue-400 dark:border-blue-500 bg-blue-50/40 dark:bg-blue-950/40'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5 min-w-0">
                        <div className="flex items-center gap-1.5 flex-1 min-w-0 overflow-hidden text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          <span
                            className="w-2.5 h-2.5 rounded-[3px] border border-black/10 dark:border-white/20 shrink-0"
                            style={{ backgroundColor: colorOpt.swatchHex }}
                          />
                          <span className="font-mono shrink-0">
                            {formatQuotationLocation(q)}
                          </span>
                          {quoteFilter !== 'source' && quoteSource && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                className="truncate text-slate-600 dark:text-slate-300"
                                title={quoteSource.title}
                              >
                                {quoteSource.title}
                              </span>
                            </>
                          )}
                          {hasMemo && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-slate-600 dark:text-slate-300 shrink-0">
                                Con memo
                              </span>
                            </>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setQuotationToDelete(q);
                          }}
                          aria-label="Eliminar cita"
                          className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>

                      <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed line-clamp-3 break-words">
                        «{q.selectedText}»
                      </p>

                      <div
                        className="mt-2.5 flex flex-wrap items-center gap-1.5 min-w-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {assignedIds.map((cid) => {
                          const code = codeById.get(cid);
                          if (!code) return null;
                          return (
                            <button
                              key={cid}
                              type="button"
                              onClick={() =>
                                handleToggleCodeOnQuotation(q.id, cid)
                              }
                              title="Clic para quitar código"
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded transition-colors max-w-full"
                            >
                              <span
                                className="w-2 h-2 rounded-[2px] shrink-0"
                                style={{ backgroundColor: code.color }}
                              />
                              <span className="truncate">{code.name}</span>
                              <X className="w-2.5 h-2.5 text-slate-500 dark:text-slate-400 shrink-0" />
                            </button>
                          );
                        })}

                        {codes.length > 0 && (
                          <select
                            value=""
                            onChange={(e) => {
                              if (e.target.value) {
                                handleToggleCodeOnQuotation(
                                  q.id,
                                  e.target.value
                                );
                              }
                            }}
                            aria-label="Asignar código a la cita"
                            className="max-w-full min-w-0 text-[11px] text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-1.5 py-0.5 hover:bg-slate-100 dark:hover:bg-slate-700 focus:outline-none"
                          >
                            <option value="">+ Código</option>
                            {allCodesFlat
                              .filter((n) => !assignedIds.includes(n.code.id))
                              .map((n) => (
                                <option key={n.code.id} value={n.code.id}>
                                  {formatIndentedCodeLabel(n)}
                                </option>
                              ))}
                          </select>
                        )}
                      </div>
                        </div>
                      );
                    })}
                  </div>
                )}
          </div>
        )}

        {/* TAB 3: MEMOS / NOTES */}
        {activeTab === 'memos' && (
          <div className="space-y-4">
            {/* Search in Memos */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={memoSearch}
                onChange={(e) => setMemoSearch(e.target.value)}
                placeholder="Buscar en memos..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            {/* Memo Scope Filter */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Memos guardados
              </span>
              <ScopeFilterButtons
                value={memoFilter}
                onChange={setMemoFilter}
                hasActiveSource={Boolean(activeSource)}
              />
            </div>

            {filteredMemos.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                {memoSearch.trim()
                  ? `Ningún memo coincide con «${memoSearch.trim()}».`
                  : 'No hay memos guardados en esta vista.'}
              </p>
            ) : (
              <div className="space-y-2.5">
                {filteredMemos.map((memo) => {
                  const linkedQuotation =
                    memo.targetType === 'quotation'
                      ? quotationById.get(memo.targetId)
                      : undefined;
                  const linkedSource =
                    memo.targetType === 'source'
                      ? sourceById.get(memo.targetId)
                      : linkedQuotation
                        ? sourceById.get(linkedQuotation.sourceId)
                        : undefined;
                  const canNavigate = Boolean(linkedQuotation || linkedSource);
                  const isActiveMemo = Boolean(
                    linkedQuotation && linkedQuotation.id === selectedQuotationId
                  );

                  const handleMemoClick = () => {
                    if (linkedQuotation) {
                      onNavigateToQuotation(
                        linkedQuotation.sourceId,
                        linkedQuotation.id
                      );
                    } else if (linkedSource) {
                      onNavigateToSource(linkedSource.id);
                    }
                  };

                  return (
                    <div
                      key={memo.id}
                      onClick={canNavigate ? handleMemoClick : undefined}
                      role={canNavigate ? 'button' : undefined}
                      tabIndex={canNavigate ? 0 : undefined}
                      onKeyDown={
                        canNavigate
                          ? (e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleMemoClick();
                              }
                            }
                          : undefined
                      }
                      title={
                        linkedQuotation
                          ? 'Clic para ir a la cita en el documento'
                          : linkedSource
                            ? 'Clic para abrir el documento'
                            : undefined
                      }
                      className={`group border rounded-lg p-3 space-y-1.5 transition-colors overflow-hidden min-w-0 ${
                        isActiveMemo
                          ? 'border-blue-400 dark:border-blue-500 bg-blue-50/40 dark:bg-blue-950/40'
                          : canNavigate
                            ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50 hover:border-blue-300 dark:hover:border-blue-700 cursor-pointer'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <div className="flex-1 min-w-0">
                          {memo.title && (
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {memo.title}
                            </p>
                          )}
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {describeMemoTarget(memo)}
                            {linkedQuotation && linkedSource && (
                              <>
                                <span aria-hidden="true"> · </span>
                                <span>{linkedSource.title}</span>
                              </>
                            )}
                            <span aria-hidden="true"> · </span>
                            {formatRelativeDateEs(memo.updatedAt)}
                          </p>
                        </div>

                        <div
                          className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMemo(memo);
                              setMemoTitle(memo.title ?? '');
                              setMemoContent(memo.content);
                              memoFormRef.current?.scrollIntoView({
                                behavior: 'smooth',
                                block: 'nearest',
                              });
                            }}
                            title="Editar memo"
                            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setMemoToDelete(memo)}
                            title="Eliminar memo"
                            className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded hover:bg-red-50 dark:hover:bg-red-950/50"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words leading-relaxed">
                        {memo.content}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Write / Edit Memo Form (below saved memos) */}
            <form
              ref={memoFormRef}
              onSubmit={handleSaveMemo}
              className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <MessageSquarePlus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  {editingMemo ? 'Editando memo' : 'Escribir memo'}
                </span>
                {editingMemo && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMemo(null);
                      setMemoTitle('');
                      setMemoContent('');
                    }}
                    className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    Cancelar edición
                  </button>
                )}
              </div>

              {!editingMemo && (
                <select
                  value={memoTargetType}
                  onChange={(e) =>
                    setMemoTargetType(e.target.value as MemoTargetType)
                  }
                  aria-label="Asociar memo a"
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  {activeSource && (
                    <option value="source">
                      Documento actual: {activeSource.title}
                    </option>
                  )}
                  <option value="project">Proyecto: {projectName}</option>
                  {selectedQuotation && (
                    <option value="quotation">Cita seleccionada</option>
                  )}
                </select>
              )}

              <input
                type="text"
                value={memoTitle}
                onChange={(e) => setMemoTitle(e.target.value)}
                placeholder="Título breve (opcional)..."
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />

              <textarea
                rows={4}
                value={memoContent}
                onChange={(e) => setMemoContent(e.target.value)}
                placeholder="Registrá reflexiones analíticas, hipótesis o preguntas emergentes..."
                className="w-full px-2.5 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 leading-relaxed resize-y"
              />

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors"
                >
                  {editingMemo ? 'Actualizar memo' : 'Guardar memo'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* Delete Confirmations */}
      <ConfirmDialog
        open={codeToDelete !== null}
        title="Eliminar código"
        description={`Se eliminará el código «${codeToDelete?.name ?? ''}» y se desvinculará de todas las citas. Las citas resaltadas se conservarán y cualquier subcódigo pasará al nivel superior.`}
        confirmLabel="Eliminar código"
        danger
        onConfirm={async () => {
          if (!codeToDelete) return;
          if (filterCodeId === codeToDelete.id) setFilterCodeId(null);
          await deleteCode(codeToDelete.id);
          showToast('Código eliminado', { variant: 'info' });
          setCodeToDelete(null);
        }}
        onCancel={() => setCodeToDelete(null)}
      />

      <ConfirmDialog
        open={quotationToDelete !== null}
        title="Eliminar cita"
        description="Se quitará el resaltado del documento y se desvincularán sus códigos y memos asociados."
        confirmLabel="Eliminar cita"
        danger
        onConfirm={async () => {
          if (!quotationToDelete) return;
          if (selectedQuotationId === quotationToDelete.id) {
            onClearSelectedQuotation();
          }
          await deleteQuotation(quotationToDelete.id);
          showToast('Cita eliminada', { variant: 'info' });
          setQuotationToDelete(null);
        }}
        onCancel={() => setQuotationToDelete(null)}
      />

      <ConfirmDialog
        open={memoToDelete !== null}
        title="Eliminar memo"
        description="Esta nota analítica se eliminará permanentemente de la base local."
        confirmLabel="Eliminar memo"
        danger
        onConfirm={async () => {
          if (!memoToDelete) return;
          await deleteMemo(memoToDelete.id);
          showToast('Memo eliminado', { variant: 'info' });
          setMemoToDelete(null);
        }}
        onCancel={() => setMemoToDelete(null)}
      />
    </aside>
  );
}
