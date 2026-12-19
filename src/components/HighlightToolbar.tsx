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
  Plus,
  StickyNote,
  Tag,
  X,
} from 'lucide-react';
import {
  CODE_SWATCH_COLORS,
  HIGHLIGHT_COLORS,
  type Code,
  type HighlightColorId,
} from '../types/qda';
import {
  MAX_CODE_NESTING_LEVEL,
  flattenCodeTree,
  formatIndentedCodeLabel,
} from '../utils/codeHierarchy';

export interface SelectionAnchorRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

export interface ToolbarMemoDraft {
  title: string;
  content: string;
}

interface HighlightToolbarProps {
  anchorRect: SelectionAnchorRect;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  toolbarRef: React.RefObject<HTMLDivElement | null>;
  title: string;
  charCount: number;
  codes: Code[];
  quickCodeId: string;
  onQuickCodeChange: (codeId: string) => void;
  onCreateCode?: (
    name: string,
    color: string,
    parentId?: string
  ) => Promise<string | null>;
  onSelectColor: (
    color: HighlightColorId,
    memo?: ToolbarMemoDraft,
    overrideCodeId?: string
  ) => void;
  onDismiss: () => void;
}

export function HighlightToolbar({
  anchorRect,
  scrollContainerRef,
  toolbarRef,
  title,
  charCount,
  codes,
  quickCodeId,
  onQuickCodeChange,
  onCreateCode,
  onSelectColor,
  onDismiss,
}: HighlightToolbarProps) {
  const initialScrollRef = useRef<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });
  const baseCoordsRef = useRef<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });
  const dragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const isDraggingRef = useRef(false);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const [coords, setCoords] = useState<{ top: number; left: number } | null>(
    null
  );
  const [isDragging, setIsDragging] = useState(false);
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

  const flatCodes = useMemo(() => flattenCodeTree(codes), [codes]);
  const validParentOptions = useMemo(
    () => flatCodes.filter((n) => n.level < MAX_CODE_NESTING_LEVEL),
    [flatCodes]
  );

  // Reset local state and manual drag offset when a new text selection replaces the current one
  useEffect(() => {
    dragOffsetRef.current = { dx: 0, dy: 0 };
    setShowNewCode(false);
    setNewCodeName('');
    setNewCodeParentId('');
    setShowMemo(false);
    setMemoTitle('');
    setMemoContent('');
  }, [anchorRect]);

  useLayoutEffect(() => {
    const containerEl = scrollContainerRef.current;
    initialScrollRef.current = {
      top: containerEl?.scrollTop ?? 0,
      left: containerEl?.scrollLeft ?? 0,
    };
  }, [anchorRect, scrollContainerRef]);

  const computeAndSetCoords = useCallback(() => {
    if (isDraggingRef.current) return;

    const containerEl = scrollContainerRef.current;
    const toolbarEl = toolbarRef.current;

    const toolbarW = toolbarEl?.offsetWidth || 296;
    const toolbarH =
      toolbarEl?.offsetHeight || (codes.length > 0 ? 176 : 132);

    const containerRect = containerEl?.getBoundingClientRect() ?? {
      top: 0,
      bottom: window.innerHeight,
      left: 0,
      right: window.innerWidth,
      width: window.innerWidth,
      height: window.innerHeight,
    };

    const dy = (containerEl?.scrollTop ?? 0) - initialScrollRef.current.top;
    const dx = (containerEl?.scrollLeft ?? 0) - initialScrollRef.current.left;

    const curTop = anchorRect.top - dy;
    const curBottom = anchorRect.bottom - dy;
    const curLeft = anchorRect.left - dx;

    const hasManualDrag =
      dragOffsetRef.current.dx !== 0 || dragOffsetRef.current.dy !== 0;

    // Auto-dismiss if the highlighted text scrolls out of view (unless user dragged it away to inspect)
    if (
      !hasManualDrag &&
      (curBottom < containerRect.top - 24 || curTop > containerRect.bottom + 24)
    ) {
      onDismissRef.current();
      return;
    }

    const gap = 10;
    const edgePad = 10;

    const visibleTop = Math.max(edgePad, containerRect.top + 4);
    const visibleBottom = Math.min(
      window.innerHeight - edgePad,
      containerRect.bottom - 4
    );

    const spaceAbove = curTop - visibleTop;
    const spaceBelow = visibleBottom - curBottom;

    let baseTop: number;
    if (spaceAbove >= toolbarH + gap) {
      baseTop = curTop - toolbarH - gap;
    } else if (spaceBelow >= toolbarH + gap) {
      baseTop = curBottom + gap;
    } else if (spaceBelow > spaceAbove) {
      baseTop = curBottom + gap;
    } else {
      baseTop = curTop - toolbarH - gap;
    }

    const minAllowedTop = edgePad;
    const maxAllowedTop = Math.max(
      edgePad,
      window.innerHeight - toolbarH - edgePad
    );
    baseTop = Math.max(minAllowedTop, Math.min(maxAllowedTop, baseTop));

    const desiredLeft = curLeft + anchorRect.width / 2 - toolbarW / 2;
    const containerMinLeft = Math.max(edgePad, containerRect.left + edgePad);
    const containerMaxLeft = Math.min(
      window.innerWidth - toolbarW - edgePad,
      containerRect.right - toolbarW - edgePad
    );

    let baseLeft: number;
    if (containerMaxLeft >= containerMinLeft) {
      baseLeft = Math.max(
        containerMinLeft,
        Math.min(containerMaxLeft, desiredLeft)
      );
    } else {
      const viewportMaxLeft = Math.max(
        edgePad,
        window.innerWidth - toolbarW - edgePad
      );
      baseLeft = Math.max(edgePad, Math.min(viewportMaxLeft, desiredLeft));
    }

    baseCoordsRef.current = { top: baseTop, left: baseLeft };

    const viewportMaxLeft = Math.max(
      edgePad,
      window.innerWidth - toolbarW - edgePad
    );
    const nextTop = Math.max(
      minAllowedTop,
      Math.min(maxAllowedTop, baseTop + dragOffsetRef.current.dy)
    );
    const nextLeft = Math.max(
      edgePad,
      Math.min(viewportMaxLeft, baseLeft + dragOffsetRef.current.dx)
    );

    setCoords({ top: Math.round(nextTop), left: Math.round(nextLeft) });
  }, [anchorRect, codes.length, scrollContainerRef, toolbarRef]);

  useLayoutEffect(() => {
    computeAndSetCoords();

    const containerEl = scrollContainerRef.current;
    const toolbarEl = toolbarRef.current;
    const handleReposition = () => {
      computeAndSetCoords();
    };

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && (toolbarEl || containerEl)) {
      resizeObserver = new ResizeObserver(() => {
        computeAndSetCoords();
      });
      if (toolbarEl) resizeObserver.observe(toolbarEl);
      if (containerEl) resizeObserver.observe(containerEl);
    }

    containerEl?.addEventListener('scroll', handleReposition, {
      passive: true,
    });
    window.addEventListener('resize', handleReposition);
    return () => {
      resizeObserver?.disconnect();
      containerEl?.removeEventListener('scroll', handleReposition);
      window.removeEventListener('resize', handleReposition);
    };
  }, [computeAndSetCoords, scrollContainerRef, toolbarRef, showMemo, showNewCode]);

  const handleHeaderDragStart = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;

    e.preventDefault();
    e.stopPropagation();

    const startCoords = coords ?? baseCoordsRef.current;
    const startMouseX = e.clientX;
    const startMouseY = e.clientY;
    const edgePad = 10;

    isDraggingRef.current = true;
    setIsDragging(true);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const toolbarEl = toolbarRef.current;
      const toolbarW = toolbarEl?.offsetWidth || 296;
      const toolbarH = toolbarEl?.offsetHeight || 160;
      const maxTop = Math.max(edgePad, window.innerHeight - toolbarH - edgePad);
      const maxLeft = Math.max(edgePad, window.innerWidth - toolbarW - edgePad);

      const rawTop = startCoords.top + (moveEvent.clientY - startMouseY);
      const rawLeft = startCoords.left + (moveEvent.clientX - startMouseX);

      const clampedTop = Math.max(edgePad, Math.min(maxTop, rawTop));
      const clampedLeft = Math.max(edgePad, Math.min(maxLeft, rawLeft));

      dragOffsetRef.current = {
        dx: clampedLeft - baseCoordsRef.current.left,
        dy: clampedTop - baseCoordsRef.current.top,
      };
      setCoords({
        top: Math.round(clampedTop),
        left: Math.round(clampedLeft),
      });
    };

    const stopDrag = () => {
      isDraggingRef.current = false;
      setIsDragging(false);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', stopDrag);
      window.removeEventListener('blur', stopDrag);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', stopDrag);
    window.addEventListener('blur', stopDrag);
  };

  const buildMemoDraft = (): ToolbarMemoDraft | undefined => {
    const trimmedContent = memoContent.trim();
    const trimmedTitle = memoTitle.trim();
    if (!trimmedContent && !trimmedTitle) return undefined;
    return {
      title: trimmedTitle,
      content: trimmedContent || trimmedTitle,
    };
  };

  const openNewCodeForm = () => {
    setNewCodeColor(
      CODE_SWATCH_COLORS[codes.length % CODE_SWATCH_COLORS.length]
    );
    setShowNewCode(true);
  };

  const handleCreateInlineCode = async (): Promise<string | null> => {
    const trimmed = newCodeName.trim();
    if (!trimmed || !onCreateCode || creatingCode) return null;
    setCreatingCode(true);
    try {
      const createdId = await onCreateCode(
        trimmed,
        newCodeColor,
        newCodeParentId || undefined
      );
      if (createdId) {
        onQuickCodeChange(createdId);
        setNewCodeName('');
        setNewCodeParentId('');
        setShowNewCode(false);
      }
      return createdId;
    } finally {
      setCreatingCode(false);
    }
  };

  const handleSaveWithColor = async (color: HighlightColorId) => {
    let overrideCodeId: string | undefined;
    if (showNewCode && newCodeName.trim() && onCreateCode) {
      const createdId = await handleCreateInlineCode();
      if (createdId) {
        overrideCodeId = createdId;
      }
    }
    onSelectColor(color, buildMemoDraft(), overrideCodeId);
  };

  const handleCloseClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    window.getSelection()?.removeAllRanges();
    onDismiss();
  };

  const hasMemoDraft = Boolean(memoContent.trim() || memoTitle.trim());

  return (
    <div
      ref={toolbarRef}
      style={{
        position: 'fixed',
        top: `${coords?.top ?? 0}px`,
        left: `${coords?.left ?? 0}px`,
        visibility: coords ? 'visible' : 'hidden',
      }}
      className={`z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs text-slate-900 dark:text-slate-100 rounded-xl border border-slate-200 dark:border-slate-700/90 px-3 py-2.5 flex flex-col gap-2 w-[296px] max-w-[calc(100vw-20px)] transition-shadow ${
        isDragging
          ? 'shadow-2xl ring-2 ring-blue-500/20'
          : 'shadow-lg'
      }`}
    >
      {/* Draggable Header + Close Button */}
      <div
        onMouseDown={handleHeaderDragStart}
        title="Arrastrá para mover este menú"
        className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-100 dark:border-slate-800 cursor-grab active:cursor-grabbing select-none"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <GripHorizontal className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
          <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 truncate">
            {title}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
            {charCount} car.
          </span>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={handleCloseClick}
            title="Cerrar menú"
            aria-label="Cerrar menú de resaltado"
            className="p-1 -mr-1 rounded-md text-slate-400 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Color Swatches */}
      <div className="flex items-center justify-between gap-2">
        {HIGHLIGHT_COLORS.map((color) => (
          <button
            key={color.id}
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handleSaveWithColor(color.id)}
            title={
              hasMemoDraft
                ? `Resaltar en ${color.label} y guardar memo`
                : `Resaltar en ${color.label}`
            }
            aria-label={
              hasMemoDraft
                ? `Resaltar en ${color.label} y guardar memo`
                : `Resaltar en ${color.label}`
            }
            style={{ backgroundColor: color.swatchHex }}
            className="w-7 h-7 rounded-full border border-black/15 dark:border-white/75 hover:scale-110 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          />
        ))}
      </div>

      {/* Code Assignment */}
      <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
        <div className="flex items-center gap-1.5">
          <select
            value={quickCodeId}
            onChange={(e) => {
              const val = e.target.value;
              if (val === '__create_new__' && onCreateCode) {
                openNewCodeForm();
              } else {
                onQuickCodeChange(val);
              }
            }}
            onMouseDown={(e) => e.stopPropagation()}
            aria-label="Asignar código al resaltar"
            className="flex-1 min-w-0 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs rounded-md px-2 py-1.5 border border-slate-200 dark:border-slate-700 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          >
            <option value="">Sin código inicial (solo resaltar)</option>
            {flatCodes.map((n) => (
              <option key={n.code.id} value={n.code.id}>
                + {formatIndentedCodeLabel(n)}
              </option>
            ))}
            {onCreateCode && (
              <option value="__create_new__">+ Crear nuevo código...</option>
            )}
          </select>

          {onCreateCode && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (showNewCode) {
                  setShowNewCode(false);
                } else {
                  openNewCodeForm();
                }
              }}
              title="Crear nuevo código"
              aria-label="Crear nuevo código"
              className={`inline-flex items-center justify-center p-1.5 rounded-md border transition-colors shrink-0 ${
                showNewCode
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {showNewCode && onCreateCode && (
          <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 rounded-lg p-2 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                <Tag className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                Nuevo código asociado
              </span>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setShowNewCode(false);
                  setNewCodeName('');
                }}
                aria-label="Cerrar creación de código"
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-3 h-3" />
              </button>
            </div>

            <input
              type="text"
              autoFocus
              value={newCodeName}
              onChange={(e) => setNewCodeName(e.target.value)}
              onMouseDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCreateInlineCode();
                }
              }}
              placeholder="Nombre del código..."
              aria-label="Nombre del nuevo código"
              className="w-full bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-xs rounded-md px-2 py-1 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />

            {validParentOptions.length > 0 && (
              <select
                value={newCodeParentId}
                onChange={(e) => setNewCodeParentId(e.target.value)}
                onMouseDown={(e) => e.stopPropagation()}
                aria-label="Código padre opcional"
                className="w-full bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-[11px] rounded-md px-2 py-1 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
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
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setNewCodeColor(hex)}
                    aria-label={`Color ${hex}`}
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
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void handleCreateInlineCode()}
                className="px-2 py-1 text-[11px] font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 rounded-md shrink-0"
              >
                {creatingCode ? '...' : 'Crear'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Memo toggle & inline form */}
      <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800">
        {!showMemo ? (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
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
              onMouseDown={(e) => e.stopPropagation()}
              placeholder="Título breve (opcional)..."
              aria-label="Título del memo de la cita"
              className="w-full bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-xs rounded-md px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />

            <textarea
              rows={2}
              autoFocus
              value={memoContent}
              onChange={(e) => setMemoContent(e.target.value)}
              onMouseDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && hasMemoDraft) {
                  e.preventDefault();
                  handleSaveWithColor(HIGHLIGHT_COLORS[0].id);
                }
              }}
              placeholder="Escribí una nota o reflexión sobre esta cita..."
              aria-label="Contenido del memo de la cita"
              className="w-full bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-xs rounded-md px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 leading-relaxed resize-none"
            />

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight">
                Elegí un color arriba o guardá directo
              </span>
              <button
                type="button"
                disabled={!hasMemoDraft}
                onClick={() => handleSaveWithColor(HIGHLIGHT_COLORS[0].id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:pointer-events-none rounded-md shrink-0 transition-colors"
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
  );
}
