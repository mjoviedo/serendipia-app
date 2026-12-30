import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import {
  parseMarkdownBlocks,
  tokenizeInlineMarkdown,
  type MarkdownListBlock,
} from '../utils/markdownReport';

export interface SelectedLinkInfo {
  text: string;
  href: string;
  isEditingExisting: boolean;
}

export interface RichMarkdownPreviewEditorHandle {
  focus: () => void;
  focusDocument: (position: 'start' | 'after-title' | 'end') => void;
  applyHeading: (level: 1 | 2 | 3 | 4) => void;
  applyInlineFormat: (format: 'bold' | 'italic' | 'strike' | 'code') => void;
  toggleBlockquote: () => void;
  toggleList: (type: 'ul' | 'ol') => void;
  adjustIndent: (direction: 'indent' | 'outdent') => void;
  insertHorizontalRule: () => void;
  getSelectedLinkInfo: () => SelectedLinkInfo;
  insertOrUpdateLink: (href: string, label: string) => void;
  removeActiveLink: () => void;
  insertMarkdownSnippet: (snippet: string) => void;
  scrollToHeading: (headingId: string) => boolean;
}

interface RichMarkdownPreviewEditorProps {
  markdown: string;
  onChangeMarkdown: (nextMarkdown: string) => void;
  onBlur?: () => void;
  imageUrlBySourceId: Record<string, string>;
  placeholder?: string;
  className?: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHref(raw: string): string {
  const trimmed = raw.trim();
  if (/^(https?:|mailto:|#|\/)/i.test(trimmed)) return trimmed;
  return '#';
}

function sanitizeImgSrc(raw: string): string {
  const trimmed = raw.trim();
  if (/^(https?:|blob:|data:image\/|serendipia-img:\/\/)/i.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function inlineMarkdownToHtml(text: string): string {
  return tokenizeInlineMarkdown(text)
    .map((tok) => {
      switch (tok.type) {
        case 'bold':
          return `<strong>${escapeHtml(tok.value)}</strong>`;
        case 'italic':
          return `<em>${escapeHtml(tok.value)}</em>`;
        case 'strike':
          return `<del>${escapeHtml(tok.value)}</del>`;
        case 'code':
          return `<code>${escapeHtml(tok.value)}</code>`;
        case 'link': {
          const href = sanitizeHref(tok.href);
          return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(tok.label)}</a>`;
        }
        default:
          return escapeHtml(tok.value);
      }
    })
    .join('');
}

function listBlockToHtml(block: MarkdownListBlock): string {
  const tag = block.type;
  const items = block.items
    .map((item) => {
      const children = item.children
        ? item.children.map((child) => listBlockToHtml(child)).join('')
        : '';
      return `<li>${inlineMarkdownToHtml(item.text)}${children}</li>`;
    })
    .join('');
  return `<${tag}>${items}</${tag}>`;
}

function markdownToEditableHtml(
  markdown: string,
  imageUrlBySourceId: Record<string, string>
): string {
  if (!markdown.trim()) return '';
  const blocks = parseMarkdownBlocks(markdown);
  return blocks
    .map((block) => {
      switch (block.type) {
        case 'heading': {
          const tag = `h${block.level}`;
          return `<${tag} id="preview-${escapeHtml(block.id)}">${inlineMarkdownToHtml(block.text)}</${tag}>`;
        }
        case 'paragraph':
          return `<p>${inlineMarkdownToHtml(block.text)}</p>`;
        case 'blockquote': {
          const inner = block.lines
            .map((line) => (line.trim() ? `<p>${inlineMarkdownToHtml(line)}</p>` : ''))
            .join('');
          return `<blockquote>${inner || '<p><br></p>'}</blockquote>`;
        }
        case 'ul':
        case 'ol':
          return listBlockToHtml(block);
        case 'code':
          return `<pre data-lang="${escapeHtml(block.lang || '')}"><code>${escapeHtml(block.code)}</code></pre>`;
        case 'hr':
          return '<hr />';
        case 'image': {
          const rawSrc = block.src.trim();
          const isLocal = rawSrc.startsWith('serendipia-img://');
          const resolvedSrc = isLocal
            ? imageUrlBySourceId[rawSrc.slice('serendipia-img://'.length).trim()] || ''
            : sanitizeImgSrc(rawSrc);
          const captionText = block.caption || block.alt || '';
          if (!resolvedSrc) {
            return `<figure contenteditable="false" data-serendipia-src="${escapeHtml(rawSrc)}" data-serendipia-alt="${escapeHtml(block.alt)}" data-serendipia-caption="${escapeHtml(block.caption || '')}" class="serendipia-missing-img"><div class="missing-label">Imagen no disponible en este dispositivo</div>${captionText ? `<figcaption>${escapeHtml(captionText)}</figcaption>` : ''}</figure>`;
          }
          return `<figure contenteditable="false" data-serendipia-src="${escapeHtml(rawSrc)}" data-serendipia-alt="${escapeHtml(block.alt)}" data-serendipia-caption="${escapeHtml(block.caption || '')}"><img src="${escapeHtml(resolvedSrc)}" alt="${escapeHtml(block.alt || 'Imagen del informe')}" referrerpolicy="no-referrer" />${captionText ? `<figcaption>${escapeHtml(captionText)}</figcaption>` : ''}</figure>`;
        }
        case 'table': {
          const ths = block.headers
            .map((h) => `<th>${inlineMarkdownToHtml(h)}</th>`)
            .join('');
          const trs = block.rows
            .map(
              (row) =>
                `<tr>${block.headers
                  .map((_, cIdx) => `<td>${inlineMarkdownToHtml(row[cIdx] ?? '')}</td>`)
                  .join('')}</tr>`
            )
            .join('');
          return `<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`;
        }
      }
    })
    .join('\n');
}

// ============================================================================
// Lossless DOM -> Markdown serializer
// ============================================================================

function escapeTableCell(text: string): string {
  return text.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

function serializeInlineNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? '').replace(/\u00A0/g, ' ');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === 'br') return ' ';
  if (tag === 'img') {
    const src =
      el.getAttribute('data-serendipia-src') ||
      el.getAttribute('src') ||
      '';
    const alt = el.getAttribute('alt') || '';
    if (!src || src.startsWith('blob:')) return '';
    return `![${alt}](${src})`;
  }

  const inner = Array.from(el.childNodes).map(serializeInlineNode).join('');

  if (tag === 'strong' || tag === 'b') {
    if (!inner.trim()) return inner;
    const lead = inner.match(/^\s*/)?.[0] ?? '';
    const trail = inner.match(/\s*$/)?.[0] ?? '';
    return `${lead}**${inner.trim()}**${trail}`;
  }
  if (tag === 'em' || tag === 'i') {
    if (!inner.trim()) return inner;
    const lead = inner.match(/^\s*/)?.[0] ?? '';
    const trail = inner.match(/\s*$/)?.[0] ?? '';
    return `${lead}*${inner.trim()}*${trail}`;
  }
  if (tag === 'del' || tag === 's' || tag === 'strike') {
    if (!inner.trim()) return inner;
    const lead = inner.match(/^\s*/)?.[0] ?? '';
    const trail = inner.match(/\s*$/)?.[0] ?? '';
    return `${lead}~~${inner.trim()}~~${trail}`;
  }
  if (tag === 'code') {
    return `\`${inner.replace(/`/g, '')}\``;
  }
  if (tag === 'a') {
    const href = el.getAttribute('href') || '';
    const label = inner.trim() || href;
    if (!href || href === '#') return label;
    return `[${label}](${href})`;
  }
  return inner;
}

function serializeList(listEl: HTMLElement, depth = 0): string {
  const isOrdered = listEl.tagName.toLowerCase() === 'ol';
  const indent = '  '.repeat(depth);
  const lines: string[] = [];
  let index = 1;

  for (const child of Array.from(listEl.children)) {
    if (child.tagName.toLowerCase() !== 'li') continue;
    const li = child as HTMLElement;
    const textParts: string[] = [];
    const nestedLists: HTMLElement[] = [];

    for (const node of Array.from(li.childNodes)) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const childTag = (node as HTMLElement).tagName.toLowerCase();
        if (childTag === 'ul' || childTag === 'ol') {
          nestedLists.push(node as HTMLElement);
          continue;
        }
        if (childTag === 'p' || childTag === 'div') {
          textParts.push(
            Array.from(node.childNodes).map(serializeInlineNode).join('').trim()
          );
          continue;
        }
      }
      textParts.push(serializeInlineNode(node));
    }

    const marker = isOrdered ? `${index}. ` : '- ';
    index += 1;
    const itemText = textParts.join('').replace(/\s+/g, ' ').trim();
    lines.push(`${indent}${marker}${itemText}`);

    for (const nested of nestedLists) {
      const nestedMd = serializeList(nested, depth + 1);
      if (nestedMd) lines.push(nestedMd);
    }
  }

  return lines.join('\n');
}

function serializeTable(tableEl: HTMLElement): string {
  const headerRows = Array.from(tableEl.querySelectorAll('thead tr'));
  const bodyRows = Array.from(tableEl.querySelectorAll('tbody tr'));
  let headers: string[] = [];
  let rows: string[][] = [];

  if (headerRows.length > 0) {
    headers = Array.from(headerRows[0].querySelectorAll('th, td')).map((cell) =>
      escapeTableCell(Array.from(cell.childNodes).map(serializeInlineNode).join(''))
    );
    rows = bodyRows.map((tr) =>
      Array.from(tr.querySelectorAll('td, th')).map((cell) =>
        escapeTableCell(Array.from(cell.childNodes).map(serializeInlineNode).join(''))
      )
    );
  } else {
    const allRows = Array.from(tableEl.querySelectorAll('tr'));
    if (allRows.length === 0) return '';
    headers = Array.from(allRows[0].querySelectorAll('th, td')).map((cell) =>
      escapeTableCell(Array.from(cell.childNodes).map(serializeInlineNode).join(''))
    );
    rows = allRows.slice(1).map((tr) =>
      Array.from(tr.querySelectorAll('td, th')).map((cell) =>
        escapeTableCell(Array.from(cell.childNodes).map(serializeInlineNode).join(''))
      )
    );
  }

  if (headers.length === 0) return '';
  const colCount = headers.length;
  const headerLine = `| ${headers.join(' | ')} |`;
  const sepLine = `| ${headers.map(() => ':---').join(' | ')} |`;
  const bodyLines = rows.map((row) => {
    const padded = Array.from({ length: colCount }, (_, idx) => row[idx] ?? '');
    return `| ${padded.join(' | ')} |`;
  });
  return [headerLine, sepLine, ...bodyLines].join('\n');
}

function serializeBlockNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? '').replace(/\u00A0/g, ' ').trim();
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') {
    const level = Math.min(4, parseInt(tag[1], 10));
    const text = Array.from(el.childNodes).map(serializeInlineNode).join('').trim();
    if (!text) return '';
    return `${'#'.repeat(level)} ${text}`;
  }

  if (tag === 'hr') return '---';

  if (tag === 'figure') {
    const src =
      el.getAttribute('data-serendipia-src') ||
      el.querySelector('img')?.getAttribute('src') ||
      '';
    if (!src) return '';
    const alt =
      el.getAttribute('data-serendipia-alt') ||
      el.querySelector('img')?.getAttribute('alt') ||
      '';
    const caption =
      el.getAttribute('data-serendipia-caption') ||
      el.querySelector('figcaption')?.textContent?.trim() ||
      '';
    if (caption && caption !== alt) {
      return `![${alt}](${src} "${caption.replace(/"/g, "'")}")`;
    }
    return `![${alt || caption}](${src})`;
  }

  if (tag === 'img') {
    const src = el.getAttribute('data-serendipia-src') || el.getAttribute('src') || '';
    const alt = el.getAttribute('alt') || '';
    if (!src || src.startsWith('blob:')) return '';
    return `![${alt}](${src})`;
  }

  if (tag === 'blockquote') {
    const lines: string[] = [];
    const childBlocks = Array.from(el.childNodes);
    let hasBlockChildren = false;
    for (const child of childBlocks) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const cTag = (child as HTMLElement).tagName.toLowerCase();
        if (cTag === 'p' || cTag === 'div' || cTag === 'blockquote') {
          hasBlockChildren = true;
          const text = Array.from(child.childNodes).map(serializeInlineNode).join('').trim();
          if (text) lines.push(text);
        }
      }
    }
    if (!hasBlockChildren) {
      const text = Array.from(el.childNodes).map(serializeInlineNode).join('').trim();
      if (text) lines.push(...text.split('\n'));
    }
    if (lines.length === 0) return '';
    return lines.map((l) => `> ${l}`).join('\n');
  }

  if (tag === 'ul' || tag === 'ol') {
    return serializeList(el, 0);
  }

  if (tag === 'pre') {
    const lang = el.getAttribute('data-lang') || '';
    const code = (el.textContent ?? '').replace(/\n$/, '');
    return `\`\`\`${lang}\n${code}\n\`\`\``;
  }

  if (tag === 'table') {
    return serializeTable(el);
  }

  if (tag === 'p' || tag === 'div') {
    // Handle nested block elements browser may wrap in div
    const directBlocks = Array.from(el.children).some((c) => {
      const ct = c.tagName.toLowerCase();
      return ['p', 'div', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'blockquote', 'table', 'pre', 'hr', 'figure'].includes(ct);
    });
    if (directBlocks) {
      return Array.from(el.childNodes)
        .map(serializeBlockNode)
        .filter((s) => s.trim().length > 0)
        .join('\n\n');
    }
    const text = Array.from(el.childNodes).map(serializeInlineNode).join('').trim();
    return text;
  }

  return Array.from(el.childNodes).map(serializeInlineNode).join('').trim();
}

function serializeEditorToMarkdown(root: HTMLElement): string {
  const blocks: string[] = [];
  for (const child of Array.from(root.childNodes)) {
    const serialized = serializeBlockNode(child);
    if (serialized.trim().length > 0) {
      blocks.push(serialized.trim());
    }
  }
  return blocks.join('\n\n');
}

export const RichMarkdownPreviewEditor = forwardRef<
  RichMarkdownPreviewEditorHandle,
  RichMarkdownPreviewEditorProps
>(function RichMarkdownPreviewEditor(
  {
    markdown,
    onChangeMarkdown,
    onBlur,
    imageUrlBySourceId,
    placeholder = 'Comenzá a redactar directamente aquí o insertá evidencia desde el panel derecho...',
    className = '',
  },
  ref
) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const lastEmittedMarkdownRef = useRef<string | null>(null);
  const isComposingRef = useRef(false);

  const captureSelection = useCallback(() => {
    const root = editorRef.current;
    const sel = window.getSelection();
    if (!root || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (root.contains(range.commonAncestorContainer)) {
      savedRangeRef.current = range.cloneRange();
    }
  }, []);

  const restoreSelection = useCallback(() => {
    const root = editorRef.current;
    if (!root) return false;
    root.focus();
    const sel = window.getSelection();
    if (!sel) return false;
    if (savedRangeRef.current && root.contains(savedRangeRef.current.commonAncestorContainer)) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
      return true;
    }
    const range = document.createRange();
    range.selectNodeContents(root);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
    savedRangeRef.current = range.cloneRange();
    return true;
  }, []);

  const emitMarkdown = useCallback(() => {
    const root = editorRef.current;
    if (!root) return;
    const nextMd = serializeEditorToMarkdown(root);
    lastEmittedMarkdownRef.current = nextMd;
    onChangeMarkdown(nextMd);
  }, [onChangeMarkdown]);

  // Sync incoming external markdown changes without resetting caret when user is typing
  useEffect(() => {
    const root = editorRef.current;
    if (!root) return;
    if (lastEmittedMarkdownRef.current === markdown) {
      return;
    }
    lastEmittedMarkdownRef.current = markdown;
    savedRangeRef.current = null;
    root.innerHTML = markdownToEditableHtml(markdown, imageUrlBySourceId);
  }, [markdown, imageUrlBySourceId]);

  // Patch resolved serendipia-img:// URLs in-place so caret never jumps
  useEffect(() => {
    const root = editorRef.current;
    if (!root) return;
    const figures = root.querySelectorAll<HTMLElement>('figure[data-serendipia-src]');
    figures.forEach((fig) => {
      const rawSrc = fig.getAttribute('data-serendipia-src') || '';
      if (!rawSrc.startsWith('serendipia-img://')) return;
      const sourceId = rawSrc.slice('serendipia-img://'.length).trim();
      const resolvedUrl = imageUrlBySourceId[sourceId];
      if (!resolvedUrl) return;
      const existingImg = fig.querySelector('img');
      if (existingImg) {
        if (existingImg.getAttribute('src') !== resolvedUrl) {
          existingImg.setAttribute('src', resolvedUrl);
        }
      } else {
        const alt = fig.getAttribute('data-serendipia-alt') || 'Imagen del informe';
        const caption = fig.getAttribute('data-serendipia-caption') || '';
        fig.classList.remove('serendipia-missing-img');
        fig.innerHTML = `<img src="${escapeHtml(resolvedUrl)}" alt="${escapeHtml(alt)}" referrerpolicy="no-referrer" />${caption || alt ? `<figcaption>${escapeHtml(caption || alt)}</figcaption>` : ''}`;
      }
    });
  }, [imageUrlBySourceId]);

  const findAnchorAncestor = useCallback((node: Node | null): HTMLAnchorElement | null => {
    const root = editorRef.current;
    let curr: Node | null = node;
    while (curr && curr !== root) {
      if (
        curr.nodeType === Node.ELEMENT_NODE &&
        (curr as HTMLElement).tagName.toLowerCase() === 'a'
      ) {
        return curr as HTMLAnchorElement;
      }
      curr = curr.parentNode;
    }
    return null;
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        restoreSelection();
      },
      focusDocument: (position) => {
        const root = editorRef.current;
        if (!root) return;
        root.focus();
        const sel = window.getSelection();
        if (!sel) return;
        const range = document.createRange();

        if (position === 'start') {
          const firstBlock = root.firstElementChild;
          if (firstBlock) {
            range.setStart(firstBlock, 0);
          } else {
            range.setStart(root, 0);
          }
          range.collapse(true);
        } else if (position === 'after-title') {
          const firstEl = root.firstElementChild;
          if (firstEl && /^h[1-4]$/i.test(firstEl.tagName)) {
            let nextEl = firstEl.nextElementSibling;
            if (!nextEl) {
              const p = document.createElement('p');
              p.appendChild(document.createElement('br'));
              root.appendChild(p);
              nextEl = p;
            }
            range.setStart(nextEl, 0);
            range.collapse(true);
          } else {
            range.selectNodeContents(root);
            range.collapse(false);
          }
        } else {
          range.selectNodeContents(root);
          range.collapse(false);
        }

        sel.removeAllRanges();
        sel.addRange(range);
        savedRangeRef.current = range.cloneRange();
      },
      applyHeading: (level) => {
        restoreSelection();
        document.execCommand('formatBlock', false, `h${level}`);
        captureSelection();
        emitMarkdown();
      },
      applyInlineFormat: (format) => {
        restoreSelection();
        if (format === 'bold') {
          document.execCommand('bold', false);
        } else if (format === 'italic') {
          document.execCommand('italic', false);
        } else if (format === 'strike') {
          document.execCommand('strikeThrough', false);
        } else if (format === 'code') {
          const sel = window.getSelection();
          if (sel && sel.rangeCount > 0) {
            const text = sel.toString() || 'código';
            document.execCommand('insertHTML', false, `<code>${escapeHtml(text)}</code>`);
          }
        }
        captureSelection();
        emitMarkdown();
      },
      toggleBlockquote: () => {
        restoreSelection();
        const sel = window.getSelection();
        let inQuote = false;
        if (sel && sel.rangeCount > 0) {
          let node: Node | null = sel.anchorNode;
          while (node && node !== editorRef.current) {
            if (node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).tagName.toLowerCase() === 'blockquote') {
              inQuote = true;
              break;
            }
            node = node.parentNode;
          }
        }
        document.execCommand('formatBlock', false, inQuote ? 'p' : 'blockquote');
        captureSelection();
        emitMarkdown();
      },
      toggleList: (type) => {
        restoreSelection();
        document.execCommand(
          type === 'ul' ? 'insertUnorderedList' : 'insertOrderedList',
          false
        );
        captureSelection();
        emitMarkdown();
      },
      adjustIndent: (direction) => {
        restoreSelection();
        document.execCommand(direction === 'indent' ? 'indent' : 'outdent', false);
        captureSelection();
        emitMarkdown();
      },
      insertHorizontalRule: () => {
        restoreSelection();
        document.execCommand('insertHorizontalRule', false);
        captureSelection();
        emitMarkdown();
      },
      getSelectedLinkInfo: () => {
        captureSelection();
        const root = editorRef.current;
        const activeRange =
          savedRangeRef.current &&
          root &&
          root.contains(savedRangeRef.current.commonAncestorContainer)
            ? savedRangeRef.current
            : null;
        if (!activeRange) {
          return { text: '', href: '', isEditingExisting: false };
        }
        const existingAnchor =
          findAnchorAncestor(activeRange.startContainer) ||
          findAnchorAncestor(activeRange.endContainer);
        if (existingAnchor) {
          const href = existingAnchor.getAttribute('href') || '';
          return {
            text: existingAnchor.textContent ?? '',
            href: href === '#' ? '' : href,
            isEditingExisting: true,
          };
        }
        return {
          text: activeRange.toString(),
          href: '',
          isEditingExisting: false,
        };
      },
      insertOrUpdateLink: (href, label) => {
        const root = editorRef.current;
        if (!root) return;
        const safeHref = sanitizeHref(href);
        if (safeHref === '#' && !href.trim().startsWith('#')) return;
        const finalLabel = label.trim() || href.trim();

        restoreSelection();
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;

        const range = sel.getRangeAt(0);
        const existingAnchor =
          findAnchorAncestor(range.startContainer) ||
          findAnchorAncestor(range.endContainer);

        let anchor: HTMLAnchorElement;
        if (existingAnchor) {
          existingAnchor.setAttribute('href', safeHref);
          existingAnchor.setAttribute('target', '_blank');
          existingAnchor.setAttribute('rel', 'noopener noreferrer');
          existingAnchor.textContent = finalLabel;
          anchor = existingAnchor;
        } else {
          anchor = document.createElement('a');
          anchor.setAttribute('href', safeHref);
          anchor.setAttribute('target', '_blank');
          anchor.setAttribute('rel', 'noopener noreferrer');
          anchor.textContent = finalLabel;
          range.deleteContents();
          range.insertNode(anchor);
        }

        const afterRange = document.createRange();
        afterRange.setStartAfter(anchor);
        afterRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(afterRange);
        savedRangeRef.current = afterRange.cloneRange();

        emitMarkdown();
      },
      removeActiveLink: () => {
        const root = editorRef.current;
        if (!root) return;
        restoreSelection();
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;
        const range = sel.getRangeAt(0);
        const existingAnchor =
          findAnchorAncestor(range.startContainer) ||
          findAnchorAncestor(range.endContainer);
        if (!existingAnchor || !existingAnchor.parentNode) return;

        const textNode = document.createTextNode(existingAnchor.textContent ?? '');
        existingAnchor.parentNode.replaceChild(textNode, existingAnchor);

        const afterRange = document.createRange();
        afterRange.setStartAfter(textNode);
        afterRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(afterRange);
        savedRangeRef.current = afterRange.cloneRange();

        emitMarkdown();
      },
      insertMarkdownSnippet: (snippet) => {
        const root = editorRef.current;
        if (!root) return;
        const snippetHtml = markdownToEditableHtml(snippet, imageUrlBySourceId);
        if (!snippetHtml) return;

        restoreSelection();
        const sel = window.getSelection();
        const template = document.createElement('template');
        template.innerHTML = snippetHtml;
        const fragment = template.content;
        const lastInserted = fragment.lastChild;

        if (sel && sel.rangeCount > 0 && root.contains(sel.getRangeAt(0).commonAncestorContainer)) {
          const range = sel.getRangeAt(0);
          // Find the top-level child of root containing the cursor to insert cleanly at block level
          let topBlock: Node | null = range.endContainer;
          while (topBlock && topBlock.parentNode !== root) {
            topBlock = topBlock.parentNode;
          }

          if (topBlock && topBlock.parentNode === root) {
            const isEmptyBlock =
              topBlock.nodeType === Node.ELEMENT_NODE &&
              !(topBlock.textContent ?? '').trim() &&
              !(topBlock as HTMLElement).querySelector('img, figure, table, hr');
            if (isEmptyBlock) {
              root.insertBefore(fragment, topBlock);
              root.removeChild(topBlock);
            } else {
              root.insertBefore(fragment, topBlock.nextSibling);
            }
          } else {
            root.appendChild(fragment);
          }
        } else {
          root.appendChild(fragment);
        }

        // Move caret after inserted block
        if (lastInserted && sel) {
          const afterRange = document.createRange();
          afterRange.setStartAfter(lastInserted);
          afterRange.collapse(true);
          sel.removeAllRanges();
          sel.addRange(afterRange);
          savedRangeRef.current = afterRange.cloneRange();
        }

        emitMarkdown();
      },
      scrollToHeading: (headingId) => {
        const root = editorRef.current;
        if (!root) return false;
        const target = root.querySelector<HTMLElement>(`#preview-${CSS.escape(headingId)}`);
        if (target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return true;
        }
        return false;
      },
    }),
    [
      captureSelection,
      emitMarkdown,
      findAnchorAncestor,
      imageUrlBySourceId,
      restoreSelection,
    ]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      document.execCommand('bold', false);
      captureSelection();
      emitMarkdown();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      document.execCommand('italic', false);
      captureSelection();
      emitMarkdown();
      return;
    }
    if (e.key === 'Tab') {
      const sel = window.getSelection();
      let inList = false;
      if (sel && sel.rangeCount > 0) {
        let node: Node | null = sel.anchorNode;
        while (node && node !== editorRef.current) {
          if (node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).tagName.toLowerCase() === 'li') {
            inList = true;
            break;
          }
          node = node.parentNode;
        }
      }
      if (inList) {
        e.preventDefault();
        document.execCommand(e.shiftKey ? 'outdent' : 'indent', false);
        captureSelection();
        emitMarkdown();
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    document.execCommand('insertText', false, text);
    captureSelection();
    emitMarkdown();
  };

  const isTrulyEmpty = !markdown.trim();

  return (
    <div
      ref={editorRef}
      contentEditable
      suppressContentEditableWarning
      spellCheck
      role="textbox"
      aria-multiline="true"
      aria-label="Editor de informe en vista previa"
      data-placeholder={placeholder}
      data-empty={isTrulyEmpty ? 'true' : 'false'}
      onInput={() => {
        if (isComposingRef.current) return;
        captureSelection();
        emitMarkdown();
      }}
      onCompositionStart={() => {
        isComposingRef.current = true;
      }}
      onCompositionEnd={() => {
        isComposingRef.current = false;
        captureSelection();
        emitMarkdown();
      }}
      onKeyDown={handleKeyDown}
      onKeyUp={captureSelection}
      onMouseUp={captureSelection}
      onBlur={() => {
        captureSelection();
        emitMarkdown();
        onBlur?.();
      }}
      onPaste={handlePaste}
      className={`min-h-[360px] focus:outline-none relative data-[empty=true]:before:content-[attr(data-placeholder)] data-[empty=true]:before:text-slate-400 dark:data-[empty=true]:before:text-slate-500 data-[empty=true]:before:italic data-[empty=true]:before:font-serif data-[empty=true]:before:text-sm data-[empty=true]:before:pointer-events-none data-[empty=true]:before:block [&_h1]:font-sans [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:tracking-tight [&_h1]:text-slate-900 dark:[&_h1]:text-slate-100 [&_h1]:mt-2 [&_h1]:mb-4 [&_h1]:pb-2 [&_h1]:border-b [&_h1]:border-slate-200 dark:[&_h1]:border-slate-800 [&_h1]:scroll-mt-4 [&_h2]:font-sans [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-slate-900 dark:[&_h2]:text-slate-100 [&_h2]:mt-7 [&_h2]:mb-3 [&_h2]:pb-1.5 [&_h2]:border-b [&_h2]:border-slate-100 dark:[&_h2]:border-slate-800/80 [&_h2]:scroll-mt-4 [&_h3]:font-sans [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-slate-900 dark:[&_h3]:text-slate-100 [&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:scroll-mt-4 [&_h4]:font-sans [&_h4]:text-sm [&_h4]:font-semibold [&_h4]:uppercase [&_h4]:tracking-wide [&_h4]:text-slate-600 dark:[&_h4]:text-slate-300 [&_h4]:mt-4 [&_h4]:mb-2 [&_h4]:scroll-mt-4 [&_p]:font-serif [&_p]:text-[15.5px] [&_p]:leading-[1.8] [&_p]:text-slate-800 dark:[&_p]:text-slate-200 [&_p]:mb-4 [&_blockquote]:my-4 [&_blockquote]:px-4 [&_blockquote]:py-3 [&_blockquote]:rounded-lg [&_blockquote]:bg-slate-50 dark:[&_blockquote]:bg-slate-900/70 [&_blockquote]:border [&_blockquote]:border-slate-200 dark:[&_blockquote]:border-slate-800 [&_blockquote]:font-serif [&_blockquote]:text-[15px] [&_blockquote]:leading-relaxed [&_blockquote]:text-slate-700 dark:[&_blockquote]:text-slate-300 [&_blockquote_p:last-child]:mb-0 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:my-3 [&_ul]:space-y-1.5 [&_ul]:font-serif [&_ul]:text-[15px] [&_ul]:leading-relaxed [&_ul]:text-slate-800 dark:[&_ul]:text-slate-200 [&_ul_ul]:list-[circle] [&_ul_ul]:mt-1.5 [&_ul_ul]:mb-1 [&_ul_ul_ul]:list-[square] [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:my-3 [&_ol]:space-y-1.5 [&_ol]:font-serif [&_ol]:text-[15px] [&_ol]:leading-relaxed [&_ol]:text-slate-800 dark:[&_ol]:text-slate-200 [&_ol_ol]:list-[lower-alpha] [&_ol_ol]:mt-1.5 [&_ol_ol]:mb-1 [&_ol_ol_ol]:list-[lower-roman] [&_strong]:font-semibold [&_strong]:text-slate-900 dark:[&_strong]:text-slate-100 [&_em]:italic [&_del]:line-through [&_del]:text-slate-400 dark:[&_del]:text-slate-500 [&_code]:font-mono [&_code]:text-[0.86em] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-slate-100 dark:[&_code]:bg-slate-800 [&_code]:text-slate-800 dark:[&_code]:text-slate-200 [&_code]:border [&_code]:border-slate-200/80 dark:[&_code]:border-slate-700 [&_pre]:my-4 [&_pre]:p-3.5 [&_pre]:rounded-lg [&_pre]:bg-slate-900 dark:[&_pre]:bg-slate-950 [&_pre]:border [&_pre]:border-slate-800 [&_pre]:text-slate-100 [&_pre]:font-mono [&_pre]:text-xs [&_pre]:overflow-x-auto [&_pre]:leading-relaxed [&_pre_code]:bg-transparent [&_pre_code]:border-0 [&_pre_code]:p-0 [&_pre_code]:text-inherit [&_hr]:my-6 [&_hr]:border-slate-200 dark:[&_hr]:border-slate-800 [&_a]:text-blue-600 dark:[&_a]:text-blue-400 [&_a]:underline [&_a]:underline-offset-2 [&_figure]:my-5 [&_figure]:flex [&_figure]:flex-col [&_figure]:items-center [&_figure_img]:max-w-full [&_figure_img]:max-h-[480px] [&_figure_img]:object-contain [&_figure_img]:rounded-lg [&_figure_img]:border [&_figure_img]:border-slate-200 dark:[&_figure_img]:border-slate-800 [&_figure_img]:bg-slate-50 dark:[&_figure_img]:bg-slate-900 [&_figure_img]:shadow-2xs [&_figcaption]:mt-2 [&_figcaption]:text-xs [&_figcaption]:text-slate-500 dark:[&_figcaption]:text-slate-400 [&_figcaption]:text-center [&_figcaption]:max-w-prose [&_.serendipia-missing-img]:rounded-xl [&_.serendipia-missing-img]:border [&_.serendipia-missing-img]:border-dashed [&_.serendipia-missing-img]:border-slate-300 dark:[&_.serendipia-missing-img]:border-slate-700 [&_.serendipia-missing-img]:bg-slate-50 dark:[&_.serendipia-missing-img]:bg-slate-900/60 [&_.serendipia-missing-img]:px-4 [&_.serendipia-missing-img]:py-6 [&_.serendipia-missing-img]:text-center [&_.missing-label]:text-xs [&_.missing-label]:font-medium [&_.missing-label]:text-slate-600 dark:[&_.missing-label]:text-slate-300 [&_table]:w-full [&_table]:my-5 [&_table]:text-left [&_table]:border-collapse [&_table]:text-xs [&_table]:font-sans [&_table]:border [&_table]:border-slate-200 dark:[&_table]:border-slate-800 [&_thead_tr]:bg-slate-50 dark:[&_thead_tr]:bg-slate-900 [&_th]:px-3 [&_th]:py-2 [&_th]:font-semibold [&_th]:text-slate-700 dark:[&_th]:text-slate-200 [&_th]:border [&_th]:border-slate-200 dark:[&_th]:border-slate-800 [&_td]:px-3 [&_td]:py-2 [&_td]:text-slate-700 dark:[&_td]:text-slate-300 [&_td]:align-top [&_td]:border [&_td]:border-slate-200 dark:[&_td]:border-slate-800 ${className}`}
    />
  );
});
