import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignLeft,
  ChevronLeft,
  ChevronRight,
  FileText,
  FileWarning,
  Highlighter,
  Minus,
  Plus,
  Search,
  Type,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  createCode,
  createOrUpdateMemo,
  createQuotation,
  toggleQuotationCode,
} from '../db/database';
import {
  getHighlightColorOption,
  isPdfLocation,
  type Code,
  type HighlightColorId,
  type Memo,
  type PdfLocation,
  type PdfRect,
  type Quotation,
  type QuotationCode,
  type Source,
} from '../types/qda';
import {
  HighlightToolbar,
  type SelectionAnchorRect,
  type ToolbarMemoDraft,
} from './HighlightToolbar';
import { DocumentSearchBar } from './DocumentSearchBar';
import {
  PdfCleanTextView,
  type CleanPdfBlockMatches,
} from './PdfCleanTextView';
import { MarginAnnotationCard } from './MarginAnnotationCard';
import { MemoQuickModal } from './MemoQuickModal';
import { MobileCitationModal } from './MobileCitationModal';
import {
  buildPdfPageTextIndex,
  findDocumentMatches,
  findPdfMatches,
  measurePdfTextLayerMatchRects,
  type PdfCachedTextItem,
  type PdfPageTextIndex,
  type PdfSearchMatch,
} from '../utils/documentSearch';
import {
  buildCleanPdfDocument,
  extractStructuredLinesFromPdfItems,
  formatCleanPdfAsText,
  type PdfRawPageLines,
} from '../utils/pdfCleanText';
import { saveTextFilePlatform } from '../services/platform';
import { useToast } from './ToastProvider';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfViewerProps {
  projectId: string;
  source: Source;
  quotations: Quotation[];
  codes: Code[];
  quotationCodes?: QuotationCode[];
  memos?: Memo[];
  selectedQuotationId: string | null;
  scrollTrigger: number;
  onSelectQuotation: (quotationId: string | null) => void;
}

interface PendingPdfSelection {
  page: number;
  rects: PdfRect[];
  text: string;
  anchorRect: SelectionAnchorRect;
}

interface PageBaseSize {
  width: number;
  height: number;
  userUnit: number;
}

function base64DataUrlToUint8Array(dataUrl: string): Uint8Array {
  const idx = dataUrl.indexOf('base64,');
  const b64 = (idx >= 0 ? dataUrl.slice(idx + 7) : dataUrl).replace(/\s/g, '');
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function mergeLineRects(rects: PdfRect[]): PdfRect[] {
  if (rects.length <= 1) return rects;
  const sorted = [...rects].sort((a, b) =>
    Math.abs(a.y - b.y) < 0.008 ? a.x - b.x : a.y - b.y
  );

  const merged: PdfRect[] = [];
  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.y - r.y) < 0.01 &&
      Math.abs(prev.height - r.height) < 0.015 &&
      r.x <= prev.x + prev.width + 0.015
    ) {
      const nextRight = Math.max(prev.x + prev.width, r.x + r.width);
      const nextTop = Math.min(prev.y, r.y);
      const nextBottom = Math.max(prev.y + prev.height, r.y + r.height);
      prev.x = Math.min(prev.x, r.x);
      prev.y = nextTop;
      prev.width = nextRight - prev.x;
      prev.height = nextBottom - nextTop;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

interface PdfPageViewProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  baseSize: PageBaseSize;
  scale: number;
  scrollRoot: HTMLDivElement | null;
  pageQuotations: Array<Quotation & { location: PdfLocation }>;
  codesByQuotationId: Map<string, Code[]>;
  memosByQuotationId: Map<string, Memo[]>;
  hasAnyDocumentAnnotations: boolean;
  selectedQuotationId: string | null;
  pageSearchMatches: PdfSearchMatch[];
  activeSearchMatchIndex: number;
  searchQuery: string;
  searchCaseSensitive: boolean;
  onTextSelected: (
    page: number,
    rects: PdfRect[],
    text: string,
    boundingRect: DOMRect
  ) => void;
  onSelectQuotation: (quotationId: string | null) => void;
  onOpenMemo: (memo: Memo, quotation: Quotation) => void;
  onPageVisible: (pageNumber: number) => void;
}

function PdfPageView({
  pdfDoc,
  pageNumber,
  baseSize,
  scale,
  scrollRoot,
  pageQuotations,
  codesByQuotationId,
  memosByQuotationId,
  hasAnyDocumentAnnotations,
  selectedQuotationId,
  pageSearchMatches,
  activeSearchMatchIndex,
  searchQuery,
  searchCaseSensitive,
  onTextSelected,
  onSelectQuotation,
  onOpenMemo,
  onPageVisible,
}: PdfPageViewProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [cardTops, setCardTops] = useState<Record<string, number>>({});
  const [gutterMinHeight, setGutterMinHeight] = useState<number>(0);
  const [isNearViewport, setIsNearViewport] = useState(pageNumber <= 2);
  const [textLayerVersion, setTextLayerVersion] = useState(0);
  const [exactMatchRects, setExactMatchRects] = useState<Map<number, PdfRect[]>>(
    () => new Map()
  );

  const widthPx = Math.round(baseSize.width * scale);
  const heightPx = Math.round(baseSize.height * scale);

  // Sort page quotations from top to bottom by first highlight rect
  const orderedPageQuotations = useMemo(() => {
    const getTopY = (q: Quotation & { location: PdfLocation }) => {
      if (q.location.rects.length === 0) return 0;
      return Math.min(...q.location.rects.map((r) => r.y));
    };
    return [...pageQuotations].sort((a, b) => {
      const diff = getTopY(a) - getTopY(b);
      if (Math.abs(diff) > 0.002) return diff;
      return a.createdAt.localeCompare(b.createdAt);
    });
  }, [pageQuotations]);

  // Compute collision-free margin card vertical offsets aligned to PDF highlight coordinates
  useEffect(() => {
    if (orderedPageQuotations.length === 0) {
      setCardTops({});
      setGutterMinHeight(0);
      return;
    }

    const computeLayout = () => {
      const gutterEl = gutterRef.current;
      if (!gutterEl || gutterEl.offsetParent === null) {
        setGutterMinHeight(0);
        return;
      }

      const nextTops: Record<string, number> = {};
      let lastBottom = 0;

      for (const q of orderedPageQuotations) {
        const minY =
          q.location.rects.length > 0
            ? Math.min(...q.location.rects.map((r) => r.y))
            : 0;
        const cardEl = cardRefs.current.get(q.id);
        const cardHeight = cardEl?.offsetHeight || 34;

        const desiredTop = Math.max(0, Math.round(minY * heightPx));
        const resolvedTop = Math.max(desiredTop, lastBottom);
        nextTops[q.id] = resolvedTop;
        lastBottom = resolvedTop + cardHeight + 8;
      }

      setCardTops(nextTops);
      setGutterMinHeight(lastBottom);
    };

    const rafId = window.requestAnimationFrame(computeLayout);
    const handleResize = () => {
      window.requestAnimationFrame(computeLayout);
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
    };
  }, [
    orderedPageQuotations,
    heightPx,
    codesByQuotationId,
    memosByQuotationId,
    selectedQuotationId,
  ]);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsNearViewport(true);
            if (entry.intersectionRatio >= 0.35) {
              onPageVisible(pageNumber);
            }
          }
        }
      },
      {
        root: scrollRoot,
        rootMargin: '450px 0px',
        threshold: [0, 0.35],
      }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [scrollRoot, pageNumber, onPageVisible]);

  useEffect(() => {
    if (!isNearViewport) return;

    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    let textLayerInstance: pdfjsLib.TextLayer | null = null;

    const renderPage = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const viewport = page.getViewport({ scale });
        const wrapperEl = wrapperRef.current;
        const canvas = canvasRef.current;
        const textLayerEl = textLayerRef.current;
        if (!wrapperEl || !canvas || !textLayerEl) return;

        const totalScale = viewport.scale * (viewport.userUnit || 1);
        wrapperEl.style.width = `${viewport.width}px`;
        wrapperEl.style.height = `${viewport.height}px`;
        wrapperEl.style.setProperty('--scale-factor', String(viewport.scale));
        wrapperEl.style.setProperty(
          '--user-unit',
          String(viewport.userUnit || 1)
        );
        wrapperEl.style.setProperty('--total-scale-factor', String(totalScale));
        wrapperEl.style.setProperty('--scale-round-x', '1px');
        wrapperEl.style.setProperty('--scale-round-y', '1px');

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined;
        renderTask = page.render({
          canvas,
          canvasContext: ctx,
          viewport,
          transform,
        });

        await renderTask.promise;
        if (cancelled) return;

        textLayerEl.innerHTML = '';
        const textContent = await page.getTextContent();
        if (cancelled) return;

        textLayerInstance = new pdfjsLib.TextLayer({
          textContentSource: textContent,
          container: textLayerEl,
          viewport,
        });
        await textLayerInstance.render();
        if (!cancelled) {
          setTextLayerVersion((v) => v + 1);
        }
      } catch (err: unknown) {
        if (
          err &&
          typeof err === 'object' &&
          'name' in err &&
          (err as { name: string }).name === 'RenderingCancelledException'
        ) {
          return;
        }
      }
    };

    renderPage();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // ignore cancel errors
      }
      try {
        textLayerInstance?.cancel();
      } catch {
        // ignore cancel errors
      }
    };
  }, [pdfDoc, pageNumber, scale, isNearViewport]);

  // Refine search highlight rects using exact DOM Range measurements from the rendered textLayer
  useEffect(() => {
    const textLayerEl = textLayerRef.current;
    const wrapperEl = wrapperRef.current;
    if (
      !searchQuery ||
      pageSearchMatches.length === 0 ||
      textLayerVersion === 0 ||
      !textLayerEl ||
      !wrapperEl
    ) {
      setExactMatchRects((prev) => (prev.size === 0 ? prev : new Map()));
      return;
    }

    const measured = measurePdfTextLayerMatchRects(
      textLayerEl,
      wrapperEl,
      searchQuery,
      { caseSensitive: searchCaseSensitive }
    );
    if (measured.length === 0) {
      setExactMatchRects((prev) => (prev.size === 0 ? prev : new Map()));
      return;
    }

    const next = new Map<number, PdfRect[]>();
    const count = Math.min(measured.length, pageSearchMatches.length);
    for (let i = 0; i < count; i++) {
      if (measured[i].length > 0) {
        next.set(pageSearchMatches[i].matchIndex, measured[i]);
      }
    }
    setExactMatchRects(next);
  }, [pageSearchMatches, searchQuery, searchCaseSensitive, textLayerVersion, scale]);

  const handleMouseUp = () => {
    window.requestAnimationFrame(() => {
      const selection = window.getSelection();
      const textLayerEl = textLayerRef.current;
      const wrapperEl = wrapperRef.current;
      if (
        !selection ||
        selection.rangeCount === 0 ||
        selection.isCollapsed ||
        !textLayerEl ||
        !wrapperEl
      ) {
        return;
      }

      const range = selection.getRangeAt(0);
      if (
        !textLayerEl.contains(range.startContainer) ||
        !textLayerEl.contains(range.endContainer)
      ) {
        return;
      }

      const rawText = selection.toString().replace(/\s+/g, ' ').trim();
      if (!rawText) return;

      const pageBox = wrapperEl.getBoundingClientRect();
      if (pageBox.width <= 0 || pageBox.height <= 0) return;

      const rawClientRects = Array.from(range.getClientRects()).filter(
        (r) =>
          r.width >= 2 &&
          r.height >= 2 &&
          r.height <= pageBox.height * 0.25 &&
          r.right >= pageBox.left &&
          r.left <= pageBox.right &&
          r.bottom >= pageBox.top &&
          r.top <= pageBox.bottom
      );

      if (rawClientRects.length === 0) return;

      const normalized: PdfRect[] = rawClientRects.map((r) => {
        const clampedLeft = Math.max(pageBox.left, r.left);
        const clampedTop = Math.max(pageBox.top, r.top);
        const clampedRight = Math.min(pageBox.right, r.right);
        const clampedBottom = Math.min(pageBox.bottom, r.bottom);
        return {
          x: (clampedLeft - pageBox.left) / pageBox.width,
          y: (clampedTop - pageBox.top) / pageBox.height,
          width: Math.max(0.002, (clampedRight - clampedLeft) / pageBox.width),
          height: Math.max(0.004, (clampedBottom - clampedTop) / pageBox.height),
        };
      });

      const merged = mergeLineRects(normalized);
      const boundingRect = range.getBoundingClientRect();
      onTextSelected(pageNumber, merged, rawText, boundingRect);
    });
  };

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;

    const wrapperEl = wrapperRef.current;
    if (!wrapperEl || pageQuotations.length === 0) return;

    const box = wrapperEl.getBoundingClientRect();
    const clickX = (e.clientX - box.left) / box.width;
    const clickY = (e.clientY - box.top) / box.height;

    const matching = pageQuotations.filter((q) =>
      q.location.rects.some(
        (r) =>
          clickX >= r.x - 0.004 &&
          clickX <= r.x + r.width + 0.004 &&
          clickY >= r.y - 0.004 &&
          clickY <= r.y + r.height + 0.004
      )
    );

    if (matching.length > 0) {
      e.stopPropagation();
      // Cycle overlapping quotations if clicking the currently selected one
      if (matching.length > 1 && selectedQuotationId) {
        const idx = matching.findIndex((q) => q.id === selectedQuotationId);
        const next = matching[(idx + 1) % matching.length];
        onSelectQuotation(next.id);
      } else {
        onSelectQuotation(matching[matching.length - 1].id);
      }
    }
  };

  const rowMinHeight = Math.max(heightPx, gutterMinHeight);

  return (
    <div className="flex flex-col items-start">
      <div
        className="flex items-stretch"
        style={
          hasAnyDocumentAnnotations
            ? { minHeight: `${rowMinHeight}px` }
            : undefined
        }
      >
        <div
          ref={wrapperRef}
          data-pdf-page={pageNumber}
          style={
            {
              width: `${widthPx}px`,
              height: `${heightPx}px`,
              '--scale-factor': String(scale),
              '--user-unit': String(baseSize.userUnit),
              '--total-scale-factor': String(scale * baseSize.userUnit),
              '--scale-round-x': '1px',
              '--scale-round-y': '1px',
            } as React.CSSProperties
          }
          onMouseUp={handleMouseUp}
          onClick={handleClick}
          className="relative bg-white ring-1 ring-slate-200 dark:ring-slate-700 shadow-sm overflow-hidden select-text shrink-0 self-start"
        >
        <canvas ref={canvasRef} className="block" />

        {/* Coordinate Highlight Layer */}
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none z-[1]"
        >
          {pageQuotations.map((q) => {
            const colorCfg = getHighlightColorOption(q.color);
            const isSelected = q.id === selectedQuotationId;
            return (
              <React.Fragment key={q.id}>
                {q.location.rects.map((rect, idx) => (
                  <div
                    key={`${q.id}-${idx}`}
                    data-pdf-quotation-id={idx === 0 ? q.id : undefined}
                    style={{
                      left: `${rect.x * 100}%`,
                      top: `${rect.y * 100}%`,
                      width: `${rect.width * 100}%`,
                      height: `${rect.height * 100}%`,
                      backgroundColor: colorCfg.swatchHex,
                      opacity: isSelected ? 0.37 : 0.27,
                      boxShadow: isSelected
                        ? `0 0 0 1.5px ${colorCfg.underlineHex}cc`
                        : undefined,
                    }}
                    className="absolute rounded-[2px] mix-blend-multiply transition-opacity"
                  />
                ))}
              </React.Fragment>
            );
          })}

          {pageSearchMatches.map((m) => {
            const isActive = m.matchIndex === activeSearchMatchIndex;
            const rects = exactMatchRects.get(m.matchIndex) ?? m.rects;
            return (
              <React.Fragment key={`sm-${m.matchIndex}`}>
                {rects.map((rect, idx) => (
                  <div
                    key={`sm-${m.matchIndex}-${idx}`}
                    data-pdf-search-match-index={idx === 0 ? m.matchIndex : undefined}
                    style={{
                      left: `${rect.x * 100}%`,
                      top: `${rect.y * 100}%`,
                      width: `${rect.width * 100}%`,
                      height: `${rect.height * 100}%`,
                      backgroundColor: isActive ? '#fb923c' : '#fde047',
                      opacity: isActive ? 0.42 : 0.28,
                      boxShadow: isActive ? '0 0 0 1.5px #ea580ccc' : undefined,
                    }}
                    className="absolute rounded-[2px] mix-blend-multiply transition-opacity"
                  />
                ))}
              </React.Fragment>
            );
          })}
        </div>

          {/* Selectable Transparent PDF Text Layer */}
          <div ref={textLayerRef} className="textLayer" />
        </div>

        {/* Tablet/Desktop right-side coding & memo margin gutter (slightly overlapping right PDF margin) */}
        {hasAnyDocumentAnnotations && (
          <div
            ref={gutterRef}
            style={{ minHeight: `${rowMinHeight}px` }}
            className="hidden md:block relative shrink-0 w-[160px] lg:w-[192px] xl:w-[216px] -ml-7 lg:-ml-10 z-[5] pointer-events-none"
          >
            {orderedPageQuotations.map((q) => {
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

      <span
        style={{ width: `${widthPx}px` }}
        className="text-center text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums mt-1.5 mb-5"
      >
        Página {pageNumber}
      </span>
    </div>
  );
}

export function PdfViewer({
  projectId,
  source,
  quotations,
  codes,
  quotationCodes = [],
  memos = [],
  selectedQuotationId,
  scrollTrigger,
  onSelectQuotation,
}: PdfViewerProps) {
  const { showToast } = useToast();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageSizes, setPageSizes] = useState<PageBaseSize[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingPdf, setLoadingPdf] = useState(true);

  const [scale, setScale] = useState<number>(1.15);
  const [viewMode, setViewMode] = useState<'pdf' | 'text'>('pdf');
  const [fontMode, setFontMode] = useState<'sans' | 'serif'>('serif');
  const [fontSize, setFontSize] = useState<number>(16);
  const [stripHeadersFooters, setStripHeadersFooters] = useState(true);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pendingSelection, setPendingSelection] =
    useState<PendingPdfSelection | null>(null);
  const [quickCodeId, setQuickCodeId] = useState<string>('');
  const [activeMemoModal, setActiveMemoModal] = useState<{
    memo: Memo;
    quotation: Quotation;
  } | null>(null);
  const [mobileCitationId, setMobileCitationId] = useState<string | null>(null);
  const pendingScrollPageRef = useRef<number | null>(null);

  // In-document PDF search & clean text state (built lazily in a single pass)
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [searchFocusTrigger, setSearchFocusTrigger] = useState(0);
  const [indexingText, setIndexingText] = useState(false);
  const [indexedPages, setIndexedPages] = useState<PdfPageTextIndex[]>([]);
  const [rawCleanPages, setRawCleanPages] = useState<PdfRawPageLines[]>([]);
  const activeSourceIdRef = useRef<string>(source.id);
  activeSourceIdRef.current = source.id;
  const indexedSourceIdRef = useRef<string | null>(null);
  const indexingPromiseRef = useRef<Promise<PdfPageTextIndex[]> | null>(null);

  // Load PDF document from stored base64 content
  useEffect(() => {
    let cancelled = false;
    let docInstance: PDFDocumentProxy | null = null;
    const loadingTask = (() => {
      try {
        const bytes = base64DataUrlToUint8Array(source.content);
        return pdfjsLib.getDocument({ data: bytes });
      } catch {
        return null;
      }
    })();

    setLoadingPdf(true);
    setLoadError(null);
    setPdfDoc(null);
    setPageSizes([]);
    setCurrentPage(1);
    setViewMode('pdf');
    setPendingSelection(null);
    setSearchQuery('');
    setActiveMatchIndex(0);
    setIndexedPages([]);
    setRawCleanPages([]);
    setIndexingText(false);
    pendingScrollPageRef.current = null;
    indexedSourceIdRef.current = null;
    indexingPromiseRef.current = null;

    if (!loadingTask) {
      setLoadingPdf(false);
      setLoadError('El archivo PDF almacenado tiene un formato inválido.');
      return;
    }

    loadingTask.promise
      .then(async (doc) => {
        if (cancelled) {
          await loadingTask.destroy();
          return;
        }
        docInstance = doc;
        const sizes: PageBaseSize[] = [];
        for (let p = 1; p <= doc.numPages; p++) {
          const page = await doc.getPage(p);
          const vp = page.getViewport({ scale: 1 });
          sizes.push({
            width: vp.width,
            height: vp.height,
            userUnit: vp.userUnit || 1,
          });
        }
        if (cancelled) {
          await loadingTask.destroy();
          return;
        }
        // Auto-fit page width on mobile viewports so the full page is readable without horizontal clipping
        if (
          sizes.length > 0 &&
          typeof window !== 'undefined' &&
          window.innerWidth < 768
        ) {
          const availableWidth =
            scrollContainerRef.current?.clientWidth || window.innerWidth;
          const fitScale = Math.max(
            0.4,
            Math.min(1.15, (availableWidth - 16) / sizes[0].width)
          );
          setScale(Number(fitScale.toFixed(2)));
        }
        setPageSizes(sizes);
        setPdfDoc(doc);
        setLoadingPdf(false);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadingPdf(false);
          setLoadError(
            'No se pudo abrir este PDF. Verificá que no esté dañado o cifrado.'
          );
        }
      });

    return () => {
      cancelled = true;
      docInstance?.cleanup().catch(() => {});
      loadingTask.destroy().catch(() => {});
    };
  }, [source.id, source.content]);

  // Dismiss floating highlight bar on Escape or outside click
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingSelection(null);
        window.getSelection()?.removeAllRanges();
      }
    };
    const handleMouseDown = (e: MouseEvent) => {
      if (toolbarRef.current?.contains(e.target as Node)) return;
      setPendingSelection(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleMouseDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, []);

  // Lazily build zoom-independent search index AND structured clean-text lines in a single pass
  const ensurePdfTextIndexed = useCallback(async () => {
    if (!pdfDoc) return [];
    if (
      indexedSourceIdRef.current === source.id &&
      indexedPages.length > 0 &&
      rawCleanPages.length > 0
    ) {
      return indexedPages;
    }
    if (indexingPromiseRef.current) {
      return indexingPromiseRef.current;
    }

    const activeSourceId = source.id;
    setIndexingText(true);
    const promise = (async () => {
      const built: PdfPageTextIndex[] = [];
      const builtRawPages: PdfRawPageLines[] = [];
      for (let p = 1; p <= pdfDoc.numPages; p++) {
        if (activeSourceIdRef.current !== activeSourceId) break;
        const page = await pdfDoc.getPage(p);
        const vp = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const rawItems: PdfCachedTextItem[] = [];
        for (const it of content.items) {
          if ('str' in it) {
            rawItems.push({
              str: it.str,
              transform: it.transform,
              width: it.width,
              height: it.height,
              hasEOL: Boolean(it.hasEOL),
            });
          }
        }
        built.push(buildPdfPageTextIndex(p, rawItems, vp));
        builtRawPages.push({
          pageNumber: p,
          lines: extractStructuredLinesFromPdfItems(rawItems, vp),
        });
      }
      if (activeSourceIdRef.current === activeSourceId) {
        indexedSourceIdRef.current = activeSourceId;
        setIndexedPages(built);
        setRawCleanPages(builtRawPages);
      }
      return built;
    })();

    indexingPromiseRef.current = promise;
    try {
      return await promise;
    } catch {
      return [];
    } finally {
      if (indexingPromiseRef.current === promise) {
        indexingPromiseRef.current = null;
        setIndexingText(false);
      }
    }
  }, [pdfDoc, source.id, indexedPages, rawCleanPages]);

  const cleanDoc = useMemo(() => {
    if (rawCleanPages.length === 0) return null;
    return buildCleanPdfDocument(rawCleanPages, { stripHeadersFooters });
  }, [rawCleanPages, stripHeadersFooters]);

  // Open search bar with Ctrl+F / Cmd+F
  useEffect(() => {
    if (!pdfDoc || loadingPdf) return;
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
        void ensurePdfTextIndexed();
      }
    };
    window.addEventListener('keydown', handleFindShortcut);
    return () => window.removeEventListener('keydown', handleFindShortcut);
  }, [pdfDoc, loadingPdf, ensurePdfTextIndexed]);

  // Compute matches across all indexed PDF pages (coordinate mode)
  const pdfSearchMatches = useMemo(() => {
    if (
      viewMode !== 'pdf' ||
      !isSearchOpen ||
      !searchQuery ||
      indexedPages.length === 0
    ) {
      return [];
    }
    return findPdfMatches(indexedPages, searchQuery, {
      caseSensitive: searchCaseSensitive,
    });
  }, [viewMode, isSearchOpen, searchQuery, indexedPages, searchCaseSensitive]);

  const searchMatchesByPage = useMemo(() => {
    const map = new Map<number, PdfSearchMatch[]>();
    for (const m of pdfSearchMatches) {
      const list = map.get(m.pageNumber) ?? [];
      list.push(m);
      map.set(m.pageNumber, list);
    }
    return map;
  }, [pdfSearchMatches]);

  // Compute matches across extracted clean text blocks (clean text mode)
  const cleanSearchInfo = useMemo(() => {
    const blockMatchesMap = new Map<string, CleanPdfBlockMatches>();
    const matchPages: number[] = [];
    if (viewMode !== 'text' || !isSearchOpen || !searchQuery || !cleanDoc) {
      return { blockMatchesMap, matchPages, total: 0 };
    }

    let runningIndex = 0;
    for (const page of cleanDoc.pages) {
      for (const block of page.blocks) {
        const hits = findDocumentMatches(block.text, searchQuery, {
          caseSensitive: searchCaseSensitive,
        });
        if (hits.length > 0) {
          blockMatchesMap.set(block.id, {
            baseMatchIndex: runningIndex,
            matches: hits,
          });
          for (let i = 0; i < hits.length; i++) {
            matchPages.push(page.pageNumber);
          }
          runningIndex += hits.length;
        }
      }
    }

    return { blockMatchesMap, matchPages, total: runningIndex };
  }, [viewMode, isSearchOpen, searchQuery, cleanDoc, searchCaseSensitive]);

  const totalSearchMatches =
    viewMode === 'text' ? cleanSearchInfo.total : pdfSearchMatches.length;

  const clampedMatchIndex =
    totalSearchMatches === 0
      ? 0
      : Math.min(activeMatchIndex, totalSearchMatches - 1);

  useEffect(() => {
    setActiveMatchIndex(0);
  }, [searchQuery, searchCaseSensitive, viewMode, source.id]);

  // Sync page scroll when toggling between PDF and clean text views
  useEffect(() => {
    const targetPage = pendingScrollPageRef.current;
    if (!targetPage || !scrollContainerRef.current) return;
    if (viewMode === 'text' && (!cleanDoc || indexingText)) return;
    if (viewMode === 'pdf' && (loadingPdf || !pdfDoc)) return;

    const selector =
      viewMode === 'text'
        ? `[data-clean-pdf-page="${targetPage}"]`
        : `[data-pdf-page="${targetPage}"]`;
    const el = scrollContainerRef.current.querySelector(selector);
    if (el) {
      pendingScrollPageRef.current = null;
      el.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
  }, [viewMode, cleanDoc, indexingText, loadingPdf, pdfDoc]);

  // Scroll smoothly to active search match in both PDF and clean text modes
  useEffect(() => {
    if (
      !isSearchOpen ||
      totalSearchMatches === 0 ||
      !scrollContainerRef.current
    ) {
      return;
    }

    if (viewMode === 'text') {
      const targetPage = cleanSearchInfo.matchPages[clampedMatchIndex];
      if (targetPage) setCurrentPage(targetPage);
      const matchEl = scrollContainerRef.current.querySelector(
        `[data-clean-pdf-match-index="${clampedMatchIndex}"]`
      );
      if (matchEl) {
        matchEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    const target = pdfSearchMatches[clampedMatchIndex];
    if (!target) return;
    setCurrentPage(target.pageNumber);

    const matchEl = scrollContainerRef.current.querySelector(
      `[data-pdf-search-match-index="${target.matchIndex}"]`
    );
    if (matchEl) {
      matchEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const pageEl = scrollContainerRef.current.querySelector(
      `[data-pdf-page="${target.pageNumber}"]`
    );
    if (pageEl) {
      pageEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [
    clampedMatchIndex,
    totalSearchMatches,
    pdfSearchMatches,
    cleanSearchInfo.matchPages,
    viewMode,
    isSearchOpen,
  ]);

  const handleOpenSearch = () => {
    if (!pdfDoc) return;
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
    void ensurePdfTextIndexed();
  };

  const handleCloseSearch = () => {
    setIsSearchOpen(false);
    setSearchQuery('');
    setActiveMatchIndex(0);
  };

  const handlePrevMatch = () => {
    if (totalSearchMatches === 0) return;
    setActiveMatchIndex(
      (prev) => (prev - 1 + totalSearchMatches) % totalSearchMatches
    );
  };

  const handleNextMatch = () => {
    if (totalSearchMatches === 0) return;
    setActiveMatchIndex((prev) => (prev + 1) % totalSearchMatches);
  };

  const handleSwitchViewMode = (mode: 'pdf' | 'text', targetPage?: number) => {
    const pageToKeep = targetPage ?? currentPage;
    setPendingSelection(null);
    setCurrentPage(pageToKeep);
    pendingScrollPageRef.current = pageToKeep;
    setViewMode(mode);
    if (mode === 'text' && rawCleanPages.length === 0) {
      void ensurePdfTextIndexed();
    }
  };

  const handleCopyCleanText = async () => {
    if (!cleanDoc) return;
    const formatted = formatCleanPdfAsText(cleanDoc, source.title);
    try {
      await navigator.clipboard.writeText(formatted);
      showToast('Texto limpio copiado al portapapeles', { variant: 'success' });
    } catch {
      showToast('No se pudo copiar el texto al portapapeles', {
        variant: 'error',
      });
    }
  };

  const handleDownloadCleanText = async () => {
    if (!cleanDoc) return;
    const formatted = formatCleanPdfAsText(cleanDoc, source.title);
    const safeName = source.title
      .replace(/\.pdf$/i, '')
      .replace(/[<>:"/\\|?*]+/g, '_')
      .trim();
    try {
      const targetFilename = `${safeName || 'documento'}_texto.txt`;
      const res = await saveTextFilePlatform({
        filename: targetFilename,
        content: formatted,
        mimeType: 'text/plain;charset=utf-8',
        filters: [{ name: 'Texto plano', extensions: ['txt'] }],
      });
      if (!res.canceled) {
        showToast('Texto limpio exportado', {
          description: res.filePath ? res.filePath.split(/[/\\]/).pop() : targetFilename,
          variant: 'success',
        });
      }
    } catch {
      showToast('No se pudo exportar el archivo .txt', { variant: 'error' });
    }
  };

  const handleCleanTextSelected = useCallback(
    (page: number, text: string, boundingRect: DOMRect) => {
      // Try matching selected text against the PDF page index so highlights also appear in PDF mode
      let matchedRects: PdfRect[] = [];
      const pageIdx = indexedPages.find((p) => p.pageNumber === page);
      if (pageIdx && text.length <= 400) {
        const hits = findPdfMatches([pageIdx], text, { caseSensitive: false });
        if (hits.length > 0) {
          matchedRects = hits[0].rects;
        }
      }
      setPendingSelection({
        page,
        rects: matchedRects,
        text,
        anchorRect: {
          top: boundingRect.top,
          bottom: boundingRect.bottom,
          left: boundingRect.left,
          right: boundingRect.right,
          width: boundingRect.width,
          height: boundingRect.height,
        },
      });
    },
    [indexedPages]
  );

  // Group quotations by PDF page
  const quotationsByPage = useMemo(() => {
    const map = new Map<number, Array<Quotation & { location: PdfLocation }>>();
    for (const q of quotations) {
      if (isPdfLocation(q.location)) {
        const typed = q as Quotation & { location: PdfLocation };
        const list = map.get(typed.location.page) ?? [];
        list.push(typed);
        map.set(typed.location.page, list);
      }
    }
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

  const hasAnyDocumentAnnotations = quotationsByPage.size > 0;

  const mobileCitation = useMemo(
    () =>
      mobileCitationId
        ? quotations.find((q) => q.id === mobileCitationId) ?? null
        : null,
    [mobileCitationId, quotations]
  );

  const activeHighlightId = mobileCitationId ?? selectedQuotationId;

  const handleHighlightClick = useCallback(
    (quotationId: string | null) => {
      if (
        quotationId &&
        typeof window !== 'undefined' &&
        window.innerWidth < 768
      ) {
        setMobileCitationId(quotationId);
        return;
      }
      setMobileCitationId(null);
      onSelectQuotation(quotationId);
    },
    [onSelectQuotation]
  );

  const handleOpenMemoModal = useCallback(
    (memo: Memo, quotation: Quotation) => {
      setMobileCitationId(null);
      if (typeof window === 'undefined' || window.innerWidth >= 768) {
        onSelectQuotation(quotation.id);
      }
      setActiveMemoModal({ memo, quotation });
    },
    [onSelectQuotation]
  );

  const lastScrolledKeyRef = useRef<string>('');

  // Scroll to selected PDF quotation when clicked in right panel (including after cross-document load)
  useEffect(() => {
    if (
      !selectedQuotationId ||
      !scrollContainerRef.current ||
      loadingPdf ||
      !pdfDoc ||
      pageSizes.length === 0
    ) {
      return;
    }

    const scrollKey = `${source.id}:${selectedQuotationId}:${scrollTrigger}:${viewMode}`;
    if (lastScrolledKeyRef.current === scrollKey) return;

    const targetQuotation = quotations.find((q) => q.id === selectedQuotationId);
    if (!targetQuotation || !isPdfLocation(targetQuotation.location)) return;

    lastScrolledKeyRef.current = scrollKey;
    setCurrentPage(targetQuotation.location.page);

    if (viewMode === 'text') {
      const cleanMarkEl = scrollContainerRef.current.querySelector(
        `[data-clean-pdf-quote-ids~="${selectedQuotationId}"]`
      );
      if (cleanMarkEl) {
        cleanMarkEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      const cleanPageEl = scrollContainerRef.current.querySelector(
        `[data-clean-pdf-page="${targetQuotation.location.page}"]`
      );
      if (cleanPageEl) {
        cleanPageEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return;
    }

    const highlightEl = scrollContainerRef.current.querySelector(
      `[data-pdf-quotation-id="${selectedQuotationId}"]`
    );
    if (highlightEl) {
      highlightEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const pageEl = scrollContainerRef.current.querySelector(
      `[data-pdf-page="${targetQuotation.location.page}"]`
    );
    if (pageEl) {
      pageEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [
    selectedQuotationId,
    scrollTrigger,
    quotations,
    source.id,
    loadingPdf,
    pdfDoc,
    pageSizes.length,
    viewMode,
  ]);

  const jumpToPage = useCallback(
    (targetPage: number) => {
      if (!pdfDoc || !scrollContainerRef.current) return;
      const clamped = Math.max(1, Math.min(pdfDoc.numPages, targetPage));
      setCurrentPage(clamped);
      const selector =
        viewMode === 'text'
          ? `[data-clean-pdf-page="${clamped}"]`
          : `[data-pdf-page="${clamped}"]`;
      const pageEl = scrollContainerRef.current.querySelector(selector);
      if (pageEl) {
        pageEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [pdfDoc, viewMode]
  );

  const handleTextSelected = useCallback(
    (page: number, rects: PdfRect[], text: string, boundingRect: DOMRect) => {
      setPendingSelection({
        page,
        rects,
        text,
        anchorRect: {
          top: boundingRect.top,
          bottom: boundingRect.bottom,
          left: boundingRect.left,
          right: boundingRect.right,
          width: boundingRect.width,
          height: boundingRect.height,
        },
      });
    },
    []
  );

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

  const handleCreatePdfHighlight = async (
    color: HighlightColorId,
    memo?: ToolbarMemoDraft,
    overrideCodeId?: string
  ) => {
    if (!pendingSelection) return;
    try {
      const created = await createQuotation({
        projectId,
        sourceId: source.id,
        selectedText: pendingSelection.text,
        color,
        location: {
          page: pendingSelection.page,
          rects: pendingSelection.rects,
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
        memo
          ? 'Cita PDF resaltada y memo guardado'
          : 'Cita PDF resaltada y guardada',
        { variant: 'success' }
      );
    } catch {
      showToast('No se pudo guardar la cita del PDF', { variant: 'error' });
    }
  };

  return (
    <section className="flex-1 flex flex-col h-full min-w-0 bg-slate-100/70 dark:bg-slate-950 relative">
      {/* PDF Toolbar */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-2 sm:px-5 py-1.5 sm:py-2.5 flex items-center justify-between gap-2 sm:gap-4 shrink-0 overflow-hidden">
        <div className="hidden sm:flex min-w-0 items-center gap-3">
          <h2
            className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate"
            title={source.title}
          >
            {source.title}
          </h2>
          <span className="hidden md:inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
            <span>PDF</span>
            {pdfDoc && (
              <>
                <span aria-hidden="true">·</span>
                <span>{pdfDoc.numPages} pág.</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>
              {quotations.length} {quotations.length === 1 ? 'cita' : 'citas'}
            </span>
          </span>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-1 sm:gap-2 w-full sm:w-auto min-w-0">
          {/* PDF / Clean Text mode toggle */}
          {pdfDoc && (
            <div className="inline-flex p-0.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md shrink-0">
              <button
                type="button"
                onClick={() => handleSwitchViewMode('pdf')}
                title="Ver páginas originales del PDF"
                className={`inline-flex items-center gap-1 px-1.5 sm:px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  viewMode === 'pdf'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <FileText className="w-3 h-3 shrink-0" />
                PDF
              </button>
              <button
                type="button"
                onClick={() => handleSwitchViewMode('text')}
                title="Ver texto extraído limpio"
                className={`inline-flex items-center gap-1 px-1.5 sm:px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  viewMode === 'text'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <AlignLeft className="w-3 h-3 shrink-0" />
                Texto
              </button>
            </div>
          )}

          {/* In-document PDF search toggle */}
          {pdfDoc && (
            <button
              type="button"
              onClick={handleOpenSearch}
              title="Buscar en el PDF (Ctrl+F)"
              aria-label="Buscar en el PDF"
              className={`inline-flex items-center gap-1.5 p-1.5 sm:px-2.5 sm:py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                isSearchOpen
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Buscar</span>
            </button>
          )}

          {/* Page navigation */}
          {pdfDoc && (
            <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => jumpToPage(currentPage - 1)}
                disabled={currentPage <= 1}
                aria-label="Página anterior"
                className="p-1 sm:p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700 rounded-l-md disabled:opacity-35"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-1 sm:px-2 text-[10px] sm:text-[11px] font-mono text-slate-700 dark:text-slate-200 tabular-nums whitespace-nowrap">
                {currentPage}/{pdfDoc.numPages}
              </span>
              <button
                type="button"
                onClick={() => jumpToPage(currentPage + 1)}
                disabled={currentPage >= pdfDoc.numPages}
                aria-label="Página siguiente"
                className="p-1 sm:p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700 rounded-r-md disabled:opacity-35"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {viewMode === 'pdf' ? (
            /* Zoom controls */
            <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800 shrink-0">
              <button
                type="button"
                onClick={() =>
                  setScale((s) => Math.max(0.4, Number((s - 0.15).toFixed(2))))
                }
                aria-label="Alejar zoom"
                className="p-1 sm:p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700 rounded-l-md"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="px-1 sm:px-2 text-[10px] sm:text-[11px] font-mono text-slate-700 dark:text-slate-200 tabular-nums whitespace-nowrap">
                {Math.round(scale * 100)}%
              </span>
              <button
                type="button"
                onClick={() =>
                  setScale((s) => Math.min(2.0, Number((s + 0.15).toFixed(2))))
                }
                aria-label="Acercar zoom"
                className="p-1 sm:p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700 rounded-r-md"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            /* Reading typography controls */
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  setFontMode((prev) => (prev === 'serif' ? 'sans' : 'serif'))
                }
                title="Cambiar tipografía de lectura"
                aria-label="Cambiar tipografía de lectura"
                className="inline-flex items-center gap-1 p-1.5 sm:px-2 sm:py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
              >
                <Type className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {fontMode === 'serif' ? 'Serif' : 'Sans'}
                </span>
              </button>
              <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setFontSize((s) => Math.max(13, s - 1))}
                  aria-label="Reducir tamaño de texto"
                  className="p-1 sm:p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700 rounded-l-md"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span className="px-1.5 sm:px-2 text-[10px] sm:text-[11px] font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                  {fontSize}
                </span>
                <button
                  type="button"
                  onClick={() => setFontSize((s) => Math.min(22, s + 1))}
                  aria-label="Aumentar tamaño de texto"
                  className="p-1 sm:p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700 rounded-r-md"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Docked In-Document PDF Search Bar */}
      {isSearchOpen && pdfDoc && (
        <DocumentSearchBar
          query={searchQuery}
          onQueryChange={(val) => {
            setSearchQuery(val);
            if (val && indexedPages.length === 0 && !indexingText) {
              void ensurePdfTextIndexed();
            }
          }}
          totalMatches={totalSearchMatches}
          activeMatchIndex={clampedMatchIndex}
          onPrev={handlePrevMatch}
          onNext={handleNextMatch}
          caseSensitive={searchCaseSensitive}
          onToggleCaseSensitive={() => setSearchCaseSensitive((v) => !v)}
          onClose={handleCloseSearch}
          focusTrigger={searchFocusTrigger}
          isSearching={indexingText}
          placeholder={
            viewMode === 'text'
              ? 'Buscar en el texto limpio del PDF...'
              : 'Buscar en este PDF...'
          }
        />
      )}

      {/* Subtle hint bar (hidden on mobile unless a citation is selected to maximize reading area) */}
      <div
        className={`bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200/70 dark:border-slate-800 px-3 sm:px-5 py-1 sm:py-1.5 items-center justify-end sm:justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 shrink-0 ${
          selectedQuotationId ? 'flex' : 'hidden sm:flex'
        }`}
      >
        <span className="hidden sm:inline-flex items-center gap-1.5 truncate">
          <Highlighter className="w-3 h-3 text-slate-400 dark:text-slate-500 shrink-0" />
          <span className="truncate">
            {viewMode === 'text'
              ? 'Vista de lectura limpia: seleccioná texto para crear citas vinculadas a su página.'
              : 'Seleccioná texto sobre cualquier página del PDF para resaltarlo por coordenadas.'}
          </span>
        </span>
        {selectedQuotationId && (
          <button
            type="button"
            onClick={() => onSelectQuotation(null)}
            className="text-blue-600 dark:text-blue-400 hover:underline font-medium whitespace-nowrap shrink-0"
          >
            Quitar selección de cita
          </button>
        )}
      </div>

      {/* PDF Pages / Clean Text Scroll Viewport */}
      <div
        ref={scrollContainerRef}
        className={`@container flex-1 overflow-auto qda-scroll relative px-2 sm:px-6 ${
          viewMode === 'text' ? 'py-3 sm:py-8' : 'py-3 sm:py-6'
        }`}
      >
        {/* Floating Highlight Toolbar */}
        {pendingSelection && (
          <HighlightToolbar
            anchorRect={pendingSelection.anchorRect}
            scrollContainerRef={scrollContainerRef}
            toolbarRef={toolbarRef}
            title={`Resaltar cita (Pág. ${pendingSelection.page})`}
            charCount={pendingSelection.text.length}
            codes={codes}
            quickCodeId={quickCodeId}
            onQuickCodeChange={setQuickCodeId}
            onCreateCode={handleCreateCodeForHighlight}
            onSelectColor={handleCreatePdfHighlight}
            onDismiss={() => setPendingSelection(null)}
          />
        )}

        {loadingPdf ? (
          <div className="max-w-2xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Renderizando documento PDF...
            </p>
          </div>
        ) : loadError ? (
          <div className="max-w-md mx-auto bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 rounded-xl p-8 text-center">
            <FileWarning className="w-8 h-8 text-red-500 mx-auto" />
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-3">
              No se pudo mostrar el PDF
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
              {loadError}
            </p>
          </div>
        ) : viewMode === 'text' ? (
          <PdfCleanTextView
            cleanDoc={cleanDoc}
            loading={indexingText && !cleanDoc}
            fontMode={fontMode}
            fontSize={fontSize}
            stripHeadersFooters={stripHeadersFooters}
            onToggleStripHeadersFooters={() =>
              setStripHeadersFooters((v) => !v)
            }
            quotations={quotations}
            codes={codes}
            quotationCodes={quotationCodes}
            memos={memos}
            selectedQuotationId={activeHighlightId}
            onSelectQuotation={handleHighlightClick}
            onOpenMemo={handleOpenMemoModal}
            blockMatchesMap={cleanSearchInfo.blockMatchesMap}
            activeMatchIndex={
              isSearchOpen && cleanSearchInfo.total > 0
                ? clampedMatchIndex
                : -1
            }
            onOpenPdfPage={(pageNum) => handleSwitchViewMode('pdf', pageNum)}
            onCopyText={handleCopyCleanText}
            onDownloadText={handleDownloadCleanText}
            onTextSelected={handleCleanTextSelected}
            onPageVisible={setCurrentPage}
          />
        ) : (
          pdfDoc && (
            <div className="w-fit min-w-full flex flex-col items-center">
              {pageSizes.map((size, idx) => {
                const pageNumber = idx + 1;
                return (
                  <PdfPageView
                    key={`${source.id}-p-${pageNumber}`}
                    pdfDoc={pdfDoc}
                    pageNumber={pageNumber}
                    baseSize={size}
                    scale={scale}
                    scrollRoot={scrollContainerRef.current}
                    pageQuotations={quotationsByPage.get(pageNumber) ?? []}
                    codesByQuotationId={codesByQuotationId}
                    memosByQuotationId={memosByQuotationId}
                    hasAnyDocumentAnnotations={hasAnyDocumentAnnotations}
                    selectedQuotationId={activeHighlightId}
                    pageSearchMatches={searchMatchesByPage.get(pageNumber) ?? []}
                    activeSearchMatchIndex={
                      isSearchOpen && pdfSearchMatches.length > 0
                        ? clampedMatchIndex
                        : -1
                    }
                    searchQuery={isSearchOpen ? searchQuery : ''}
                    searchCaseSensitive={searchCaseSensitive}
                    onTextSelected={handleTextSelected}
                    onSelectQuotation={handleHighlightClick}
                    onOpenMemo={handleOpenMemoModal}
                    onPageVisible={setCurrentPage}
                  />
                );
              })}
            </div>
          )
        )}
      </div>

      <MobileCitationModal
        quotation={mobileCitation}
        codes={
          mobileCitation ? codesByQuotationId.get(mobileCitation.id) ?? [] : []
        }
        memos={
          mobileCitation ? memosByQuotationId.get(mobileCitation.id) ?? [] : []
        }
        onClose={() => setMobileCitationId(null)}
        onOpenMemo={handleOpenMemoModal}
        onOpenInPanel={(quotationId) => {
          setMobileCitationId(null);
          onSelectQuotation(quotationId);
        }}
      />

      <MemoQuickModal
        memo={activeMemoModal?.memo ?? null}
        quotation={activeMemoModal?.quotation ?? null}
        projectId={projectId}
        onClose={() => setActiveMemoModal(null)}
      />
    </section>
  );
}
