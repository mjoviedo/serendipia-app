import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Captions,
  ClipboardPaste,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import {
  HIGHLIGHT_COLORS,
  getHighlightColorOption,
  isMediaLocation,
  type Code,
  type HighlightColorId,
  type Quotation,
  type TranscriptCue,
  type YouTubeTranscriptData,
} from '../types/qda';
import { flattenCodeTree, formatIndentedCodeLabel } from '../utils/codeHierarchy';
import { formatTimestamp } from '../utils/formatters';
import { findActiveCueIndex, parseTranscriptText } from '../utils/subtitles';

interface YouTubeTranscriptPanelProps {
  transcript?: YouTubeTranscriptData;
  youtubeUrl?: string;
  loading: boolean;
  error: string | null;
  currentTime: number;
  isPlaying: boolean;
  quotations: Quotation[];
  codes: Code[];
  selectedQuotationId: string | null;
  onSeekTo: (seconds: number) => void;
  onSelectQuotation: (quotationId: string | null) => void;
  onRetryFetch: (lang?: string) => void;
  onUploadSubtitleFile: (file: File) => void;
  onImportTranscriptText: (rawText: string) => Promise<boolean>;
  onPopulateClipForm: (startTime: number, endTime: number, text: string) => void;
  onQuickCreateQuote: (params: {
    startTime: number;
    endTime: number;
    text: string;
    color: HighlightColorId;
    codeId?: string;
  }) => Promise<void>;
}

interface TextSelectionDraft {
  startTime: number;
  endTime: number;
  text: string;
}

const MAX_SUBTITLE_FILE_BYTES = 5 * 1024 * 1024;

function renderHighlightedText(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lowerText = text.toLowerCase();
  const lowerQ = q.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let matchIdx = lowerText.indexOf(lowerQ, cursor);
  let keyCounter = 0;

  while (matchIdx !== -1) {
    if (matchIdx > cursor) {
      parts.push(text.slice(cursor, matchIdx));
    }
    parts.push(
      <mark
        key={`m-${keyCounter++}`}
        className="bg-amber-200 dark:bg-amber-500/40 text-slate-900 dark:text-slate-100 rounded-[2px] px-0.5"
      >
        {text.slice(matchIdx, matchIdx + q.length)}
      </mark>
    );
    cursor = matchIdx + q.length;
    matchIdx = lowerText.indexOf(lowerQ, cursor);
  }

  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}

export function YouTubeTranscriptPanel({
  transcript,
  youtubeUrl,
  loading,
  error,
  currentTime,
  isPlaying,
  quotations,
  codes,
  selectedQuotationId,
  onSeekTo,
  onSelectQuotation,
  onRetryFetch,
  onUploadSubtitleFile,
  onImportTranscriptText,
  onPopulateClipForm,
  onQuickCreateQuote,
}: YouTubeTranscriptPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const cueRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const [searchQuery, setSearchQuery] = useState('');
  const [followPlayback, setFollowPlayback] = useState(true);
  const [selectionDraft, setSelectionDraft] = useState<TextSelectionDraft | null>(
    null
  );
  const [quickColor, setQuickColor] = useState<HighlightColorId>('amber');
  const [quickCodeId, setQuickCodeId] = useState('');
  const [savingQuick, setSavingQuick] = useState(false);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteInput, setPasteInput] = useState('');
  const [savingPaste, setSavingPaste] = useState(false);

  const pastePreviewCount = useMemo(() => {
    if (!showPasteBox || !pasteInput.trim()) return 0;
    return parseTranscriptText(pasteInput).length;
  }, [showPasteBox, pasteInput]);

  const handleConfirmPaste = async () => {
    if (!pasteInput.trim()) return;
    setSavingPaste(true);
    try {
      const ok = await onImportTranscriptText(pasteInput);
      if (ok) {
        setPasteInput('');
        setShowPasteBox(false);
      }
    } finally {
      setSavingPaste(false);
    }
  };

  const flatCodes = useMemo(() => flattenCodeTree(codes), [codes]);
  const cues = transcript?.cues ?? [];

  const filteredCues = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return cues;
    return cues.filter((c) => c.text.toLowerCase().includes(q));
  }, [cues, searchQuery]);

  const activeCueId = useMemo(() => {
    if (!cues.length) return null;
    const idx = findActiveCueIndex(cues, currentTime);
    return idx >= 0 ? cues[idx].id : null;
  }, [cues, currentTime]);

  // Map each cue ID to overlapping quotations so created quotes stay visible in the transcript
  const cueQuotationsMap = useMemo(() => {
    const map = new Map<string, Quotation[]>();
    if (!cues.length || !quotations.length) return map;

    const mediaQuotes = quotations.filter((q) => isMediaLocation(q.location));
    for (const cue of cues) {
      const hits: Quotation[] = [];
      for (const q of mediaQuotes) {
        if (!isMediaLocation(q.location)) continue;
        if (q.location.endTime > cue.startTime + 0.05 && q.location.startTime < cue.endTime - 0.05) {
          hits.push(q);
        }
      }
      if (hits.length > 0) {
        map.set(cue.id, hits);
      }
    }
    return map;
  }, [cues, quotations]);

  // Auto-scroll to active cue while playing (unless searching or drafting a text selection)
  useEffect(() => {
    if (!followPlayback || !isPlaying || !activeCueId || searchQuery.trim() || selectionDraft) {
      return;
    }
    const container = listRef.current;
    const el = cueRefs.current.get(activeCueId);
    if (!container || !el) return;
    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    if (eRect.top < cRect.top + 36 || eRect.bottom > cRect.bottom - 36) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [activeCueId, followPlayback, isPlaying, searchQuery, selectionDraft]);

  // Scroll to first cue of selected quotation
  useEffect(() => {
    if (!selectedQuotationId || !cues.length) return;
    const targetQ = quotations.find((q) => q.id === selectedQuotationId);
    if (!targetQ || !isMediaLocation(targetQ.location)) return;
    const firstCue = cues.find(
      (c) =>
        isMediaLocation(targetQ.location) &&
        c.endTime > targetQ.location.startTime + 0.05 &&
        c.startTime < targetQ.location.endTime - 0.05
    );
    if (!firstCue) return;
    const el = cueRefs.current.get(firstCue.id);
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [selectedQuotationId, cues, quotations]);

  const clearSelectionDraft = () => {
    setSelectionDraft(null);
    window.getSelection()?.removeAllRanges();
  };

  const captureSelectionFromTranscript = useRef<() => void>(() => {});
  captureSelectionFromTranscript.current = () => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return;
    }
    const selectedText = selection.toString().replace(/\s+/g, ' ').trim();
    if (!selectedText) return;

    const range = selection.getRangeAt(0);
    const container = listRef.current;
    if (!container || !container.contains(range.commonAncestorContainer)) {
      return;
    }

    // Collect every cue intersecting the selection range
    let minStart = Infinity;
    let maxEnd = -Infinity;
    for (const cue of filteredCues) {
      const el = cueRefs.current.get(cue.id);
      if (!el) continue;
      if (range.intersectsNode(el)) {
        if (cue.startTime < minStart) minStart = cue.startTime;
        if (cue.endTime > maxEnd) maxEnd = cue.endTime;
      }
    }

    if (!Number.isFinite(minStart) || !Number.isFinite(maxEnd)) return;
    const finalStart = Math.max(0, Math.floor(minStart));
    const finalEnd = Math.max(finalStart + 1, Math.ceil(maxEnd));
    setSelectionDraft({
      startTime: finalStart,
      endTime: finalEnd,
      text: selectedText,
    });
  };

  const handleMouseUpInTranscript = () => {
    captureSelectionFromTranscript.current();
  };

  // Support mobile/touch text selection where mouseup does not fire reliably
  useEffect(() => {
    if (!cues.length || showPasteBox) return;
    let timer: number | null = null;
    const onSelectionChange = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        captureSelectionFromTranscript.current();
      }, 180);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [cues.length, showPasteBox]);

  const handleQuickSave = async () => {
    if (!selectionDraft) return;
    setSavingQuick(true);
    try {
      await onQuickCreateQuote({
        startTime: selectionDraft.startTime,
        endTime: selectionDraft.endTime,
        text: selectionDraft.text,
        color: quickColor,
        codeId: quickCodeId || undefined,
      });
      clearSelectionDraft();
    } finally {
      setSavingQuick(false);
    }
  };

  const handleCueQuoteClick = (cue: TranscriptCue, e: React.MouseEvent) => {
    e.stopPropagation();
    const startSec = Math.max(0, Math.floor(cue.startTime));
    const endSec = Math.max(startSec + 1, Math.ceil(cue.endTime));
    onPopulateClipForm(startSec, endSec, cue.text);
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_SUBTITLE_FILE_BYTES) {
      return;
    }
    onUploadSubtitleFile(file);
  };

  const availableTracks = transcript?.availableTracks ?? [];

  return (
    <aside className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden @min-[920px]:h-[calc(100vh-148px)] @min-[920px]:sticky @min-[920px]:top-4 max-h-[520px] @min-[920px]:max-h-none">
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Captions className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              Transcripción
            </h3>
            {cues.length > 0 && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                · {filteredCues.length}
                {searchQuery.trim() ? `/${cues.length}` : ''}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".srt,.vtt,text/vtt,text/plain"
              onChange={handleFileInput}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => setShowPasteBox((v) => !v)}
              title="Pegar transcripción copiada desde YouTube"
              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md transition-colors ${
                showPasteBox
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <ClipboardPaste className="w-3 h-3" />
              <span className="hidden xl:inline">Pegar</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Cargar archivo de subtítulos .SRT o .VTT"
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors"
            >
              <Upload className="w-3 h-3" />
              <span className="hidden xl:inline">.SRT/.VTT</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onRetryFetch(
                  transcript?.languageCode && transcript.languageCode !== 'local'
                    ? transcript.languageCode
                    : undefined
                )
              }
              disabled={loading}
              title="Buscar o actualizar subtítulos de YouTube"
              aria-label="Buscar o actualizar subtítulos de YouTube"
              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md disabled:opacity-40 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Track selector + follow playback */}
        {cues.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {availableTracks.length > 1 ? (
              <select
                value={transcript?.languageCode ?? ''}
                onChange={(e) => onRetryFetch(e.target.value)}
                disabled={loading}
                aria-label="Idioma de subtítulos"
                className="max-w-[190px] px-2 py-1 text-[11px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-200 focus:outline-none truncate"
              >
                {availableTracks.map((t) => (
                  <option
                    key={`${t.languageCode}-${t.isAutoGenerated ? 'asr' : 'man'}`}
                    value={t.languageCode}
                  >
                    {t.label}
                    {t.isAutoGenerated ? ' (auto)' : ''}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {transcript?.label || 'Subtítulos'}
                {transcript?.isAutoGenerated ? ' · auto' : ''}
              </span>
            )}

            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={followPlayback}
                onChange={(e) => setFollowPlayback(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
              />
              Seguir video
            </label>
          </div>
        )}

        {/* Search input */}
        {cues.length > 0 && (
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar en la transcripción..."
              aria-label="Buscar en la transcripción"
              className="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Limpiar búsqueda"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Inline Selection Citation Bar */}
      {selectionDraft && (
        <div className="px-3.5 py-2.5 bg-blue-50/90 dark:bg-blue-950/60 border-b border-blue-200 dark:border-blue-800/80 space-y-2 shrink-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-blue-900 dark:text-blue-200 tabular-nums">
                Citar selección [{formatTimestamp(selectionDraft.startTime)} -{' '}
                {formatTimestamp(selectionDraft.endTime)}]
              </p>
              <p className="text-[11px] text-slate-700 dark:text-slate-300 truncate mt-0.5 italic">
                “{selectionDraft.text}”
              </p>
            </div>
            <button
              type="button"
              onClick={clearSelectionDraft}
              aria-label="Cancelar selección"
              className="p-0.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-100 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {HIGHLIGHT_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setQuickColor(c.id)}
                  title={c.label}
                  aria-label={`Resaltar en ${c.label}`}
                  style={{ backgroundColor: c.swatchHex }}
                  className={`w-4 h-4 rounded-full border transition-transform ${
                    quickColor === c.id
                      ? 'border-slate-900 dark:border-white scale-110'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                />
              ))}
            </div>

            {flatCodes.length > 0 && (
              <select
                value={quickCodeId}
                onChange={(e) => setQuickCodeId(e.target.value)}
                aria-label="Código rápido"
                className="max-w-[140px] px-2 py-1 text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200 focus:outline-none truncate"
              >
                <option value="">Sin código</option>
                {flatCodes.map((n) => (
                  <option key={n.code.id} value={n.code.id}>
                    {formatIndentedCodeLabel(n)}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={savingQuick}
              onClick={() => void handleQuickSave()}
              className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50 whitespace-nowrap"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              {savingQuick ? 'Guardando...' : 'Guardar cita'}
            </button>
            <button
              type="button"
              onClick={() => {
                onPopulateClipForm(
                  selectionDraft.startTime,
                  selectionDraft.endTime,
                  selectionDraft.text
                );
                clearSelectionDraft();
              }}
              className="px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md whitespace-nowrap"
            >
              Editar / memo
            </button>
          </div>
        </div>
      )}

      {/* Body */}
      <div
        ref={listRef}
        onMouseUp={handleMouseUpInTranscript}
        onTouchEnd={() => {
          window.setTimeout(() => captureSelectionFromTranscript.current(), 120);
        }}
        className="flex-1 overflow-y-auto qda-scroll p-2 space-y-0.5"
      >
        {showPasteBox ? (
          <div className="p-3 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Pegar transcripción de YouTube
              </p>
              <button
                type="button"
                onClick={() => setShowPasteBox(false)}
                aria-label="Cerrar pegado"
                className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <ol className="text-[11px] text-slate-600 dark:text-slate-400 space-y-1 list-decimal list-inside leading-relaxed">
              <li>
                Abrí el video en YouTube, desplegá la descripción y tocá{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  Mostrar transcripción
                </strong>
                .
              </li>
              <li>
                Seleccioná el texto con los tiempos, copialo (
                <span className="font-mono">Ctrl+C</span>) y pegalo aquí.
              </li>
            </ol>

            {youtubeUrl && (
              <a
                href={youtubeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                <ExternalLink className="w-3 h-3" />
                Abrir este video en YouTube
              </a>
            )}

            <textarea
              rows={8}
              value={pasteInput}
              onChange={(e) => setPasteInput(e.target.value)}
              placeholder={'0:00\nBienvenidos a esta entrevista...\n0:06\nHoy conversamos sobre...'}
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 font-mono leading-relaxed resize-y"
            />

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {pasteInput.trim()
                  ? pastePreviewCount > 0
                    ? `${pastePreviewCount} líneas detectadas`
                    : 'No se detectaron marcas de tiempo'
                  : 'Admite YouTube, .SRT y .VTT'}
              </span>
              <button
                type="button"
                disabled={pastePreviewCount === 0 || savingPaste}
                onClick={() => void handleConfirmPaste()}
                className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-40 whitespace-nowrap"
              >
                {savingPaste ? 'Importando...' : 'Importar'}
              </button>
            </div>
          </div>
        ) : loading && cues.length === 0 ? (
          <div className="py-12 px-4 flex flex-col items-center justify-center text-center gap-2">
            <Loader2 className="w-5 h-5 text-blue-600 dark:text-blue-400 animate-spin" />
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Buscando subtítulos del video...
            </p>
          </div>
        ) : cues.length === 0 ? (
          <div className="py-8 px-4 text-center space-y-3">
            <Captions className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto" />
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {error ||
                'Este video aún no tiene transcripción cargada. Podés buscar subtítulos automáticos, pegar la transcripción de YouTube o subir un archivo .SRT / .VTT.'}
            </p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => setShowPasteBox(true)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                Pegar transcripción de YouTube
              </button>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => onRetryFetch()}
                  disabled={loading}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Reintentar
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg"
                >
                  <Upload className="w-3.5 h-3.5" />
                  .SRT / .VTT
                </button>
              </div>
              {youtubeUrl && (
                <a
                  href={youtubeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline pt-1"
                >
                  <ExternalLink className="w-3 h-3" />
                  Abrir en YouTube para copiar
                </a>
              )}
            </div>
          </div>
        ) : filteredCues.length === 0 ? (
          <div className="py-10 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
            Sin coincidencias para «{searchQuery}».
          </div>
        ) : (
          filteredCues.map((cue) => {
            const isActive = cue.id === activeCueId;
            const linkedQuotes = cueQuotationsMap.get(cue.id) ?? [];
            const selectedHit = linkedQuotes.find((q) => q.id === selectedQuotationId);
            const primaryQuote = selectedHit ?? linkedQuotes[0];
            const quoteColor = primaryQuote
              ? getHighlightColorOption(primaryQuote.color)
              : null;

            return (
              <div
                key={cue.id}
                ref={(node) => {
                  if (node) cueRefs.current.set(cue.id, node);
                  else cueRefs.current.delete(cue.id);
                }}
                style={
                  quoteColor
                    ? {
                        borderLeftColor: quoteColor.underlineHex,
                        backgroundColor: selectedHit
                          ? `${quoteColor.swatchHex}55`
                          : `${quoteColor.swatchHex}28`,
                      }
                    : undefined
                }
                className={`group relative rounded-lg px-2.5 py-2 border-l-3 transition-colors flex items-start gap-2.5 ${
                  quoteColor
                    ? selectedHit
                      ? 'ring-1 ring-slate-900/20 dark:ring-white/30'
                      : ''
                    : isActive
                    ? 'border-l-blue-600 bg-blue-50/75 dark:bg-blue-950/45'
                    : 'border-l-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSeekTo(cue.startTime);
                    if (primaryQuote) {
                      onSelectQuotation(primaryQuote.id);
                    }
                  }}
                  title={
                    primaryQuote
                      ? `Ir a ${formatTimestamp(cue.startTime)} · Cita guardada`
                      : `Saltar a ${formatTimestamp(cue.startTime)}`
                  }
                  className={`font-mono text-[11px] tabular-nums shrink-0 mt-0.5 transition-colors select-none ${
                    isActive
                      ? 'font-semibold text-blue-700 dark:text-blue-300'
                      : 'text-slate-400 dark:text-slate-500 hover:text-blue-600 dark:hover:text-blue-400'
                  }`}
                >
                  {formatTimestamp(cue.startTime)}
                </button>

                <p
                  className="flex-1 min-w-0 text-xs leading-relaxed text-slate-800 dark:text-slate-200 select-text cursor-text"
                  onClick={() => {
                    const sel = window.getSelection();
                    if (sel && !sel.isCollapsed) return;
                    onSeekTo(cue.startTime);
                    if (primaryQuote) {
                      onSelectQuotation(primaryQuote.id);
                    }
                  }}
                >
                  {renderHighlightedText(cue.text, searchQuery)}
                </p>

                <button
                  type="button"
                  onClick={(e) => handleCueQuoteClick(cue, e)}
                  title="Usar esta línea en el creador de citas"
                  aria-label="Citar esta línea"
                  className="opacity-70 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 p-1 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 rounded transition-opacity shrink-0"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Subtle Footer Hint */}
      {cues.length > 0 && (
        <div className="px-3.5 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/60 text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
          Hacé clic en un tiempo para navegar · Seleccioná texto para crear una cita.
        </div>
      )}
    </aside>
  );
}
