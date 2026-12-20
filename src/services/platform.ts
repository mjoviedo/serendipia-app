import type { DesktopFileFilter } from '../types/electron';
import type { WebSourceMetadata, YouTubeTranscriptData } from '../types/qda';
import {
  convertHtmlToMarkdown,
  detectHumanVerificationChallenge,
  sanitizeHttpUrl,
} from '../utils/htmlToMarkdown';
import { parseYouTubeCaptionBody } from '../utils/subtitles';

export type RuntimePlatform =
  | 'electron'
  | 'capacitor-android'
  | 'capacitor-ios'
  | 'web';

export function getRuntimePlatform(): RuntimePlatform {
  if (typeof window === 'undefined') return 'web';
  if (window.serendipiaDesktop?.isElectron) return 'electron';
  const cap = window.Capacitor;
  if (cap?.isNativePlatform?.()) {
    const plat = cap.getPlatform?.();
    if (plat === 'android') return 'capacitor-android';
    if (plat === 'ios') return 'capacitor-ios';
  }
  return 'web';
}

export function isElectronApp(): boolean {
  return getRuntimePlatform() === 'electron';
}

export function isCapacitorApp(): boolean {
  const p = getRuntimePlatform();
  return p === 'capacitor-android' || p === 'capacitor-ios';
}

export interface UnifiedWebImportResult {
  title?: string;
  url?: string;
  markdown?: string;
  metadata?: WebSourceMetadata;
  requiresHumanVerification?: boolean;
  challengeType?: 'cloudflare' | 'captcha' | 'access_blocked';
  error?: string;
  canceled?: boolean;
}

function processRawWebResponse(params: {
  finalUrl: string;
  status: number;
  contentType: string;
  bodyText: string;
}): UnifiedWebImportResult {
  const { finalUrl, status, contentType, bodyText } = params;
  const safeFinalUrl = sanitizeHttpUrl(finalUrl) ?? finalUrl;

  const challenge = detectHumanVerificationChallenge(status, bodyText);
  if (challenge.required) {
    return {
      requiresHumanVerification: true,
      challengeType: challenge.challengeType ?? 'access_blocked',
      url: safeFinalUrl,
      error:
        challenge.reason ??
        'Este sitio requiere verificación humana antes de permitir descargar su contenido.',
    };
  }

  if (status >= 400) {
    return {
      error: `El sitio respondió con código ${status}. Podés verificarlo en tu navegador y subir o pegar la página.`,
    };
  }

  if (contentType.includes('text/plain') || contentType.includes('text/markdown')) {
    let hostTitle = 'Documento web';
    try {
      hostTitle = new URL(safeFinalUrl).hostname.replace(/^www\./, '');
    } catch {
      // keep default
    }
    return {
      title: hostTitle,
      url: safeFinalUrl,
      markdown: bodyText.trim(),
      metadata: {
        canonicalUrl: safeFinalUrl,
        siteName: hostTitle,
        capturedAt: new Date().toISOString(),
      },
    };
  }

  const parsed = convertHtmlToMarkdown(bodyText, { sourceUrl: safeFinalUrl });
  return {
    title: parsed.title,
    url: safeFinalUrl,
    markdown: parsed.markdown,
    metadata: parsed.metadata,
  };
}

function normalizeClientHttpUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const candidate =
    trimmed.startsWith('http://') || trimmed.startsWith('https://')
      ? trimmed
      : `https://${trimmed}`;
  return sanitizeHttpUrl(candidate) ?? null;
}

/**
 * Fetches and extracts a public web page across all runtimes:
 * - Electron: uses main-process Node fetch (bypasses browser CORS safely)
 * - Capacitor (Android/iOS): uses native CapacitorHttp (bypasses WebView CORS)
 * - Web: delegates to /api/import-web Express proxy route
 */
export async function importWebPage(rawUrl: string): Promise<UnifiedWebImportResult> {
  const normalizedUrl = normalizeClientHttpUrl(rawUrl);
  if (!normalizedUrl) {
    return { error: 'Ingresá una URL web válida (http:// o https://).' };
  }

  const platform = getRuntimePlatform();

  // 1. Electron desktop: direct Node fetch via sandboxed IPC bridge
  if (platform === 'electron' && window.serendipiaDesktop) {
    const res = await window.serendipiaDesktop.fetchWeb(normalizedUrl);
    if (!res.ok || !res.finalUrl || typeof res.bodyText !== 'string') {
      return {
        error:
          res.error ||
          'No se pudo descargar la página desde la aplicación de escritorio.',
      };
    }
    return processRawWebResponse({
      finalUrl: res.finalUrl,
      status: res.status ?? 200,
      contentType: (res.contentType ?? 'text/html').toLowerCase(),
      bodyText: res.bodyText,
    });
  }

  // 2. Capacitor mobile: native HTTP stack bypasses WebView CORS
  if (
    (platform === 'capacitor-android' || platform === 'capacitor-ios') &&
    window.Capacitor?.Plugins?.CapacitorHttp
  ) {
    try {
      const capRes = await window.Capacitor.Plugins.CapacitorHttp.get({
        url: normalizedUrl,
        connectTimeout: 12000,
        readTimeout: 12000,
        responseType: 'text',
        headers: {
          Accept:
            'text/html,application/xhtml+xml,text/plain,text/markdown;q=0.9,*/*;q=0.8',
          'Accept-Language': 'es-AR,es;q=0.9,en;q=0.8',
        },
      });
      const contentTypeHeader =
        capRes.headers?.['content-type'] ??
        capRes.headers?.['Content-Type'] ??
        'text/html';
      const bodyText =
        typeof capRes.data === 'string'
          ? capRes.data
          : capRes.data != null
          ? JSON.stringify(capRes.data)
          : '';
      if (bodyText.length > 3 * 1024 * 1024) {
        return { error: 'La página supera el límite máximo permitido de 3 MB.' };
      }
      return processRawWebResponse({
        finalUrl: sanitizeHttpUrl(capRes.url) ?? normalizedUrl,
        status: capRes.status ?? 200,
        contentType: String(contentTypeHeader).toLowerCase(),
        bodyText,
      });
    } catch {
      return {
        error:
          'No se pudo descargar la página desde el dispositivo. Podés abrirla en tu navegador y pegar el texto o HTML.',
      };
    }
  }

  // 3. Standard Web / Preview: server-side proxy
  const res = await fetch('/api/import-web', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: normalizedUrl }),
  });

  const data = (await res.json().catch(() => ({}))) as UnifiedWebImportResult;
  if (!res.ok && !data.requiresHumanVerification && !data.error) {
    return {
      error:
        'No se pudo descargar esa página automáticamente. Podés subir el archivo HTML o pegar su texto.',
    };
  }
  return data;
}

/**
 * Electron-only: opens an isolated, sandboxed verification window so the user
 * can complete Cloudflare/CAPTCHA checks inside the desktop app and import
 * the resulting HTML directly.
 */
export async function verifyWebPageInteractive(
  rawUrl: string
): Promise<UnifiedWebImportResult> {
  if (!isElectronApp() || !window.serendipiaDesktop) {
    return { error: 'La ventana de verificación integrada solo está disponible en escritorio.' };
  }
  const normalizedUrl = normalizeClientHttpUrl(rawUrl);
  if (!normalizedUrl) {
    return { error: 'La URL no es válida para abrir verificación.' };
  }
  const res = await window.serendipiaDesktop.verifyWebInteractive(normalizedUrl);
  if (!res.ok || typeof res.bodyText !== 'string' || !res.finalUrl) {
    return {
      canceled: Boolean(res.canceled),
      error: res.error || 'No se pudo capturar contenido de la ventana de verificación.',
    };
  }
  return processRawWebResponse({
    finalUrl: res.finalUrl,
    status: res.status ?? 200,
    contentType: (res.contentType ?? 'text/html').toLowerCase(),
    bodyText: res.bodyText,
  });
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Saves a text file via Electron's native Save dialog when running as a desktop
 * app, or triggers a standard browser download on Web / Capacitor.
 */
export async function saveTextFilePlatform(params: {
  filename: string;
  content: string;
  mimeType: string;
  filters?: DesktopFileFilter[];
}): Promise<{ canceled: boolean; filePath?: string }> {
  const { filename, content, mimeType, filters } = params;
  if (isElectronApp() && window.serendipiaDesktop) {
    const res = await window.serendipiaDesktop.saveFile({
      filename,
      data: content,
      encoding: 'utf8',
      filters,
    });
    return { canceled: res.canceled, filePath: res.filePath };
  }
  const blob = new Blob([content], { type: mimeType });
  triggerBrowserDownload(blob, filename);
  return { canceled: false };
}

/**
 * Saves binary bytes (e.g. exported PDF) via Electron's native Save dialog
 * when running on desktop, or triggers a standard browser download otherwise.
 */
export async function saveBinaryFilePlatform(params: {
  filename: string;
  bytes: Uint8Array;
  mimeType: string;
  filters?: DesktopFileFilter[];
}): Promise<{ canceled: boolean; filePath?: string }> {
  const { filename, bytes, mimeType, filters } = params;
  if (isElectronApp() && window.serendipiaDesktop) {
    const res = await window.serendipiaDesktop.saveFile({
      filename,
      data: bytes,
      filters,
    });
    return { canceled: res.canceled, filePath: res.filePath };
  }
  const arrayBuffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  const blob = new Blob([arrayBuffer], { type: mimeType });
  triggerBrowserDownload(blob, filename);
  return { canceled: false };
}

export interface YouTubeTranscriptFetchResult {
  transcript?: YouTubeTranscriptData;
  noCaptions?: boolean;
  error?: string;
}

/**
 * Fetches YouTube subtitles via Electron main process (user IP) or Web /api/youtube-transcript proxy.
 * Parses raw captions into normalized TranscriptCue[] on the client using the shared subtitle parser.
 */
export async function fetchYouTubeTranscript(
  videoId: string,
  lang?: string
): Promise<YouTubeTranscriptFetchResult> {
  const cleanId = videoId.trim();
  if (!/^[a-zA-Z0-9_-]{11}$/.test(cleanId)) {
    return { error: 'El identificador de video de YouTube no es válido.' };
  }

  let rawResponse: {
    ok?: boolean;
    noCaptions?: boolean;
    error?: string;
    selectedTrack?: {
      languageCode: string;
      label: string;
      isAutoGenerated?: boolean;
    };
    availableTracks?: Array<{
      languageCode: string;
      label: string;
      isAutoGenerated?: boolean;
    }>;
    rawBody?: string;
  };

  if (isElectronApp() && window.serendipiaDesktop) {
    rawResponse = await window.serendipiaDesktop.fetchYouTubeTranscript({
      videoId: cleanId,
      lang,
    });
  } else {
    try {
      const res = await fetch('/api/youtube-transcript', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId: cleanId, lang }),
      });
      rawResponse = await res.json().catch(() => ({}));
    } catch {
      return {
        error:
          'No se pudo consultar los subtítulos en este momento. Podés cargar un archivo .SRT o .VTT.',
      };
    }
  }

  if (!rawResponse.ok || !rawResponse.rawBody || !rawResponse.selectedTrack) {
    return {
      noCaptions: Boolean(rawResponse.noCaptions),
      error:
        rawResponse.error ||
        'No se encontraron subtítulos públicos para este video. Podés cargar un archivo .SRT o .VTT manualmente.',
    };
  }

  const cues = parseYouTubeCaptionBody(rawResponse.rawBody);
  if (!cues.length) {
    return {
      noCaptions: true,
      error:
        'La pista de subtítulos no contiene líneas de texto legibles. Probá con otro idioma o cargá un archivo .SRT/.VTT.',
    };
  }

  return {
    transcript: {
      languageCode: rawResponse.selectedTrack.languageCode,
      label: rawResponse.selectedTrack.label,
      isAutoGenerated: rawResponse.selectedTrack.isAutoGenerated,
      availableTracks: rawResponse.availableTracks,
      cues,
      fetchedAt: new Date().toISOString(),
    },
  };
}
