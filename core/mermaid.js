// Mermaid の flowchart（コードを読む CLI の --format mermaid の出力の形）を読む。
// 全部の文法は読まない。ノードの定義、矢印、ラベル、%% のコメント、先頭の title だけ。
// Mermaid には確かさの欄が無いので、辺はすべて「未評価」にする。

import { str } from './util.js';

const SHAPES = [
  // [開き, 閉じ, 種類]
  ['[/', '/]', 'table'],
  ['[\\', '\\]', 'table'],
  ['([', '])', 'func'],
  ['[[', ']]', 'func'],
  ['((', '))', 'func'],
  ['{{', '}}', 'func'],
  ['[', ']', 'func'],
  ['(', ')', 'func'],
  ['{', '}', 'func'],
  ['>', ']', 'func'],
];

function unquote(s) {
  s = s.trim();
  if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') s = s.slice(1, -1);
  return s
    .replace(/#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/#quot;/g, '"')
    .replace(/#lt;/g, '<')
    .replace(/#gt;/g, '>')
    .replace(/#amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

// "id[label]" のような 1 つのノードの書き方を読む。読めなければ null。
function parseNodeToken(tok) {
  tok = tok.trim();
  const m = /^([A-Za-z0-9_.$:-]+)(.*)$/.exec(tok);
  if (!m) return null;
  const id = m[1];
  const rest = m[2].trim();
  if (!rest) return { id, label: null, shape: 'func' };
  for (const [open, close, shape] of SHAPES) {
    if (rest.startsWith(open) && rest.endsWith(close) && rest.length >= open.length + close.length) {
      return { id, label: unquote(rest.slice(open.length, rest.length - close.length)), shape };
    }
  }
  return { id, label: null, shape: 'func' };
}

// 矢印の種類。-.-> は破線（CLI では表やポインタ）、==> は太線。
const ARROW_RE = /\s*(<?-\.+->?|<?==+>?|<?--+>?|<?-->|---)\s*(?:\|([^|]*)\|\s*)?/;

export function parseMermaid(text) {
  text = str(text).replace(/\r\n?/g, '\n');
  const out = { title: '', direction: 'LR', nodes: new Map(), edges: [], comments: [], styles: new Map(), unparsed: 0 };
  let lines = text.split('\n');
  // 先頭の --- ... --- （front matter）
  if (lines[0] && lines[0].trim() === '---') {
    let i = 1;
    for (; i < lines.length && lines[i].trim() !== '---'; i++) {
      const t = /^\s*title:\s*(.*)$/.exec(lines[i]);
      if (t) out.title = unquote(t[1]);
    }
    lines = lines.slice(i + 1);
  }
  for (let raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('%%')) {
      out.comments.push(line.replace(/^%%\s?/, ''));
      continue;
    }
    const head = /^(flowchart|graph)\s+(LR|RL|TD|TB|BT)\b/i.exec(line);
    if (head) {
      out.direction = head[2].toUpperCase();
      continue;
    }
    if (/^(classDef|class|click|linkStyle|subgraph|end\b|direction)/.test(line)) continue;
    const st = /^style\s+(\S+)\s+(.*)$/.exec(line);
    if (st) {
      out.styles.set(st[1], st[2]);
      continue;
    }
    // 矢印を含む行: A --> B, A -->|label| B, A -.->|"x"| B
    const am = ARROW_RE.exec(line);
    if (am && am.index > 0) {
      const left = line.slice(0, am.index);
      const right = line.slice(am.index + am[0].length);
      const a = parseNodeToken(left);
      const b = parseNodeToken(right);
      if (a && b) {
        for (const n of [a, b]) addNode(out, n);
        const arrow = am[1];
        out.edges.push({
          from: a.id,
          to: b.id,
          label: am[2] != null ? unquote(am[2]) : '',
          dashed: arrow.includes('.'),
          thick: arrow.includes('='),
          reverse: arrow.startsWith('<') && !arrow.endsWith('>'),
        });
        continue;
      }
    }
    const n = parseNodeToken(line);
    if (n && n.label != null) {
      addNode(out, n);
      continue;
    }
    out.unparsed++;
  }
  return out;
}

function addNode(out, n) {
  const prev = out.nodes.get(n.id);
  if (prev && prev.label != null && n.label == null) return;
  out.nodes.set(n.id, n);
}

// ラベル "name<br/>file" を名前とファイルに分ける。
export function splitMermaidLabel(label, id) {
  const parts = str(label || id).split(/<br\s*\/?>/i).map((s) => s.trim()).filter(Boolean);
  const name = parts[0] || id;
  const file = parts.find((p, i) => i > 0 && /[\/.]/.test(p)) || '';
  return { name, file };
}
