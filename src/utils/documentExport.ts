import {
  saveBinaryFilePlatform,
  saveTextFilePlatform,
} from '../services/platform';
import {
  parseMarkdownBlocks,
  tokenizeInlineMarkdown,
  type MarkdownListBlock,
  type ResolvedReportImage,
} from './markdownReport';

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeSafeHref(raw: string): string {
  const trimmed = raw.trim();
  if (/^(https?:|mailto:)/i.test(trimmed)) return trimmed;
  return '#';
}

function inlineTokensToDocHtml(text: string): string {
  return tokenizeInlineMarkdown(text)
    .map((tok) => {
      if (tok.type === 'bold') return `<strong>${escapeHtml(tok.value)}</strong>`;
      if (tok.type === 'italic') return `<em>${escapeHtml(tok.value)}</em>`;
      if (tok.type === 'code') return `<code class="inline-code">${escapeHtml(tok.value)}</code>`;
      if (tok.type === 'strike') return `<s>${escapeHtml(tok.value)}</s>`;
      if (tok.type === 'link') {
        const href = sanitizeSafeHref(tok.href);
        return `<a href="${escapeHtml(href)}">${escapeHtml(tok.label)}</a>`;
      }
      return escapeHtml(tok.value);
    })
    .join('');
}

function listBlockToDocHtml(block: MarkdownListBlock): string {
  const tag = block.type;
  const inner = block.items
    .map((item) => {
      const childrenHtml = item.children
        ? item.children.map((child) => listBlockToDocHtml(child)).join('')
        : '';
      return `<li>${inlineTokensToDocHtml(item.text)}${childrenHtml}</li>`;
    })
    .join('');
  return `<${tag}>${inner}</${tag}>`;
}

/**
 * Generates a Word-compatible HTML document (.doc) with UTF-8 BOM, Word XML
 * namespaces, A4 page setup, and embedded base64 images.
 */
export function buildWordDocHtml(
  title: string,
  projectName: string,
  markdown: string,
  resolvedImages?: Map<string, ResolvedReportImage>
): string {
  const blocks = parseMarkdownBlocks(markdown);
  const bodyHtml = blocks
    .map((block) => {
      switch (block.type) {
        case 'heading': {
          const tag = `h${block.level}`;
          return `<${tag}>${inlineTokensToDocHtml(block.text)}</${tag}>`;
        }
        case 'paragraph':
          return `<p>${inlineTokensToDocHtml(block.text)}</p>`;
        case 'blockquote': {
          const inner = block.lines
            .map((l) => (l.trim() ? `<p class="quote-p">${inlineTokensToDocHtml(l)}</p>` : ''))
            .join('');
          return `<blockquote>${inner}</blockquote><p class="quote-gap">&nbsp;</p>`;
        }
        case 'ul':
        case 'ol':
          return listBlockToDocHtml(block);
        case 'code':
          return `<pre class="code-block"><code>${escapeHtml(block.code)}</code></pre>`;
        case 'hr':
          return '<hr class="rule" />';
        case 'image': {
          const resolved = resolvedImages?.get(block.src);
          const safeSrc =
            resolved?.dataUrl ??
            (block.src.startsWith('serendipia-img://') ? '' : block.src);
          const captionText = block.caption || block.alt;
          if (!safeSrc) {
            return `<p class="img-missing"><em>[Imagen no disponible${captionText ? `: ${escapeHtml(captionText)}` : ''}]</em></p>`;
          }
          const maxWidthPx = 560;
          let imgDims = '';
          if (resolved && resolved.width > 0 && resolved.height > 0) {
            const scale = Math.min(1, maxWidthPx / resolved.width);
            const w = Math.round(resolved.width * scale);
            const h = Math.round(resolved.height * scale);
            imgDims = ` width="${w}" height="${h}"`;
          }
          const captionHtml = captionText
            ? `<p class="caption">${escapeHtml(captionText)}</p>`
            : '';
          return `<div class="figure"><p class="fig-img"><img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(block.alt || captionText || 'Imagen')}"${imgDims} /></p>${captionHtml}</div>`;
        }
        case 'table': {
          const ths = block.headers
            .map((h) => `<th>${inlineTokensToDocHtml(h)}</th>`)
            .join('');
          const trs = block.rows
            .map(
              (r) =>
                `<tr>${block.headers
                  .map((_, idx) => `<td>${inlineTokensToDocHtml(r[idx] ?? '')}</td>`)
                  .join('')}</tr>`
            )
            .join('');
          return `<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`;
        }
      }
    })
    .join('\n');

  const metaDate = new Date().toLocaleDateString('es-AR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  return `\uFEFF<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40"
      lang="es">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Type" content="text/html; charset=utf-8" />
<title>${escapeHtml(title)} — ${escapeHtml(projectName)}</title>
<!--[if gte mso 9]>
<xml>
  <w:WordDocument>
    <w:View>Print</w:View>
    <w:Zoom>100</w:Zoom>
    <w:DoNotOptimizeForBrowser/>
  </w:WordDocument>
</xml>
<![endif]-->
<style>
  @page {
    size: A4;
    margin: 2.2cm 2.2cm 2.2cm 2.2cm;
  }
  body {
    font-family: Georgia, "Times New Roman", serif;
    font-size: 11pt;
    line-height: 1.55;
    color: #0f172a;
    background: #ffffff;
  }
  .meta {
    font-family: Arial, Helvetica, sans-serif;
    font-size: 8.5pt;
    color: #64748b;
    border-bottom: 1pt solid #cbd5e1;
    padding-bottom: 6pt;
    margin-bottom: 16pt;
  }
  h1 {
    font-family: Arial, Helvetica, sans-serif;
    font-size: 19pt;
    font-weight: bold;
    color: #0f172a;
    margin: 6pt 0 10pt 0;
    border-bottom: 1pt solid #cbd5e1;
    padding-bottom: 4pt;
  }
  h2 {
    font-family: Arial, Helvetica, sans-serif;
    font-size: 14pt;
    font-weight: bold;
    color: #0f172a;
    margin: 18pt 0 8pt 0;
    border-bottom: 0.75pt solid #e2e8f0;
    padding-bottom: 3pt;
  }
  h3 {
    font-family: Arial, Helvetica, sans-serif;
    font-size: 11.5pt;
    font-weight: bold;
    color: #1e293b;
    margin: 14pt 0 6pt 0;
  }
  h4 {
    font-family: Arial, Helvetica, sans-serif;
    font-size: 10pt;
    font-weight: bold;
    text-transform: uppercase;
    color: #475569;
    margin: 12pt 0 4pt 0;
  }
  p {
    margin: 0 0 9pt 0;
    text-align: left;
  }
  blockquote {
    margin: 12pt 0 6pt 12pt;
    padding: 8pt 12pt;
    background-color: #f8fafc;
    border-left: 3pt solid #94a3b8;
    border-top: 0.5pt solid #e2e8f0;
    border-right: 0.5pt solid #e2e8f0;
    border-bottom: 0.5pt solid #e2e8f0;
    font-style: italic;
    color: #334155;
  }
  p.quote-p {
    margin: 0 0 4pt 0;
  }
  p.quote-gap {
    font-size: 4pt;
    line-height: 1;
    margin: 0 0 8pt 0;
  }
  ul, ol {
    margin: 6pt 0 10pt 18pt;
    padding: 0;
  }
  li {
    margin-bottom: 4pt;
  }
  code.inline-code {
    font-family: "Courier New", Courier, monospace;
    font-size: 9.5pt;
    background-color: #f1f5f9;
    padding: 1pt 3pt;
  }
  pre.code-block {
    font-family: "Courier New", Courier, monospace;
    font-size: 9pt;
    background-color: #f1f5f9;
    border: 0.75pt solid #cbd5e1;
    padding: 8pt 10pt;
    margin: 10pt 0;
    white-space: pre-wrap;
    color: #0f172a;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 12pt 0;
    font-family: Arial, Helvetica, sans-serif;
    font-size: 9.5pt;
  }
  th, td {
    border: 0.75pt solid #cbd5e1;
    padding: 5pt 7pt;
    text-align: left;
    vertical-align: top;
  }
  th {
    background-color: #f1f5f9;
    font-weight: bold;
    color: #0f172a;
  }
  hr.rule {
    border: 0;
    border-top: 0.75pt solid #cbd5e1;
    margin: 14pt 0;
  }
  .figure {
    margin: 12pt 0;
    text-align: center;
  }
  p.fig-img {
    text-align: center;
    margin: 0 0 4pt 0;
  }
  p.caption {
    font-family: Arial, Helvetica, sans-serif;
    font-size: 8.5pt;
    color: #64748b;
    text-align: center;
    margin: 0;
  }
  p.img-missing {
    font-family: Arial, Helvetica, sans-serif;
    font-size: 9pt;
    color: #64748b;
    border: 0.75pt dashed #cbd5e1;
    background: #f8fafc;
    padding: 8pt;
    text-align: center;
  }
  a {
    color: #1d4ed8;
    text-decoration: underline;
  }
</style>
</head>
<body>
  <p class="meta">${escapeHtml(projectName)} &middot; ${escapeHtml(title)} &middot; ${escapeHtml(metaDate)}</p>
  ${bodyHtml}
</body>
</html>`;
}

export async function downloadMarkdownAsDoc(
  title: string,
  projectName: string,
  markdown: string,
  filename: string,
  resolvedImages?: Map<string, ResolvedReportImage>
): Promise<{ canceled: boolean; filePath?: string }> {
  const docHtml = buildWordDocHtml(title, projectName, markdown, resolvedImages);
  return saveTextFilePlatform({
    filename,
    content: docHtml,
    mimeType: 'application/msword;charset=utf-8',
    filters: [{ name: 'Documento de Word (.doc)', extensions: ['doc'] }],
  });
}

// ============================================================================
// Pure TypeScript ZIP writer (STORE method 0) + CRC-32 for ODF 1.2 (.odt)
// ============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

function encodeUtf8(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

function createStoredZip(entries: ZipEntry[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encodeUtf8(entry.name);
    const data = entry.data;
    const checksum = crc32(data);
    const size = data.length;

    // Local file header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local header signature
    lv.setUint16(4, 20, true); // Version needed (2.0)
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression method: 0 = STORE
    lv.setUint16(10, 0, true); // Mod time
    lv.setUint16(12, 0x5421, true); // Mod date
    lv.setUint32(14, checksum, true); // CRC-32
    lv.setUint32(18, size, true); // Compressed size
    lv.setUint32(22, size, true); // Uncompressed size
    lv.setUint16(26, nameBytes.length, true); // File name length
    lv.setUint16(28, 0, true); // Extra field length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    // Central directory header (46 bytes + name)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central header signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 filename flag
    cv.setUint16(10, 0, true); // Compression method: 0 = STORE
    cv.setUint16(12, 0, true); // Mod time
    cv.setUint16(14, 0x5421, true); // Mod date
    cv.setUint32(16, checksum, true); // CRC-32
    cv.setUint32(20, size, true); // Compressed size
    cv.setUint32(24, size, true); // Uncompressed size
    cv.setUint16(28, nameBytes.length, true); // File name length
    cv.setUint16(30, 0, true); // Extra field length
    cv.setUint16(32, 0, true); // File comment length
    cv.setUint16(34, 0, true); // Disk number start
    cv.setUint16(36, 0, true); // Internal file attributes
    cv.setUint32(38, 0, true); // External file attributes
    cv.setUint32(42, offset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;

  // End of central directory record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true); // Disk number
  ev.setUint16(6, 0, true); // Central dir start disk
  ev.setUint16(8, entries.length, true); // Total entries on disk
  ev.setUint16(10, entries.length, true); // Total entries
  ev.setUint32(12, centralSize, true); // Size of central dir
  ev.setUint32(16, offset, true); // Offset of central dir
  ev.setUint16(20, 0, true); // Comment length

  const totalLength = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalLength);
  let pos = 0;
  for (const part of localParts) {
    output.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    output.set(part, pos);
    pos += part.length;
  }
  output.set(eocd, pos);
  return output;
}

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mime: string; ext: string } | null {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(
    dataUrl.trim()
  );
  if (!match) return null;
  const rawMime = match[1].toLowerCase();
  const mime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : mime === 'image/gif' ? 'gif' : 'png';
  try {
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { bytes, mime, ext };
  } catch {
    return null;
  }
}

function inlineTokensToOdfXml(text: string): string {
  return tokenizeInlineMarkdown(text)
    .map((tok) => {
      if (tok.type === 'bold') {
        return `<text:span text:style-name="T_Bold">${escapeXml(tok.value)}</text:span>`;
      }
      if (tok.type === 'italic') {
        return `<text:span text:style-name="T_Italic">${escapeXml(tok.value)}</text:span>`;
      }
      if (tok.type === 'strike') {
        return `<text:span text:style-name="T_Strike">${escapeXml(tok.value)}</text:span>`;
      }
      if (tok.type === 'code') {
        return `<text:span text:style-name="T_Code">${escapeXml(tok.value)}</text:span>`;
      }
      if (tok.type === 'link') {
        const href = sanitizeSafeHref(tok.href);
        return `<text:a xlink:type="simple" xlink:href="${escapeXml(href)}">${escapeXml(tok.label)}</text:a>`;
      }
      return escapeXml(tok.value);
    })
    .join('');
}

function listBlockToOdfXml(block: MarkdownListBlock, level = 0): string {
  const styleAttr =
    level === 0
      ? block.type === 'ul'
        ? ' text:style-name="L_Bullet"'
        : ' text:style-name="L_Number"'
      : '';
  const itemsXml = block.items
    .map((item) => {
      const childrenXml = item.children
        ? item.children.map((child) => listBlockToOdfXml(child, level + 1)).join('')
        : '';
      return `<text:list-item><text:p text:style-name="P_List">${inlineTokensToOdfXml(item.text)}</text:p>${childrenXml}</text:list-item>`;
    })
    .join('');
  return `<text:list${styleAttr}>${itemsXml}</text:list>`;
}

/**
 * Generates a real ODF 1.2 OpenDocument Text (.odt) archive in pure TypeScript.
 * Entry #0 is guaranteed to be uncompressed `mimetype` per the ODF specification.
 */
export function buildOdtBytes(
  title: string,
  projectName: string,
  markdown: string,
  resolvedImages?: Map<string, ResolvedReportImage>
): Uint8Array {
  const blocks = parseMarkdownBlocks(markdown);
  const pictureEntries: Array<{ path: string; mime: string; data: Uint8Array }> = [];
  const pictureBySrc = new Map<string, { path: string; widthCm: number; heightCm: number }>();

  let imageCounter = 0;
  for (const block of blocks) {
    if (block.type !== 'image' || pictureBySrc.has(block.src)) continue;
    const resolved = resolvedImages?.get(block.src);
    if (!resolved?.dataUrl) continue;
    const decoded = dataUrlToBytes(resolved.dataUrl);
    if (!decoded) continue;
    imageCounter += 1;
    const picPath = `Pictures/img_${imageCounter}.${decoded.ext}`;
    pictureEntries.push({
      path: picPath,
      mime: decoded.mime,
      data: decoded.bytes,
    });
    const maxW = 15.5;
    const ratio = resolved.width > 0 && resolved.height > 0
      ? resolved.height / resolved.width
      : 0.625;
    const widthCm = resolved.width > 0 ? Math.min(maxW, (resolved.width / 96) * 2.54) : 13.0;
    const heightCm = Math.max(1.5, Math.min(18.0, widthCm * ratio));
    pictureBySrc.set(block.src, {
      path: picPath,
      widthCm: Number(widthCm.toFixed(2)),
      heightCm: Number(heightCm.toFixed(2)),
    });
  }

  const metaDate = new Date().toLocaleDateString('es-AR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const bodyParts: string[] = [
    `<text:p text:style-name="P_Meta">${escapeXml(`${projectName} · ${title} · ${metaDate}`)}</text:p>`,
  ];

  for (const block of blocks) {
    switch (block.type) {
      case 'heading': {
        const outlineLevel = Math.min(4, Math.max(1, block.level));
        bodyParts.push(
          `<text:h text:style-name="Heading_${outlineLevel}" text:outline-level="${outlineLevel}">${inlineTokensToOdfXml(block.text)}</text:h>`
        );
        break;
      }
      case 'paragraph':
        bodyParts.push(
          `<text:p text:style-name="P_Body">${inlineTokensToOdfXml(block.text)}</text:p>`
        );
        break;
      case 'blockquote':
        for (const line of block.lines) {
          if (line.trim()) {
            bodyParts.push(
              `<text:p text:style-name="P_Quote">${inlineTokensToOdfXml(line)}</text:p>`
            );
          }
        }
        // Spacer paragraph prevents LibreOffice from merging adjacent quote boxes
        bodyParts.push('<text:p text:style-name="P_QuoteGap"/>');
        break;
      case 'ul':
      case 'ol':
        bodyParts.push(listBlockToOdfXml(block, 0));
        break;
      case 'code': {
        const codeLines = block.code.split('\n');
        for (const line of codeLines) {
          const escaped = escapeXml(line).replace(/  /g, '<text:s text:c="2"/>');
          bodyParts.push(
            `<text:p text:style-name="P_Code">${escaped || ' '}</text:p>`
          );
        }
        break;
      }
      case 'hr':
        bodyParts.push('<text:p text:style-name="P_Rule"/>');
        break;
      case 'image': {
        const pic = pictureBySrc.get(block.src);
        const captionText = block.caption || block.alt;
        if (!pic) {
          bodyParts.push(
            `<text:p text:style-name="P_Caption">${escapeXml(
              `[Imagen no disponible${captionText ? `: ${captionText}` : ''}]`
            )}</text:p>`
          );
        } else {
          bodyParts.push(
            `<text:p text:style-name="P_Figure"><draw:frame draw:style-name="fr1" draw:name="Imagen_${escapeXml(pic.path)}" text:anchor-type="as-char" svg:width="${pic.widthCm}cm" svg:height="${pic.heightCm}cm" draw:z-index="0"><draw:image xlink:href="${escapeXml(pic.path)}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame></text:p>`
          );
          if (captionText) {
            bodyParts.push(
              `<text:p text:style-name="P_Caption">${escapeXml(captionText)}</text:p>`
            );
          }
        }
        break;
      }
      case 'table': {
        const colCount = Math.max(1, block.headers.length);
        const colsXml = `<table:table-column table:number-columns-repeated="${colCount}"/>`;
        const headerCells = block.headers
          .map(
            (h) =>
              `<table:table-cell table:style-name="TC_Header" office:value-type="string"><text:p text:style-name="P_TableHeader">${inlineTokensToOdfXml(h)}</text:p></table:table-cell>`
          )
          .join('');
        const rowsXml = block.rows
          .map((row) => {
            const cells = block.headers
              .map(
                (_, idx) =>
                  `<table:table-cell table:style-name="TC_Body" office:value-type="string"><text:p text:style-name="P_TableBody">${inlineTokensToOdfXml(row[idx] ?? '')}</text:p></table:table-cell>`
              )
              .join('');
            return `<table:table-row>${cells}</table:table-row>`;
          })
          .join('');
        bodyParts.push(
          `<table:table table:style-name="Tbl_Default">${colsXml}<table:table-header-rows><table:table-row>${headerCells}</table:table-row></table:table-header-rows>${rowsXml}</table:table>`
        );
        break;
      }
    }
  }

  const mimetype = 'application/vnd.oasis.opendocument.text';

  const manifestEntries = [
    '<manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="application/vnd.oasis.opendocument.text"/>',
    '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>',
    '<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>',
    '<manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>',
    ...pictureEntries.map(
      (p) =>
        `<manifest:file-entry manifest:full-path="${escapeXml(p.path)}" manifest:media-type="${escapeXml(p.mime)}"/>`
    ),
  ].join('\n  ');

  const manifestXml = `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">
  ${manifestEntries}
</manifest:manifest>`;

  const metaXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
                      xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0"
                      xmlns:dc="http://purl.org/dc/elements/1.1/"
                      office:version="1.2">
  <office:meta>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:subject>${escapeXml(projectName)}</dc:subject>
    <meta:generator>Serendipia QDA</meta:generator>
    <meta:creation-date>${new Date().toISOString()}</meta:creation-date>
  </office:meta>
</office:document-meta>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
                        xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
                        xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
                        xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"
                        office:version="1.2">
  <office:font-face-decls>
    <style:font-face style:name="Georgia" style:font-family-generic="roman" style:font-pitch="variable"/>
    <style:font-face style:name="Arial" style:font-family-generic="swiss" style:font-pitch="variable"/>
    <style:font-face style:name="Courier New" style:font-family-generic="modern" style:font-pitch="fixed"/>
  </office:font-face-decls>
  <office:styles>
    <style:default-style style:family="paragraph">
      <style:paragraph-properties fo:line-height="140%"/>
      <style:text-properties style:font-name="Georgia" fo:font-size="11pt" fo:color="#0f172a"/>
    </style:default-style>
    <style:style style:name="P_Body" style:family="paragraph">
      <style:paragraph-properties fo:margin-top="0cm" fo:margin-bottom="0.28cm" fo:line-height="145%"/>
      <style:text-properties style:font-name="Georgia" fo:font-size="11pt" fo:color="#0f172a"/>
    </style:style>
    <style:style style:name="P_Meta" style:family="paragraph">
      <style:paragraph-properties fo:margin-bottom="0.45cm" fo:padding-bottom="0.18cm" fo:border-bottom="0.75pt solid #cbd5e1"/>
      <style:text-properties style:font-name="Arial" fo:font-size="8.5pt" fo:color="#64748b"/>
    </style:style>
    <style:style style:name="Heading_1" style:family="paragraph" style:default-outline-level="1">
      <style:paragraph-properties fo:margin-top="0.2cm" fo:margin-bottom="0.32cm" fo:padding-bottom="0.12cm" fo:border-bottom="1pt solid #cbd5e1" fo:keep-with-next="always"/>
      <style:text-properties style:font-name="Arial" fo:font-size="19pt" fo:font-weight="bold" fo:color="#0f172a"/>
    </style:style>
    <style:style style:name="Heading_2" style:family="paragraph" style:default-outline-level="2">
      <style:paragraph-properties fo:margin-top="0.55cm" fo:margin-bottom="0.25cm" fo:padding-bottom="0.08cm" fo:border-bottom="0.75pt solid #e2e8f0" fo:keep-with-next="always"/>
      <style:text-properties style:font-name="Arial" fo:font-size="14pt" fo:font-weight="bold" fo:color="#0f172a"/>
    </style:style>
    <style:style style:name="Heading_3" style:family="paragraph" style:default-outline-level="3">
      <style:paragraph-properties fo:margin-top="0.4cm" fo:margin-bottom="0.18cm" fo:keep-with-next="always"/>
      <style:text-properties style:font-name="Arial" fo:font-size="11.5pt" fo:font-weight="bold" fo:color="#1e293b"/>
    </style:style>
    <style:style style:name="Heading_4" style:family="paragraph" style:default-outline-level="4">
      <style:paragraph-properties fo:margin-top="0.32cm" fo:margin-bottom="0.14cm" fo:keep-with-next="always"/>
      <style:text-properties style:font-name="Arial" fo:font-size="10pt" fo:font-weight="bold" fo:text-transform="uppercase" fo:color="#475569"/>
    </style:style>
    <style:style style:name="P_Quote" style:family="paragraph">
      <style:paragraph-properties fo:margin-left="0.5cm" fo:margin-right="0.2cm" fo:margin-top="0.12cm" fo:margin-bottom="0.12cm" fo:padding-left="0.32cm" fo:padding-top="0.15cm" fo:padding-bottom="0.15cm" fo:border-left="2.5pt solid #94a3b8" fo:background-color="#f8fafc"/>
      <style:text-properties style:font-name="Georgia" fo:font-size="10.5pt" fo:font-style="italic" fo:color="#334155"/>
    </style:style>
    <style:style style:name="P_QuoteGap" style:family="paragraph">
      <style:paragraph-properties fo:margin-top="0cm" fo:margin-bottom="0.28cm" fo:line-height="100%"/>
      <style:text-properties fo:font-size="4pt"/>
    </style:style>
    <style:style style:name="P_List" style:family="paragraph">
      <style:paragraph-properties fo:margin-bottom="0.12cm" fo:line-height="138%"/>
      <style:text-properties style:font-name="Georgia" fo:font-size="11pt" fo:color="#0f172a"/>
    </style:style>
    <style:style style:name="P_Code" style:family="paragraph">
      <style:paragraph-properties fo:margin-top="0cm" fo:margin-bottom="0.04cm" fo:padding="0.1cm" fo:background-color="#f1f5f9"/>
      <style:text-properties style:font-name="Courier New" fo:font-size="9pt" fo:color="#0f172a"/>
    </style:style>
    <style:style style:name="P_Rule" style:family="paragraph">
      <style:paragraph-properties fo:margin-top="0.35cm" fo:margin-bottom="0.35cm" fo:border-bottom="0.75pt solid #cbd5e1"/>
    </style:style>
    <style:style style:name="P_Figure" style:family="paragraph">
      <style:paragraph-properties fo:text-align="center" fo:margin-top="0.35cm" fo:margin-bottom="0.12cm"/>
    </style:style>
    <style:style style:name="P_Caption" style:family="paragraph">
      <style:paragraph-properties fo:text-align="center" fo:margin-bottom="0.35cm"/>
      <style:text-properties style:font-name="Arial" fo:font-size="8.5pt" fo:font-style="italic" fo:color="#64748b"/>
    </style:style>
    <style:style style:name="P_TableHeader" style:family="paragraph">
      <style:paragraph-properties fo:margin-bottom="0cm"/>
      <style:text-properties style:font-name="Arial" fo:font-size="9.5pt" fo:font-weight="bold" fo:color="#0f172a"/>
    </style:style>
    <style:style style:name="P_TableBody" style:family="paragraph">
      <style:paragraph-properties fo:margin-bottom="0cm"/>
      <style:text-properties style:font-name="Arial" fo:font-size="9.5pt" fo:color="#1e293b"/>
    </style:style>
  </office:styles>
  <office:automatic-styles>
    <style:page-layout style:name="pm1">
      <style:page-layout-properties fo:page-width="21.001cm" fo:page-height="29.7cm" fo:margin-top="2.2cm" fo:margin-bottom="2.2cm" fo:margin-left="2.2cm" fo:margin-right="2.2cm"/>
    </style:page-layout>
  </office:automatic-styles>
  <office:master-styles>
    <style:master-page style:name="Standard" style:page-layout-name="pm1"/>
  </office:master-styles>
</office:document-styles>`;

  const contentXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
                         xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
                         xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
                         xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
                         xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
                         xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"
                         xmlns:xlink="http://www.w3.org/1999/xlink"
                         xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"
                         office:version="1.2">
  <office:automatic-styles>
    <style:style style:name="T_Bold" style:family="text">
      <style:text-properties fo:font-weight="bold"/>
    </style:style>
    <style:style style:name="T_Italic" style:family="text">
      <style:text-properties fo:font-style="italic"/>
    </style:style>
    <style:style style:name="T_Strike" style:family="text">
      <style:text-properties style:text-line-through-style="solid"/>
    </style:style>
    <style:style style:name="T_Code" style:family="text">
      <style:text-properties style:font-name="Courier New" fo:font-size="9.5pt" fo:background-color="#f1f5f9"/>
    </style:style>
    <style:style style:name="Tbl_Default" style:family="table">
      <style:table-properties style:width="16.6cm" table:align="margins"/>
    </style:style>
    <style:style style:name="TC_Header" style:family="table-cell">
      <style:table-cell-properties fo:background-color="#f1f5f9" fo:padding="0.16cm" fo:border="0.75pt solid #cbd5e1"/>
    </style:style>
    <style:style style:name="TC_Body" style:family="table-cell">
      <style:table-cell-properties fo:padding="0.16cm" fo:border="0.75pt solid #cbd5e1"/>
    </style:style>
    <style:style style:name="fr1" style:family="graphic">
      <style:graphic-properties style:horizontal-pos="center" style:horizontal-rel="paragraph"/>
    </style:style>
    <text:list-style style:name="L_Bullet">
      <text:list-level-style-bullet text:level="1" text:bullet-char="•">
        <style:list-level-properties text:space-before="0.35cm" text:min-label-width="0.45cm"/>
      </text:list-level-style-bullet>
      <text:list-level-style-bullet text:level="2" text:bullet-char="◦">
        <style:list-level-properties text:space-before="0.8cm" text:min-label-width="0.45cm"/>
      </text:list-level-style-bullet>
      <text:list-level-style-bullet text:level="3" text:bullet-char="▪">
        <style:list-level-properties text:space-before="1.25cm" text:min-label-width="0.45cm"/>
      </text:list-level-style-bullet>
    </text:list-style>
    <text:list-style style:name="L_Number">
      <text:list-level-style-number text:level="1" style:num-suffix="." style:num-format="1">
        <style:list-level-properties text:space-before="0.35cm" text:min-label-width="0.55cm"/>
      </text:list-level-style-number>
      <text:list-level-style-number text:level="2" style:num-suffix="." style:num-format="a">
        <style:list-level-properties text:space-before="0.85cm" text:min-label-width="0.55cm"/>
      </text:list-level-style-number>
      <text:list-level-style-number text:level="3" style:num-suffix="." style:num-format="i">
        <style:list-level-properties text:space-before="1.35cm" text:min-label-width="0.55cm"/>
      </text:list-level-style-number>
    </text:list-style>
  </office:automatic-styles>
  <office:body>
    <office:text>
      ${bodyParts.join('\n      ')}
    </office:text>
  </office:body>
</office:document-content>`;

  const entries: ZipEntry[] = [
    // Entry #0 MUST be `mimetype`, stored uncompressed per ODF 1.2 specification
    { name: 'mimetype', data: encodeUtf8(mimetype) },
    { name: 'META-INF/manifest.xml', data: encodeUtf8(manifestXml) },
    { name: 'meta.xml', data: encodeUtf8(metaXml) },
    { name: 'styles.xml', data: encodeUtf8(stylesXml) },
    { name: 'content.xml', data: encodeUtf8(contentXml) },
    ...pictureEntries.map((p) => ({ name: p.path, data: p.data })),
  ];

  return createStoredZip(entries);
}

export async function downloadMarkdownAsOdt(
  title: string,
  projectName: string,
  markdown: string,
  filename: string,
  resolvedImages?: Map<string, ResolvedReportImage>
): Promise<{ canceled: boolean; filePath?: string }> {
  const bytes = buildOdtBytes(title, projectName, markdown, resolvedImages);
  return saveBinaryFilePlatform({
    filename,
    bytes,
    mimeType: 'application/vnd.oasis.opendocument.text',
    filters: [
      { name: 'Documento OpenDocument (.odt)', extensions: ['odt'] },
    ],
  });
}
