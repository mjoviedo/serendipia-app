import dns from 'node:dns/promises';
import net from 'node:net';

const MAX_WEB_BYTES = 3 * 1024 * 1024; // 3 MB limit
const MAX_REDIRECTS = 3;
const REQUEST_TIMEOUT_MS = 12000;

export function isPrivateOrReservedIpv4(ip) {
  const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (
    parts.length !== 4 ||
    parts.some((p) => !Number.isFinite(p) || p < 0 || p > 255)
  ) {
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

export function isPrivateOrReservedIp(ip) {
  const normalized = String(ip || '').trim().toLowerCase();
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
    if (
      normalized.startsWith('fe80:') ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

export function normalizeHttpInput(rawUrl) {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    throw new Error('Ingresá una URL web válida.');
  }
  return trimmed.startsWith('http://') || trimmed.startsWith('https://')
    ? trimmed
    : `https://${trimmed}`;
}

export async function validateExternalUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(normalizeHttpInput(rawUrl));
  } catch (err) {
    if (err instanceof Error && err.message.includes('Ingresá')) {
      throw err;
    }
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
    throw new Error('No se permite acceder a direcciones de red local o privadas.');
  }

  if (net.isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('No se permite acceder a direcciones IP privadas o reservadas.');
    }
    return parsed;
  }

  let resolved;
  try {
    resolved = await dns.lookup(host, { all: true });
  } catch {
    throw new Error('No se pudo resolver el dominio de la URL indicada.');
  }

  if (
    !resolved.length ||
    resolved.some((entry) => isPrivateOrReservedIp(entry.address))
  ) {
    throw new Error('El destino apunta a una dirección de red no permitida.');
  }

  return parsed;
}

async function readResponseWithLimit(response) {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader && Number(contentLengthHeader) > MAX_WEB_BYTES) {
    throw new Error('La página supera el límite máximo permitido de 3 MB.');
  }

  const reader = response.body?.getReader();
  if (!reader) {
    return response.text();
  }

  const chunks = [];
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

/**
 * Fetches a public web page directly from the Electron main process,
 * bypassing browser CORS while enforcing strict URL, IP, redirect,
 * timeout, and response-size protections.
 */
export async function fetchPublicWebPage(startUrl) {
  let currentUrl = normalizeHttpInput(startUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const validated = await validateExternalUrl(currentUrl);
    const response = await fetch(validated.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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

    if (
      response.status === 401 ||
      response.status === 403 ||
      response.status === 429 ||
      response.status === 503
    ) {
      const bodyText = isReadableText
        ? await readResponseWithLimit(response).catch(() => '')
        : '';
      return {
        finalUrl: validated.toString(),
        status: response.status,
        contentType,
        bodyText,
      };
    }

    if (!response.ok) {
      throw new Error(
        `El sitio respondió con código ${response.status}. Podés verificarlo en la ventana segura o subir el HTML.`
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
