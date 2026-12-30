import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  Loader2,
  ScanText,
} from 'lucide-react';
import { MarginAnnotationCard } from './MarginAnnotationCard';
import {
  getHighlightColorOption,
  isPdfLocation,
  type Code,
  type Memo,
  type PdfLocation,
  type Quotation,
  type QuotationCode,
} from '../types/qda';
import {
  sliceSegmentWithMatches,
  type TextMatchRange,
} from '../utils/documentSearch';
import {
  matchPageQuotationsToBlocks,
  type BlockQuotationSpan,
  type PdfCleanBlock,
  type PdfCleanDocument,
  type PdfCleanPage,
} from '../utils/pdfCleanText';

export interface CleanPdfBlockMatches {
  /** Absolute match index offset for the first match in this block */
  baseMatchIndex: number;
  matches: TextMatchRange[];
}

interface PdfCleanTextViewProps {
  cleanDoc: PdfCleanDocument | null;
  loading: boolean;
  fontMode: 'sans' | 'serif';
  fontSize: number;
  stripHeadersFooters: boolean;
  onToggleStripHeadersFooters: () => void;
  quotations: Quotation[];
  codes: Code[];
  quotationCodes: QuotationCode[];
  memos: Memo[];
  selectedQuotationId: string | null;
  onSelectQuotation: (quotationId: string | null) => void;
  onOpenMemo: (memo: Memo, quotation: Quotation) => void;
  blockMatchesMap: Map<string, CleanPdfBlockMatches>;
  activeMatchIndex: number;
  onOpenPdfPage: (pageNumber: number) => void;
  onCopyText: () => void;
  onDownloadText: () => void;
  onTextSelected: (page: number, text: string, rect: DOMRect) => void;
  onPageVisible: (pageNumber: number) => void;
}

function renderSearchSubSlices(
  text: string,
  localStart: number,
  matchInfo: CleanPdfBlockMatches | undefined,
  activeMatchIndex: number,
  insideMark: boolean,
  keyPrefix: string
): React.ReactNode {
  if (!matchInfo || matchInfo.matches.length === 0) {
    return text;
  }
  const slices = sliceSegmentWithMatches(text, localStart, matchInfo.matches);
  return slices.map((sl) => {
    if (sl.matchIndex === null) {
      return (
        <React.Fragment key={`${keyPrefix}-${sl.start}`}>
          {sl.text}
        </React.Fragment>
      );
    }
    const globalIdx = matchInfo.baseMatchIndex + sl.matchIndex;
    const isActive = globalIdx === activeMatchIndex;
    return (
      <span
        key={`${keyPrefix}-${sl.start}`}
        data-clean-pdf-match-index={globalIdx}
        className={`rounded-[2px] text-slate-950 transition-colors ${
          isActive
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
}

function renderBlockContent(
  block: PdfCleanBlock,
  spans: BlockQuotationSpan[] | undefined,
  quotationById: Map<string, Quotation>,
  firstMarkRenderedIds: Set<string>,
  selectedQuotationId: string | null,
  onSelectQuotation: (id: string) => void,
  matchInfo: CleanPdfBlockMatches | undefined,
  activeMatchIndex: number
): React.ReactNode {
  if (!spans || spans.length === 0) {
    return renderSearchSubSlices(
      block.text,
      0,
      matchInfo,
      activeMatchIndex,
      false,
      block.id
    );
  }

  const boundaries = new Set<number>([0, block.text.length]);
  for (const sp of spans) {
    boundaries.add(Math.max(0, sp.start));
    boundaries.add(Math.min(block.text.length, sp.end));
  }
  const sorted = Array.from(boundaries).sort((a, b) => a - b);
  const nodes: React.ReactNode[] = [];

  for (let i = 0; i < sorted.length - 1; i++) {
    const s = sorted[i];
    const e = sorted[i + 1];
    if (e <= s) continue;

    const coveringQuotations = spans
      .filter((sp) => sp.start <= s && sp.end >= e)
      .map((sp) => quotationById.get(sp.quotationId))
      .filter((q): q is Quotation => Boolean(q));

    const sliceText = block.text.slice(s, e);

    if (coveringQuotations.length === 0) {
      nodes.push(
        <React.Fragment key={`${block.id}-${s}-${e}`}>
          {renderSearchSubSlices(
            sliceText,
            s,
            matchInfo,
            activeMatchIndex,
            false,
            `${block.id}-${s}`
          )}
        </React.Fragment>
      );
      continue;
    }

    const primaryQuotation =
      coveringQuotations.find((q) => q.id === selectedQuotationId) ??
      coveringQuotations[coveringQuotations.length - 1];
    const colorCfg = getHighlightColorOption(primaryQuotation.color);
    const isSelected = coveringQuotations.some(
      (q) => q.id === selectedQuotationId
    );

    const anchorAttrs: Record<string, string> = {};
    for (const q of coveringQuotations) {
      if (!firstMarkRenderedIds.has(q.id)) {
        firstMarkRenderedIds.add(q.id);
        anchorAttrs['data-clean-pdf-quotation-id'] = q.id;
        break;
      }
    }

    // Track additional quotes starting at this exact segment for vertical margin alignment
    const anchorIds = coveringQuotations.map((q) => q.id).join(' ');

    nodes.push(
      <mark
        key={`${block.id}-${s}-${e}`}
        {...anchorAttrs}
        data-clean-pdf-quote-ids={anchorIds}
        onClick={(ev) => {
          const sel = window.getSelection();
          if (sel && !sel.isCollapsed) return;
          ev.stopPropagation();
          onSelectQuotation(primaryQuotation.id);
        }}
        title={
          coveringQuotations.length > 1
            ? `${coveringQuotations.length} citas superpuestas — clic para inspeccionar`
            : 'Clic para inspeccionar cita, código y memos'
        }
        style={{
          backgroundColor: isSelected
            ? `${colorCfg.swatchHex}8c`
            : `${colorCfg.swatchHex}6b`,
          borderBottom: `2px solid ${colorCfg.underlineHex}`,
          boxShadow: isSelected
            ? `inset 0 1px 0 ${colorCfg.underlineHex}99, 0 0 0 1px ${colorCfg.underlineHex}66`
            : `inset 0 1px 0 ${colorCfg.underlineHex}55`,
        }}
        className="box-decoration-clone rounded-[2px] px-[2px] py-[1px] text-slate-900 dark:text-slate-950 cursor-pointer transition-colors"
      >
        {renderSearchSubSlices(
          sliceText,
          s,
          matchInfo,
          activeMatchIndex,
          true,
          `${block.id}-${s}`
        )}
      </mark>
    );
  }

  return nodes;
}

interface CleanPageSectionProps {
  page: PdfCleanPage;
  isFirst: boolean;
  fontMode: 'sans' | 'serif';
  fontSize: number;
  pageQuotations: Array<Quotation & { location: PdfLocation }>;
  quotationById: Map<string, Quotation>;
  codesByQuotationId: Map<string, Code[]>;
  memosByQuotationId: Map<string, Memo[]>;
  selectedQuotationId: string | null;
  onSelectQuotation: (id: string) => void;
  onOpenMemo: (memo: Memo, quotation: Quotation) => void;
  blockMatchesMap: Map<string, CleanPdfBlockMatches>;
  activeMatchIndex: number;
  onOpenPdfPage: (pageNumber: number) => void;
  hasAnyPageAnnotations: boolean;
}

function CleanPageSection({
  page,
  isFirst,
  fontMode,
  fontSize,
  pageQuotations,
  quotationById,
  codesByQuotationId,
  memosByQuotationId,
  selectedQuotationId,
  onSelectQuotation,
  onOpenMemo,
  blockMatchesMap,
  activeMatchIndex,
  onOpenPdfPage,
  hasAnyPageAnnotations,
}: CleanPageSectionProps) {
  const bodyGridRef = useRef<HTMLDivElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [cardTops, setCardTops] = useState<Record<string, number>>({});
  const [gutterMinHeight, setGutterMinHeight] = useState<number>(0);

  const matchResult = useMemo(
    () => matchPageQuotationsToBlocks(page.blocks, pageQuotations),
    [page.blocks, pageQuotations]
  );

  // Order annotations cleanly by their first appearance in the text (unmatched at the bottom)
  const orderedQuotations = useMemo(() => {
    const order = new Map<string, number>();
    let idx = 0;
    for (const block of page.blocks) {
      const spans = matchResult.spansByBlockId.get(block.id);
      if (!spans) continue;
      const sortedSpans = [...spans].sort((a, b) => a.start - b.start);
      for (const sp of sortedSpans) {
        if (!order.has(sp.quotationId)) {
          order.set(sp.quotationId, idx++);
        }
      }
    }
    return [...pageQuotations].sort((a, b) => {
      const oa = order.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const ob = order.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (oa !== ob) return oa - ob;
      return a.createdAt.localeCompare(b.createdAt);
    });
  }, [page.blocks, pageQuotations, matchResult.spansByBlockId]);

  // Measure exact vertical offsets of inline highlights and prevent margin card overlap
  useEffect(() => {
    if (orderedQuotations.length === 0) {
      setCardTops({});
      setGutterMinHeight(0);
      return;
    }

    const computeLayout = () => {
      const bodyEl = bodyGridRef.current;
      const gutterEl = gutterRef.current;
      if (!bodyEl || !gutterEl) return;

      // Skip absolute measurement when gutter is hidden on mobile (< md)
      if (gutterEl.offsetParent === null) return;

      const bodyRect = bodyEl.getBoundingClientRect();
      const nextTops: Record<string, number> = {};
      let lastBottom = 0;

      for (const q of orderedQuotations) {
        const markEl = bodyEl.querySelector<HTMLElement>(
          `[data-clean-pdf-quote-ids~="${q.id}"]`
        );
        const cardEl = cardRefs.current.get(q.id);
        const cardHeight = cardEl?.offsetHeight || 34;

        let desiredTop = lastBottom > 0 ? lastBottom + 8 : 0;
        if (markEl) {
          const markRect = markEl.getBoundingClientRect();
          desiredTop = Math.max(0, Math.round(markRect.top - bodyRect.top));
        }

        const resolvedTop = Math.max(desiredTop, lastBottom);
        nextTops[q.id] = resolvedTop;
        lastBottom = resolvedTop + cardHeight + 8;
      }

      setCardTops(nextTops);
      setGutterMinHeight(lastBottom);
    };

    const rafId = window.requestAnimationFrame(computeLayout);
    const bodyEl = bodyGridRef.current;
    let observer: ResizeObserver | null = null;
    if (bodyEl && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        window.requestAnimationFrame(computeLayout);
      });
      observer.observe(bodyEl);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [
    orderedQuotations,
    fontSize,
    fontMode,
    codesByQuotationId,
    memosByQuotationId,
    selectedQuotationId,
    page.blocks,
  ]);

  const firstMarkRenderedIds = new Set<string>();
  const quoteCount = pageQuotations.length;

  return (
    <section
      data-clean-pdf-page={page.pageNumber}
      className={
        isFirst
          ? ''
          : 'mt-8 pt-6 border-t border-slate-200/80 dark:border-slate-800'
      }
    >
      <div
        ref={bodyGridRef}
        className={
          hasAnyPageAnnotations
            ? 'md:grid md:grid-cols-[minmax(0,1fr)_156px] lg:grid-cols-[minmax(0,1fr)_188px]'
            : ''
        }
      >
        {/* Left / Main Text Column */}
        <div
          className={`min-w-0 ${
            hasAnyPageAnnotations ? 'md:pr-3 lg:pr-4' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-3.5 select-none">
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-sans font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                Página {page.pageNumber}
              </span>
              {quoteCount > 0 && (
                <span className="text-[11px] font-sans font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 px-1.5 py-0.5 rounded">
                  {quoteCount} {quoteCount === 1 ? 'cita' : 'citas'}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onOpenPdfPage(page.pageNumber)}
              className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:underline transition-colors"
            >
              Ver en PDF
            </button>
          </div>

          <div
            style={{ fontSize: `${fontSize}px` }}
            className={`leading-[1.78] break-words select-text ${
              fontMode === 'serif' ? 'font-serif' : 'font-sans'
            }`}
          >
            {page.blocks.map((block) => {
              const matchInfo = blockMatchesMap.get(block.id);
              const quoteSpans = matchResult.spansByBlockId.get(block.id);
              const content = renderBlockContent(
                block,
                quoteSpans,
                quotationById,
                firstMarkRenderedIds,
                selectedQuotationId,
                onSelectQuotation,
                matchInfo,
                activeMatchIndex
              );

              if (block.kind === 'heading') {
                if (block.level === 2) {
                  return (
                    <h2
                      key={block.id}
                      className="text-[1.42em] font-bold text-slate-900 dark:text-slate-50 tracking-tight leading-snug mt-4 mb-2.5"
                    >
                      {content}
                    </h2>
                  );
                }
                return (
                  <h3
                    key={block.id}
                    className="text-[1.18em] font-semibold text-slate-900 dark:text-slate-100 leading-snug mt-3.5 mb-2"
                  >
                    {content}
                  </h3>
                );
              }

              if (block.kind === 'list-item') {
                return (
                  <p
                    key={block.id}
                    className="pl-5 mb-2 text-slate-800 dark:text-slate-200"
                  >
                    {content}
                  </p>
                );
              }

              return (
                <p
                  key={block.id}
                  className="mb-3.5 text-slate-800 dark:text-slate-200"
                >
                  {content}
                </p>
              );
            })}
          </div>

        </div>

        {/* Right Coding & Memo Margin Gutter (tablet/desktop only, overlapping outer right margin slightly) */}
        {hasAnyPageAnnotations && (
          <div
            ref={gutterRef}
            style={
              gutterMinHeight > 0 ? { minHeight: `${gutterMinHeight}px` } : undefined
            }
            className="hidden md:block relative md:-ml-1 md:-mr-9 lg:-mr-11 z-[5] pointer-events-none"
          >
            {orderedQuotations.map((q) => {
              const topPx = cardTops[q.id];
              return (
                <div
                  key={q.id}
                  style={{
                    position: 'absolute',
                    top: `${topPx ?? 0}px`,
                    left: 0,
                    right: 0,
                    visibility: topPx === undefined ? 'hidden' : 'visible',
                  }}
                >
                  <MarginAnnotationCard
                    dataQuoteCardId={q.id}
                    quotation={q}
                    codes={codesByQuotationId.get(q.id) ?? []}
                    memos={memosByQuotationId.get(q.id) ?? []}
                    isSelected={q.id === selectedQuotationId}
                    onSelect={() => onSelectQuotation(q.id)}
                    onOpenMemo={onOpenMemo}
                    measureRef={(el) => {
                      if (el) {
                        cardRefs.current.set(q.id, el);
                      } else {
                        cardRefs.current.delete(q.id);
                      }
                    }}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

export function PdfCleanTextView({
  cleanDoc,
  loading,
  fontMode,
  fontSize,
  stripHeadersFooters,
  onToggleStripHeadersFooters,
  quotations,
  codes,
  quotationCodes,
  memos,
  selectedQuotationId,
  onSelectQuotation,
  onOpenMemo,
  blockMatchesMap,
  activeMatchIndex,
  onOpenPdfPage,
  onCopyText,
  onDownloadText,
  onTextSelected,
  onPageVisible,
}: PdfCleanTextViewProps) {
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const visiblePages = useMemo(() => {
    if (!cleanDoc) return [];
    return cleanDoc.pages.filter((p) => p.blocks.length > 0);
  }, [cleanDoc]);

  const quotationById = useMemo(() => {
    const map = new Map<string, Quotation>();
    for (const q of quotations) map.set(q.id, q);
    return map;
  }, [quotations]);

  const codeById = useMemo(() => {
    const map = new Map<string, Code>();
    for (const c of codes) map.set(c.id, c);
    return map;
  }, [codes]);

  const codesByQuotationId = useMemo(() => {
    const map = new Map<string, Code[]>();
    for (const link of quotationCodes) {
      const code = codeById.get(link.codeId);
      if (!code) continue;
      const list = map.get(link.quotationId) ?? [];
      if (!list.some((c) => c.id === code.id)) {
        list.push(code);
      }
      map.set(link.quotationId, list);
    }
    return map;
  }, [quotationCodes, codeById]);

  const memosByQuotationId = useMemo(() => {
    const map = new Map<string, Memo[]>();
    for (const memo of memos) {
      if (memo.targetType !== 'quotation') continue;
      const list = map.get(memo.targetId) ?? [];
      list.push(memo);
      map.set(memo.targetId, list);
    }
    return map;
  }, [memos]);

  const quotationsByPage = useMemo(() => {
    const map = new Map<number, Array<Quotation & { location: PdfLocation }>>();
    for (const q of quotations) {
      if (!isPdfLocation(q.location)) continue;
      const typed = q as Quotation & { location: PdfLocation };
      const list = map.get(typed.location.page) ?? [];
      list.push(typed);
      map.set(typed.location.page, list);
    }
    return map;
  }, [quotations]);

  const hasAnyDocumentAnnotations = quotationsByPage.size > 0;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || visiblePages.length === 0) return;

    const scrollRoot = container.closest('.overflow-auto');
    const sections = container.querySelectorAll<HTMLElement>('[data-clean-pdf-page]');
    if (sections.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        let bestPage: number | null = null;
        let bestTop = Number.POSITIVE_INFINITY;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const top = Math.abs(entry.boundingClientRect.top);
          if (top < bestTop) {
            const p = Number(entry.target.getAttribute('data-clean-pdf-page'));
            if (Number.isFinite(p) && p >= 1) {
              bestTop = top;
              bestPage = p;
            }
          }
        }
        if (bestPage !== null) {
          onPageVisible(bestPage);
        }
      },
      {
        root: scrollRoot,
        rootMargin: '-10% 0px -70% 0px',
        threshold: 0,
      }
    );

    sections.forEach((sec) => observer.observe(sec));
    return () => observer.disconnect();
  }, [visiblePages, onPageVisible]);

  const handleCopy = () => {
    onCopyText();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleMouseUp = () => {
    window.requestAnimationFrame(() => {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        return;
      }
      const range = selection.getRangeAt(0);
      const startEl =
        range.startContainer.nodeType === Node.ELEMENT_NODE
          ? (range.startContainer as HTMLElement)
          : range.startContainer.parentElement;
      const pageSection = startEl?.closest('[data-clean-pdf-page]');
      if (!pageSection) return;

      const pageAttr = Number(pageSection.getAttribute('data-clean-pdf-page'));
      if (!Number.isFinite(pageAttr) || pageAttr < 1) return;

      const selectedText = selection.toString().replace(/\s+/g, ' ').trim();
      if (!selectedText) return;

      const boundingRect = range.getBoundingClientRect();
      onTextSelected(pageAttr, selectedText, boundingRect);
    });
  };

  if (loading || !cleanDoc) {
    return (
      <div className="max-w-[74ch] mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-6 sm:px-10 py-14 text-center">
        <Loader2 className="w-6 h-6 text-blue-600 dark:text-blue-400 animate-spin mx-auto" />
        <p className="text-sm font-medium text-slate-800 dark:text-slate-200 mt-3">
          Extrayendo y limpiando el texto del PDF...
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Reconstruyendo párrafos, uniendo cortes de línea y detectando títulos.
        </p>
      </div>
    );
  }

  if (!cleanDoc.hasExtractableText || visiblePages.length === 0) {
    return (
      <div className="max-w-lg mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-6 sm:px-8 py-12 text-center">
        <ScanText className="w-8 h-8 text-slate-400 dark:text-slate-500 mx-auto" />
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-3">
          Este PDF no contiene texto extraíble
        </h3>
        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
          Parece estar compuesto por imágenes escaneadas sin capa de texto.
          Podés seguir leyendo y resaltando citas por coordenadas en la vista PDF original.
        </p>
        <button
          type="button"
          onClick={() => onOpenPdfPage(1)}
          className="mt-4 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors"
        >
          <FileText className="w-3.5 h-3.5" />
          Volver a la vista PDF
        </button>
      </div>
    );
  }

  const formattedWordCount = new Intl.NumberFormat('es-AR').format(
    cleanDoc.totalWords
  );

  return (
    <div
      ref={containerRef}
      onMouseUp={handleMouseUp}
      className={`@container mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg sm:rounded-xl px-3 sm:px-6 md:px-7 py-4 sm:py-8 min-h-full ${
        hasAnyDocumentAnnotations ? 'max-w-[940px]' : 'max-w-[74ch]'
      }`}
    >
      {/* Clean text actions & metadata header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-4 mb-6 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          <span>{formattedWordCount} palabras</span>
          <span aria-hidden="true">·</span>
          <span>
            {visiblePages.length} pág. con texto
          </span>

          {cleanDoc.detectedMarginLines > 0 && (
            <button
              type="button"
              onClick={onToggleStripHeadersFooters}
              title="Mostrar u ocultar encabezados, pies de página y números de página repetidos"
              className={`ml-1 inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md border transition-colors ${
                stripHeadersFooters
                  ? 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                  : 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
              }`}
            >
              {stripHeadersFooters ? (
                <EyeOff className="w-3 h-3" />
              ) : (
                <Eye className="w-3 h-3" />
              )}
              {stripHeadersFooters
                ? `Sin encabezados/pies (${cleanDoc.detectedMarginLines})`
                : `Mostrando encabezados/pies (${cleanDoc.detectedMarginLines})`}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copied ? 'Copiado' : 'Copiar'}
          </button>
          <button
            type="button"
            onClick={onDownloadText}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            .txt
          </button>
        </div>
      </div>

      {/* Extracted pages prose with inline highlights and coding/memo margin gutter */}
      {visiblePages.map((page, pageIdx) => (
        <CleanPageSection
          key={page.pageNumber}
          page={page}
          isFirst={pageIdx === 0}
          fontMode={fontMode}
          fontSize={fontSize}
          pageQuotations={quotationsByPage.get(page.pageNumber) ?? []}
          quotationById={quotationById}
          codesByQuotationId={codesByQuotationId}
          memosByQuotationId={memosByQuotationId}
          selectedQuotationId={selectedQuotationId}
          onSelectQuotation={(id) => onSelectQuotation(id)}
          onOpenMemo={onOpenMemo}
          blockMatchesMap={blockMatchesMap}
          activeMatchIndex={activeMatchIndex}
          onOpenPdfPage={onOpenPdfPage}
          hasAnyPageAnnotations={hasAnyDocumentAnnotations}
        />
      ))}
    </div>
  );
}
