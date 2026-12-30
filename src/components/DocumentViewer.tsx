import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Code2,
  ExternalLink,
  FileText,
  Globe,
  Highlighter,
  Minus,
  Pencil,
  Plus,
  Search,
  Type,
  X,
} from 'lucide-react';
import {
  createCode,
  createOrUpdateMemo,
  createQuotation,
  toggleQuotationCode,
  updateSource,
} from '../db/database';
import {
  getHighlightColorOption,
  type Code,
  type HighlightColorId,
  type Quotation,
  type Source,
} from '../types/qda';
import { countWords } from '../utils/formatters';
import {
  buildDocumentLines,
  extractSelectionFromReader,
} from '../utils/textOffsets';
import {
  HighlightToolbar,
  type SelectionAnchorRect,
  type ToolbarMemoDraft,
} from './HighlightToolbar';
import { DocumentSearchBar } from './DocumentSearchBar';
import {
  findDocumentMatches,
  sliceSegmentWithMatches,
} from '../utils/documentSearch';
import { useToast } from './ToastProvider';
import { WebArticleContent } from './WebArticleContent';

interface DocumentViewerProps {
  projectId: string;
  source: Source | null;
  quotations: Quotation[];
  codes: Code[];
  selectedQuotationId: string | null;
  scrollTrigger: number;
  onSelectQuotation: (quotationId: string | null) => void;
  onUploadRequest?: () => void;
}

interface PendingSelection {
  startOffset: number;
  endOffset: number;
  text: string;
  anchorRect: SelectionAnchorRect;
}

export function DocumentViewer({
  projectId,
  source,
  quotations,
  codes,
  selectedQuotationId,
  scrollTrigger,
  onSelectQuotation,
}: DocumentViewerProps) {
  const { showToast } = useToast();
  const readerContainerRef = useRef<HTMLDivElement>(null);
  const readerTextRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);

  const [fontMode, setFontMode] = useState<'sans' | 'serif'>('serif');
  const [fontSize, setFontSize] = useState<number>(16);
  const [webViewMode, setWebViewMode] = useState<'article' | 'text'>('article');
  const [coverImgError, setCoverImgError] = useState(false);
  const [pendingSelection, setPendingSelection] =
    useState<PendingSelection | null>(null);
  const [quickCodeId, setQuickCodeId] = useState<string>('');

  // Inline source text editing state
  const [isEditingText, setIsEditingText] = useState(false);
  const [editDraft, setEditDraft] = useState('');

  // In-document search state
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [searchFocusTrigger, setSearchFocusTrigger] = useState(0);

  // Clear pending selection and reset search state when switching documents
  useEffect(() => {
    setPendingSelection(null);
    setIsEditingText(false);
    setCoverImgError(false);
    setSearchQuery('');
    setActiveMatchIndex(0);
  }, [source?.id]);

  // Scroll to selected quotation when triggered from right panel
  useEffect(() => {
    if (!selectedQuotationId || isEditingText || !readerTextRef.current) return;
    const target = readerTextRef.current.querySelector(
      `[data-quotation-ids~="${selectedQuotationId}"]`
    );
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [selectedQuotationId, scrollTrigger, source?.id, isEditingText]);

  // Hide floating selection menu on outside click or escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingSelection(null);
        window.getSelection()?.removeAllRanges();
      }
    };
    const handleMouseDown = (e: MouseEvent) => {
      if (
        toolbarRef.current &&
        toolbarRef.current.contains(e.target as Node)
      ) {
        return;
      }
      setPendingSelection(null);
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleMouseDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, []);

  const documentLines = useMemo(() => {
    if (!source) return [];
    return buildDocumentLines(source.content, quotations);
  }, [source, quotations]);

  const searchMatches = useMemo(() => {
    if (!source || !isSearchOpen || isEditingText || !searchQuery) return [];
    return findDocumentMatches(source.content, searchQuery, {
      caseSensitive: searchCaseSensitive,
    });
  }, [source, isSearchOpen, isEditingText, searchQuery, searchCaseSensitive]);

  const clampedMatchIndex =
    searchMatches.length === 0
      ? 0
      : Math.min(activeMatchIndex, searchMatches.length - 1);

  // Keep activeMatchIndex valid whenever the query or matches change
  useEffect(() => {
    setActiveMatchIndex(0);
  }, [searchQuery, searchCaseSensitive, source?.id]);

  // Open search bar with Ctrl+F / Cmd+F
  useEffect(() => {
    if (!source || isEditingText) return;
    const handleFindShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        const sel = window.getSelection();
        const selected = sel && !sel.isCollapsed ? sel.toString().trim() : '';
        if (selected && selected.length <= 120 && !selected.includes('\n')) {
          setSearchQuery(selected);
        }
        setIsSearchOpen(true);
        setSearchFocusTrigger((n) => n + 1);
      }
    };
    window.addEventListener('keydown', handleFindShortcut);
    return () => window.removeEventListener('keydown', handleFindShortcut);
  }, [source, isEditingText]);

  // Scroll smoothly to active search match
  useEffect(() => {
    if (
      !isSearchOpen ||
      isEditingText ||
      searchMatches.length === 0 ||
      !readerTextRef.current
    ) {
      return;
    }
    const target = readerTextRef.current.querySelector(
      `[data-search-match-index="${clampedMatchIndex}"]`
    );
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [
    clampedMatchIndex,
    searchMatches.length,
    isSearchOpen,
    isEditingText,
    webViewMode,
    source?.id,
  ]);

  const handleOpenSearch = () => {
    if (isSearchOpen) {
      setSearchFocusTrigger((n) => n + 1);
      return;
    }
    const sel = window.getSelection();
    const selected = sel && !sel.isCollapsed ? sel.toString().trim() : '';
    if (selected && selected.length <= 120 && !selected.includes('\n')) {
      setSearchQuery(selected);
    }
    setIsSearchOpen(true);
    setSearchFocusTrigger((n) => n + 1);
  };

  const handleCloseSearch = () => {
    setIsSearchOpen(false);
    setSearchQuery('');
    setActiveMatchIndex(0);
  };

  const handlePrevMatch = () => {
    if (searchMatches.length === 0) return;
    setActiveMatchIndex(
      (prev) => (prev - 1 + searchMatches.length) % searchMatches.length
    );
  };

  const handleNextMatch = () => {
    if (searchMatches.length === 0) return;
    setActiveMatchIndex((prev) => (prev + 1) % searchMatches.length);
  };

  const handleMouseUp = () => {
    if (!source || isEditingText) return;

    // Defer slightly so browser finalizes selection on double/triple clicks
    window.requestAnimationFrame(() => {
      const extracted = extractSelectionFromReader(
        readerTextRef.current,
        source.content
      );
      if (!extracted) {
        setPendingSelection(null);
        return;
      }

      setPendingSelection({
        startOffset: extracted.startOffset,
        endOffset: extracted.endOffset,
        text: extracted.text,
        anchorRect: {
          top: extracted.rect.top,
          bottom: extracted.rect.bottom,
          left: extracted.rect.left,
          right: extracted.rect.right,
          width: extracted.rect.width,
          height: extracted.rect.height,
        },
      });
    });
  };

  const handleCreateCodeForHighlight = async (
    name: string,
    color: string,
    parentId?: string
  ): Promise<string | null> => {
    const trimmed = name.trim();
    if (!trimmed) return null;

    const existing = codes.find(
      (c) => c.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (existing) {
      setQuickCodeId(existing.id);
      showToast(`Código «${existing.name}» seleccionado`);
      return existing.id;
    }

    try {
      const created = await createCode({
        projectId,
        name: trimmed,
        color,
        parentId: parentId || undefined,
      });
      setQuickCodeId(created.id);
      showToast(`Código «${created.name}» creado`, { variant: 'success' });
      return created.id;
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo crear el código',
        { variant: 'error' }
      );
      return null;
    }
  };

  const handleCreateHighlight = async (
    color: HighlightColorId,
    memo?: ToolbarMemoDraft,
    overrideCodeId?: string
  ) => {
    if (!source || !pendingSelection) return;

    try {
      const created = await createQuotation({
        projectId,
        sourceId: source.id,
        selectedText: pendingSelection.text,
        color,
        location: {
          startOffset: pendingSelection.startOffset,
          endOffset: pendingSelection.endOffset,
        },
      });

      const codeIdToAttach =
        overrideCodeId !== undefined ? overrideCodeId : quickCodeId;
      if (codeIdToAttach) {
        await toggleQuotationCode(projectId, created.id, codeIdToAttach);
      }

      if (memo) {
        await createOrUpdateMemo({
          projectId,
          targetType: 'quotation',
          targetId: created.id,
          title: memo.title,
          content: memo.content,
        });
      }

      window.getSelection()?.removeAllRanges();
      setPendingSelection(null);
      setQuickCodeId('');
      onSelectQuotation(created.id);
      showToast(
        memo ? 'Cita resaltada y memo guardado' : 'Cita resaltada y guardada',
        { variant: 'success' }
      );
    } catch {
      showToast('No se pudo guardar la cita resaltada', { variant: 'error' });
    }
  };

  const handleStartEdit = () => {
    if (!source) return;
    setEditDraft(source.content);
    setPendingSelection(null);
    setIsSearchOpen(false);
    setIsEditingText(true);
  };

  const handleSaveEdit = async () => {
    if (!source) return;
    try {
      await updateSource(source.id, { content: editDraft });
      setIsEditingText(false);
      showToast('Documento actualizado', { variant: 'success' });
    } catch {
      showToast('No se pudo actualizar el documento', { variant: 'error' });
    }
  };

  const getLineTypographyClass = (rawLine: string, isMd: boolean): string => {
    if (!isMd) return 'text-slate-800 dark:text-slate-200';
    if (rawLine.startsWith('# ')) {
      return 'text-[1.45em] font-bold text-slate-900 dark:text-slate-100 tracking-tight mt-2 mb-1';
    }
    if (rawLine.startsWith('## ')) {
      return 'text-[1.2em] font-semibold text-slate-900 dark:text-slate-100 mt-2 mb-0.5';
    }
    if (rawLine.startsWith('### ')) {
      return 'text-[1.05em] font-semibold text-slate-800 dark:text-slate-200 mt-1';
    }
    if (rawLine.startsWith('> ')) {
      return 'italic text-slate-700 dark:text-slate-300 pl-4';
    }
    return 'text-slate-800 dark:text-slate-200';
  };

  if (!source) {
    return (
      <section className="flex-1 flex flex-col items-center justify-center bg-slate-50/70 dark:bg-slate-950 p-8 text-center">
        <div className="max-w-md">
          <div className="w-12 h-12 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center mx-auto text-slate-400 dark:text-slate-500">
            <FileText className="w-6 h-6" />
          </div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 mt-4">
            Seleccioná o subí un documento
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
            Elegí una fuente de la columna izquierda, subí documentos (
            <span className="font-mono text-xs text-slate-700 dark:text-slate-300">
              .txt, .md, .pdf, .docx
            </span>
            ), archivos de audio o video, enlaces de YouTube o páginas web para
            empezar a analizar y codificar citas.
          </p>
        </div>
      </section>
    );
  }

  const wordCount = countWords(source.content);

  return (
    <section className="flex-1 flex flex-col h-full min-w-0 bg-slate-50/50 dark:bg-slate-950 relative">
      {/* Reader Toolbar */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-2.5 flex items-center justify-between gap-4 shrink-0">
        <div className="min-w-0 flex items-center gap-3">
          <h2
            className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate"
            title={source.title}
          >
            {source.title}
          </h2>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
            <span>{source.type.toUpperCase()}</span>
            <span aria-hidden="true">·</span>
            <span>{wordCount} palabras</span>
            <span aria-hidden="true">·</span>
            <span>
              {quotations.length} {quotations.length === 1 ? 'cita' : 'citas'}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {source.type === 'web' && !isEditingText && (
            <div className="inline-flex p-0.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md">
              <button
                type="button"
                onClick={() => setWebViewMode('article')}
                title="Vista de lectura editorial"
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  webViewMode === 'article'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <BookOpen className="w-3 h-3" />
                Artículo
              </button>
              <button
                type="button"
                onClick={() => setWebViewMode('text')}
                title="Ver Markdown sin formato"
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  webViewMode === 'text'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Code2 className="w-3 h-3" />
                Texto
              </button>
            </div>
          )}

          {source.type === 'web' &&
            source.url &&
            /^https?:\/\//i.test(source.url) && (
              <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                title={source.url}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded-md transition-colors whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Ver original</span>
              </a>
            )}

          {/* In-document search toggle */}
          {!isEditingText && (
            <button
              type="button"
              onClick={handleOpenSearch}
              title="Buscar en el documento (Ctrl+F)"
              aria-label="Buscar en el documento"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                isSearchOpen
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Buscar</span>
            </button>
          )}

          {/* Font family toggle */}
          <button
            type="button"
            onClick={() =>
              setFontMode((prev) => (prev === 'serif' ? 'sans' : 'serif'))
            }
            title="Cambiar tipografía de lectura"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
          >
            <Type className="w-3.5 h-3.5" />
            {fontMode === 'serif' ? 'Serif' : 'Sans'}
          </button>

          {/* Font size controls */}
          <div className="hidden sm:flex items-center border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.max(13, s - 1))}
              aria-label="Reducir tamaño de texto"
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700 rounded-l-md"
            >
              <Minus className="w-3 h-3" />
            </button>
            <span className="px-2 text-[11px] font-mono text-slate-600 dark:text-slate-300 tabular-nums">
              {fontSize}
            </span>
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.min(22, s + 1))}
              aria-label="Aumentar tamaño de texto"
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700 rounded-r-md"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>

          {!isEditingText ? (
            <button
              type="button"
              onClick={handleStartEdit}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
            >
              <Pencil className="w-3.5 h-3.5" />
              Editar texto
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsEditingText(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                <X className="w-3.5 h-3.5" />
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md"
              >
                <Check className="w-3.5 h-3.5" />
                Guardar
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Docked In-Document Search Bar */}
      {isSearchOpen && !isEditingText && (
        <DocumentSearchBar
          query={searchQuery}
          onQueryChange={setSearchQuery}
          totalMatches={searchMatches.length}
          activeMatchIndex={clampedMatchIndex}
          onPrev={handlePrevMatch}
          onNext={handleNextMatch}
          caseSensitive={searchCaseSensitive}
          onToggleCaseSensitive={() => setSearchCaseSensitive((v) => !v)}
          onClose={handleCloseSearch}
          focusTrigger={searchFocusTrigger}
        />
      )}

      {/* Subtle hint bar */}
      {!isEditingText && (
        <div className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200/70 dark:border-slate-800 px-5 py-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <Highlighter className="w-3 h-3 text-slate-400 dark:text-slate-500" />
            Seleccioná cualquier fragmento con el mouse para resaltarlo como
            cita.
          </span>
          {selectedQuotationId && (
            <button
              type="button"
              onClick={() => onSelectQuotation(null)}
              className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
            >
              Quitar selección de cita
            </button>
          )}
        </div>
      )}

      {/* Document Viewport */}
      <div
        ref={readerContainerRef}
        className="flex-1 overflow-y-auto qda-scroll relative px-4 sm:px-8 py-8"
      >
        {/* Floating Highlight Menu */}
        {pendingSelection && !isEditingText && (
          <HighlightToolbar
            anchorRect={pendingSelection.anchorRect}
            scrollContainerRef={readerContainerRef}
            toolbarRef={toolbarRef}
            title="Resaltar cita"
            charCount={pendingSelection.text.length}
            codes={codes}
            quickCodeId={quickCodeId}
            onQuickCodeChange={setQuickCodeId}
            onCreateCode={handleCreateCodeForHighlight}
            onSelectColor={handleCreateHighlight}
            onDismiss={() => setPendingSelection(null)}
          />
        )}

        <div className="max-w-[74ch] mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-6 sm:px-10 py-8 sm:py-10 min-h-full">
          {isEditingText ? (
            <div className="space-y-3">
              {quotations.length > 0 && (
                <p className="text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 rounded-lg px-3 py-2">
                  Este documento ya tiene {quotations.length} citas guardadas. Si
                  cambiás la longitud del texto anterior a una cita, sus
                  posiciones de resaltado podrían desplazarse.
                </p>
              )}
              <textarea
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                rows={22}
                style={{ fontSize: `${fontSize}px` }}
                className={`w-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 rounded-lg p-4 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 leading-relaxed ${
                  fontMode === 'serif' ? 'font-serif' : 'font-sans'
                }`}
              />
            </div>
          ) : source.content.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 italic">
              Este documento está vacío. Hacé clic en «Editar texto» para
              agregar contenido.
            </p>
          ) : (
            <>
              {/* Editorial Header for Web Sources */}
              {source.type === 'web' && webViewMode === 'article' && (() => {
                const safeHref =
                  source.webMeta?.canonicalUrl &&
                  /^https?:\/\//i.test(source.webMeta.canonicalUrl)
                    ? source.webMeta.canonicalUrl
                    : source.url && /^https?:\/\//i.test(source.url)
                    ? source.url
                    : undefined;
                let hostLabel = source.webMeta?.siteName;
                if (!hostLabel && safeHref) {
                  try {
                    hostLabel = new URL(safeHref).hostname.replace(/^www\./, '');
                  } catch {
                    // ignore
                  }
                }
                const formatShortDate = (raw?: string) => {
                  if (!raw) return null;
                  const d = new Date(raw);
                  if (Number.isNaN(d.getTime())) return raw;
                  return new Intl.DateTimeFormat('es-AR', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  }).format(d);
                };
                const pubLabel = formatShortDate(source.webMeta?.publishedAt);
                const capLabel = formatShortDate(source.webMeta?.capturedAt);
                const readMin = Math.max(1, Math.round(wordCount / 220));
                const safeCover =
                  source.webMeta?.imageUrl &&
                  /^https?:\/\//i.test(source.webMeta.imageUrl)
                    ? source.webMeta.imageUrl
                    : undefined;

                return (
                  <header className="mb-7 pb-6 border-b border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                        <Globe className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        {hostLabel || 'Sitio web importado'}
                      </span>
                      {safeHref && (
                        <a
                          href={safeHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-mono text-blue-600 dark:text-blue-400 hover:underline max-w-xs truncate"
                          title={safeHref}
                        >
                          <span className="truncate">{safeHref.replace(/^https?:\/\//, '')}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      )}
                    </div>

                    <h1
                      className={`text-2xl sm:text-[26px] font-bold text-slate-900 dark:text-slate-50 leading-tight tracking-tight ${
                        fontMode === 'serif' ? 'font-serif' : 'font-sans'
                      }`}
                    >
                      {source.title}
                    </h1>

                    {source.webMeta?.excerpt && (
                      <p
                        className={`text-sm text-slate-600 dark:text-slate-300 leading-relaxed ${
                          fontMode === 'serif' ? 'font-serif' : 'font-sans'
                        }`}
                      >
                        {source.webMeta.excerpt}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {source.webMeta?.author && (
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {source.webMeta.author}
                        </span>
                      )}
                      {source.webMeta?.author && (pubLabel || capLabel) && (
                        <span aria-hidden="true">·</span>
                      )}
                      {pubLabel && <span>Publicado: {pubLabel}</span>}
                      {pubLabel && capLabel && <span aria-hidden="true">·</span>}
                      {capLabel && <span>Capturado: {capLabel}</span>}
                      <span aria-hidden="true">·</span>
                      <span>~{readMin} min lectura</span>
                    </div>

                    {safeCover && !coverImgError && (
                      <div className="pt-2">
                        <img
                          src={safeCover}
                          alt={source.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          onError={() => setCoverImgError(true)}
                          className="w-full max-h-72 object-cover rounded-lg border border-slate-200 dark:border-slate-800"
                        />
                      </div>
                    )}
                  </header>
                );
              })()}

              {source.type === 'web' && webViewMode === 'article' ? (
                <WebArticleContent
                  content={source.content}
                  documentLines={documentLines}
                  quotations={quotations}
                  selectedQuotationId={selectedQuotationId}
                  searchMatches={searchMatches}
                  activeMatchIndex={clampedMatchIndex}
                  fontMode={fontMode}
                  fontSize={fontSize}
                  readerTextRef={readerTextRef}
                  onMouseUp={handleMouseUp}
                  onSelectQuotation={onSelectQuotation}
                />
              ) : (
                <div
                  ref={readerTextRef}
                  onMouseUp={handleMouseUp}
                  style={{ fontSize: `${fontSize}px` }}
                  className={`leading-[1.75] break-words ${
                    fontMode === 'serif' ? 'font-serif' : 'font-sans'
                  }`}
                >
                  {documentLines.map((line) => {
                if (line.segments.length === 0) {
                  return (
                    <div
                      key={line.lineIndex}
                      data-line-start={line.lineStart}
                      data-line-end={line.lineEnd}
                      className="h-4"
                      aria-hidden="true"
                    />
                  );
                }

                const lineClass = getLineTypographyClass(
                  line.rawLine,
                  source.type === 'md' ||
                    source.type === 'docx' ||
                    source.type === 'web'
                );

                return (
                  <p
                    key={line.lineIndex}
                    data-line-start={line.lineStart}
                    data-line-end={line.lineEnd}
                    className={`mb-1.5 whitespace-pre-wrap ${lineClass}`}
                  >
                    {line.segments.map((seg) => {
                      const renderSegSlices = (insideMark: boolean) => {
                        const slices = sliceSegmentWithMatches(
                          seg.text,
                          seg.start,
                          searchMatches
                        );
                        return slices.map((sl) => {
                          if (sl.matchIndex === null) {
                            return (
                              <span
                                key={`${sl.start}-${sl.end}`}
                                data-seg-start={sl.start}
                                data-seg-end={sl.end}
                              >
                                {sl.text}
                              </span>
                            );
                          }
                          const isActiveMatch =
                            sl.matchIndex === clampedMatchIndex;
                          return (
                            <span
                              key={`${sl.start}-${sl.end}`}
                              data-seg-start={sl.start}
                              data-seg-end={sl.end}
                              data-search-match-index={sl.matchIndex}
                              className={`rounded-[2px] text-slate-950 transition-colors ${
                                isActiveMatch
                                  ? 'bg-orange-400/95 ring-1 ring-orange-600'
                                  : insideMark
                                    ? 'bg-yellow-300/90 ring-1 ring-yellow-500/70'
                                    : 'bg-yellow-200/85 dark:bg-yellow-300/80'
                              }`}
                            >
                              {sl.text}
                            </span>
                          );
                        });
                      };

                      if (seg.quotations.length === 0) {
                        return (
                          <React.Fragment key={`${seg.start}-${seg.end}`}>
                            {renderSegSlices(false)}
                          </React.Fragment>
                        );
                      }

                      const primaryQuotation =
                        seg.quotations.find(
                          (q) => q.id === selectedQuotationId
                        ) ?? seg.quotations[seg.quotations.length - 1];
                      const colorCfg = getHighlightColorOption(
                        primaryQuotation.color
                      );
                      const isSelected = seg.quotations.some(
                        (q) => q.id === selectedQuotationId
                      );

                      return (
                        <mark
                          key={`${seg.start}-${seg.end}`}
                          data-seg-start={seg.start}
                          data-seg-end={seg.end}
                          data-quotation-ids={seg.quotations
                            .map((q) => q.id)
                            .join(' ')}
                          onClick={(e) => {
                            const sel = window.getSelection();
                            if (sel && !sel.isCollapsed) return;
                            e.stopPropagation();
                            onSelectQuotation(primaryQuotation.id);
                          }}
                          title={
                            seg.quotations.length > 1
                              ? `${seg.quotations.length} citas superpuestas — clic para ver`
                              : 'Clic para inspeccionar cita y códigos'
                          }
                          className={`rounded-[3px] px-0.5 py-[1px] text-slate-900 dark:text-slate-950 cursor-pointer transition-colors ${
                            isSelected
                              ? colorCfg.bgActiveClass
                              : colorCfg.bgClass
                          }`}
                          style={
                            seg.quotations.length > 1
                              ? {
                                  borderBottom: `2px solid ${colorCfg.underlineHex}`,
                                }
                              : undefined
                          }
                        >
                          {renderSegSlices(true)}
                        </mark>
                      );
                    })}
                  </p>
                );
              })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
