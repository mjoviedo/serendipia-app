import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ClipboardPaste,
  ExternalLink,
  FileUp,
  Globe,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { createSource } from '../db/database';
import type { WebSourceMetadata } from '../types/qda';
import { countWords } from '../utils/formatters';
import {
  convertHtmlToMarkdown,
  detectHumanVerificationChallenge,
  sanitizeHttpUrl,
} from '../utils/htmlToMarkdown';
import {
  importWebPage,
  isElectronApp,
  verifyWebPageInteractive,
} from '../services/platform';
import { useToast } from './ToastProvider';

interface WebImportModalProps {
  open: boolean;
  projectId: string;
  onClose: () => void;
  onImported: (sourceId: string) => void;
}

type ImportMode = 'url' | 'file' | 'paste';

interface ChallengeState {
  challengeType: 'cloudflare' | 'captcha' | 'access_blocked';
  url: string;
  message: string;
}

interface PreviewDraft {
  title: string;
  url?: string;
  markdown: string;
  metadata: WebSourceMetadata;
}

const MAX_HTML_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

function formatDisplayDate(raw?: string): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return new Intl.DateTimeFormat('es-AR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(parsed);
}

export function WebImportModal({
  open,
  projectId,
  onClose,
  onImported,
}: WebImportModalProps) {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [mode, setMode] = useState<ImportMode>('url');
  const [urlInput, setUrlInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [pasteInput, setPasteInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<ChallengeState | null>(null);
  const [preview, setPreview] = useState<PreviewDraft | null>(null);
  const [previewImgError, setPreviewImgError] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode('url');
    setUrlInput('');
    setTitleInput('');
    setPasteInput('');
    setLoading(false);
    setSaving(false);
    setErrorMsg(null);
    setChallenge(null);
    setPreview(null);
    setPreviewImgError(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading && !saving) onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, loading, saving, onClose]);

  if (!open) return null;

  const parseRawContentToPreview = (
    rawContent: string,
    optionalUrl?: string,
    fallbackTitle?: string
  ) => {
    const safeUrl = sanitizeHttpUrl(optionalUrl);
    const looksLikeHtml = /<[a-z][\s\S]*>/i.test(rawContent);

    if (looksLikeHtml) {
      const challengeCheck = detectHumanVerificationChallenge(200, rawContent);
      if (challengeCheck.required) {
        setChallenge({
          challengeType: challengeCheck.challengeType ?? 'captcha',
          url: safeUrl || urlInput.trim(),
          message:
            'El HTML cargado parece contener la pantalla de verificación humana en vez del artículo. Completá la verificación en tu navegador y luego volvé a guardar o copiar la página.',
        });
        return;
      }

      const parsed = convertHtmlToMarkdown(rawContent, { sourceUrl: safeUrl });
      const resolvedTitle =
        titleInput.trim() || parsed.title || fallbackTitle || 'Página web importada';
      setPreview({
        title: resolvedTitle,
        url: parsed.metadata.canonicalUrl ?? safeUrl,
        markdown: parsed.markdown,
        metadata: parsed.metadata,
      });
      setPreviewImgError(false);
      setChallenge(null);
      setErrorMsg(null);
      return;
    }

    const cleaned = rawContent.trim();
    if (!cleaned) {
      setErrorMsg('El contenido está vacío.');
      return;
    }
    const resolvedTitle =
      titleInput.trim() || fallbackTitle || 'Artículo web importado';
    let siteName: string | undefined;
    if (safeUrl) {
      try {
        siteName = new URL(safeUrl).hostname.replace(/^www\./, '');
      } catch {
        // ignore
      }
    }
    setPreview({
      title: resolvedTitle,
      url: safeUrl,
      markdown: cleaned,
      metadata: {
        canonicalUrl: safeUrl,
        siteName,
        capturedAt: new Date().toISOString(),
      },
    });
    setPreviewImgError(false);
    setChallenge(null);
    setErrorMsg(null);
  };

  const fetchFromUrl = async (overrideUrl?: string) => {
    const raw = (overrideUrl ?? urlInput).trim();
    if (!raw) {
      setErrorMsg('Ingresá una URL web válida.');
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setChallenge(null);

    try {
      const data = await importWebPage(raw);

      if (data.requiresHumanVerification) {
        const safeChallengeUrl =
          sanitizeHttpUrl(data.url) ??
          sanitizeHttpUrl(
            raw.startsWith('http://') || raw.startsWith('https://')
              ? raw
              : `https://${raw}`
          ) ??
          raw;
        setChallenge({
          challengeType: data.challengeType ?? 'access_blocked',
          url: safeChallengeUrl,
          message:
            data.error ||
            'Este sitio solicita verificar que sos humano antes de permitir descargar el contenido.',
        });
        return;
      }

      if (!data.markdown) {
        setErrorMsg(
          data.error ||
            'No se pudo descargar esa página automáticamente. Podés subir el archivo HTML o pegar su texto.'
        );
        return;
      }

      const safeUrl = sanitizeHttpUrl(data.url);
      const safeMeta: WebSourceMetadata = {
        canonicalUrl: sanitizeHttpUrl(data.metadata?.canonicalUrl) ?? safeUrl,
        siteName: data.metadata?.siteName,
        author: data.metadata?.author,
        publishedAt: data.metadata?.publishedAt,
        capturedAt: data.metadata?.capturedAt ?? new Date().toISOString(),
        excerpt: data.metadata?.excerpt,
        imageUrl: sanitizeHttpUrl(data.metadata?.imageUrl),
      };

      setPreview({
        title: titleInput.trim() || data.title || 'Página web importada',
        url: safeUrl,
        markdown: data.markdown,
        metadata: safeMeta,
      });
      setPreviewImgError(false);
    } catch {
      setErrorMsg(
        'Error de red al intentar descargar la URL. Si el sitio bloquea descargas externas, abrí la página en tu navegador y subila o pegala.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleDesktopInteractiveVerify = async (targetUrl: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await verifyWebPageInteractive(targetUrl);
      if (data.canceled) {
        return;
      }
      if (data.requiresHumanVerification) {
        setChallenge({
          challengeType: data.challengeType ?? 'captcha',
          url: sanitizeHttpUrl(data.url) ?? targetUrl,
          message:
            'La ventana se cerró antes de completar la verificación. Probá nuevamente y esperá a que cargue el artículo completo.',
        });
        return;
      }
      if (!data.markdown) {
        setErrorMsg(
          data.error ||
            'No se pudo extraer contenido de la ventana de verificación.'
        );
        return;
      }
      const safeUrl = sanitizeHttpUrl(data.url);
      setPreview({
        title: titleInput.trim() || data.title || 'Página web verificada',
        url: safeUrl,
        markdown: data.markdown,
        metadata: {
          canonicalUrl: sanitizeHttpUrl(data.metadata?.canonicalUrl) ?? safeUrl,
          siteName: data.metadata?.siteName,
          author: data.metadata?.author,
          publishedAt: data.metadata?.publishedAt,
          capturedAt: data.metadata?.capturedAt ?? new Date().toISOString(),
          excerpt: data.metadata?.excerpt,
          imageUrl: sanitizeHttpUrl(data.metadata?.imageUrl),
        },
      });
      setPreviewImgError(false);
      setChallenge(null);
    } catch {
      setErrorMsg('No se pudo abrir la ventana de verificación en escritorio.');
    } finally {
      setLoading(false);
    }
  };

  const handleHtmlFileSelected = async (file: File) => {
    if (file.size > MAX_HTML_UPLOAD_BYTES) {
      setErrorMsg('El archivo supera el límite máximo permitido de 5 MB.');
      return;
    }
    const lowerName = file.name.toLowerCase();
    if (
      !lowerName.endsWith('.html') &&
      !lowerName.endsWith('.htm') &&
      !lowerName.endsWith('.xhtml') &&
      !lowerName.endsWith('.txt') &&
      !lowerName.endsWith('.md')
    ) {
      setErrorMsg(
        'Seleccioná un archivo .html, .htm, .xhtml, .txt o .md guardado desde tu navegador.'
      );
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const text = await file.text();
      const baseTitle = file.name.replace(/\.(html?|xhtml|txt|md)$/i, '').trim();
      parseRawContentToPreview(text, challenge?.url || urlInput.trim(), baseTitle);
    } catch {
      setErrorMsg('No se pudo leer el archivo seleccionado.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'url') {
      void fetchFromUrl();
    } else if (mode === 'paste') {
      if (!pasteInput.trim()) {
        setErrorMsg('Pegá el HTML o texto del artículo antes de continuar.');
        return;
      }
      parseRawContentToPreview(pasteInput, challenge?.url || urlInput.trim());
    } else {
      fileInputRef.current?.click();
    }
  };

  const handleSavePreview = async () => {
    if (!preview) return;
    const finalTitle = preview.title.trim() || 'Página web importada';
    setSaving(true);
    try {
      const created = await createSource({
        projectId,
        title: finalTitle,
        type: 'web',
        url: preview.url,
        webMeta: preview.metadata,
        content: preview.markdown,
      });
      onImported(created.id);
      onClose();
      showToast(`Página «${finalTitle}» guardada en el proyecto`, {
        variant: 'success',
      });
    } catch {
      showToast('No se pudo guardar el sitio web en el proyecto', {
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const safeChallengeHref = challenge ? sanitizeHttpUrl(challenge.url) : undefined;
  const previewWordCount = preview ? countWords(preview.markdown) : 0;
  const previewReadMin = Math.max(1, Math.round(previewWordCount / 220));
  const previewPubDate = formatDisplayDate(preview?.metadata.publishedAt);
  const previewImageUrl = preview ? sanitizeHttpUrl(preview.metadata.imageUrl) : undefined;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 dark:bg-slate-950/75 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="web-import-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Globe className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3
                id="web-import-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate"
              >
                {preview
                  ? 'Vista previa del sitio web'
                  : challenge
                  ? 'Verificación humana requerida'
                  : 'Importar contenido web'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {preview
                  ? 'Revisá los datos extraídos antes de guardarlos en el proyecto.'
                  : 'Se extrae el artículo limpio y sus metadatos para análisis offline.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={loading || saving}
            aria-label="Cerrar"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Hidden file input (shared between file tab & challenge step) */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".html,.htm,.xhtml,.txt,.md,text/html,text/plain"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleHtmlFileSelected(f);
            e.target.value = '';
          }}
        />

        {/* Body */}
        <div className="flex-1 overflow-y-auto qda-scroll p-6 space-y-4">
          {preview ? (
            /* PREVIEW BEFORE SAVING */
            <div className="space-y-4">
              {previewImageUrl && !previewImgError && (
                <div className="rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 max-h-48">
                  <img
                    src={previewImageUrl}
                    alt={preview.title}
                    referrerPolicy="no-referrer"
                    onError={() => setPreviewImgError(true)}
                    className="w-full h-48 object-cover"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="web-preview-title"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Título en el proyecto
                </label>
                <input
                  id="web-preview-title"
                  type="text"
                  value={preview.title}
                  onChange={(e) =>
                    setPreview({ ...preview, title: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm font-semibold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div className="text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
                {preview.metadata.siteName && (
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    {preview.metadata.siteName}
                  </span>
                )}
                {preview.metadata.author && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{preview.metadata.author}</span>
                  </>
                )}
                {previewPubDate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{previewPubDate}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>{previewWordCount} palabras</span>
                <span aria-hidden="true">·</span>
                <span>~{previewReadMin} min lectura</span>
              </div>

              {preview.metadata.excerpt && (
                <p className="text-xs italic text-slate-600 dark:text-slate-400 border-l-2 border-slate-300 dark:border-slate-600 pl-3 leading-relaxed">
                  {preview.metadata.excerpt}
                </p>
              )}

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 max-h-60 overflow-y-auto qda-scroll bg-slate-50/50 dark:bg-slate-950/40">
                <p className="text-xs font-serif text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                  {preview.markdown.slice(0, 3200)}
                  {preview.markdown.length > 3200 ? '\n\n[... continúa en el visor de Análisis ...]' : ''}
                </p>
              </div>
            </div>
          ) : challenge ? (
            /* GUIDED HUMAN VERIFICATION STEP */
            <div className="space-y-4">
              <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-xl p-4 flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1 text-xs">
                  <p className="font-semibold text-amber-950 dark:text-amber-200">
                    {challenge.challengeType === 'cloudflare'
                      ? 'Protección de verificación humana (Cloudflare)'
                      : challenge.challengeType === 'captcha'
                      ? 'El sitio solicita un CAPTCHA'
                      : 'Descarga automática restringida'}
                  </p>
                  <p className="text-amber-900 dark:text-amber-300 leading-relaxed">
                    {challenge.message}
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                {/* Step 1 */}
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5 bg-white dark:bg-slate-950/40">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Paso 1 · Demostrá que sos humano en tu navegador
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Abrí la página en una pestaña nueva para completar la
                    verificación directamente (los sitios bloquean resolver
                    CAPTCHAs dentro de marcos integrados).
                  </p>
                  {safeChallengeHref && (
                    <div className="flex flex-wrap items-center gap-2">
                      {isElectronApp() && (
                        <button
                          type="button"
                          onClick={() => void handleDesktopInteractiveVerify(safeChallengeHref)}
                          disabled={loading}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Verificar en ventana segura
                        </button>
                      )}
                      <a
                        href={safeChallengeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                          isElectronApp()
                            ? 'text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                            : 'text-white bg-blue-600 hover:bg-blue-700'
                        }`}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Abrir en el navegador
                      </a>
                    </div>
                  )}
                </div>

                {/* Step 2 */}
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 bg-white dark:bg-slate-950/40">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Paso 2 · Guardá y cargá la página ya verificada
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDragOver(true);
                      }}
                      onDragLeave={() => setIsDragOver(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDragOver(false);
                        const f = e.dataTransfer.files?.[0];
                        if (f) void handleHtmlFileSelected(f);
                      }}
                      className={`flex flex-col items-start gap-1 p-3.5 rounded-lg border text-left transition-colors ${
                        isDragOver
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                        <FileUp className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                        Subir archivo .html guardado
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                        Usá <span className="font-mono">Ctrl+S</span> /{' '}
                        <span className="font-mono">Cmd+S</span> en el navegador
                        y soltalo acá.
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (!urlInput.trim() && safeChallengeHref) {
                          setUrlInput(safeChallengeHref);
                        }
                        setChallenge(null);
                        setMode('paste');
                      }}
                      className="flex flex-col items-start gap-1 p-3.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-left transition-colors"
                    >
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                        <ClipboardPaste className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                        Pegar texto o HTML copiado
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                        Seleccioná el artículo con{' '}
                        <span className="font-mono">Ctrl+C</span> y pegalo en
                        Serendipia.
                      </span>
                    </button>
                  </div>
                </div>
              </div>

              {errorMsg && (
                <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 rounded-lg px-3.5 py-2.5 text-xs text-red-900 dark:text-red-200">
                  {errorMsg}
                </div>
              )}
            </div>
          ) : (
            /* STANDARD IMPORT MODES */
            <>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setMode('url');
                    setErrorMsg(null);
                  }}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    mode === 'url'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Desde URL
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('file');
                    setErrorMsg(null);
                  }}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    mode === 'file'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Subir HTML
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('paste');
                    setErrorMsg(null);
                  }}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    mode === 'paste'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Pegar HTML / Texto
                </button>
              </div>

              <form id="web-import-form" onSubmit={handleSubmitForm} className="space-y-4">
                <div>
                  <label
                    htmlFor="web-url-input"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {mode === 'url'
                      ? 'URL de la página o artículo'
                      : 'URL de referencia (opcional)'}
                  </label>
                  <input
                    id="web-url-input"
                    type="text"
                    autoFocus={mode === 'url'}
                    required={mode === 'url'}
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://ejemplo.org/articulo"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="web-title-input"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Título personalizado (opcional)
                  </label>
                  <input
                    id="web-title-input"
                    type="text"
                    value={titleInput}
                    onChange={(e) => setTitleInput(e.target.value)}
                    placeholder="Se detectará automáticamente si lo dejás vacío"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                {mode === 'file' && (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragOver(true);
                    }}
                    onDragLeave={() => setIsDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDragOver(false);
                      const f = e.dataTransfer.files?.[0];
                      if (f) void handleHtmlFileSelected(f);
                    }}
                    className={`border-2 border-dashed rounded-xl p-6 text-center transition-colors ${
                      isDragOver
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/30'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40'
                    }`}
                  >
                    <FileUp className="w-7 h-7 text-slate-400 dark:text-slate-500 mx-auto" />
                    <p className="text-xs font-medium text-slate-800 dark:text-slate-200 mt-2">
                      Arrastrá aquí un archivo guardado desde tu navegador
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      Admite <span className="font-mono">.html, .htm, .xhtml, .txt, .md</span> (máx. 5 MB). Ideal para sitios con verificación humana o suscripción.
                    </p>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="mt-3 px-3.5 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md"
                    >
                      Elegir archivo
                    </button>
                  </div>
                )}

                {mode === 'paste' && (
                  <div>
                    <label
                      htmlFor="web-paste-body"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Contenido HTML o texto copiado
                    </label>
                    <textarea
                      id="web-paste-body"
                      rows={7}
                      autoFocus
                      required
                      value={pasteInput}
                      onChange={(e) => setPasteInput(e.target.value)}
                      placeholder="Pegá aquí el código HTML o el texto del artículo para extraerlo limpio..."
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 leading-relaxed"
                    />
                  </div>
                )}

                {errorMsg && (
                  <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 rounded-lg px-3.5 py-2.5 text-xs text-red-900 dark:text-red-200">
                    {errorMsg}
                  </div>
                )}

                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  Si el sitio solicita confirmar que sos humano (Cloudflare o
                  CAPTCHA), Serendipia te guiará para abrirlo en tu navegador y
                  cargarlo en segundos.
                </p>
              </form>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 bg-slate-50/40 dark:bg-slate-900/60">
          {preview ? (
            <>
              <button
                type="button"
                onClick={() => setPreview(null)}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Volver
              </button>
              <button
                type="button"
                onClick={() => void handleSavePreview()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {saving ? 'Guardando...' : 'Guardar en proyecto'}
              </button>
            </>
          ) : challenge ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setChallenge(null);
                  setErrorMsg(null);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Cambiar URL
              </button>
              <button
                type="button"
                onClick={() => void fetchFromUrl(challenge.url)}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
                />
                Reintentar descarga
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                disabled={loading}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                Cancelar
              </button>
              <button
                type="submit"
                form="web-import-form"
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {mode === 'url'
                  ? loading
                    ? 'Obteniendo...'
                    : 'Obtener vista previa'
                  : mode === 'file'
                  ? 'Elegir archivo'
                  : 'Previsualizar'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
