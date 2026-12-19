import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ChevronUp,
  GripHorizontal,
  Highlighter,
  Image as ImageIcon,
  Maximize2,
  Plus,
  StickyNote,
  Tag,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  createCode,
  createOrUpdateMemo,
  createQuotation,
  db,
  getMediaBlob,
  toggleQuotationCode,
  touchProject,
} from '../db/database';
import {
  CODE_SWATCH_COLORS,
  HIGHLIGHT_COLORS,
  getHighlightColorOption,
  isImageLocation,
  type Code,
  type HighlightColorId,
  type ImageLocation,
  type Quotation,
  type Source,
} from '../types/qda';
import {
  MAX_CODE_NESTING_LEVEL,
  flattenCodeTree,
  formatIndentedCodeLabel,
} from '../utils/codeHierarchy';
import { formatBytes } from '../utils/formatters';
import type { SelectionAnchorRect } from './HighlightToolbar';
import { useToast } from './ToastProvider';

interface ImageViewerProps {
  projectId: string;
  source: Source;
  quotations: Quotation[];
  codes: Code[];
  selectedQuotationId: string | null;
  scrollTrigger: number;
  onSelectQuotation: (quotationId: string | null) => void;
}

interface PendingImageSelection {
  location: ImageLocation;
  anchorRect: SelectionAnchorRect;
}

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

function formatImageRegionFallback(loc: ImageLocation): string {
  const xPct = Math.round(loc.x * 100);
  const yPct = Math.round(loc.y * 100);
  const wPct = Math.round(loc.width * 100);
  const hPct = Math.round(loc.height * 100);
  return `Región (${xPct}%, ${yPct}% · ${wPct}%×${hPct}%)`;
}

export function ImageViewer({
  projectId,
  source,
  quotations,
  codes,
  selectedQuotationId,
  scrollTrigger,
  onSelectQuotation,
}: ImageViewerProps) {
  const { showToast } = useToast();

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const imageBoxRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const relinkInputRef = useRef<HTMLInputElement>(null);
  const highlightRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Blob loading & natural dimensions
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loadingBlob, setLoadingBlob] = useState(true);
  const [missingBlob, setMissingBlob] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{
    width: number;
    height: number;
  } | null>(null);

  // Zoom state ('fit' scales cleanly to container width; numeric value zooms by factor)
  const [fitMode, setFitMode] = useState(true);
  const [zoom, setZoom] = useState(1);

  // Drag-to-select region state
  const [draftRect, setDraftRect] = useState<ImageLocation | null>(null);
  const [pendingSelection, setPendingSelection] =
    useState<PendingImageSelection | null>(null);

  // Floating popover state
  const [regionLabel, setRegionLabel] = useState('');
  const [quickCodeId, setQuickCodeId] = useState('');
  const [showNewCode, setShowNewCode] = useState(false);
  const [newCodeName, setNewCodeName] = useState('');
  const [newCodeColor, setNewCodeColor] = useState<string>(
    CODE_SWATCH_COLORS[0]
  );
  const [newCodeParentId, setNewCodeParentId] = useState('');
  const [creatingCode, setCreatingCode] = useState(false);
  const [showMemo, setShowMemo] = useState(false);
  const [memoTitle, setMemoTitle] = useState('');
  const [memoContent, setMemoContent] = useState('');
  const [savingQuote, setSavingQuote] = useState(false);

  // Draggable popover positioning
  const baseCoordsRef = useRef<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });
  const dragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const isDraggingPopoverRef = useRef(false);
  const [popoverCoords, setPopoverCoords] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const [isDraggingPopover, setIsDraggingPopover] = useState(false);

  const flatCodes = useMemo(() => flattenCodeTree(codes), [codes]);
  const validParentOptions = useMemo(
    () => flatCodes.filter((n) => n.level < MAX_CODE_NESTING_LEVEL),
    [flatCodes]
  );

  useEffect(() => {
    if (quickCodeId && !codes.some((c) => c.id === quickCodeId)) {
      setQuickCodeId('');
    }
    if (
      newCodeParentId &&
      !validParentOptions.some((n) => n.code.id === newCodeParentId)
    ) {
      setNewCodeParentId('');
    }
  }, [codes, quickCodeId, newCodeParentId, validParentOptions]);

  const imageQuotations = useMemo(
    () =>
      quotations
        .filter(
          (q): q is Quotation & { location: ImageLocation } =>
            isImageLocation(q.location)
        )
        .sort((a, b) =>
          Math.abs(a.location.y - b.location.y) < 0.03
            ? a.location.x - b.location.x
            : a.location.y - b.location.y
        ),
    [quotations]
  );

  // Load local image blob
  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;

    setLoadingBlob(true);
    setMissingBlob(false);
    setImageError(false);
    setNaturalSize(null);
    setPendingSelection(null);
    setDraftRect(null);

    getMediaBlob(source.id)
      .then((record) => {
        if (cancelled) return;
        if (record?.blob) {
          createdUrl = URL.createObjectURL(record.blob);
          setBlobUrl(createdUrl);
          setMissingBlob(false);
        } else {
          setBlobUrl(null);
          setMissingBlob(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBlobUrl(null);
          setMissingBlob(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingBlob(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [source.id]);

  // Scroll selected quotation into view
  useEffect(() => {
    if (!selectedQuotationId) return;
    const el = highlightRefs.current[selectedQuotationId];
    if (el) {
      el.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
        inline: 'center',
      });
    }
  }, [selectedQuotationId, scrollTrigger]);

  // Reset popover controls when a new selection is opened
  useEffect(() => {
    if (!pendingSelection) {
      setPopoverCoords(null);
      return;
    }
    dragOffsetRef.current = { dx: 0, dy: 0 };
    setRegionLabel('');
    setShowNewCode(false);
    setNewCodeName('');
    setNewCodeParentId('');
    setShowMemo(false);
    setMemoTitle('');
    setMemoContent('');
  }, [pendingSelection]);

  // Position popover cleanly around selection anchor
  const computePopoverCoords = useCallback(() => {
    if (!pendingSelection || isDraggingPopoverRef.current) return;
    const popoverEl = popoverRef.current;
    const containerEl = scrollContainerRef.current;
    const anchor = pendingSelection.anchorRect;

    const popW = popoverEl?.offsetWidth || 308;
    const popH = popoverEl?.offsetHeight || 230;
    const edgePad = 10;
    const gap = 10;

    const containerRect = containerEl?.getBoundingClientRect() ?? {
      top: 0,
      bottom: window.innerHeight,
      left: 0,
      right: window.innerWidth,
    };

    const visibleTop = Math.max(edgePad, containerRect.top + 4);
    const visibleBottom = Math.min(
      window.innerHeight - edgePad,
      containerRect.bottom - 4
    );

    const spaceBelow = visibleBottom - anchor.bottom;
    const spaceAbove = anchor.top - visibleTop;

    let baseTop: number;
    if (spaceBelow >= popH + gap) {
      baseTop = anchor.bottom + gap;
    } else if (spaceAbove >= popH + gap) {
      baseTop = anchor.top - popH - gap;
    } else if (spaceBelow >= spaceAbove) {
      baseTop = anchor.bottom + gap;
    } else {
      baseTop = anchor.top - popH - gap;
    }

    const maxAllowedTop = Math.max(
      edgePad,
      window.innerHeight - popH - edgePad
    );
    baseTop = Math.max(edgePad, Math.min(maxAllowedTop, baseTop));

    const desiredLeft = anchor.left + anchor.width / 2 - popW / 2;
    const maxAllowedLeft = Math.max(
      edgePad,
      window.innerWidth - popW - edgePad
    );
    const baseLeft = Math.max(edgePad, Math.min(maxAllowedLeft, desiredLeft));

    baseCoordsRef.current = { top: baseTop, left: baseLeft };

    const nextTop = Math.max(
      edgePad,
      Math.min(maxAllowedTop, baseTop + dragOffsetRef.current.dy)
    );
    const nextLeft = Math.max(
      edgePad,
      Math.min(maxAllowedLeft, baseLeft + dragOffsetRef.current.dx)
    );

    setPopoverCoords({
      top: Math.round(nextTop),
      left: Math.round(nextLeft),
    });
  }, [pendingSelection]);

  useLayoutEffect(() => {
    if (!pendingSelection) return;
    computePopoverCoords();

    const popoverEl = popoverRef.current;
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && popoverEl) {
      observer = new ResizeObserver(() => computePopoverCoords());
      observer.observe(popoverEl);
    }
    window.addEventListener('resize', computePopoverCoords);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', computePopoverCoords);
    };
  }, [pendingSelection, computePopoverCoords, showNewCode, showMemo]);

  // Dismiss popover on outside click or Escape
  useEffect(() => {
    if (!pendingSelection) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        setPendingSelection(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingSelection(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [pendingSelection]);

  const handlePopoverDragStart = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.stopPropagation();

    const startCoords = popoverCoords ?? baseCoordsRef.current;
    const startMouseX = e.clientX;
    const startMouseY = e.clientY;
    const edgePad = 10;

    isDraggingPopoverRef.current = true;
    setIsDraggingPopover(true);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const popEl = popoverRef.current;
      const popW = popEl?.offsetWidth || 308;
      const popH = popEl?.offsetHeight || 220;
      const maxTop = Math.max(edgePad, window.innerHeight - popH - edgePad);
      const maxLeft = Math.max(edgePad, window.innerWidth - popW - edgePad);

      const clampedTop = Math.max(
        edgePad,
        Math.min(maxTop, startCoords.top + (moveEvent.clientY - startMouseY))
      );
      const clampedLeft = Math.max(
        edgePad,
        Math.min(maxLeft, startCoords.left + (moveEvent.clientX - startMouseX))
      );

      dragOffsetRef.current = {
        dx: clampedLeft - baseCoordsRef.current.left,
        dy: clampedTop - baseCoordsRef.current.top,
      };
      setPopoverCoords({
        top: Math.round(clampedTop),
        left: Math.round(clampedLeft),
      });
    };

    const stopDrag = () => {
      isDraggingPopoverRef.current = false;
      setIsDraggingPopover(false);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', stopDrag);
      window.removeEventListener('blur', stopDrag);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', stopDrag);
    window.addEventListener('blur', stopDrag);
  };

  const handleImagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    const boxEl = imageBoxRef.current;
    if (!boxEl) return;

    e.preventDefault();
    setPendingSelection(null);

    const rect = boxEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const startX = clamp01((e.clientX - rect.left) / rect.width);
    const startY = clamp01((e.clientY - rect.top) / rect.height);

    let latestRect: ImageLocation = {
      x: startX,
      y: startY,
      width: 0,
      height: 0,
    };
    setDraftRect(latestRect);

    const handleMove = (moveEv: PointerEvent) => {
      const box = imageBoxRef.current?.getBoundingClientRect() ?? rect;
      const curX = clamp01((moveEv.clientX - box.left) / box.width);
      const curY = clamp01((moveEv.clientY - box.top) / box.height);
      latestRect = {
        x: Math.min(startX, curX),
        y: Math.min(startY, curY),
        width: Math.abs(curX - startX),
        height: Math.abs(curY - startY),
      };
      setDraftRect(latestRect);
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);

      const box = imageBoxRef.current?.getBoundingClientRect() ?? rect;
      const pxW = latestRect.width * box.width;
      const pxH = latestRect.height * box.height;

      setDraftRect(null);

      if (pxW >= 10 && pxH >= 10 && latestRect.width >= 0.01 && latestRect.height >= 0.01) {
        const left = box.left + latestRect.x * box.width;
        const top = box.top + latestRect.y * box.height;
        setPendingSelection({
          location: {
            x: Number(latestRect.x.toFixed(4)),
            y: Number(latestRect.y.toFixed(4)),
            width: Number(latestRect.width.toFixed(4)),
            height: Number(latestRect.height.toFixed(4)),
          },
          anchorRect: {
            top,
            bottom: top + pxH,
            left,
            right: left + pxW,
            width: pxW,
            height: pxH,
          },
        });
      } else {
        onSelectQuotation(null);
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const handleCreateInlineCode = async (): Promise<string | null> => {
    const trimmed = newCodeName.trim();
    if (!trimmed || creatingCode) return null;
    setCreatingCode(true);
    try {
      const created = await createCode({
        projectId,
        name: trimmed,
        color: newCodeColor,
        parentId: newCodeParentId || undefined,
      });
      setQuickCodeId(created.id);
      setNewCodeName('');
      setNewCodeParentId('');
      setShowNewCode(false);
      showToast(`Código «${created.name}» creado`, { variant: 'success' });
      return created.id;
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo crear el código',
        { variant: 'error' }
      );
      return null;
    } finally {
      setCreatingCode(false);
    }
  };

  const handleSaveHighlight = async (color: HighlightColorId) => {
    if (!pendingSelection || savingQuote) return;
    setSavingQuote(true);

    try {
      let codeIdToAssign = quickCodeId;
      if (showNewCode && newCodeName.trim()) {
        const createdId = await handleCreateInlineCode();
        if (createdId) codeIdToAssign = createdId;
      }

      const labelText =
        regionLabel.trim() ||
        formatImageRegionFallback(pendingSelection.location);

      const created = await createQuotation({
        projectId,
        sourceId: source.id,
        selectedText: labelText,
        color,
        location: pendingSelection.location,
      });

      if (codeIdToAssign) {
        await toggleQuotationCode(projectId, created.id, codeIdToAssign);
      }

      const trimmedMemoContent = memoContent.trim();
      const trimmedMemoTitle = memoTitle.trim();
      if (trimmedMemoContent || trimmedMemoTitle) {
        await createOrUpdateMemo({
          projectId,
          targetType: 'quotation',
          targetId: created.id,
          title: trimmedMemoTitle,
          content: trimmedMemoContent || trimmedMemoTitle,
        });
      }

      setPendingSelection(null);
      onSelectQuotation(created.id);
      showToast('Zona de imagen resaltada y guardada', { variant: 'success' });
    } catch {
      showToast('No se pudo guardar el resaltado en la imagen', {
        variant: 'error',
      });
    } finally {
      setSavingQuote(false);
    }
  };

  const handleRelinkFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      await db.transaction('rw', [db.mediaBlobs, db.sources, db.projects], async () => {
        await db.mediaBlobs.put({
          sourceId: source.id,
          projectId,
          mimeType: file.type || 'image/png',
          blob: file,
        });
        await db.sources.update(source.id, {
          fileSize: file.size,
          syncable: file.size <= 25 * 1024 * 1024,
          updatedAt: new Date().toISOString(),
          syncStatus: 'modified',
        });
        await touchProject(projectId);
      });

      const url = URL.createObjectURL(file);
      setBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
      setMissingBlob(false);
      setImageError(false);
      showToast('Imagen re-vinculada localmente', { variant: 'success' });
    } catch {
      showToast('No se pudo vincular el archivo de imagen', { variant: 'error' });
    }
  };

  const handleZoomOut = () => {
    setFitMode(false);
    setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))));
  };

  const handleZoomIn = () => {
    setFitMode(false);
    setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))));
  };

  const hasMemoDraft = Boolean(memoContent.trim() || memoTitle.trim());

  const imageWrapperStyle = useMemo<React.CSSProperties>(() => {
    if (fitMode || !naturalSize) {
      return { maxWidth: '100%' };
    }
    return {
      width: `${Math.round(naturalSize.width * zoom)}px`,
      maxWidth: 'none',
    };
  }, [fitMode, naturalSize, zoom]);

  return (
    <div className="flex-1 flex flex-col bg-slate-100/70 dark:bg-slate-950 h-full min-h-0 min-w-0 relative">
      {/* Top Toolbar */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3 flex items-center justify-between gap-3 shrink-0 flex-wrap">
        <div className="min-w-0 flex-1">
          <h2
            className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate"
            title={source.title}
          >
            {source.title}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums flex items-center gap-1.5 flex-wrap">
            <span>IMAGEN</span>
            <span aria-hidden="true">·</span>
            <span>{formatBytes(source.fileSize)}</span>
            {naturalSize && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {naturalSize.width}×{naturalSize.height} px
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>
              {imageQuotations.length}{' '}
              {imageQuotations.length === 1 ? 'zona resaltada' : 'zonas resaltadas'}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <span className="hidden xl:inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <Highlighter className="w-3.5 h-3.5 text-amber-500" />
            Arrastrá sobre la imagen para resaltar una zona
          </span>

          <div className="inline-flex items-center bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-0.5">
            <button
              type="button"
              onClick={handleZoomOut}
              title="Alejar imagen"
              aria-label="Alejar imagen"
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-md hover:bg-white dark:hover:bg-slate-700 transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setFitMode(true);
                setZoom(1);
              }}
              title="Ajustar al ancho disponible"
              className={`px-2 py-1 text-xs font-medium rounded-md transition-colors tabular-nums whitespace-nowrap ${
                fitMode
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {fitMode ? 'Ajustar' : `${Math.round(zoom * 100)}%`}
            </button>
            <button
              type="button"
              onClick={handleZoomIn}
              title="Acercar imagen"
              aria-label="Acercar imagen"
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-md hover:bg-white dark:hover:bg-slate-700 transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            {!fitMode && (
              <button
                type="button"
                onClick={() => {
                  setFitMode(true);
                  setZoom(1);
                }}
                title="Ajustar al contenedor"
                aria-label="Ajustar al contenedor"
                className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-md hover:bg-white dark:hover:bg-slate-700 transition-colors"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Scrollable Image Viewport */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-auto qda-scroll p-4 sm:p-6 flex items-start justify-center min-h-0"
      >
        {loadingBlob ? (
          <div className="my-auto text-center py-12">
            <ImageIcon className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto animate-pulse" />
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
              Cargando imagen...
            </p>
          </div>
        ) : missingBlob || imageError || !blobUrl ? (
          <div className="my-auto max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-center space-y-3">
            <ImageIcon className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {imageError
                ? 'No se pudo mostrar la imagen'
                : 'Imagen local no disponible en este dispositivo'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Si esta imagen supera el límite de sincronización o se cargó desde otro
              equipo, podés re-vincular el archivo original para conservar todas sus
              zonas resaltadas, códigos y memos.
            </p>
            <input
              ref={relinkInputRef}
              type="file"
              accept="image/*"
              onChange={handleRelinkFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => relinkInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              Re-vincular archivo de imagen
            </button>
          </div>
        ) : (
          <div
            ref={imageBoxRef}
            onPointerDown={handleImagePointerDown}
            style={imageWrapperStyle}
            className="relative inline-block select-none cursor-crosshair rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm my-auto"
          >
            <img
              src={blobUrl}
              alt={source.title}
              draggable={false}
              referrerPolicy="no-referrer"
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setNaturalSize({
                    width: img.naturalWidth,
                    height: img.naturalHeight,
                  });
                }
              }}
              onError={() => setImageError(true)}
              className={`block select-none ${
                fitMode ? 'max-w-full max-h-[calc(100vh-12rem)] w-auto h-auto' : 'w-full h-auto'
              }`}
            />

            {/* Existing Highlight Regions */}
            {imageQuotations.map((q, index) => {
              const loc = q.location;
              const colorOpt = getHighlightColorOption(q.color);
              const isSelected = q.id === selectedQuotationId;

              return (
                <button
                  key={q.id}
                  ref={(el) => {
                    highlightRefs.current[q.id] = el;
                  }}
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPendingSelection(null);
                    onSelectQuotation(q.id);
                  }}
                  title={q.selectedText}
                  aria-label={`Cita de imagen ${index + 1}: ${q.selectedText}`}
                  style={{
                    left: `${loc.x * 100}%`,
                    top: `${loc.y * 100}%`,
                    width: `${loc.width * 100}%`,
                    height: `${loc.height * 100}%`,
                    backgroundColor: `${colorOpt.swatchHex}${isSelected ? '70' : '48'}`,
                    borderColor: colorOpt.underlineHex,
                  }}
                  className={`absolute rounded-[3px] border-2 transition-all focus-visible:outline-none ${
                    isSelected
                      ? 'ring-2 ring-blue-600 dark:ring-blue-400 ring-offset-1 shadow-md z-10'
                      : 'hover:brightness-95 z-0'
                  }`}
                >
                  <span
                    style={{ backgroundColor: colorOpt.underlineHex }}
                    className="absolute top-0 left-0 px-1.5 py-0.5 text-[10px] font-semibold text-white rounded-br-[3px] leading-none tabular-nums shadow-xs"
                  >
                    #{index + 1}
                  </span>
                </button>
              );
            })}

            {/* Active Drag Selection Preview */}
            {draftRect && draftRect.width > 0 && draftRect.height > 0 && (
              <div
                style={{
                  left: `${draftRect.x * 100}%`,
                  top: `${draftRect.y * 100}%`,
                  width: `${draftRect.width * 100}%`,
                  height: `${draftRect.height * 100}%`,
                }}
                className="absolute border-2 border-dashed border-blue-600 bg-blue-500/20 pointer-events-none rounded-[3px] z-20"
              />
            )}

            {/* Pending Selection Preview while toolbar is open */}
            {pendingSelection && (
              <div
                style={{
                  left: `${pendingSelection.location.x * 100}%`,
                  top: `${pendingSelection.location.y * 100}%`,
                  width: `${pendingSelection.location.width * 100}%`,
                  height: `${pendingSelection.location.height * 100}%`,
                }}
                className="absolute border-2 border-blue-600 bg-blue-500/20 pointer-events-none rounded-[3px] z-20"
              />
            )}
          </div>
        )}
      </div>

      {/* Draggable Floating Region Highlight Popover */}
      {pendingSelection && (
        <div
          ref={popoverRef}
          style={{
            position: 'fixed',
            top: `${popoverCoords?.top ?? 0}px`,
            left: `${popoverCoords?.left ?? 0}px`,
            visibility: popoverCoords ? 'visible' : 'hidden',
          }}
          className={`z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs text-slate-900 dark:text-slate-100 rounded-xl border border-slate-200 dark:border-slate-700/90 px-3 py-2.5 flex flex-col gap-2 w-[308px] max-w-[calc(100vw-20px)] transition-shadow ${
            isDraggingPopover ? 'shadow-2xl ring-2 ring-blue-500/20' : 'shadow-lg'
          }`}
        >
          {/* Draggable Header */}
          <div
            onMouseDown={handlePopoverDragStart}
            title="Arrastrá para mover este menú"
            className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-100 dark:border-slate-800 cursor-grab active:cursor-grabbing select-none"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <GripHorizontal className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
              <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 truncate">
                Resaltar zona de imagen
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                {Math.round(pendingSelection.location.width * 100)}%×
                {Math.round(pendingSelection.location.height * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setPendingSelection(null)}
                title="Cerrar menú"
                aria-label="Cerrar menú de resaltado"
                className="p-1 -mr-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Optional Region Description */}
          <input
            type="text"
            autoFocus
            value={regionLabel}
            onChange={(e) => setRegionLabel(e.target.value)}
            placeholder="Descripción o etiqueta de la zona (opcional)..."
            aria-label="Descripción de la zona resaltada"
            className="w-full bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-xs rounded-md px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />

          {/* Color Swatches */}
          <div className="flex items-center justify-between gap-2">
            {HIGHLIGHT_COLORS.map((color) => (
              <button
                key={color.id}
                type="button"
                disabled={savingQuote}
                onClick={() => void handleSaveHighlight(color.id)}
                title={
                  hasMemoDraft
                    ? `Resaltar en ${color.label} y guardar memo`
                    : `Resaltar en ${color.label}`
                }
                aria-label={`Resaltar en ${color.label}`}
                style={{ backgroundColor: color.swatchHex }}
                className="w-7 h-7 rounded-full border border-black/15 dark:border-white/75 hover:scale-110 transition-transform disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              />
            ))}
          </div>

          {/* Code Selector & Inline Creation */}
          <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
            <div className="flex items-center gap-1.5">
              <select
                value={quickCodeId}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__create_new__') {
                    setNewCodeColor(
                      CODE_SWATCH_COLORS[codes.length % CODE_SWATCH_COLORS.length]
                    );
                    setShowNewCode(true);
                  } else {
                    setQuickCodeId(val);
                  }
                }}
                aria-label="Asignar código al resaltar"
                className="flex-1 min-w-0 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs rounded-md px-2 py-1.5 border border-slate-200 dark:border-slate-700 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              >
                <option value="">Sin código inicial (solo resaltar)</option>
                {flatCodes.map((n) => (
                  <option key={n.code.id} value={n.code.id}>
                    + {formatIndentedCodeLabel(n)}
                  </option>
                ))}
                <option value="__create_new__">+ Crear nuevo código...</option>
              </select>

              <button
                type="button"
                onClick={() => {
                  if (!showNewCode) {
                    setNewCodeColor(
                      CODE_SWATCH_COLORS[codes.length % CODE_SWATCH_COLORS.length]
                    );
                  }
                  setShowNewCode((v) => !v);
                }}
                title="Crear nuevo código"
                aria-label="Crear nuevo código"
                className={`inline-flex items-center justify-center p-1.5 rounded-md border transition-colors shrink-0 ${
                  showNewCode
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {showNewCode && (
              <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 rounded-lg p-2 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    <Tag className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    Nuevo código asociado
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowNewCode(false);
                      setNewCodeName('');
                    }}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>

                <input
                  type="text"
                  value={newCodeName}
                  onChange={(e) => setNewCodeName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleCreateInlineCode();
                    }
                  }}
                  placeholder="Nombre del código..."
                  className="w-full bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs rounded-md px-2 py-1 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />

                {validParentOptions.length > 0 && (
                  <select
                    value={newCodeParentId}
                    onChange={(e) => setNewCodeParentId(e.target.value)}
                    className="w-full bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-[11px] rounded-md px-2 py-1 border border-slate-200 dark:border-slate-700 focus:outline-none"
                  >
                    <option value="">Padre: Ninguno (Nivel 1 · Raíz)</option>
                    {validParentOptions.map((n) => (
                      <option key={n.code.id} value={n.code.id}>
                        Padre: {formatIndentedCodeLabel(n)} (N{n.level})
                      </option>
                    ))}
                  </select>
                )}

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    {CODE_SWATCH_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setNewCodeColor(hex)}
                        style={{ backgroundColor: hex }}
                        className={`w-3.5 h-3.5 rounded-full transition-transform ${
                          newCodeColor === hex
                            ? 'ring-2 ring-slate-900 dark:ring-white scale-110'
                            : 'opacity-75 hover:opacity-100'
                        }`}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={!newCodeName.trim() || creatingCode}
                    onClick={() => void handleCreateInlineCode()}
                    className="px-2 py-1 text-[11px] font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 rounded-md shrink-0"
                  >
                    {creatingCode ? '...' : 'Crear'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Memo Section */}
          <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800">
            {!showMemo ? (
              <button
                type="button"
                onClick={() => setShowMemo(true)}
                className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md transition-colors"
              >
                <StickyNote className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Agregar memo a esta cita</span>
              </button>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    <StickyNote className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                    Memo de la cita
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowMemo(false)}
                    className="inline-flex items-center gap-0.5 text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    <ChevronUp className="w-3 h-3" />
                    Ocultar
                  </button>
                </div>

                <input
                  type="text"
                  value={memoTitle}
                  onChange={(e) => setMemoTitle(e.target.value)}
                  placeholder="Título breve (opcional)..."
                  className="w-full bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs rounded-md px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />

                <textarea
                  rows={2}
                  value={memoContent}
                  onChange={(e) => setMemoContent(e.target.value)}
                  placeholder="Escribí una nota o reflexión sobre esta zona..."
                  className="w-full bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs rounded-md px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 leading-relaxed resize-none"
                />

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight">
                    Elegí un color arriba o guardá directo
                  </span>
                  <button
                    type="button"
                    disabled={!hasMemoDraft || savingQuote}
                    onClick={() => void handleSaveHighlight(HIGHLIGHT_COLORS[0].id)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 rounded-md shrink-0 transition-colors"
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-black/20 dark:border-white/60 shrink-0"
                      style={{ backgroundColor: HIGHLIGHT_COLORS[0].swatchHex }}
                    />
                    Guardar
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
