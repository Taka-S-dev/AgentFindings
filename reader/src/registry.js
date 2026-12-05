// Languages known to every reader on the page.

import { compileLanguage, LineTokenizer } from './monarch.js';
import { BUILTIN_LANGUAGES, languageForPath } from './languages.js';

const LANGS = new Map();
const LANG_EXT = new Map();

// registerLanguage('go', monarchDefinition, { extensions: ['.go'] })
export function registerLanguage(id, def, opts = {}) {
  LANGS.set(id, { def, compiled: null });
  for (const e of opts.extensions || []) LANG_EXT.set(String(e).replace(/^\./, '').toLowerCase(), id);
}

for (const [id, def] of Object.entries(BUILTIN_LANGUAGES)) registerLanguage(id, def);

export function getLanguage(id) {
  const e = LANGS.get(id);
  if (!e) return null;
  if (!e.compiled) e.compiled = compileLanguage(e.def);
  return e.compiled;
}

export function languageIds() {
  return [...LANGS.keys()];
}

export function detectLanguage(uri) {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(uri || ''));
  if (m && LANG_EXT.has(m[1].toLowerCase())) return LANG_EXT.get(m[1].toLowerCase());
  return languageForPath(uri);
}

// One tokenizer per document, shared by the reader, hover previews and peek panels
const tokenizers = new WeakMap();
export function tokenizerFor(doc) {
  let t = tokenizers.get(doc);
  if (!t) {
    t = new LineTokenizer(getLanguage(doc.language), doc);
    tokenizers.set(doc, t);
  }
  return t;
}

// After a document's language changes
export function forgetTokenizer(doc) {
  tokenizers.delete(doc);
}
