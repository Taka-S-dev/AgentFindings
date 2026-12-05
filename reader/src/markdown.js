// A small, safe Markdown subset for hover cards: paragraphs, fenced code blocks (colored by
// the reader), `code`, **bold**, *italic*, lists, headings, horizontal rules and links.
// The text is never parsed as HTML. Links are shown as links but only open through the
// reader's 'linkClick' event (the host decides).

export function parseMarkdown(src) {
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let para = [];
  const flush = () => {
    if (para.length) blocks.push({ type: 'p', inline: parseInline(para.join(' ')) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(```+|~~~+)\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      flush();
      const close = fence[1];
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(close)) body.push(lines[i++]);
      blocks.push({ type: 'code', language: fence[2] || '', text: body.join('\n') });
      continue;
    }
    if (/^\s*$/.test(line)) {
      flush();
      continue;
    }
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      flush();
      blocks.push({ type: 'hr' });
      continue;
    }
    const hd = /^(#{1,6})\s+(.*)$/.exec(line);
    if (hd) {
      flush();
      blocks.push({ type: 'h', level: hd[1].length, inline: parseInline(hd[2]) });
      continue;
    }
    const li = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) {
      flush();
      const last = blocks[blocks.length - 1];
      const ordered = /^\s*\d/.test(line);
      if (last && last.type === 'list' && last.ordered === ordered) last.items.push(parseInline(li[1]));
      else blocks.push({ type: 'list', ordered, items: [parseInline(li[1])] });
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return blocks;
}

export function parseInline(s) {
  const out = [];
  const re = /(`+)([\s\S]*?)\1|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ type: 'text', text: s.slice(last, m.index) });
    if (m[1]) out.push({ type: 'code', text: m[2].trim() });
    else if (m[3] || m[4]) out.push({ type: 'b', text: m[3] || m[4] });
    else if (m[5] || m[6]) out.push({ type: 'i', text: m[5] || m[6] });
    else if (m[7]) out.push({ type: 'link', text: m[7], href: m[8] });
    last = re.lastIndex;
  }
  if (last < s.length) out.push({ type: 'text', text: s.slice(last) });
  return out;
}
