// File and folder icons for the explorer, drawn as small inline SVG (no images, no icon font,
// so strict Content-Security-Policy pages work). A file gets a colored mark by its kind, close
// to what editors show; a host can replace them with the explorer's `icon` option.

const NS = 'http://www.w3.org/2000/svg';

function svg(paths, opts = {}) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', opts.viewBox || '0 0 16 16');
  s.setAttribute('width', opts.size || '18');
  s.setAttribute('height', opts.size || '18');
  s.setAttribute('aria-hidden', 'true');
  for (const p of paths) {
    const e = document.createElementNS(NS, p.tag || 'path');
    for (const [k, v] of Object.entries(p)) if (k !== 'tag') e.setAttribute(k, v);
    s.appendChild(e);
  }
  return s;
}

const FOLDER = 'M1.5 3.5a1 1 0 0 1 1-1h3.6l1.5 1.5h5.9a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z';
const FOLDER_OPEN_BACK = 'M1.5 3.5a1 1 0 0 1 1-1h3.6l1.5 1.5h5.4a1 1 0 0 1 1 1v1.5h-11.5v6z';
const FOLDER_OPEN_FRONT = 'M2.2 13.5l1.7-6.2a1 1 0 0 1 1-.8h9.6a.6.6 0 0 1 .6.8l-1.6 5.6a1 1 0 0 1-1 .6z';
const PAGE = 'M3.5 1.5h6l3 3v10h-9z';
const PAGE_FOLD = 'M9.5 1.5v3h3';

// The open / closed mark of a folder or section (turns 90 degrees when open)
export function chevron(open) {
  const box = document.createElement('span');
  box.className = `cr-ex-chev${open ? ' cr-ex-open' : ''}`;
  box.appendChild(svg([{ d: 'M6 3.5 10.5 8 6 12.5', class: 'cr-ex-c' }]));
  return box;
}

// Marks for symbols in the call tree, drawn with lines in currentColor (the color comes from CSS)
const SYMBOL = {
  // a small cube, like editors' method icon
  call: [{ d: 'M8 1.8 13.6 4.9v6.2L8 14.2 2.4 11.1V4.9z' }, { d: 'M2.6 5 8 8l5.4-3M8 8v6' }],
  // an arrow into a slot: the function is reached through a pointer or a table
  pointer: [{ d: 'M1.8 8h7.4M6.6 5.2 9.4 8l-2.8 2.8' }, { d: 'M11.6 2.8h2.6v10.4h-2.6' }],
  // # for a macro
  macro: [{ d: 'M6.4 2.5 5.2 13.5M10.8 2.5 9.6 13.5M2.6 6h11M2.2 10.2h11' }],
  // a dashed ring: no definition seen
  external: [{ tag: 'circle', cx: '8', cy: '8', r: '5.6', 'stroke-dasharray': '2.2 2' }, { tag: 'circle', cx: '8', cy: '8', r: '0.9', fill: 'currentColor', stroke: 'none' }],
  // a page: code outside any function
  outside: [{ d: 'M3.8 1.8h5.6l2.8 2.8v9.6H3.8z' }, { d: 'M9.4 1.8v2.8h2.8' }],
};
SYMBOL.reference = SYMBOL.pointer;

export function symbolIcon(kind) {
  const box = document.createElement('span');
  const k = SYMBOL[kind] ? kind : 'call';
  box.className = `cr-sym-icon cr-sym-${k}`;
  const s = svg(SYMBOL[k], { size: '15' });
  s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.3');
  s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('stroke-linecap', 'round');
  box.appendChild(s);
  return box;
}

// Two arrows in a circle: look it up again
export function refreshIcon() {
  const s = svg([{ d: 'M12.9 6.4A5.1 5.1 0 1 0 13 9.6' }, { d: 'M13.2 2.6v3.9H9.3' }], { size: '15' });
  s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.4');
  s.setAttribute('stroke-linecap', 'round');
  s.setAttribute('stroke-linejoin', 'round');
  return s;
}

// Kinds by file name: [mark text, css class]
const BY_EXT = {
  c: ['C', 'c'], h: ['h', 'h'], cc: ['C+', 'cpp'], cpp: ['C+', 'cpp'], cxx: ['C+', 'cpp'], hh: ['h+', 'hpp'], hpp: ['h+', 'hpp'], hxx: ['h+', 'hpp'], inl: ['C+', 'cpp'],
  js: ['JS', 'js'], mjs: ['JS', 'js'], cjs: ['JS', 'js'], jsx: ['JS', 'js'], ts: ['TS', 'ts'], tsx: ['TS', 'ts'], mts: ['TS', 'ts'],
  py: ['Py', 'py'], go: ['Go', 'go'], rs: ['Rs', 'rs'], java: ['J', 'java'], cs: ['C#', 'cs'], rb: ['Rb', 'rb'], php: ['P', 'php'],
  sh: ['$', 'sh'], bash: ['$', 'sh'], zsh: ['$', 'sh'], ps1: ['>', 'sh'], bat: ['>', 'sh'], cmd: ['>', 'sh'],
  json: ['{}', 'json'], yaml: ['Y', 'yaml'], yml: ['Y', 'yaml'], toml: ['T', 'yaml'], xml: ['<>', 'xml'], html: ['<>', 'html'], htm: ['<>', 'html'], css: ['#', 'css'],
  md: ['M', 'md'], txt: ['≡', 'txt'], rst: ['≡', 'txt'], s: ['S', 'asm'], asm: ['S', 'asm'], y: ['Y', 'grammar'], l: ['L', 'grammar'], sql: ['DB', 'sql'],
  mk: ['M', 'make'], cmake: ['M', 'make'], in: ['in', 'txt'], po: ['≡', 'txt'],
};
const BY_NAME = { makefile: ['M', 'make'], 'gnumakefile': ['M', 'make'], 'cmakelists.txt': ['M', 'make'], 'meson.build': ['M', 'make'], dockerfile: ['D', 'docker'], license: ['©', 'txt'], copyright: ['©', 'txt'], readme: ['i', 'md'], '.gitignore': ['G', 'git'], configure: ['$', 'sh'] };

export function fileKind(name) {
  const lower = String(name || '').toLowerCase();
  if (BY_NAME[lower]) return BY_NAME[lower];
  const m = /\.([a-z0-9]+)$/.exec(lower);
  if (m && BY_EXT[m[1]]) return BY_EXT[m[1]];
  if (/^readme/.test(lower)) return BY_NAME.readme;
  return null;
}

// The icon element for a tree entry { name, dir, open }
export function defaultIcon(entry) {
  const box = document.createElement('span');
  if (entry.dir) {
    box.className = `cr-ex-icon cr-ex-folder${entry.open ? ' cr-ex-folder-open' : ''}`;
    box.appendChild(entry.open
      ? svg([{ d: FOLDER_OPEN_BACK, class: 'cr-ex-f-back' }, { d: FOLDER_OPEN_FRONT, class: 'cr-ex-f-front' }])
      : svg([{ d: FOLDER, class: 'cr-ex-f-front' }]));
    return box;
  }
  const kind = fileKind(entry.name);
  if (kind) {
    box.className = `cr-ex-icon cr-ex-mark cr-ex-k-${kind[1]}`;
    box.textContent = kind[0];
    return box;
  }
  box.className = 'cr-ex-icon cr-ex-page';
  box.appendChild(svg([{ d: PAGE, class: 'cr-ex-p' }, { d: PAGE_FOLD, class: 'cr-ex-p' }]));
  return box;
}

// Small marks for the key hint after Space, as which-key shows them beside each key
const KEY_ICON = {
  search: [{ tag: 'circle', cx: '7', cy: '7', r: '4.2' }, { d: 'M10.2 10.2l3.6 3.6' }],
  file: [{ d: 'M3.5 1.5h6l3 3v10h-9z' }, { d: 'M9.5 1.5v3h3' }],
  mark: [{ d: 'M10.5 2.5l3 3-6.5 6.5h-3v-3z' }, { d: 'M2.5 14.5h11' }],
  code: [{ d: 'M5.5 4.5l-3.5 3.5 3.5 3.5' }, { d: 'M10.5 4.5l3.5 3.5-3.5 3.5' }],
  copy: [{ d: 'M5.5 5.5h8v8h-8z' }, { d: 'M10.5 5.5v-3h-8v8h3' }],
  list: [{ d: 'M5.5 4h8M5.5 8h8M5.5 12h8' }, { d: 'M2.5 4h.5M2.5 8h.5M2.5 12h.5' }],
  back: [{ d: 'M6 3.5l-3.5 3.5 3.5 3.5' }, { d: 'M2.5 7h7a4 4 0 0 1 0 8h-2' }],
  jump: [{ d: 'M2.5 8h10' }, { d: 'M9 4.5l3.5 3.5-3.5 3.5' }],
};

export function keyIcon(name) {
  const box = document.createElement('span');
  box.className = `cr-ki cr-ki-${KEY_ICON[name] ? name : 'none'}`;
  if (!KEY_ICON[name]) return box;
  const s = svg(KEY_ICON[name], { size: '100%' });
  s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.4');
  s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('stroke-linecap', 'round');
  box.appendChild(s);
  return box;
}
