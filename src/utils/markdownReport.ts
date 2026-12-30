import { jsPDF } from 'jspdf';
import {
  isImageLocation,
  isMediaLocation,
  isPdfLocation,
  isTextLocation,
  type Code,
  type GraphEdge,
  type GraphNode,
  type Memo,
  type Quotation,
  type Source,
} from '../types/qda';
import { flattenCodeTree, type FlatCodeNode } from './codeHierarchy';
import { formatTimestamp } from './formatters';
import {
  isElectronApp,
  saveBinaryFilePlatform,
  saveTextFilePlatform,
} from '../services/platform';

export interface MarkdownHeading {
  level: 1 | 2 | 3 | 4;
  text: string;
  lineIndex: number;
  id: string;
}

export interface MarkdownListItem {
  text: string;
  children?: MarkdownListBlock[];
}

export type MarkdownListBlock =
  | { type: 'ul'; items: MarkdownListItem[] }
  | { type: 'ol'; items: MarkdownListItem[] };

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string; id: string }
  | { type: 'paragraph'; text: string }
  | { type: 'blockquote'; lines: string[] }
  | MarkdownListBlock
  | { type: 'code'; lang: string; code: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'image'; alt: string; src: string; caption?: string }
  | { type: 'hr' };

export interface ResolvedReportImage {
  dataUrl: string;
  width: number;
  height: number;
  format: 'PNG' | 'JPEG';
}

export type InlineToken =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'italic'; value: string }
  | { type: 'code'; value: string }
  | { type: 'strike'; value: string }
  | { type: 'link'; label: string; href: string };

export function formatQuotationLocationLabel(q: Quotation): string {
  if (isMediaLocation(q.location)) {
    return `[${formatTimestamp(q.location.startTime)} – ${formatTimestamp(q.location.endTime)}]`;
  }
  if (isPdfLocation(q.location)) {
    return `Pág. ${q.location.page}`;
  }
  if (isImageLocation(q.location)) {
    return `Zona (${Math.round(q.location.x * 100)}%, ${Math.round(q.location.y * 100)}%)`;
  }
  if (isTextLocation(q.location)) {
    return `car. ${q.location.startOffset}–${q.location.endOffset}`;
  }
  return '';
}

export function formatQuotationMarkdown(
  quotation: Quotation,
  sourceTitle: string,
  codeNames: string[]
): string {
  const cleanText = quotation.selectedText.trim().replace(/\r\n/g, '\n');
  const quotedLines = cleanText
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
  const loc = formatQuotationLocationLabel(quotation);
  const metaParts = [sourceTitle || 'Fuente sin título', loc].filter(Boolean);
  const codesSuffix =
    codeNames.length > 0 ? ` · Códigos: *${codeNames.join('*, *')}*` : '';

  return `${quotedLines}\n>\n> — **${metaParts.join(' · ')}**${codesSuffix}`;
}

export function formatCodeSectionMarkdown(
  code: Code,
  level: number,
  quotationsWithMeta: Array<{
    quotation: Quotation;
    sourceTitle: string;
    otherCodes: string[];
  }>
): string {
  const headingPrefix = '#'.repeat(Math.min(4, Math.max(2, level + 1)));
  const lines: string[] = [`${headingPrefix} ${code.name}`];

  if (code.description.trim()) {
    lines.push('', code.description.trim());
  }

  if (quotationsWithMeta.length === 0) {
    lines.push('', '*Sin citas asociadas todavía.*');
  } else {
    lines.push(
      '',
      `*Evidencia asociada (${quotationsWithMeta.length} ${
        quotationsWithMeta.length === 1 ? 'cita' : 'citas'
      }):*`
    );
    for (const item of quotationsWithMeta) {
      lines.push(
        '',
        formatQuotationMarkdown(
          item.quotation,
          item.sourceTitle,
          item.otherCodes
        )
      );
    }
  }

  return lines.join('\n');
}

export function formatCodesSummaryTableMarkdown(
  flatCodes: FlatCodeNode[],
  quotationCountByCode: Map<string, number>
): string {
  if (flatCodes.length === 0) {
    return '*No hay códigos definidos en este proyecto.*';
  }

  const rows = flatCodes.map((node) => {
    const indent = node.level > 1 ? `${'↳ '.repeat(Math.min(node.level - 1, 4))}` : '';
    const safeName = `${indent}${node.code.name}`.replace(/\|/g, '\\|');
    const safeDesc = (node.code.description || '—')
      .replace(/\r?\n/g, ' ')
      .replace(/\|/g, '\\|');
    const count = quotationCountByCode.get(node.code.id) ?? 0;
    return `| ${safeName} | N${node.level} | ${count} | ${safeDesc} |`;
  });

  return [
    '| Código | Nivel | Citas | Descripción |',
    '| :--- | :---: | :---: | :--- |',
    ...rows,
  ].join('\n');
}

export function formatMemoMarkdown(memo: Memo, targetLabel: string): string {
  const heading = memo.title?.trim()
    ? `**Memo — ${memo.title.trim()}** (${targetLabel})`
    : `**Memo** (${targetLabel})`;
  return `${heading}\n\n${memo.content.trim()}`;
}

export function formatGraphRelationsMarkdown(
  graphNodes: GraphNode[],
  graphEdges: GraphEdge[]
): string {
  if (graphEdges.length === 0) {
    return '*No hay relaciones trazadas en el Mapa Conceptual todavía.*';
  }

  const nodeMap = new Map(graphNodes.map((n) => [n.id, n]));
  const bullets: string[] = [];
  for (const edge of graphEdges) {
    const src = nodeMap.get(edge.sourceNodeId);
    const dst = nodeMap.get(edge.targetNodeId);
    if (!src || !dst) continue;
    bullets.push(
      `- **${src.label}** — *${edge.relationLabel}* → **${dst.label}**`
    );
  }

  if (bullets.length === 0) {
    return '*No hay relaciones activas en el Mapa Conceptual.*';
  }

  return ['### Relaciones del Mapa Conceptual', '', ...bullets].join('\n');
}

export function generateProjectReportTemplate(params: {
  projectName: string;
  projectDescription: string;
  sources: Source[];
  codes: Code[];
  quotations: Quotation[];
  codeIdsByQuotation: Map<string, string[]>;
  quotationIdsByCode: Map<string, string[]>;
  memos: Memo[];
  graphNodes: GraphNode[];
  graphEdges: GraphEdge[];
}): string {
  const {
    projectName,
    projectDescription,
    sources,
    codes,
    quotations,
    codeIdsByQuotation,
    quotationIdsByCode,
    memos,
    graphNodes,
    graphEdges,
  } = params;

  const sourceById = new Map(sources.map((s) => [s.id, s]));
  const codeById = new Map(codes.map((c) => [c.id, c]));
  const quotationById = new Map(quotations.map((q) => [q.id, q]));
  const flatCodes = flattenCodeTree(codes);
  const countMap = new Map<string, number>();
  for (const [cid, qIds] of quotationIdsByCode.entries()) {
    countMap.set(cid, qIds.length);
  }

  const sections: string[] = [
    `# Informe de análisis cualitativo: ${projectName}`,
    '',
    projectDescription.trim() ||
      '*Escribí aquí el encuadre teórico, los objetivos de investigación y el contexto del corpus analizado.*',
    '',
    '## 1. Corpus analizado',
    '',
    `- **Fuentes documentales y multimedia:** ${sources.length}`,
    `- **Citas codificadas:** ${quotations.length}`,
    `- **Códigos analíticos:** ${codes.length}`,
    `- **Memos de investigación:** ${memos.length}`,
    '',
    '## 2. Síntesis de categorías y frecuencias',
    '',
    formatCodesSummaryTableMarkdown(flatCodes, countMap),
    '',
    '## 3. Desarrollo analítico por códigos',
  ];

  if (flatCodes.length === 0) {
    sections.push(
      '',
      '*Todavía no creaste códigos en el proyecto. Podés redactar tus hallazgos libremente o insertar citas desde el panel derecho.*'
    );
  } else {
    for (const node of flatCodes) {
      const qIds = quotationIdsByCode.get(node.code.id) ?? [];
      const qMeta = qIds
        .map((qid) => quotationById.get(qid))
        .filter((q): q is Quotation => Boolean(q))
        .slice(0, 5)
        .map((q) => {
          const otherCodes = (codeIdsByQuotation.get(q.id) ?? [])
            .filter((cid) => cid !== node.code.id)
            .map((cid) => codeById.get(cid)?.name)
            .filter((n): n is string => Boolean(n));
          return {
            quotation: q,
            sourceTitle: sourceById.get(q.sourceId)?.title ?? 'Fuente',
            otherCodes,
          };
        });

      sections.push('', formatCodeSectionMarkdown(node.code, node.level, qMeta));
    }
  }

  if (memos.length > 0) {
    sections.push('', '## 4. Notas analíticas y memos');
    for (const m of memos.slice(0, 8)) {
      let targetLabel = projectName;
      if (m.targetType === 'source') {
        targetLabel = sourceById.get(m.targetId)?.title ?? 'Fuente';
      } else if (m.targetType === 'code') {
        targetLabel = codeById.get(m.targetId)?.name ?? 'Código';
      } else if (m.targetType === 'quotation') {
        targetLabel = 'Sobre cita';
      }
      sections.push('', formatMemoMarkdown(m, targetLabel));
    }
  }

  if (graphEdges.length > 0) {
    sections.push(
      '',
      '## 5. Modelo relacional',
      '',
      formatGraphRelationsMarkdown(graphNodes, graphEdges)
    );
  }

  sections.push(
    '',
    '## Conclusiones',
    '',
    '*Sintetizá aquí las proposiciones emergentes y hallazgos principales del estudio.*'
  );

  return sections.join('\n');
}

export function extractMarkdownHeadings(markdown: string): MarkdownHeading[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const headings: MarkdownHeading[] = [];
  let inCodeFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line.trim())) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    const match = /^(#{1,4})\s+(.+?)\s*$/.exec(line);
    if (match) {
      const level = match[1].length as 1 | 2 | 3 | 4;
      const text = match[2].replace(/#+$/, '').trim();
      if (text) {
        headings.push({
          level,
          text,
          lineIndex: i,
          id: `heading-${i}`,
        });
      }
    }
  }

  return headings;
}

export function tokenizeInlineMarkdown(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern =
    /(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|~~[^~\n]+~~|\*[^*\n]+\*|_[^_\n]+_|\[[^\]\n]+\]\([^)\s]+\))/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    }

    const raw = match[0];
    if (
      (raw.startsWith('**') && raw.endsWith('**')) ||
      (raw.startsWith('__') && raw.endsWith('__'))
    ) {
      tokens.push({ type: 'bold', value: raw.slice(2, -2) });
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ type: 'code', value: raw.slice(1, -1) });
    } else if (raw.startsWith('~~') && raw.endsWith('~~')) {
      tokens.push({ type: 'strike', value: raw.slice(2, -2) });
    } else if (
      (raw.startsWith('*') && raw.endsWith('*')) ||
      (raw.startsWith('_') && raw.endsWith('_'))
    ) {
      tokens.push({ type: 'italic', value: raw.slice(1, -1) });
    } else if (raw.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(raw);
      if (linkMatch && /^https?:\/\//i.test(linkMatch[2])) {
        tokens.push({
          type: 'link',
          label: linkMatch[1],
          href: linkMatch[2],
        });
      } else {
        tokens.push({ type: 'text', value: raw });
      }
    } else {
      tokens.push({ type: 'text', value: raw });
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return tokens;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableRow(trimmed);
  return (
    cells.length > 0 &&
    cells.every((c) => /^:?-{2,}:?$/.test(c))
  );
}

const LIST_LINE_RE = /^([ \t]*)([-*+]|\d+\.)\s+(.*)$/;

function parseListLine(line: string): {
  indent: number;
  type: 'ul' | 'ol';
  text: string;
} | null {
  const match = LIST_LINE_RE.exec(line);
  if (!match) return null;
  const indent = match[1].replace(/\t/g, '  ').length;
  const type: 'ul' | 'ol' = /^\d+\.$/.test(match[2]) ? 'ol' : 'ul';
  return { indent, type, text: match[3].trim() };
}

export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = /^```(\S*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // Standalone image block ![alt](src) or ![alt](src "caption")
    const imgMatch =
      /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)\s*$/.exec(trimmed);
    if (imgMatch) {
      const src = imgMatch[2].trim();
      if (
        src.startsWith('serendipia-img://') ||
        src.startsWith('data:image/') ||
        /^https?:\/\//i.test(src) ||
        src.startsWith('/')
      ) {
        blocks.push({
          type: 'image',
          alt: imgMatch[1].trim(),
          src,
          caption: imgMatch[3]?.trim() || undefined,
        });
        i++;
        continue;
      }
    }

    // Heading
    const headingMatch = /^(#{1,4})\s+(.+?)\s*$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4;
      const text = headingMatch[2].replace(/#+$/, '').trim();
      blocks.push({ type: 'heading', level, text, id: `heading-${i}` });
      i++;
      continue;
    }

    // Table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    // Nested ordered or unordered list (supports 2/4-space or tab indentation and mixed ul/ol)
    const firstListItem = parseListLine(line);
    if (firstListItem) {
      const rootBlock: MarkdownListBlock = {
        type: firstListItem.type,
        items: [{ text: firstListItem.text }],
      };
      const stack: Array<{ indent: number; block: MarkdownListBlock }> = [
        { indent: firstListItem.indent, block: rootBlock },
      ];
      i++;

      while (i < lines.length) {
        const parsed = parseListLine(lines[i]);
        if (!parsed) break;

        while (
          stack.length > 1 &&
          parsed.indent < stack[stack.length - 1].indent
        ) {
          stack.pop();
        }

        const top = stack[stack.length - 1];

        if (parsed.indent > top.indent) {
          const parentItem = top.block.items[top.block.items.length - 1];
          const existingLastChild =
            parentItem.children?.[parentItem.children.length - 1];
          if (existingLastChild && existingLastChild.type === parsed.type) {
            existingLastChild.items.push({ text: parsed.text });
            stack.push({ indent: parsed.indent, block: existingLastChild });
          } else {
            const childBlock: MarkdownListBlock = {
              type: parsed.type,
              items: [{ text: parsed.text }],
            };
            if (!parentItem.children) {
              parentItem.children = [childBlock];
            } else {
              parentItem.children.push(childBlock);
            }
            stack.push({ indent: parsed.indent, block: childBlock });
          }
        } else if (parsed.type === top.block.type) {
          top.block.items.push({ text: parsed.text });
        } else if (stack.length > 1) {
          stack.pop();
          const parentTop = stack[stack.length - 1];
          const parentItem =
            parentTop.block.items[parentTop.block.items.length - 1];
          const siblingBlock: MarkdownListBlock = {
            type: parsed.type,
            items: [{ text: parsed.text }],
          };
          if (!parentItem.children) {
            parentItem.children = [siblingBlock];
          } else {
            parentItem.children.push(siblingBlock);
          }
          stack.push({ indent: parsed.indent, block: siblingBlock });
        } else {
          break;
        }
        i++;
      }

      blocks.push(rootBlock);
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i].trim()) &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim()) &&
      !/^!\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)\s*$/.test(lines[i].trim()) &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !/^>\s?/.test(lines[i].trim()) &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      if (
        lines[i].includes('|') &&
        i + 1 < lines.length &&
        isTableSeparator(lines[i + 1])
      ) {
        break;
      }
      paraLines.push(lines[i].trim());
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
    }
  }

  return blocks;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function inlineTokensToHtml(text: string): string {
  return tokenizeInlineMarkdown(text)
    .map((tok) => {
      if (tok.type === 'bold') return `<strong>${escapeHtml(tok.value)}</strong>`;
      if (tok.type === 'italic') return `<em>${escapeHtml(tok.value)}</em>`;
      if (tok.type === 'code') return `<code>${escapeHtml(tok.value)}</code>`;
      if (tok.type === 'strike') return `<del>${escapeHtml(tok.value)}</del>`;
      if (tok.type === 'link') {
        return `<a href="${escapeHtml(tok.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(tok.label)}</a>`;
      }
      return escapeHtml(tok.value);
    })
    .join('');
}

function listBlockToHtml(block: MarkdownListBlock): string {
  const tag = block.type;
  const inner = block.items
    .map((item) => {
      const childrenHtml = item.children
        ? item.children.map((child) => listBlockToHtml(child)).join('')
        : '';
      return `<li>${inlineTokensToHtml(item.text)}${childrenHtml}</li>`;
    })
    .join('');
  return `<${tag}>${inner}</${tag}>`;
}

export function buildStandaloneHtmlReport(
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
          return `<${tag}>${inlineTokensToHtml(block.text)}</${tag}>`;
        }
        case 'paragraph':
          return `<p>${inlineTokensToHtml(block.text)}</p>`;
        case 'blockquote': {
          const inner = block.lines
            .map((l) => (l.trim() ? `<p>${inlineTokensToHtml(l)}</p>` : ''))
            .join('');
          return `<blockquote>${inner}</blockquote>`;
        }
        case 'ul':
        case 'ol':
          return listBlockToHtml(block);
        case 'code':
          return `<pre><code>${escapeHtml(block.code)}</code></pre>`;
        case 'hr':
          return '<hr />';
        case 'image': {
          const resolved = resolvedImages?.get(block.src);
          const safeSrc =
            resolved?.dataUrl ??
            (block.src.startsWith('serendipia-img://') ? '' : block.src);
          const captionText = block.caption || block.alt;
          if (!safeSrc) {
            return `<figure><div class="img-missing">Imagen no disponible (${escapeHtml(captionText || 'sin descripción')})</div></figure>`;
          }
          const figcap = captionText
            ? `<figcaption>${escapeHtml(captionText)}</figcaption>`
            : '';
          return `<figure><img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(block.alt)}" />${figcap}</figure>`;
        }
        case 'table': {
          const ths = block.headers
            .map((h) => `<th>${inlineTokensToHtml(h)}</th>`)
            .join('');
          const trs = block.rows
            .map(
              (r) =>
                `<tr>${r.map((c) => `<td>${inlineTokensToHtml(c)}</td>`).join('')}</tr>`
            )
            .join('');
          return `<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`;
        }
      }
    })
    .join('\n');

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)} — ${escapeHtml(projectName)}</title>
<style>
  body { font-family: Georgia, "Times New Roman", serif; color: #0f172a; background: #ffffff; margin: 0; padding: 48px 24px; line-height: 1.75; }
  main { max-width: 72ch; margin: 0 auto; }
  .meta { font-family: system-ui, -apple-system, sans-serif; font-size: 12px; color: #64748b; border-bottom: 1px solid #e2e8f0; padding-bottom: 12px; margin-bottom: 28px; }
  h1 { font-size: 2rem; line-height: 1.25; margin: 0 0 16px; font-family: system-ui, -apple-system, sans-serif; }
  h2 { font-size: 1.4rem; line-height: 1.3; margin: 32px 0 12px; font-family: system-ui, -apple-system, sans-serif; border-bottom: 1px solid #f1f5f9; padding-bottom: 6px; }
  h3 { font-size: 1.15rem; margin: 24px 0 8px; font-family: system-ui, -apple-system, sans-serif; }
  h4 { font-size: 1rem; margin: 18px 0 6px; font-family: system-ui, -apple-system, sans-serif; }
  p { margin: 0 0 14px; }
  blockquote { margin: 16px 0; padding: 12px 18px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; font-style: italic; color: #334155; }
  blockquote p:last-child { margin-bottom: 0; }
  figure { margin: 22px 0; text-align: center; }
  figure img { max-width: 100%; height: auto; border-radius: 8px; border: 1px solid #e2e8f0; }
  figcaption { font-family: system-ui, -apple-system, sans-serif; font-size: 12px; color: #64748b; margin-top: 8px; }
  .img-missing { font-family: system-ui, -apple-system, sans-serif; font-size: 12px; color: #64748b; background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 8px; padding: 20px; }
  ul, ol { margin: 0 0 16px; padding-left: 24px; }
  ul ul { list-style-type: circle; }
  ul ul ul { list-style-type: square; }
  ol ol { list-style-type: lower-alpha; }
  ol ol ol { list-style-type: lower-roman; }
  li > ul, li > ol { margin: 6px 0 6px; }
  li { margin-bottom: 6px; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88em; background: #f1f5f9; padding: 2px 5px; border-radius: 4px; }
  pre { background: #0f172a; color: #f8fafc; padding: 14px 16px; border-radius: 8px; overflow-x: auto; font-size: 0.88em; }
  pre code { background: none; padding: 0; }
  table { width: 100%; border-collapse: collapse; margin: 18px 0; font-family: system-ui, -apple-system, sans-serif; font-size: 13px; }
  th, td { border: 1px solid #e2e8f0; padding: 8px 10px; text-align: left; }
  th { background: #f8fafc; font-weight: 600; }
  hr { border: 0; border-top: 1px solid #e2e8f0; margin: 28px 0; }
  a { color: #2563eb; }
  @media print { body { padding: 0; } main { max-width: 100%; } }
</style>
</head>
<body>
  <main>
    <div class="meta">${escapeHtml(projectName)} · ${escapeHtml(title)}</div>
    ${bodyHtml}
  </main>
</body>
</html>`;
}

export function slugifyFilename(name: string): string {
  const cleaned = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'informe';
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType: string
): void {
  const lower = filename.toLowerCase();
  const filters = lower.endsWith('.md')
    ? [{ name: 'Documento Markdown', extensions: ['md'] }]
    : lower.endsWith('.html')
    ? [{ name: 'Documento HTML', extensions: ['html', 'htm'] }]
    : undefined;
  void saveTextFilePlatform({ filename, content, mimeType, filters });
}

function normalizePdfText(input: string): string {
  return input
    .replace(/\r\n/g, '\n')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2014/g, ' - ')
    .replace(/\u2013/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->')
    .replace(/\u21B3/g, '- ')
    .replace(/\u2022/g, '-')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, ' ');
}

function flattenInlineToPlain(text: string): string {
  return normalizePdfText(
    tokenizeInlineMarkdown(text)
      .map((tok) => {
        if (tok.type === 'link') return `${tok.label} (${tok.href})`;
        return tok.value;
      })
      .join('')
  );
}

export function downloadMarkdownAsPdf(
  title: string,
  projectName: string,
  markdown: string,
  filename: string,
  resolvedImages?: Map<string, ResolvedReportImage>
): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 52;
  const marginTop = 54;
  const marginBottom = 52;
  const contentWidth = pageWidth - marginX * 2;
  const maxY = pageHeight - marginBottom;

  let y = marginTop;

  const ensureSpace = (neededPt: number) => {
    if (y + neededPt > maxY) {
      doc.addPage();
      y = marginTop;
    }
  };

  // Document header metadata line
  const headerMeta = normalizePdfText(`${projectName}  ·  ${title}`);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  const metaLines = doc.splitTextToSize(headerMeta, contentWidth) as string[];
  doc.text(metaLines, marginX, y);
  y += metaLines.length * 12 + 4;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.75);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 20;

  const blocks = parseMarkdownBlocks(markdown);

  for (const block of blocks) {
    switch (block.type) {
      case 'heading': {
        const fontSize =
          block.level === 1
            ? 19
            : block.level === 2
            ? 14.5
            : block.level === 3
            ? 12
            : 10.5;
        const lineSpacing = fontSize * 1.15;
        const topGap =
          y <= marginTop + 1
            ? 0
            : block.level === 1
            ? 8
            : block.level === 2
            ? 16
            : 12;
        const hasDivider = block.level === 1 || block.level === 2;
        const dividerOffset = block.level === 1 ? 8 : 6;
        const bottomGap =
          block.level === 1
            ? 26
            : block.level === 2
            ? 22
            : block.level === 3
            ? 20
            : 18;

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(fontSize);
        const text = flattenInlineToPlain(block.text);
        const lines = doc.splitTextToSize(text, contentWidth) as string[];
        const textSpan = Math.max(0, lines.length - 1) * lineSpacing;
        const blockHeight =
          topGap + textSpan + (hasDivider ? dividerOffset : 0) + bottomGap;

        ensureSpace(blockHeight + 16);
        const effectiveTopGap = y <= marginTop + 1 ? 0 : topGap;
        y += effectiveTopGap;
        doc.setTextColor(15, 23, 42);
        doc.text(lines, marginX, y);

        const lastBaselineY = y + textSpan;
        if (hasDivider) {
          const dividerY = lastBaselineY + dividerOffset;
          doc.setDrawColor(226, 232, 240);
          doc.setLineWidth(block.level === 1 ? 0.9 : 0.6);
          doc.line(marginX, dividerY, pageWidth - marginX, dividerY);
          y = dividerY + bottomGap;
        } else {
          y = lastBaselineY + bottomGap;
        }
        break;
      }

      case 'paragraph': {
        doc.setFont('times', 'normal');
        doc.setFontSize(11);
        const lineHeight = 16.5;
        const text = flattenInlineToPlain(block.text);
        const lines = doc.splitTextToSize(text, contentWidth) as string[];

        doc.setTextColor(30, 41, 59);
        for (const line of lines) {
          ensureSpace(lineHeight);
          doc.text(line, marginX, y);
          y += lineHeight;
        }
        y += 6;
        break;
      }

      case 'blockquote': {
        doc.setFont('times', 'italic');
        doc.setFontSize(10.5);
        const lineHeight = 15;
        const padX = 12;
        const padY = 9;
        const innerWidth = contentWidth - padX * 2;

        const wrappedParagraphs = block.lines
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) => doc.splitTextToSize(flattenInlineToPlain(l), innerWidth) as string[]);

        const totalTextLines = wrappedParagraphs.reduce(
          (sum, arr) => sum + arr.length,
          0
        );
        const gapCount = Math.max(0, wrappedParagraphs.length - 1);
        const boxHeight = totalTextLines * lineHeight + gapCount * 5 + padY * 2;

        if (boxHeight <= maxY - marginTop) {
          ensureSpace(boxHeight + 12);
          doc.setFillColor(248, 250, 252);
          doc.setDrawColor(226, 232, 240);
          doc.setLineWidth(0.75);
          doc.roundedRect(marginX, y - 10, contentWidth, boxHeight, 4, 4, 'FD');

          let qY = y - 10 + padY + 10;
          doc.setTextColor(51, 65, 85);
          wrappedParagraphs.forEach((pLines, pIdx) => {
            if (pIdx > 0) qY += 5;
            for (const line of pLines) {
              doc.text(line, marginX + padX, qY);
              qY += lineHeight;
            }
          });
          // Next block starts at y - 10, so +22 leaves a crisp 12pt gap between quote boxes
          y = y - 10 + boxHeight + 22;
        } else {
          // Very long blockquote: stream line by line safely across pages
          doc.setTextColor(51, 65, 85);
          wrappedParagraphs.forEach((pLines, pIdx) => {
            if (pIdx > 0) y += 4;
            for (const line of pLines) {
              ensureSpace(lineHeight);
              doc.text(line, marginX + padX, y);
              y += lineHeight;
            }
          });
          y += 18;
        }
        break;
      }

      case 'ul':
      case 'ol': {
        const renderPdfList = (list: MarkdownListBlock, depth: number) => {
          const indentStep = 18;
          const baseX = marginX + depth * indentStep;
          const markerWidth = 15;
          const itemWidth = Math.max(
            80,
            contentWidth - depth * indentStep - markerWidth
          );
          const bulletChars = ['-', '·', '*'];

          doc.setFont('times', 'normal');
          doc.setFontSize(11);
          const lineHeight = 16;

          list.items.forEach((item, idx) => {
            const marker =
              list.type === 'ul'
                ? bulletChars[depth % bulletChars.length]
                : `${idx + 1}.`;
            const lines = doc.splitTextToSize(
              flattenInlineToPlain(item.text),
              itemWidth
            ) as string[];

            doc.setTextColor(30, 41, 59);
            if (lines.length === 0) {
              ensureSpace(lineHeight);
              doc.text(marker, baseX + 2, y);
              y += lineHeight;
            } else {
              lines.forEach((line, lIdx) => {
                ensureSpace(lineHeight);
                if (lIdx === 0) {
                  doc.text(marker, baseX + 2, y);
                }
                doc.text(line, baseX + markerWidth, y);
                y += lineHeight;
              });
            }
            y += depth === 0 ? 2 : 1.5;

            if (item.children && item.children.length > 0) {
              for (const child of item.children) {
                renderPdfList(child, depth + 1);
              }
            }
          });
        };

        renderPdfList(block, 0);
        y += 6;
        break;
      }

      case 'code': {
        doc.setFont('courier', 'normal');
        doc.setFontSize(9);
        const lineHeight = 13;
        const padX = 10;
        const padY = 8;
        const codeLines = normalizePdfText(block.code).split('\n');
        const wrapped: string[] = [];
        for (const cl of codeLines) {
          const parts = doc.splitTextToSize(cl || ' ', contentWidth - padX * 2) as string[];
          wrapped.push(...parts);
        }

        const boxHeight = wrapped.length * lineHeight + padY * 2;
        if (boxHeight <= maxY - marginTop) {
          ensureSpace(boxHeight + 8);
          doc.setFillColor(241, 245, 249);
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.6);
          doc.roundedRect(marginX, y - 9, contentWidth, boxHeight, 4, 4, 'FD');

          let cY = y - 9 + padY + 9;
          doc.setTextColor(15, 23, 42);
          for (const line of wrapped) {
            doc.text(line, marginX + padX, cY);
            cY += lineHeight;
          }
          y = y - 9 + boxHeight + 10;
        } else {
          doc.setTextColor(15, 23, 42);
          for (const line of wrapped) {
            ensureSpace(lineHeight);
            doc.text(line, marginX + padX, y);
            y += lineHeight;
          }
          y += 8;
        }
        break;
      }

      case 'hr': {
        ensureSpace(18);
        y += 4;
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.75);
        doc.line(marginX, y, pageWidth - marginX, y);
        y += 14;
        break;
      }

      case 'image': {
        const resolved = resolvedImages?.get(block.src);
        const captionText = normalizePdfText(block.caption || block.alt || '');
        if (resolved && resolved.width > 0 && resolved.height > 0) {
          const maxImgH = Math.min(340, maxY - marginTop - 40);
          const scale = Math.min(
            contentWidth / resolved.width,
            maxImgH / resolved.height,
            1.5
          );
          const drawW = resolved.width * scale;
          const drawH = resolved.height * scale;
          const captionLines = captionText
            ? (doc.splitTextToSize(captionText, contentWidth) as string[])
            : [];
          const captionHeight = captionLines.length > 0 ? captionLines.length * 12 + 8 : 0;

          ensureSpace(drawH + captionHeight + 14);
          const drawX = marginX + (contentWidth - drawW) / 2;
          doc.addImage(
            resolved.dataUrl,
            resolved.format,
            drawX,
            y - 6,
            drawW,
            drawH
          );
          y += drawH + 8;

          if (captionLines.length > 0) {
            doc.setFont('helvetica', 'italic');
            doc.setFontSize(9);
            doc.setTextColor(100, 116, 139);
            captionLines.forEach((line) => {
              const lw = doc.getTextWidth(line);
              doc.text(line, marginX + (contentWidth - lw) / 2, y);
              y += 12;
            });
          }
          y += 8;
        } else {
          const fallbackLabel = `[Imagen: ${captionText || 'sin descripción'}]`;
          doc.setFont('helvetica', 'italic');
          doc.setFontSize(9.5);
          doc.setTextColor(100, 116, 139);
          ensureSpace(22);
          doc.text(fallbackLabel, marginX, y);
          y += 18;
        }
        break;
      }

      case 'table': {
        const colCount = Math.max(1, block.headers.length);
        const colWidths =
          colCount === 4
            ? [
                contentWidth * 0.27,
                contentWidth * 0.1,
                contentWidth * 0.1,
                contentWidth * 0.53,
              ]
            : Array.from({ length: colCount }, () => contentWidth / colCount);

        const cellPadX = 6;
        const cellPadY = 5;
        const rowLineHeight = 12;

        const measureAndPrepareRow = (cells: string[], isHeader: boolean) => {
          doc.setFont('helvetica', isHeader ? 'bold' : 'normal');
          doc.setFontSize(8.5);
          const wrappedCells = colWidths.map((w, cIdx) =>
            doc.splitTextToSize(
              flattenInlineToPlain(cells[cIdx] ?? ''),
              Math.max(20, w - cellPadX * 2)
            ) as string[]
          );
          const maxLines = Math.max(
            1,
            ...wrappedCells.map((lines) => lines.length)
          );
          const height = maxLines * rowLineHeight + cellPadY * 2;
          return { wrappedCells, height };
        };

        const drawRow = (
          cells: string[],
          isHeader: boolean,
          topY: number,
          prepared: { wrappedCells: string[][]; height: number }
        ) => {
          doc.setFont('helvetica', isHeader ? 'bold' : 'normal');
          doc.setFontSize(8.5);
          let curX = marginX;
          for (let c = 0; c < colCount; c++) {
            const w = colWidths[c];
            doc.setDrawColor(226, 232, 240);
            doc.setLineWidth(0.5);
            if (isHeader) {
              doc.setFillColor(241, 245, 249);
              doc.rect(curX, topY, w, prepared.height, 'FD');
            } else {
              doc.rect(curX, topY, w, prepared.height, 'S');
            }
            doc.setTextColor(isHeader ? 15 : 51, isHeader ? 23 : 65, isHeader ? 42 : 85);
            const lines = prepared.wrappedCells[c];
            lines.forEach((line, lIdx) => {
              doc.text(
                line,
                curX + cellPadX,
                topY + cellPadY + 8.5 + lIdx * rowLineHeight
              );
            });
            curX += w;
          }
          return topY + prepared.height;
        };

        const headerPrep = measureAndPrepareRow(block.headers, true);
        ensureSpace(headerPrep.height + 24);
        let tableY = y - 8;
        tableY = drawRow(block.headers, true, tableY, headerPrep);

        for (const row of block.rows) {
          const rowPrep = measureAndPrepareRow(row, false);
          if (tableY + rowPrep.height > maxY) {
            doc.addPage();
            tableY = marginTop;
            tableY = drawRow(block.headers, true, tableY, headerPrep);
          }
          tableY = drawRow(row, false, tableY, rowPrep);
        }

        y = tableY + 14;
        break;
      }
    }
  }

  // Page numbers footer on every page
  const totalPages = doc.getNumberOfPages();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(148, 163, 184);
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    const footerLabel = `Página ${p} de ${totalPages}`;
    const textW = doc.getTextWidth(footerLabel);
    doc.text(footerLabel, pageWidth - marginX - textW, pageHeight - 26);
  }

  if (isElectronApp()) {
    const bytes = new Uint8Array(doc.output('arraybuffer'));
    void saveBinaryFilePlatform({
      filename,
      bytes,
      mimeType: 'application/pdf',
      filters: [{ name: 'Documento PDF', extensions: ['pdf'] }],
    });
    return;
  }

  doc.save(filename);
}

