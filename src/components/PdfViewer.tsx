import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FileWarning,
  Highlighter,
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
  type PdfLocation,
  type PdfRect,
  type Quotation,
  type Source,
} from '../types/qda';
import {
  HighlightToolbar,
  type SelectionAnchorRect,
  type ToolbarMemoDraft,
} from './HighlightToolbar';
import { useToast } from './ToastProvider';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfViewerProps {
  projectId: string;
  source: Source;
  quotations: Quotation[];
  codes: Code[];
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
  selectedQuotationId: string | null;
  onTextSelected: (
    page: number,
    rects: PdfRect[],
    text: string,
    boundingRect: DOMRect
  ) => void;
  onSelectQuotation: (quotationId: string | null) => void;
  onPageVisible: (pageNumber: number) => void;
}

function PdfPageView({
  pdfDoc,
  pageNumber,
  baseSize,
  scale,
  scrollRoot,
  pageQuotations,
  selectedQuotationId,
  onTextSelected,
  onSelectQuotation,
  onPageVisible,
}: PdfPageViewProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const [isNearViewport, setIsNearViewport] = useState(pageNumber <= 2);

  const widthPx = Math.round(baseSize.width * scale);
  const heightPx = Math.round(baseSize.height * scale);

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

  return (
    <div className="flex flex-col items-center">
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
        className="relative bg-white ring-1 ring-slate-200 dark:ring-slate-700 shadow-sm overflow-hidden select-text"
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
                      opacity: isSelected ? 0.62 : 0.45,
                      boxShadow: isSelected
                        ? `0 0 0 2px ${colorCfg.underlineHex}`
                        : undefined,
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

      <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums mt-1.5 mb-5">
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
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pendingSelection, setPendingSelection] =
    useState<PendingPdfSelection | null>(null);
  const [quickCodeId, setQuickCodeId] = useState<string>('');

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
    setPendingSelection(null);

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

    const scrollKey = `${source.id}:${selectedQuotationId}:${scrollTrigger}`;
    if (lastScrolledKeyRef.current === scrollKey) return;

    const targetQuotation = quotations.find((q) => q.id === selectedQuotationId);
    if (!targetQuotation || !isPdfLocation(targetQuotation.location)) return;

    lastScrolledKeyRef.current = scrollKey;
    setCurrentPage(targetQuotation.location.page);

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
  ]);

  const jumpToPage = useCallback(
    (targetPage: number) => {
      if (!pdfDoc || !scrollContainerRef.current) return;
      const clamped = Math.max(1, Math.min(pdfDoc.numPages, targetPage));
      setCurrentPage(clamped);
      const pageEl = scrollContainerRef.current.querySelector(
        `[data-pdf-page="${clamped}"]`
      );
      if (pageEl) {
        pageEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [pdfDoc]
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
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-2.5 flex items-center justify-between gap-4 shrink-0">
        <div className="min-w-0 flex items-center gap-3">
          <h2
            className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate"
            title={source.title}
          >
            {source.title}
          </h2>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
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

        <div className="flex items-center gap-2 shrink-0">
          {/* Page navigation */}
          {pdfDoc && (
            <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800">
              <button
                type="button"
                onClick={() => jumpToPage(currentPage - 1)}
                disabled={currentPage <= 1}
                aria-label="Página anterior"
                className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700 rounded-l-md disabled:opacity-35"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 text-[11px] font-mono text-slate-700 dark:text-slate-200 tabular-nums whitespace-nowrap">
                {currentPage} / {pdfDoc.numPages}
              </span>
              <button
                type="button"
                onClick={() => jumpToPage(currentPage + 1)}
                disabled={currentPage >= pdfDoc.numPages}
                aria-label="Página siguiente"
                className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700 rounded-r-md disabled:opacity-35"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Zoom controls */}
          <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800">
            <button
              type="button"
              onClick={() =>
                setScale((s) => Math.max(0.75, Number((s - 0.15).toFixed(2))))
              }
              aria-label="Alejar zoom"
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700 rounded-l-md"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-[11px] font-mono text-slate-700 dark:text-slate-200 tabular-nums whitespace-nowrap">
              {Math.round(scale * 100)}%
            </span>
            <button
              type="button"
              onClick={() =>
                setScale((s) => Math.min(2.0, Number((s + 0.15).toFixed(2))))
              }
              aria-label="Acercar zoom"
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700 rounded-r-md"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Subtle hint bar */}
      <div className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200/70 dark:border-slate-800 px-5 py-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
        <span className="inline-flex items-center gap-1.5">
          <Highlighter className="w-3 h-3 text-slate-400 dark:text-slate-500" />
          Seleccioná texto sobre cualquier página del PDF para resaltarlo por
          coordenadas.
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

      {/* PDF Pages Scroll Viewport */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-auto qda-scroll relative px-4 sm:px-8 py-6"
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
        ) : (
          pdfDoc && (
            <div className="flex flex-col items-center">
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
                    selectedQuotationId={selectedQuotationId}
                    onTextSelected={handleTextSelected}
                    onSelectQuotation={onSelectQuotation}
                    onPageVisible={setCurrentPage}
                  />
                );
              })}
            </div>
          )
        )}
      </div>
    </section>
  );
}
