import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  convertHtmlToMarkdown,
  detectHumanVerificationChallenge,
} from './src/utils/htmlToMarkdown.ts';
import { fetchYouTubeTranscriptPayload } from './electron/youtubeTranscript.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;
const MAX_WEB_BYTES = 3 * 1024 * 1024; // 3 MB limit
const MAX_REDIRECTS = 3;

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((p) => !Number.isFinite(p) || p < 0 || p > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  const version = net.isIP(normalized);
  if (version === 4) {
    return isPrivateOrReservedIpv4(normalized);
  }
  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice(7);
      if (net.isIP(mapped) === 4) {
        return isPrivateOrReservedIpv4(mapped);
      }
      return true;
    }
    if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return true;
    }
    return false;
  }
  return true;
}

async function validateExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('La URL ingresada no tiene un formato válido.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Solo se permiten enlaces web con protocolo http:// o https://.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('No se permite importar direcciones de red local o privadas.');
  }

  if (net.isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('No se permite importar direcciones IP privadas o reservadas.');
    }
    return parsed;
  }

  let resolved: Array<{ address: string }>;
  try {
    resolved = await dns.lookup(host, { all: true });
  } catch {
    throw new Error('No se pudo resolver el dominio de la URL indicada.');
  }

  if (!resolved.length || resolved.some((entry) => isPrivateOrReservedIp(entry.address))) {
    throw new Error('El destino apunta a una dirección de red no permitida.');
  }

  return parsed;
}

async function readResponseWithLimit(response: Response): Promise<string> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader && Number(contentLengthHeader) > MAX_WEB_BYTES) {
    throw new Error('La página supera el límite máximo permitido de 3 MB.');
  }

  const reader = response.body?.getReader();
  if (!reader) {
    return response.text();
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > MAX_WEB_BYTES) {
        await reader.cancel();
        throw new Error('La página supera el límite máximo permitido de 3 MB.');
      }
      chunks.push(value);
    }
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

async function fetchPublicWebPage(startUrl: string): Promise<{
  finalUrl: string;
  status: number;
  contentType: string;
  bodyText: string;
}> {
  let currentUrl = startUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const validated = await validateExternalUrl(currentUrl);
    const response = await fetch(validated.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept:
          'text/html,application/xhtml+xml,text/plain,text/markdown;q=0.9,*/*;q=0.8',
        'Accept-Language': 'es-AR,es;q=0.9,en;q=0.8',
        'Cache-Control': 'no-cache',
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error('Redirección inválida al consultar la página web.');
      }
      currentUrl = new URL(location, validated).toString();
      continue;
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const isReadableText =
      contentType.includes('text/html') ||
      contentType.includes('application/xhtml+xml') ||
      contentType.includes('text/plain') ||
      contentType.includes('text/markdown') ||
      contentType === '';

    // Allow reading challenge body on 401/403/429/503 to classify human verification
    if (
      response.status === 401 ||
      response.status === 403 ||
      response.status === 429 ||
      response.status === 503
    ) {
      const bodyText = isReadableText ? await readResponseWithLimit(response).catch(() => '') : '';
      return {
        finalUrl: validated.toString(),
        status: response.status,
        contentType,
        bodyText,
      };
    }

    if (!response.ok) {
      throw new Error(
        `El sitio respondió con código ${response.status}. Podés abrirlo en tu navegador y subir o pegar la página.`
      );
    }

    if (!isReadableText) {
      throw new Error(
        `El enlace no apunta a una página web legible (${contentType || 'tipo desconocido'}).`
      );
    }

    const bodyText = await readResponseWithLimit(response);
    return {
      finalUrl: validated.toString(),
      status: response.status,
      contentType,
      bodyText,
    };
  }

  throw new Error('Demasiadas redirecciones al intentar acceder a la página.');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.post('/api/import-web', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Ingresá una URL web válida.' });
      return;
    }

    const normalizedInput =
      rawUrl.startsWith('http://') || rawUrl.startsWith('https://')
        ? rawUrl
        : `https://${rawUrl}`;

    try {
      const { finalUrl, status, contentType, bodyText } =
        await fetchPublicWebPage(normalizedInput);

      const challenge = detectHumanVerificationChallenge(status, bodyText);
      if (challenge.required) {
        res.status(422).json({
          requiresHumanVerification: true,
          challengeType: challenge.challengeType ?? 'access_blocked',
          url: finalUrl,
          error:
            challenge.reason ??
            'Este sitio requiere verificación humana antes de permitir descargar su contenido.',
        });
        return;
      }

      if (contentType.includes('text/plain') || contentType.includes('text/markdown')) {
        const hostTitle = new URL(finalUrl).hostname.replace(/^www\./, '');
        res.json({
          title: hostTitle,
          url: finalUrl,
          markdown: bodyText.trim(),
          metadata: {
            canonicalUrl: finalUrl,
            siteName: hostTitle,
            capturedAt: new Date().toISOString(),
          },
        });
        return;
      }

      const { title, markdown, metadata } = convertHtmlToMarkdown(bodyText, {
        sourceUrl: finalUrl,
      });

      res.json({ title, url: finalUrl, markdown, metadata });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'No se pudo descargar el contenido de esa página web.';
      res.status(422).json({ error: message });
    }
  });

  app.post('/api/youtube-transcript', async (req, res) => {
    const videoId = typeof req.body?.videoId === 'string' ? req.body.videoId.trim() : '';
    const lang = typeof req.body?.lang === 'string' ? req.body.lang.trim() : undefined;
    try {
      const payload = await fetchYouTubeTranscriptPayload(videoId, lang);
      if (!payload.ok) {
        res.status(404).json(payload);
        return;
      }
      res.json(payload);
    } catch (err) {
      res.status(422).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudieron obtener los subtítulos de este video.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Serendipia server listening on http://localhost:${PORT}`);
  });
}

startServer();
