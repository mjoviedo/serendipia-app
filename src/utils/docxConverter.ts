import mammoth from 'mammoth';

function nodeToMarkdown(node: Node, listDepth = 0): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? '';
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  const renderChildren = (depth = listDepth): string =>
    Array.from(el.childNodes)
      .map((child) => nodeToMarkdown(child, depth))
      .join('');

  switch (tag) {
    case 'h1':
      return `# ${renderChildren().trim()}\n\n`;
    case 'h2':
      return `## ${renderChildren().trim()}\n\n`;
    case 'h3':
      return `### ${renderChildren().trim()}\n\n`;
    case 'h4':
    case 'h5':
    case 'h6':
      return `### ${renderChildren().trim()}\n\n`;
    case 'p': {
      const text = renderChildren().trim();
      return text ? `${text}\n\n` : '';
    }
    case 'br':
      return '\n';
    case 'blockquote': {
      const inner = renderChildren().trim();
      if (!inner) return '';
      const quoted = inner
        .split('\n')
        .map((line) => (line.trim() ? `> ${line}` : '>'))
        .join('\n');
      return `${quoted}\n\n`;
    }
    case 'ul': {
      const items = Array.from(el.children)
        .filter((c) => c.tagName.toLowerCase() === 'li')
        .map((li) => {
          const indent = '  '.repeat(listDepth);
          const content = Array.from(li.childNodes)
            .map((child) => nodeToMarkdown(child, listDepth + 1))
            .join('')
            .trim();
          return `${indent}- ${content}`;
        })
        .join('\n');
      return items ? `${items}\n${listDepth === 0 ? '\n' : ''}` : '';
    }
    case 'ol': {
      const items = Array.from(el.children)
        .filter((c) => c.tagName.toLowerCase() === 'li')
        .map((li, index) => {
          const indent = '  '.repeat(listDepth);
          const content = Array.from(li.childNodes)
            .map((child) => nodeToMarkdown(child, listDepth + 1))
            .join('')
            .trim();
          return `${indent}${index + 1}. ${content}`;
        })
        .join('\n');
      return items ? `${items}\n${listDepth === 0 ? '\n' : ''}` : '';
    }
    case 'table': {
      const rows = Array.from(el.querySelectorAll('tr')).map((tr) => {
        const cells = Array.from(tr.children).map((cell) =>
          (cell.textContent ?? '').replace(/\s+/g, ' ').trim()
        );
        return `| ${cells.join(' | ')} |`;
      });
      return rows.length > 0 ? `${rows.join('\n')}\n\n` : '';
    }
    case 'strong':
    case 'b': {
      const txt = renderChildren();
      return txt.trim() ? `**${txt.trim()}**` : txt;
    }
    case 'em':
    case 'i': {
      const txt = renderChildren();
      return txt.trim() ? `*${txt.trim()}*` : txt;
    }
    case 'a': {
      const txt = renderChildren().trim();
      const href = el.getAttribute('href');
      return href && txt ? `${txt} (${href})` : txt;
    }
    default:
      return renderChildren();
  }
}

export async function convertDocxToStructuredText(
  arrayBuffer: ArrayBuffer
): Promise<{ text: string; warnings: string[] }> {
  const result = await mammoth.convertToHtml({ arrayBuffer });
  const parser = new DOMParser();
  const doc = parser.parseFromString(result.value || '', 'text/html');

  const rawMarkdown = Array.from(doc.body.childNodes)
    .map((node) => nodeToMarkdown(node))
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!rawMarkdown) {
    const fallback = await mammoth.extractRawText({ arrayBuffer });
    return {
      text: fallback.value.trim(),
      warnings: result.messages.map((m) => m.message),
    };
  }

  return {
    text: rawMarkdown,
    warnings: result.messages.map((m) => m.message),
  };
}
