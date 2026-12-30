import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Captions,
  ExternalLink,
  Headphones,
  MessageSquarePlus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Scissors,
  Tag,
  Upload,
  Video as VideoIcon,
  Volume2,
  VolumeX,
  X,
  Youtube,
} from 'lucide-react';
import {
  createCode,
  createOrUpdateMemo,
  createQuotation,
  db,
  getMediaBlob,
  toggleQuotationCode,
  touchProject,
  updateSourceYoutubeTranscript,
} from '../db/database';
import {
  CODE_SWATCH_COLORS,
  HIGHLIGHT_COLORS,
  getHighlightColorOption,
  isMediaLocation,
  type Code,
  type HighlightColorId,
  type Quotation,
  type Source,
} from '../types/qda';
import {
  MAX_CODE_NESTING_LEVEL,
  flattenCodeTree,
  formatIndentedCodeLabel,
} from '../utils/codeHierarchy';
import { formatTimestamp, parseTimestamp } from '../utils/formatters';
import {
  buildCanonicalYouTubeUrl,
  extractYouTubeVideoId,
} from '../utils/mediaUtils';
import {
  buildTranscriptSnippetFromRange,
  parseTranscriptText,
} from '../utils/subtitles';
import { fetchYouTubeTranscript } from '../services/platform';
import { useToast } from './ToastProvider';
import { YouTubeTranscriptPanel } from './YouTubeTranscriptPanel';

// Minimal YouTube IFrame API types
interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  setPlaybackRate: (rate: number) => void;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    options: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: { target: YTPlayerInstance }) => void;
        onStateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
        onError?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState?: {
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('No browser window'));
  }
  if (window.YT && window.YT.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) {
    return ytApiPromise;
  }

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]'
    );

    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (prevCallback) prevCallback();
      if (window.YT) {
        resolve(window.YT);
      } else {
        ytApiPromise = null;
        reject(new Error('No se pudo inicializar YouTube IFrame API'));
      }
    };

    if (!existingScript) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        ytApiPromise = null;
        reject(new Error('No se pudo cargar el reproductor de YouTube'));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

interface MediaViewerProps {
  projectId: string;
  source: Source;
  quotations: Quotation[];
  codes: Code[];
  selectedQuotationId: string | null;
  scrollTrigger: number;
  onSelectQuotation: (quotationId: string | null) => void;
}

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2];

export function MediaViewer({
  projectId,
  source,
  quotations,
  codes,
  selectedQuotationId,
  scrollTrigger,
  onSelectQuotation,
}: MediaViewerProps) {
  const { showToast } = useToast();

  // Local media blob URL state (audio / video)
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loadingBlob, setLoadingBlob] = useState(false);
  const [missingBlob, setMissingBlob] = useState(false);
  const relinkInputRef = useRef<HTMLInputElement>(null);

  // Media elements & YouTube player refs
  const htmlMediaRef = useRef<HTMLAudioElement | HTMLVideoElement | null>(null);
  const ytContainerRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const [ytReady, setYtReady] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(true);
  const [loadingTranscript, setLoadingTranscript] = useState(false);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const autoFetchedVideoIdsRef = useRef<Set<string>>(new Set());
  const clipFormRef = useRef<HTMLFormElement>(null);

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const segmentStopAtRef = useRef<number | null>(null);

  // Quotation creation state
  const [startInput, setStartInput] = useState('00:00');
  const [endInput, setEndInput] = useState('00:15');
  const [clipText, setClipText] = useState('');
  const [selectedColor, setSelectedColor] = useState<HighlightColorId>('amber');
  const [selectedCodeId, setSelectedCodeId] = useState('');
  const [showNewCodeFields, setShowNewCodeFields] = useState(false);
  const [newCodeName, setNewCodeName] = useState('');
  const [newCodeColor, setNewCodeColor] = useState<string>(
    CODE_SWATCH_COLORS[0]
  );
  const [newCodeParentId, setNewCodeParentId] = useState('');
  const [creatingCode, setCreatingCode] = useState(false);
  const [showMemoFields, setShowMemoFields] = useState(false);
  const [clipMemoTitle, setClipMemoTitle] = useState('');
  const [clipMemoContent, setClipMemoContent] = useState('');
  const [savingQuote, setSavingQuote] = useState(false);

  const flatCodes = useMemo(() => flattenCodeTree(codes), [codes]);
  const validParentOptions = useMemo(
    () => flatCodes.filter((n) => n.level < MAX_CODE_NESTING_LEVEL),
    [flatCodes]
  );

  useEffect(() => {
    if (selectedCodeId && !codes.some((c) => c.id === selectedCodeId)) {
      setSelectedCodeId('');
    }
    if (
      newCodeParentId &&
      !validParentOptions.some((n) => n.code.id === newCodeParentId)
    ) {
      setNewCodeParentId('');
    }
  }, [codes, selectedCodeId, newCodeParentId, validParentOptions]);

  const youtubeVideoId = useMemo(() => {
    if (source.type !== 'youtube') return null;
    return extractYouTubeVideoId(source.url || source.content);
  }, [source.type, source.url, source.content]);

  const handleLoadYouTubeTranscript = useCallback(
    async (lang?: string, silent = false) => {
      if (source.type !== 'youtube' || !youtubeVideoId) return;
      setLoadingTranscript(true);
      setTranscriptError(null);
      try {
        const safeLang = lang && lang !== 'local' ? lang : undefined;
        const res = await fetchYouTubeTranscript(youtubeVideoId, safeLang);
        if (res.transcript) {
          await updateSourceYoutubeTranscript(source.id, res.transcript);
          if (!silent) {
            showToast('Subtítulos cargados y guardados en el proyecto', {
              description: `${res.transcript.cues.length} líneas · ${res.transcript.label}`,
              variant: 'success',
            });
          }
        } else {
          setTranscriptError(
            res.error ||
              'No se encontraron subtítulos públicos para este video. Podés cargar un archivo .SRT o .VTT.'
          );
          if (!silent) {
            showToast(res.error || 'No se encontraron subtítulos disponibles', {
              variant: 'error',
            });
          }
        }
      } catch {
        const msg =
          'No se pudieron obtener los subtítulos en este momento. Podés cargar un archivo .SRT o .VTT.';
        setTranscriptError(msg);
        if (!silent) showToast(msg, { variant: 'error' });
      } finally {
        setLoadingTranscript(false);
      }
    },
    [source.id, source.type, youtubeVideoId, showToast]
  );

  // Auto-fetch captions once per uncached YouTube video when opened in Analysis
  useEffect(() => {
    if (source.type !== 'youtube' || !youtubeVideoId) {
      setTranscriptError(null);
      setLoadingTranscript(false);
      return;
    }
    if (source.youtubeTranscript?.cues?.length) {
      setTranscriptError(null);
      return;
    }
    const fetchKey = `${source.id}:${youtubeVideoId}`;
    if (autoFetchedVideoIdsRef.current.has(fetchKey)) return;
    autoFetchedVideoIdsRef.current.add(fetchKey);
    void handleLoadYouTubeTranscript(undefined, true);
  }, [
    source.id,
    source.type,
    source.youtubeTranscript?.cues?.length,
    youtubeVideoId,
    handleLoadYouTubeTranscript,
  ]);

  const handleImportTranscriptText = useCallback(
    async (rawText: string, sourceLabel = 'Transcripción importada'): Promise<boolean> => {
      try {
        const cues = parseTranscriptText(rawText);
        if (!cues.length) {
          showToast(
            'No se encontraron marcas de tiempo válidas (formato YouTube, .SRT o .VTT)',
            { variant: 'error' }
          );
          return false;
        }
        await updateSourceYoutubeTranscript(source.id, {
          languageCode: 'local',
          label: sourceLabel,
          isAutoGenerated: false,
          cues,
          fetchedAt: new Date().toISOString(),
        });
        setTranscriptError(null);
        setShowTranscript(true);
        showToast('Transcripción guardada en el proyecto', {
          description: `${cues.length} líneas listas para navegar y citar.`,
          variant: 'success',
        });
        return true;
      } catch {
        showToast('No se pudo guardar la transcripción', { variant: 'error' });
        return false;
      }
    },
    [source.id, showToast]
  );

  const handleUploadSubtitleFile = useCallback(
    async (file: File) => {
      try {
        const rawText = await file.text();
        const label = file.name.replace(/\.(srt|vtt|txt)$/i, '').trim() || 'Archivo local';
        await handleImportTranscriptText(rawText, `${label} (local)`);
      } catch {
        showToast('No se pudo leer el archivo de subtítulos', { variant: 'error' });
      }
    },
    [handleImportTranscriptText, showToast]
  );

  const mediaQuotations = useMemo(() => {
    return quotations
      .filter((q) => isMediaLocation(q.location))
      .sort((a, b) => {
        if (!isMediaLocation(a.location) || !isMediaLocation(b.location)) return 0;
        return a.location.startTime - b.location.startTime;
      });
  }, [quotations]);

  const selectedQuotation = useMemo(
    () => mediaQuotations.find((q) => q.id === selectedQuotationId) ?? null,
    [mediaQuotations, selectedQuotationId]
  );

  // Load local Blob for audio/video
  useEffect(() => {
    if (source.type !== 'audio' && source.type !== 'video') {
      setBlobUrl(null);
      setMissingBlob(false);
      setLoadingBlob(false);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;

    setLoadingBlob(true);
    setMissingBlob(false);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
    segmentStopAtRef.current = null;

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
  }, [source.id, source.type]);

  // Initialize YouTube IFrame Player
  useEffect(() => {
    if (source.type !== 'youtube') {
      setYtReady(false);
      setYtError(null);
      return;
    }

    if (!youtubeVideoId) {
      setYtError('El enlace de YouTube no contiene un identificador de video válido.');
      return;
    }

    let disposed = false;
    setYtReady(false);
    setYtError(null);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
    segmentStopAtRef.current = null;

    loadYouTubeIframeApi()
      .then((YT) => {
        if (disposed || !ytContainerRef.current) return;
        ytContainerRef.current.innerHTML = '';
        const mountEl = document.createElement('div');
        ytContainerRef.current.appendChild(mountEl);

        const applyReferrerPolicy = () => {
          const iframe = ytContainerRef.current?.querySelector('iframe');
          if (iframe) {
            iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
          }
        };

        const player = new YT.Player(mountEl, {
          videoId: youtubeVideoId,
          width: '100%',
          height: '100%',
          playerVars: {
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
          },
          events: {
            onReady: (e) => {
              if (disposed) return;
              ytPlayerRef.current = e.target;
              applyReferrerPolicy();
              setYtReady(true);
              const dur = e.target.getDuration();
              if (Number.isFinite(dur) && dur > 0) setDuration(dur);
              setIsMuted(e.target.isMuted());
            },
            onStateChange: (e) => {
              if (disposed) return;
              // YT.PlayerState.PLAYING === 1
              setIsPlaying(e.data === 1);
              const dur = e.target.getDuration();
              if (Number.isFinite(dur) && dur > 0) setDuration(dur);
            },
            onError: (e) => {
              if (disposed) return;
              if (e.data === 101 || e.data === 150) {
                setYtError(
                  'El propietario del video deshabilitó la reproducción incrustada fuera de YouTube.'
                );
              } else if (e.data === 100) {
                setYtError('No se encontró el video en YouTube o es privado.');
              } else if (e.data === 153) {
                setYtError(
                  'YouTube rechazó la incrustación por falta de referencia HTTPS (Error 153). Actualizá y volvé a empaquetar la app de escritorio o abrilo en YouTube.'
                );
              } else {
                setYtError('No se pudo cargar el reproductor de YouTube.');
              }
            },
          },
        });

        applyReferrerPolicy();
        ytPlayerRef.current = player;
      })
      .catch((err) => {
        if (!disposed) {
          setYtError(
            err instanceof Error
              ? err.message
              : 'Error al cargar el reproductor de YouTube.'
          );
        }
      });

    return () => {
      disposed = true;
      try {
        ytPlayerRef.current?.destroy();
      } catch {
        // ignore cleanup error
      }
      ytPlayerRef.current = null;
      setYtReady(false);
    };
  }, [source.id, source.type, youtubeVideoId]);

  const seekTo = useCallback(
    (seconds: number) => {
      const clamped = Math.max(0, duration > 0 ? Math.min(seconds, duration) : seconds);
      setCurrentTime(clamped);
      if (source.type === 'youtube') {
        if (ytPlayerRef.current && ytReady) {
          ytPlayerRef.current.seekTo(clamped, true);
        }
      } else if (htmlMediaRef.current) {
        htmlMediaRef.current.currentTime = clamped;
      }
    },
    [duration, source.type, ytReady]
  );

  const playMedia = useCallback(() => {
    if (source.type === 'youtube') {
      if (ytPlayerRef.current && ytReady) {
        ytPlayerRef.current.playVideo();
      }
    } else if (htmlMediaRef.current) {
      htmlMediaRef.current.play().catch(() => {
        // Autoplay restriction fallback
      });
    }
  }, [source.type, ytReady]);

  const pauseMedia = useCallback(() => {
    segmentStopAtRef.current = null;
    if (source.type === 'youtube') {
      if (ytPlayerRef.current && ytReady) {
        ytPlayerRef.current.pauseVideo();
      }
    } else if (htmlMediaRef.current) {
      htmlMediaRef.current.pause();
    }
  }, [source.type, ytReady]);

  const togglePlayPause = useCallback(() => {
    if (isPlaying) {
      pauseMedia();
    } else {
      segmentStopAtRef.current = null;
      playMedia();
    }
  }, [isPlaying, pauseMedia, playMedia]);

  // Poll YouTube current time & handle segment auto-stop
  useEffect(() => {
    if (source.type !== 'youtube' || !ytReady) return;
    const interval = window.setInterval(() => {
      const player = ytPlayerRef.current;
      if (!player) return;
      try {
        const t = player.getCurrentTime();
        const d = player.getDuration();
        if (Number.isFinite(t)) {
          setCurrentTime(t);
          if (segmentStopAtRef.current !== null && t >= segmentStopAtRef.current) {
            segmentStopAtRef.current = null;
            player.pauseVideo();
          }
        }
        if (Number.isFinite(d) && d > 0) setDuration(d);
      } catch {
        // ignore transient player read errors
      }
    }, 200);
    return () => window.clearInterval(interval);
  }, [source.type, ytReady]);

  // Scroll/Seek when user selects a quotation from AnalysisPanel
  const lastAppliedTriggerRef = useRef<string>('');
  useEffect(() => {
    if (!selectedQuotationId || scrollTrigger === 0) return;
    const key = `${source.id}:${selectedQuotationId}:${scrollTrigger}`;
    if (lastAppliedTriggerRef.current === key) return;
    const q = mediaQuotations.find((item) => item.id === selectedQuotationId);
    if (!q || !isMediaLocation(q.location)) return;
    if (source.type === 'youtube' && !ytReady) return;
    if ((source.type === 'audio' || source.type === 'video') && !blobUrl) return;

    lastAppliedTriggerRef.current = key;
    segmentStopAtRef.current = null;
    seekTo(q.location.startTime);
  }, [
    selectedQuotationId,
    scrollTrigger,
    source.id,
    source.type,
    mediaQuotations,
    ytReady,
    blobUrl,
    seekTo,
  ]);

  const handlePlaySegment = (startTime: number, endTime: number) => {
    seekTo(startTime);
    segmentStopAtRef.current = endTime > startTime ? endTime : null;
    playMedia();
  };

  const handleRateChange = (rate: number) => {
    setPlaybackRate(rate);
    if (source.type === 'youtube') {
      ytPlayerRef.current?.setPlaybackRate(rate);
    } else if (htmlMediaRef.current) {
      htmlMediaRef.current.playbackRate = rate;
    }
  };

  const handleToggleMute = () => {
    if (source.type === 'youtube') {
      const player = ytPlayerRef.current;
      if (!player) return;
      if (isMuted) {
        player.unMute();
        setIsMuted(false);
      } else {
        player.mute();
        setIsMuted(true);
      }
    } else if (htmlMediaRef.current) {
      htmlMediaRef.current.muted = !htmlMediaRef.current.muted;
      setIsMuted(htmlMediaRef.current.muted);
    }
  };

  const handleMarkStart = useCallback(() => {
    const startSec = Math.floor(currentTime);
    setStartInput(formatTimestamp(startSec));
    const parsedEnd = parseTimestamp(endInput);
    if (parsedEnd === null || parsedEnd <= startSec) {
      const suggestedEnd =
        duration > 0 ? Math.min(Math.floor(duration), startSec + 15) : startSec + 15;
      setEndInput(formatTimestamp(Math.max(startSec + 1, suggestedEnd)));
    }
  }, [currentTime, duration, endInput]);

  const handleMarkEnd = useCallback(() => {
    let endSec = Math.max(1, Math.ceil(currentTime));
    const parsedStart = parseTimestamp(startInput);
    if (parsedStart !== null && parsedStart >= endSec) {
      if (endSec > 1) {
        setStartInput(formatTimestamp(Math.max(0, endSec - 5)));
      } else {
        endSec = parsedStart + 5;
      }
    }
    setEndInput(formatTimestamp(endSec));
  }, [currentTime, startInput]);

  // Keyboard shortcuts (Space: play/pause, I: mark start, O: mark end) when not typing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        handleMarkStart();
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        handleMarkEnd();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlayPause, handleMarkStart, handleMarkEnd]);

  const openNewCodeCreator = () => {
    setNewCodeColor(
      CODE_SWATCH_COLORS[codes.length % CODE_SWATCH_COLORS.length]
    );
    setShowNewCodeFields(true);
  };

  const resolveOrCreateInlineCode = async (): Promise<string | null> => {
    const trimmed = newCodeName.trim();
    if (!trimmed) return null;

    const existing = codes.find(
      (c) => c.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (existing) {
      setSelectedCodeId(existing.id);
      setNewCodeName('');
      setShowNewCodeFields(false);
      return existing.id;
    }

    const createdCode = await createCode({
      projectId,
      name: trimmed,
      color: newCodeColor,
      parentId: newCodeParentId || undefined,
    });
    setSelectedCodeId(createdCode.id);
    setNewCodeName('');
    setNewCodeParentId('');
    setShowNewCodeFields(false);
    return createdCode.id;
  };

  const handleCreateInlineCode = async () => {
    if (!newCodeName.trim()) {
      showToast('Ingresá un nombre para el nuevo código', { variant: 'error' });
      return;
    }
    setCreatingCode(true);
    try {
      const codeId = await resolveOrCreateInlineCode();
      if (codeId) {
        showToast('Código creado y seleccionado para esta cita', {
          variant: 'success',
        });
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo crear el código',
        { variant: 'error' }
      );
    } finally {
      setCreatingCode(false);
    }
  };

  const handleCreateMediaQuotation = async (e: React.FormEvent) => {
    e.preventDefault();
    const startSec = parseTimestamp(startInput);
    const endSec = parseTimestamp(endInput);

    if (startSec === null || endSec === null) {
      showToast('Formato de tiempo inválido', {
        description: 'Usá mm:ss o hh:mm:ss (por ejemplo, 02:15).',
        variant: 'error',
      });
      return;
    }

    if (endSec <= startSec) {
      showToast('El tiempo de fin debe ser posterior al inicio', {
        variant: 'error',
      });
      return;
    }

    setSavingQuote(true);
    try {
      let codeIdToAttach = selectedCodeId;
      if (showNewCodeFields && newCodeName.trim()) {
        const inlineCodeId = await resolveOrCreateInlineCode();
        if (inlineCodeId) {
          codeIdToAttach = inlineCodeId;
        }
      }

      const rangeLabel = `[${formatTimestamp(startSec)} - ${formatTimestamp(endSec)}]`;
      const autoTranscriptText =
        !clipText.trim() && source.youtubeTranscript?.cues?.length
          ? buildTranscriptSnippetFromRange(
              source.youtubeTranscript.cues,
              startSec,
              endSec
            )
          : '';
      const finalText = clipText.trim()
        ? clipText.trim()
        : autoTranscriptText || `Fragmento ${rangeLabel}`;

      const created = await createQuotation({
        projectId,
        sourceId: source.id,
        selectedText: finalText,
        color: selectedColor,
        location: { startTime: startSec, endTime: endSec },
      });

      if (codeIdToAttach) {
        await toggleQuotationCode(projectId, created.id, codeIdToAttach);
      }

      if (clipMemoContent.trim()) {
        await createOrUpdateMemo({
          projectId,
          targetType: 'quotation',
          targetId: created.id,
          title: clipMemoTitle.trim() || undefined,
          content: clipMemoContent.trim(),
        });
      }

      onSelectQuotation(created.id);
      setClipText('');
      setClipMemoTitle('');
      setClipMemoContent('');
      setShowMemoFields(false);
      setShowNewCodeFields(false);
      setNewCodeName('');
      setNewCodeParentId('');
      showToast(`Cita ${rangeLabel} guardada`, { variant: 'success' });
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'No se pudo guardar la cita multimedia',
        { variant: 'error' }
      );
    } finally {
      setSavingQuote(false);
    }
  };

  const handleQuickCreateFromTranscript = async (params: {
    startTime: number;
    endTime: number;
    text: string;
    color: HighlightColorId;
    codeId?: string;
  }) => {
    try {
      const created = await createQuotation({
        projectId,
        sourceId: source.id,
        selectedText: params.text.trim(),
        color: params.color,
        location: { startTime: params.startTime, endTime: params.endTime },
      });
      if (params.codeId) {
        await toggleQuotationCode(projectId, created.id, params.codeId);
      }
      onSelectQuotation(created.id);
      showToast(
        `Cita [${formatTimestamp(params.startTime)} - ${formatTimestamp(
          params.endTime
        )}] guardada en la transcripción`,
        { variant: 'success' }
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo guardar la cita',
        { variant: 'error' }
      );
    }
  };

  const handlePopulateClipForm = (
    startTime: number,
    endTime: number,
    text: string
  ) => {
    setStartInput(formatTimestamp(startTime));
    setEndInput(formatTimestamp(endTime));
    setClipText(text);
    seekTo(startTime);
    clipFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleFillTextFromTranscript = () => {
    const startSec = parseTimestamp(startInput);
    const endSec = parseTimestamp(endInput);
    if (startSec === null || endSec === null || endSec <= startSec) {
      showToast('Indicá un intervalo de tiempo válido primero', {
        variant: 'error',
      });
      return;
    }
    const cues = source.youtubeTranscript?.cues ?? [];
    const snippet = buildTranscriptSnippetFromRange(cues, startSec, endSec);
    if (!snippet) {
      showToast('No hay texto de subtítulos en ese intervalo', {
        variant: 'info',
      });
      return;
    }
    setClipText(snippet);
  };

  const handleRelinkFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      await db.mediaBlobs.put({
        sourceId: source.id,
        projectId,
        mimeType: file.type || 'application/octet-stream',
        blob: file,
      });
      await touchProject(projectId);
      const url = URL.createObjectURL(file);
      setBlobUrl(url);
      setMissingBlob(false);
      showToast('Archivo multimedia vinculado nuevamente en este dispositivo', {
        variant: 'success',
      });
    } catch {
      showToast('No se pudo cargar el archivo multimedia', { variant: 'error' });
    }
  };

  const handleSeekBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    segmentStopAtRef.current = null;
    seekTo(ratio * duration);
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  const safeYouTubeHref =
    youtubeVideoId ? buildCanonicalYouTubeUrl(youtubeVideoId) : undefined;

  return (
    <section className="@container flex-1 flex flex-col h-full min-w-0 bg-slate-50/50 dark:bg-slate-950 relative overflow-x-hidden">
      {/* Toolbar */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-2.5 flex items-center justify-between gap-4 shrink-0">
        <div className="min-w-0 flex items-center gap-2.5">
          {source.type === 'audio' ? (
            <Headphones className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          ) : source.type === 'youtube' ? (
            <Youtube className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
          ) : (
            <VideoIcon className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          )}
          <h2
            className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate"
            title={source.title}
          >
            {source.title}
          </h2>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
            <span>{source.type === 'youtube' ? 'YOUTUBE' : source.type.toUpperCase()}</span>
            {duration > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{formatTimestamp(duration)}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>
              {mediaQuotations.length}{' '}
              {mediaQuotations.length === 1 ? 'cita' : 'citas'}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {source.type === 'youtube' && (
            <button
              type="button"
              onClick={() => setShowTranscript((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                showTranscript
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                  : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <Captions className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Transcripción</span>
            </button>
          )}
          {safeYouTubeHref && (
            <a
              href={safeYouTubeHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Abrir en YouTube</span>
            </a>
          )}
        </div>
      </div>

      {/* Subtle Hint Bar */}
      <div className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200/70 dark:border-slate-800 px-5 py-1.5 flex items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
        <span className="inline-flex items-center gap-1.5 truncate">
          <Scissors className="w-3 h-3 text-slate-400 dark:text-slate-500 shrink-0" />
          Reproducí el medio y usá «Marcar inicio» (tecla I) y «Marcar fin» (tecla O) para crear citas por intervalo.
        </span>
        {selectedQuotation && isMediaLocation(selectedQuotation.location) && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (isMediaLocation(selectedQuotation.location)) {
                  handlePlaySegment(
                    selectedQuotation.location.startTime,
                    selectedQuotation.location.endTime
                  );
                }
              }}
              className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
            >
              Reproducir cita [{formatTimestamp(selectedQuotation.location.startTime)} -{' '}
              {formatTimestamp(selectedQuotation.location.endTime)}]
            </button>
            <button
              type="button"
              onClick={() => onSelectQuotation(null)}
              className="text-slate-500 dark:text-slate-400 hover:underline"
            >
              Quitar selección
            </button>
          </div>
        )}
      </div>

      {/* Scrollable Multimedia Stage + Clip Workbench */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden qda-scroll px-4 sm:px-6 py-5">
        <div
          className={`mx-auto gap-5 ${
            source.type === 'youtube' && showTranscript
              ? 'max-w-7xl grid grid-cols-1 @min-[920px]:grid-cols-[minmax(0,1fr)_350px] items-start'
              : 'max-w-4xl space-y-5'
          }`}
        >
          <div className="min-w-0 space-y-5">
          {/* Player Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {/* Media Viewport */}
            {source.type === 'youtube' ? (
              <div className="relative aspect-video bg-slate-950">
                {ytError ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-slate-200">
                    <Youtube className="w-10 h-10 text-red-500 mb-3" />
                    <p className="text-sm font-semibold">{ytError}</p>
                    {safeYouTubeHref && (
                      <a
                        href={safeYouTubeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Ver video en YouTube
                      </a>
                    )}
                  </div>
                ) : (
                  <div ref={ytContainerRef} className="w-full h-full" />
                )}
              </div>
            ) : loadingBlob ? (
              <div className="aspect-video max-h-[360px] bg-slate-950/90 flex items-center justify-center">
                <p className="text-xs text-slate-300">Cargando archivo multimedia...</p>
              </div>
            ) : missingBlob || !blobUrl ? (
              <div className="p-8 text-center bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800">
                <Upload className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Archivo multimedia no disponible localmente
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 max-w-md mx-auto leading-relaxed">
                  Si sincronizaste este proyecto desde otro dispositivo y el archivo superaba 25 MB,
                  podés volver a vincularlo desde tu computadora sin perder tus citas.
                </p>
                <input
                  ref={relinkInputRef}
                  type="file"
                  accept={source.type === 'audio' ? 'audio/*' : 'video/*'}
                  onChange={handleRelinkFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => relinkInputRef.current?.click()}
                  className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Vincular archivo local
                </button>
              </div>
            ) : source.type === 'video' ? (
              <div className="bg-black flex items-center justify-center">
                <video
                  ref={htmlMediaRef as React.RefObject<HTMLVideoElement>}
                  src={blobUrl}
                  controls
                  playsInline
                  onLoadedMetadata={(e) => {
                    const dur = e.currentTarget.duration;
                    if (Number.isFinite(dur)) setDuration(dur);
                    e.currentTarget.playbackRate = playbackRate;
                  }}
                  onTimeUpdate={(e) => {
                    const t = e.currentTarget.currentTime;
                    setCurrentTime(t);
                    if (
                      segmentStopAtRef.current !== null &&
                      t >= segmentStopAtRef.current
                    ) {
                      segmentStopAtRef.current = null;
                      e.currentTarget.pause();
                    }
                  }}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => {
                    setIsPlaying(false);
                    segmentStopAtRef.current = null;
                  }}
                  className="w-full max-h-[420px] aspect-video"
                />
              </div>
            ) : (
              <div className="px-6 py-7 bg-slate-900 dark:bg-slate-950 text-white flex flex-col gap-4">
                <div className="flex items-center gap-3.5">
                  <div className="w-11 h-11 rounded-xl bg-blue-600/20 border border-blue-500/30 text-blue-400 flex items-center justify-center shrink-0">
                    <Headphones className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">
                      {source.title}
                    </p>
                    <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                      {formatTimestamp(currentTime)} / {formatTimestamp(duration)}
                    </p>
                  </div>
                </div>
                <audio
                  ref={htmlMediaRef as React.RefObject<HTMLAudioElement>}
                  src={blobUrl}
                  controls
                  onLoadedMetadata={(e) => {
                    const dur = e.currentTarget.duration;
                    if (Number.isFinite(dur)) setDuration(dur);
                    e.currentTarget.playbackRate = playbackRate;
                  }}
                  onTimeUpdate={(e) => {
                    const t = e.currentTarget.currentTime;
                    setCurrentTime(t);
                    if (
                      segmentStopAtRef.current !== null &&
                      t >= segmentStopAtRef.current
                    ) {
                      segmentStopAtRef.current = null;
                      e.currentTarget.pause();
                    }
                  }}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => {
                    setIsPlaying(false);
                    segmentStopAtRef.current = null;
                  }}
                  className="w-full"
                />
              </div>
            )}

            {/* Unified Transport + Quotations Timeline */}
            <div className="p-4 space-y-3 border-t border-slate-200 dark:border-slate-800">
              {/* Timeline Seek Track + Quotation Interval Markers */}
              <div className="space-y-1.5">
                <div
                  onClick={handleSeekBarClick}
                  role="slider"
                  aria-label="Línea de tiempo del medio"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(duration)}
                  aria-valuenow={Math.round(currentTime)}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft') {
                      e.preventDefault();
                      seekTo(currentTime - 5);
                    } else if (e.key === 'ArrowRight') {
                      e.preventDefault();
                      seekTo(currentTime + 5);
                    }
                  }}
                  className="relative h-3 flex items-center cursor-pointer group"
                >
                  <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-600 transition-[width] duration-100"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <div
                    className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-blue-600 border-2 border-white dark:border-slate-900 shadow-xs pointer-events-none"
                    style={{ left: `${progressPct}%` }}
                  />
                </div>

                {/* Quotation Highlight Intervals along timeline */}
                {duration > 0 && mediaQuotations.length > 0 && (
                  <div className="relative h-2.5 bg-slate-100 dark:bg-slate-800/70 rounded-full overflow-hidden">
                    {mediaQuotations.map((q) => {
                      if (!isMediaLocation(q.location)) return null;
                      const leftPct = Math.max(
                        0,
                        Math.min(100, (q.location.startTime / duration) * 100)
                      );
                      const widthPct = Math.max(
                        1.2,
                        Math.min(
                          100 - leftPct,
                          ((q.location.endTime - q.location.startTime) / duration) * 100
                        )
                      );
                      const colorOpt = getHighlightColorOption(q.color);
                      const isSelected = q.id === selectedQuotationId;
                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => {
                            onSelectQuotation(q.id);
                            if (isMediaLocation(q.location)) {
                              handlePlaySegment(q.location.startTime, q.location.endTime);
                            }
                          }}
                          title={`[${formatTimestamp(q.location.startTime)} - ${formatTimestamp(q.location.endTime)}] ${q.selectedText}`}
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            backgroundColor: colorOpt.swatchHex,
                          }}
                          className={`absolute top-0 bottom-0 rounded-xs transition-opacity ${
                            isSelected
                              ? 'ring-2 ring-slate-900 dark:ring-white z-10 opacity-100'
                              : 'opacity-85 hover:opacity-100'
                          }`}
                        />
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Transport Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        Pausar
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        Reproducir
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => seekTo(currentTime - 5)}
                    title="Retroceder 5 segundos"
                    className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span className="font-mono tabular-nums">-5s</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => seekTo(currentTime + 5)}
                    title="Avanzar 5 segundos"
                    className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span className="font-mono tabular-nums">+5s</span>
                  </button>

                  <span className="ml-2 text-xs font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                    {formatTimestamp(currentTime)}
                    {duration > 0 ? ` / ${formatTimestamp(duration)}` : ''}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleMute}
                    aria-label={isMuted ? 'Activar sonido' : 'Silenciar'}
                    className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors"
                  >
                    {isMuted ? (
                      <VolumeX className="w-4 h-4" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>

                  <select
                    value={playbackRate}
                    onChange={(e) => handleRateChange(Number(e.target.value))}
                    aria-label="Velocidad de reproducción"
                    className="px-2 py-1 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-200 focus:outline-none"
                  >
                    {PLAYBACK_RATES.map((rate) => (
                      <option key={rate} value={rate}>
                        {rate}x
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Time-Interval Quotation Builder */}
          <form
            ref={clipFormRef}
            onSubmit={handleCreateMediaQuotation}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookmarkPlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Crear cita por intervalo de tiempo
                </h3>
              </div>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                [{startInput} - {endInput}]
              </span>
            </div>

            <div className="grid grid-cols-1 @min-[520px]:grid-cols-2 gap-3">
              <div className="flex items-end gap-2 min-w-0">
                <div className="flex-1 min-w-0">
                  <label
                    htmlFor="media-quote-start"
                    className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1 truncate"
                  >
                    Inicio (mm:ss)
                  </label>
                  <input
                    id="media-quote-start"
                    type="text"
                    value={startInput}
                    onChange={(e) => setStartInput(e.target.value)}
                    placeholder="00:00"
                    className="w-full min-w-[68px] px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleMarkStart}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap shrink-0"
                >
                  Marcar inicio
                </button>
              </div>

              <div className="flex items-end gap-2 min-w-0">
                <div className="flex-1 min-w-0">
                  <label
                    htmlFor="media-quote-end"
                    className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1 truncate"
                  >
                    Fin (mm:ss)
                  </label>
                  <input
                    id="media-quote-end"
                    type="text"
                    value={endInput}
                    onChange={(e) => setEndInput(e.target.value)}
                    placeholder="00:15"
                    className="w-full min-w-[68px] px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleMarkEnd}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap shrink-0"
                >
                  Marcar fin
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="media-quote-text"
                  className="block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                >
                  Transcripción o descripción del fragmento{' '}
                  {source.youtubeTranscript?.cues?.length
                    ? '(se completa desde subtítulos si lo dejás vacío)'
                    : '(opcional)'}
                </label>
                {source.youtubeTranscript?.cues?.length ? (
                  <button
                    type="button"
                    onClick={handleFillTextFromTranscript}
                    className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    Extraer de subtítulos
                  </button>
                ) : null}
              </div>
              <textarea
                id="media-quote-text"
                rows={2}
                value={clipText}
                onChange={(e) => setClipText(e.target.value)}
                placeholder="Transcribí lo dicho en este intervalo o resumí la escena clave..."
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 leading-relaxed resize-y"
              />
            </div>

            {/* Color, Code & Optional Memo Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1.5">
                  {HIGHLIGHT_COLORS.map((color) => {
                    const active = selectedColor === color.id;
                    return (
                      <button
                        key={color.id}
                        type="button"
                        onClick={() => setSelectedColor(color.id)}
                        title={color.label}
                        aria-label={`Color ${color.label}`}
                        style={{ backgroundColor: color.swatchHex }}
                        className={`w-5 h-5 rounded-full border transition-transform ${
                          active
                            ? 'border-slate-900 dark:border-white scale-110'
                            : 'border-slate-300 dark:border-slate-600 hover:scale-105'
                        }`}
                      />
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
                  <select
                    value={selectedCodeId}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__create_new__') {
                        openNewCodeCreator();
                      } else {
                        setSelectedCodeId(val);
                      }
                    }}
                    aria-label="Código inicial para la cita"
                    className="min-w-0 max-w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none"
                  >
                    <option value="">Sin código inicial</option>
                    {flatCodes.map((n) => (
                      <option key={n.code.id} value={n.code.id}>
                        {formatIndentedCodeLabel(n)}
                      </option>
                    ))}
                    <option value="__create_new__">
                      + Crear nuevo código...
                    </option>
                  </select>

                  <button
                    type="button"
                    onClick={() => {
                      if (showNewCodeFields) {
                        setShowNewCodeFields(false);
                      } else {
                        openNewCodeCreator();
                      }
                    }}
                    title="Crear un nuevo código asociado"
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      showNewCodeFields
                        ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Nuevo código
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowMemoFields((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                >
                  <MessageSquarePlus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  {showMemoFields ? 'Ocultar memo' : 'Agregar memo'}
                </button>
              </div>

              <button
                type="submit"
                disabled={savingQuote}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {savingQuote ? 'Guardando...' : 'Guardar cita'}
              </button>
            </div>

            {showNewCodeFields && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
                    <Tag className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    Nuevo código para asociar a esta cita
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowNewCodeFields(false);
                      setNewCodeName('');
                      setNewCodeParentId('');
                    }}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-3 h-3" />
                    Cancelar
                  </button>
                </div>

                {validParentOptions.length > 0 && (
                  <select
                    value={newCodeParentId}
                    onChange={(e) => setNewCodeParentId(e.target.value)}
                    aria-label="Código padre opcional"
                    className="w-full min-w-0 max-w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none"
                  >
                    <option value="">Código padre: Ninguno (Nivel 1 · Raíz)</option>
                    {validParentOptions.map((n) => (
                      <option key={n.code.id} value={n.code.id}>
                        Padre: {formatIndentedCodeLabel(n)} (N{n.level})
                      </option>
                    ))}
                  </select>
                )}

                <div className="flex flex-wrap items-center gap-2">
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
                    placeholder="Nombre del nuevo código..."
                    aria-label="Nombre del nuevo código"
                    className="flex-1 min-w-[180px] px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />

                  <div className="flex items-center gap-1">
                    {CODE_SWATCH_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setNewCodeColor(hex)}
                        aria-label={`Color de código ${hex}`}
                        style={{ backgroundColor: hex }}
                        className={`w-4 h-4 rounded-full transition-transform ${
                          newCodeColor === hex
                            ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white dark:ring-offset-slate-900 scale-110'
                            : 'opacity-75 hover:opacity-100'
                        }`}
                      />
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={!newCodeName.trim() || creatingCode}
                    onClick={() => void handleCreateInlineCode()}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white rounded-lg disabled:opacity-40 whitespace-nowrap transition-colors"
                  >
                    {creatingCode ? 'Creando...' : 'Crear y asociar'}
                  </button>
                </div>
              </div>
            )}

            {showMemoFields && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <input
                  type="text"
                  value={clipMemoTitle}
                  onChange={(e) => setClipMemoTitle(e.target.value)}
                  placeholder="Título del memo (opcional)..."
                  className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
                />
                <textarea
                  rows={2}
                  value={clipMemoContent}
                  onChange={(e) => setClipMemoContent(e.target.value)}
                  placeholder="Escribí una nota analítica vinculada a este fragmento..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none resize-y"
                />
              </div>
            )}
          </form>

          {/* Saved Clips List inside Reader */}
          {mediaQuotations.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Fragmentos citados en este medio
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {mediaQuotations.length}
                </span>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {mediaQuotations.map((q) => {
                  if (!isMediaLocation(q.location)) return null;
                  const { startTime, endTime } = q.location;
                  const colorOpt = getHighlightColorOption(q.color);
                  const isSelected = q.id === selectedQuotationId;

                  return (
                    <div
                      key={q.id}
                      onClick={() => onSelectQuotation(q.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectQuotation(q.id);
                        }
                      }}
                      className={`py-3 first:pt-1 last:pb-1 flex items-start justify-between gap-3 px-2 -mx-2 rounded-lg transition-colors ${
                        isSelected
                          ? 'bg-blue-50/60 dark:bg-blue-950/40'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className="w-3 h-3 rounded-[3px] mt-1 shrink-0 border border-black/10 dark:border-white/20"
                          style={{ backgroundColor: colorOpt.swatchHex }}
                        />
                        <div className="min-w-0">
                          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            [{formatTimestamp(startTime)} - {formatTimestamp(endTime)}]
                          </p>
                          <p className="text-xs text-slate-800 dark:text-slate-200 mt-0.5 leading-relaxed">
                            {q.selectedText}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectQuotation(q.id);
                          handlePlaySegment(startTime, endTime);
                        }}
                        title="Reproducir este intervalo"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded-md shrink-0 whitespace-nowrap"
                      >
                        <Play className="w-3 h-3" />
                        Reproducir
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          </div>

          {source.type === 'youtube' && showTranscript && (
            <YouTubeTranscriptPanel
              transcript={source.youtubeTranscript}
              youtubeUrl={safeYouTubeHref}
              loading={loadingTranscript}
              error={transcriptError}
              currentTime={currentTime}
              isPlaying={isPlaying}
              quotations={mediaQuotations}
              codes={codes}
              selectedQuotationId={selectedQuotationId}
              onSeekTo={seekTo}
              onSelectQuotation={onSelectQuotation}
              onRetryFetch={(lang) => void handleLoadYouTubeTranscript(lang, false)}
              onUploadSubtitleFile={(file) => void handleUploadSubtitleFile(file)}
              onImportTranscriptText={(raw) =>
                handleImportTranscriptText(raw, 'Pegada de YouTube')
              }
              onPopulateClipForm={handlePopulateClipForm}
              onQuickCreateQuote={handleQuickCreateFromTranscript}
            />
          )}
        </div>
      </div>
    </section>
  );
}
