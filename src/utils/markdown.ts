function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('blob:')
  ) {
    return trimmed.replace(/"/g, '%22');
  }
  return null;
}

function renderInline(line: string): string {
  let out = escapeHtml(line);

  // Inline code: `code`
  out = out.replace(
    /`([^`]+)`/g,
    '<code class="px-1.5 py-0.5 text-[0.9em] font-mono border border-current/25 rounded-none bg-current/10">$1</code>'
  );

  // Images: ![alt](url)
  out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_match, alt, url) => {
    const safe = sanitizeUrl(url);
    if (!safe) return escapeHtml(alt);
    return `<figure class="my-6"><img src="${safe}" alt="${alt}" loading="lazy" class="w-full max-h-[480px] object-cover border-2 border-current" />${
      alt ? `<figcaption class="mt-2 text-xs opacity-70 font-mono">${alt}</figcaption>` : ''
    }</figure>`;
  });

  // Links: [label](url)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label, url) => {
    const safe = sanitizeUrl(url);
    if (!safe) return label;
    return `<a href="${safe}" target="_blank" rel="noopener noreferrer" class="underline decoration-2 underline-offset-4 font-semibold hover:opacity-75 transition-opacity">${label}</a>`;
  });

  // Bold: **text** or __text__
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong class="font-bold">$1</strong>');
  out = out.replace(/__([^_]+)__/g, '<strong class="font-bold">$1</strong>');

  // Italic: *text* or _text_
  out = out.replace(/\*([^*]+)\*/g, '<em class="italic">$1</em>');
  out = out.replace(/(^|\s)_([^_]+)_(\s|$)/g, '$1<em class="italic">$2</em>$3');

  return out;
}

export function renderMarkdown(source: string): string {
  if (!source || !source.trim()) {
    return '';
  }

  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const htmlParts: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Empty line
    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block ```lang
    if (trimmed.startsWith('```')) {
      const lang = escapeHtml(trimmed.slice(3).trim());
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // consume closing ```
      const langBadge = lang
        ? `<div class="px-3 py-1 text-[11px] font-mono uppercase tracking-wider border-b border-current/25 opacity-75">${lang}</div>`
        : '';
      htmlParts.push(
        `<div class="my-6 border-2 border-current overflow-hidden"><pre class="m-0 overflow-x-auto bg-current/[0.06]">${langBadge}<code class="block p-4 text-sm font-mono leading-relaxed">${escapeHtml(
          codeLines.join('\n')
        )}</code></pre></div>`
      );
      continue;
    }

    // Headings H3 & H2
    if (trimmed.startsWith('### ')) {
      htmlParts.push(
        `<h3 class="text-2xl font-bold mt-8 mb-3 leading-snug">${renderInline(trimmed.slice(4))}</h3>`
      );
      i++;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      htmlParts.push(
        `<h2 class="text-3xl font-extrabold mt-10 mb-4 leading-tight border-b-2 border-current/25 pb-2">${renderInline(
          trimmed.slice(3)
        )}</h2>`
      );
      i++;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      htmlParts.push(
        `<h2 class="text-3xl font-extrabold mt-10 mb-4 leading-tight">${renderInline(trimmed.slice(2))}</h2>`
      );
      i++;
      continue;
    }

    // Blockquote (> ...)
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      htmlParts.push(
        `<blockquote class="my-6 border-l-4 border-current pl-5 py-1 italic opacity-90 space-y-2">${quoteLines
          .map((ql) => `<p>${renderInline(ql)}</p>`)
          .join('')}</blockquote>`
      );
      continue;
    }

    // Unordered list (- or *)
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i++;
      }
      htmlParts.push(
        `<ul class="my-5 list-disc pl-6 space-y-2">${items
          .map((item) => `<li>${renderInline(item)}</li>`)
          .join('')}</ul>`
      );
      continue;
    }

    // Ordered list (1. )
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      htmlParts.push(
        `<ol class="my-5 list-decimal pl-6 space-y-2">${items
          .map((item) => `<li>${renderInline(item)}</li>`)
          .join('')}</ol>`
      );
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      htmlParts.push('<hr class="my-8 border-t-2 border-current/25" />');
      i++;
      continue;
    }

    // Regular paragraph (group consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('>') &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !/^(-{3,}|\*{3,})$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i]);
      i++;
    }

    htmlParts.push(
      `<p class="my-4 leading-relaxed">${paraLines.map((pl) => renderInline(pl)).join('<br />')}</p>`
    );
  }

  return htmlParts.join('\n');
}
