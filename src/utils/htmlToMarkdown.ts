import type { WebSourceMetadata } from '../types/qda';

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  copy: '©',
  reg: '®',
  trade: '™',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  bull: '•',
  middot: '·',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  ntilde: 'ñ',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  Ntilde: 'Ñ',
  uuml: 'ü',
  Uuml: 'Ü',
  ccedil: 'ç',
  Ccedil: 'Ç',
  iquest: '¿',
  iexcl: '¡',
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    return NAMED_ENTITIES[entity] ?? full;
  });
}

export function sanitizeHttpUrl(
  raw?: string | null,
  baseUrl?: string
): string | undefined {
  if (!raw) return undefined;
  const trimmed = decodeHtmlEntities(raw).trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('javascript:') || trimmed.startsWith('vbscript:')) {
    return undefined;
  }
  try {
    const resolved = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return undefined;
    }
    return resolved.toString();
  } catch {
    return undefined;
  }
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

function getAttrValue(attrString: string, attrName: string): string | undefined {
  const re = new RegExp(
    `\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\\x60]+))`,
    'i'
  );
  const match = re.exec(attrString);
  const raw = match?.[1] ?? match?.[2] ?? match?.[3];
  return raw ? decodeHtmlEntities(raw).trim() : undefined;
}

function getMetaContent(html: string, keys: string[]): string | undefined {
  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? [];
  const lowerKeys = new Set(keys.map((k) => k.toLowerCase()));
  for (const tag of metaTags) {
    const attrName = getAttrValue(tag, 'property') ?? getAttrValue(tag, 'name') ?? getAttrValue(tag, 'itemprop');
    if (attrName && lowerKeys.has(attrName.toLowerCase())) {
      const content = getAttrValue(tag, 'content');
      if (content) return content;
    }
  }
  return undefined;
}

function getCanonicalLink(html: string, baseUrl?: string): string | undefined {
  const links = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of links) {
    const rel = getAttrValue(tag, 'rel');
    if (rel && rel.toLowerCase().split(/\s+/).includes('canonical')) {
      const href = getAttrValue(tag, 'href');
      const safe = sanitizeHttpUrl(href, baseUrl);
      if (safe) return safe;
    }
  }
  return undefined;
}

function extractJsonLdField(html: string): {
  author?: string;
  publishedAt?: string;
  siteName?: string;
  imageUrl?: string;
} {
  const result: {
    author?: string;
    publishedAt?: string;
    siteName?: string;
    imageUrl?: string;
  } = {};
  const scripts = html.match(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );
  if (!scripts) return result;

  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (!result.author && obj.author) {
      if (typeof obj.author === 'string') result.author = obj.author.trim();
      else if (Array.isArray(obj.author)) {
        const names = obj.author
          .map((a) =>
            typeof a === 'string'
              ? a.trim()
              : typeof a === 'object' && a && typeof (a as Record<string, unknown>).name === 'string'
              ? String((a as Record<string, unknown>).name).trim()
              : ''
          )
          .filter(Boolean);
        if (names.length) result.author = names.join(', ');
      } else if (typeof (obj.author as Record<string, unknown>).name === 'string') {
        result.author = String((obj.author as Record<string, unknown>).name).trim();
      }
    }
    if (!result.publishedAt && typeof obj.datePublished === 'string') {
      result.publishedAt = obj.datePublished.trim();
    }
    if (
      !result.siteName &&
      obj.publisher &&
      typeof obj.publisher === 'object' &&
      typeof (obj.publisher as Record<string, unknown>).name === 'string'
    ) {
      result.siteName = String((obj.publisher as Record<string, unknown>).name).trim();
    }
    if (!result.imageUrl && obj.image) {
      if (typeof obj.image === 'string') result.imageUrl = obj.image.trim();
      else if (Array.isArray(obj.image) && typeof obj.image[0] === 'string') {
        result.imageUrl = obj.image[0].trim();
      } else if (
        typeof obj.image === 'object' &&
        typeof (obj.image as Record<string, unknown>).url === 'string'
      ) {
        result.imageUrl = String((obj.image as Record<string, unknown>).url).trim();
      }
    }
    if (obj['@graph']) visit(obj['@graph']);
  };

  for (const script of scripts) {
    const inner = script
      .replace(/^<script\b[^>]*>/i, '')
      .replace(/<\/script>$/i, '')
      .trim();
    if (!inner) continue;
    try {
      visit(JSON.parse(inner));
    } catch {
      // Skip invalid JSON-LD
    }
  }
  return result;
}

function extractTagContent(html: string, tagName: string): string | null {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = re.exec(html);
  return match ? match[1] : null;
}

/**
 * Removes balanced occurrences of noisy container tags so nested tags do not break regex parsing.
 */
function stripBalancedTags(html: string, tagNames: string[]): string {
  let output = html;
  for (const tag of tagNames) {
    const re = new RegExp(`<\\/?${tag}\\b[^>]*>`, 'gi');
    let result = '';
    let lastIndex = 0;
    let depth = 0;
    let match: RegExpExecArray | null;

    while ((match = re.exec(output)) !== null) {
      const token = match[0];
      const isClosing = token.startsWith('</');
      const isSelfClosing = token.endsWith('/>');
      if (depth === 0) {
        result += output.slice(lastIndex, match.index);
      }
      if (isClosing) {
        depth = Math.max(0, depth - 1);
      } else if (!isSelfClosing) {
        depth++;
      }
      lastIndex = match.index + token.length;
    }

    if (depth === 0) {
      result += output.slice(lastIndex);
    }
    output = result;
  }
  return output;
}

/**
 * Extracts balanced outer blocks for a given tag name (e.g. article, main).
 */
function extractBalancedBlocks(html: string, tagName: string): string[] {
  const re = new RegExp(`<\\/?${tagName}\\b[^>]*>`, 'gi');
  const blocks: string[] = [];
  let depth = 0;
  let contentStart = -1;
  let match: RegExpExecArray | null;

  while ((match = re.exec(html)) !== null) {
    const token = match[0];
    const isClosing = token.startsWith('</');
    const isSelfClosing = token.endsWith('/>');
    if (!isClosing && !isSelfClosing) {
      if (depth === 0) contentStart = match.index + token.length;
      depth++;
    } else if (isClosing && depth > 0) {
      depth--;
      if (depth === 0 && contentStart >= 0) {
        blocks.push(html.slice(contentStart, match.index));
        contentStart = -1;
      }
    }
  }
  return blocks;
}

function pickMainHtmlRegion(html: string): string {
  const cleanHtml = html.replace(/<!--[\s\S]*?-->/g, '');
  const articleBlocks = extractBalancedBlocks(cleanHtml, 'article');
  if (articleBlocks.length > 0) {
    const bestArticle = articleBlocks.reduce((best, curr) =>
      stripTags(curr).length > stripTags(best).length ? curr : best
    );
    if (stripTags(bestArticle).length > 220) {
      return bestArticle;
    }
  }

  const mainBlocks = extractBalancedBlocks(cleanHtml, 'main');
  if (mainBlocks.length > 0) {
    const bestMain = mainBlocks.reduce((best, curr) =>
      stripTags(curr).length > stripTags(best).length ? curr : best
    );
    if (stripTags(bestMain).length > 220) {
      return bestMain;
    }
  }

  const bodyBlocks = extractBalancedBlocks(cleanHtml, 'body');
  if (bodyBlocks.length > 0) {
    return bodyBlocks[0];
  }
  return cleanHtml;
}

export function extractWebTitle(html: string, fallbackUrl?: string): string {
  const metaTitle = getMetaContent(html, [
    'og:title',
    'twitter:title',
    'dc.title',
  ]);
  if (metaTitle) return metaTitle;

  const titleInner = extractTagContent(html, 'title');
  if (titleInner) {
    const cleaned = stripTags(titleInner);
    if (cleaned) return cleaned;
  }

  const h1Inner = extractTagContent(html, 'h1');
  if (h1Inner) {
    const cleaned = stripTags(h1Inner);
    if (cleaned) return cleaned;
  }

  if (fallbackUrl) {
    try {
      const u = new URL(fallbackUrl);
      return u.hostname.replace(/^www\./, '');
    } catch {
      // ignore
    }
  }
  return 'Página web importada';
}

export function extractWebMetadata(
  rawHtml: string,
  sourceUrl?: string
): WebSourceMetadata {
  const jsonLd = extractJsonLdField(rawHtml);
  const canonicalUrl =
    getCanonicalLink(rawHtml, sourceUrl) ??
    sanitizeHttpUrl(getMetaContent(rawHtml, ['og:url']), sourceUrl) ??
    sanitizeHttpUrl(sourceUrl);

  let fallbackHost: string | undefined;
  const hostSource = canonicalUrl ?? sourceUrl;
  if (hostSource) {
    try {
      fallbackHost = new URL(hostSource).hostname.replace(/^www\./, '');
    } catch {
      // ignore
    }
  }

  const siteName =
    getMetaContent(rawHtml, ['og:site_name', 'application-name']) ??
    jsonLd.siteName ??
    fallbackHost;

  const author =
    getMetaContent(rawHtml, [
      'author',
      'article:author',
      'parsely-author',
      'dc.creator',
    ]) ?? jsonLd.author;

  const timeMatch = /<time\b[^>]*datetime=["']([^"']+)["'][^>]*>/i.exec(rawHtml);
  const publishedAt =
    getMetaContent(rawHtml, [
      'article:published_time',
      'og:article:published_time',
      'publishdate',
      'pubdate',
      'date',
      'dc.date.issued',
    ]) ??
    jsonLd.publishedAt ??
    (timeMatch?.[1] ? decodeHtmlEntities(timeMatch[1]).trim() : undefined);

  const excerpt = getMetaContent(rawHtml, [
    'og:description',
    'twitter:description',
    'description',
  ]);

  const rawImage =
    getMetaContent(rawHtml, ['og:image', 'og:image:secure_url', 'twitter:image']) ??
    jsonLd.imageUrl;
  const imageUrl = sanitizeHttpUrl(rawImage, canonicalUrl ?? sourceUrl);

  return {
    canonicalUrl,
    siteName: siteName?.slice(0, 120),
    author: author?.slice(0, 160),
    publishedAt: publishedAt?.slice(0, 80),
    capturedAt: new Date().toISOString(),
    excerpt: excerpt?.slice(0, 420),
    imageUrl,
  };
}

export interface HumanVerificationDetection {
  required: boolean;
  challengeType?: 'cloudflare' | 'captcha' | 'access_blocked';
  reason?: string;
}

export function detectHumanVerificationChallenge(
  status: number,
  rawHtml: string
): HumanVerificationDetection {
  const lowerHtml = rawHtml.toLowerCase();
  const visibleText = stripTags(
    stripBalancedTags(rawHtml, ['script', 'style', 'noscript', 'svg'])
  ).toLowerCase();
  const textLen = visibleText.length;

  const isCloudflare =
    lowerHtml.includes('cf-browser-verification') ||
    lowerHtml.includes('cf-challenge') ||
    lowerHtml.includes('/cdn-cgi/challenge-platform') ||
    lowerHtml.includes('challenges.cloudflare.com/turnstile') ||
    lowerHtml.includes('just a moment...') ||
    lowerHtml.includes('__cf_chl_');

  const isCaptcha =
    lowerHtml.includes('px-captcha') ||
    lowerHtml.includes('captcha-delivery.com') ||
    lowerHtml.includes('datadome') ||
    (textLen < 2400 &&
      (lowerHtml.includes('g-recaptcha') ||
        lowerHtml.includes('h-captcha') ||
        lowerHtml.includes('hcaptcha.com/1/api.js') ||
        lowerHtml.includes('recaptcha/api.js')));

  const hasHumanCopy =
    visibleText.includes('verify you are human') ||
    visibleText.includes('are you a robot') ||
    visibleText.includes('checking your browser') ||
    visibleText.includes('verificá que sos humano') ||
    visibleText.includes('verifica que eres humano') ||
    visibleText.includes('demuestra que eres humano') ||
    visibleText.includes('enable javascript and cookies to continue') ||
    visibleText.includes('security check to access') ||
    visibleText.includes('please complete the security check');

  if (status === 403 || status === 429 || status === 503 || status === 401) {
    if (isCloudflare) {
      return {
        required: true,
        challengeType: 'cloudflare',
        reason:
          'Este sitio protege su contenido con Cloudflare y requiere verificar que sos humano en tu navegador.',
      };
    }
    if (isCaptcha || hasHumanCopy) {
      return {
        required: true,
        challengeType: 'captcha',
        reason:
          'Este sitio solicita completar una verificación humana (CAPTCHA) antes de permitir descargar el contenido.',
      };
    }
    return {
      required: true,
      challengeType: 'access_blocked',
      reason: `El sitio bloqueó la descarga automática (código ${status}). Podés abrirlo en tu navegador, superar cualquier verificación y guardar/pegar la página aquí.`,
    };
  }

  if (isCloudflare && textLen < 3500) {
    return {
      required: true,
      challengeType: 'cloudflare',
      reason:
        'Cloudflare solicitó verificar que sos humano antes de mostrar el artículo.',
    };
  }

  if (isCaptcha || (hasHumanCopy && textLen < 2200)) {
    return {
      required: true,
      challengeType: 'captcha',
      reason:
        'El sitio presentó un desafío de verificación humana (CAPTCHA) en lugar del contenido.',
    };
  }

  return { required: false };
}

function convertListsWithNesting(html: string): string {
  const tokenRe = /<\/?(ul|ol|li)\b[^>]*>/gi;
  let result = '';
  let lastIndex = 0;
  const listStack: Array<{ type: 'ul' | 'ol'; index: number }> = [];
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(html)) !== null) {
    const chunk = html.slice(lastIndex, match.index);
    result += chunk;
    const token = match[0];
    const isClosing = token.startsWith('</');
    const tag = match[1].toLowerCase() as 'ul' | 'ol' | 'li';

    if (tag === 'ul' || tag === 'ol') {
      if (!isClosing) {
        listStack.push({ type: tag, index: 0 });
        result += listStack.length === 1 ? '\n\n' : '\n';
      } else {
        listStack.pop();
        result += listStack.length === 0 ? '\n\n' : '';
      }
    } else if (tag === 'li') {
      if (!isClosing) {
        const depth = Math.max(0, listStack.length - 1);
        const indent = '  '.repeat(depth);
        const top = listStack[listStack.length - 1];
        if (top && top.type === 'ol') {
          top.index += 1;
          result += `\n${indent}${top.index}. `;
        } else {
          result += `\n${indent}- `;
        }
      }
    }

    lastIndex = match.index + token.length;
  }

  result += html.slice(lastIndex);
  return result;
}

export function convertHtmlToMarkdown(
  rawHtml: string,
  options?: { sourceUrl?: string; includeHeader?: boolean }
): { title: string; markdown: string; metadata: WebSourceMetadata } {
  const title = extractWebTitle(rawHtml, options?.sourceUrl);
  const metadata = extractWebMetadata(rawHtml, options?.sourceUrl);
  const baseUrl = metadata.canonicalUrl ?? options?.sourceUrl;

  let region = pickMainHtmlRegion(rawHtml);

  // Strip balanced non-content / chrome blocks
  region = stripBalancedTags(region, [
    'script',
    'style',
    'noscript',
    'template',
    'svg',
    'canvas',
    'iframe',
    'nav',
    'footer',
    'aside',
    'form',
    'button',
  ]);

  // Preformatted code blocks first
  region = region.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_m, inner: string) => {
    const codeText = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).trim();
    return codeText ? `\n\n\`\`\`\n${codeText}\n\`\`\`\n\n` : '\n\n';
  });

  // Safe images (preserve alt text and absolute http/https src)
  region = region.replace(/<img\b([^>]*)>/gi, (_m, attrs: string) => {
    const rawSrc =
      getAttrValue(attrs, 'src') ??
      getAttrValue(attrs, 'data-src') ??
      getAttrValue(attrs, 'data-original');
    const safeSrc = sanitizeHttpUrl(rawSrc, baseUrl);
    if (!safeSrc) return '';

    const width = Number.parseInt(getAttrValue(attrs, 'width') ?? '', 10);
    const height = Number.parseInt(getAttrValue(attrs, 'height') ?? '', 10);
    if ((Number.isFinite(width) && width > 0 && width <= 40) || (Number.isFinite(height) && height > 0 && height <= 40)) {
      return '';
    }
    if (/(sprite|pixel|spacer|badge|avatar-placeholder|tracking)/i.test(safeSrc)) {
      return '';
    }
    const alt = (getAttrValue(attrs, 'alt') ?? '').replace(/[[\]\n\r]/g, ' ').trim();
    return `\n\n![${alt}](${safeSrc})\n\n`;
  });

  // Headings (omit first h1 if it duplicates extracted page title and includeHeader is false)
  let skippedDuplicateTitleH1 = false;
  for (let level = 1; level <= 6; level++) {
    const hashes = '#'.repeat(level);
    const re = new RegExp(`<h${level}\\b[^>]*>([\\s\\S]*?)<\\/h${level}>`, 'gi');
    region = region.replace(re, (_m, inner: string) => {
      const text = stripTags(inner);
      if (!text) return '\n\n';
      if (
        !options?.includeHeader &&
        level === 1 &&
        !skippedDuplicateTitleH1 &&
        text.toLowerCase() === title.trim().toLowerCase()
      ) {
        skippedDuplicateTitleH1 = true;
        return '\n\n';
      }
      return `\n\n${hashes} ${text}\n\n`;
    });
  }

  // Blockquotes
  region = region.replace(
    /<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi,
    (_m, inner: string) => {
      const text = stripTags(inner);
      if (!text) return '\n\n';
      return `\n\n> ${text}\n\n`;
    }
  );

  // Links (only safe http/https links)
  region = region.replace(
    /<a\b([^>]*)>([\s\S]*?)<\/a>/gi,
    (_m, attrs: string, inner: string) => {
      // Keep standalone image markdown if link wraps an image
      if (/!\[[^\]]*\]\(https?:\/\/[^)]+\)/.test(inner)) {
        return inner;
      }
      const label = stripTags(inner);
      if (!label) return '';
      const safeHref = sanitizeHttpUrl(getAttrValue(attrs, 'href'), baseUrl);
      if (safeHref) {
        return `[${label}](${safeHref})`;
      }
      return label;
    }
  );

  // Inline formatting
  region = region
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t, inner: string) => {
      const txt = stripTags(inner);
      return txt ? `**${txt}**` : '';
    })
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t, inner: string) => {
      const txt = stripTags(inner);
      return txt ? `*${txt}*` : '';
    })
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_m, inner: string) => {
      const txt = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).trim();
      return txt ? `\`${txt}\`` : '';
    });

  // Nested lists
  region = convertListsWithNesting(region);

  // Tables (simple readable pipe format)
  region = region
    .replace(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi, (_m, rowInner: string) => {
      const cells: string[] = [];
      rowInner.replace(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_cm, _ct, cellInner: string) => {
        cells.push(stripTags(cellInner));
        return '';
      });
      return cells.some(Boolean) ? `\n| ${cells.join(' | ')} |` : '\n';
    });

  // Horizontal rules & line breaks
  region = region
    .replace(/<hr\b[^>]*\/?>/gi, '\n\n---\n\n')
    .replace(/<br\b[^>]*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|header|figure|figcaption|table)>/gi, '\n\n');

  // Remove any remaining tags
  region = region.replace(/<[^>]+>/g, '');
  region = decodeHtmlEntities(region);

  // Normalize lines & preserve list indentation
  const cleanedLines = region
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      const trimmedEnd = line.trimEnd();
      if (/^\s*(?:[-*]|\d+\.)\s+/.test(trimmedEnd)) {
        const leadingMatch = /^(\s*)/.exec(trimmedEnd);
        const leadingSpaces = leadingMatch ? leadingMatch[1].replace(/\t/g, '  ') : '';
        const body = trimmedEnd.slice(leadingMatch?.[0].length ?? 0).replace(/[ \t]+/g, ' ');
        return `${leadingSpaces}${body}`;
      }
      return trimmedEnd.replace(/^[ \t]+/, '').replace(/[ \t]+/g, ' ');
    });

  const collapsed = cleanedLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const body = collapsed || 'No se pudo extraer texto legible de esta página.';

  if (options?.includeHeader) {
    const headerLines = [`# ${title}`];
    if (options.sourceUrl) headerLines.push(`Fuente: ${options.sourceUrl}`);
    headerLines.push('');
    return { title, markdown: `${headerLines.join('\n')}\n${body}`, metadata };
  }

  return { title, markdown: body, metadata };
}
