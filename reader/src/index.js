// Entry point for use as ES modules. The single-file builds in dist/ export the same names.

export { CodeReader, dedupeLocations, registerLanguage, getLanguage, detectLanguage, languageIds } from './reader.js';
export { TextDocument, cmpPos } from './text.js';
export { Disposable, ReaderEvent, Emitter } from './events.js';
export { WordHighlights, ColumnRulers, LineMarks, HIGHLIGHT_COLORS } from './highlights.js';
export { compileLanguage, tokenizeLine, LineTokenizer, tokenClass } from './monarch.js';
export { BUILTIN_LANGUAGES } from './languages.js';
export { MESSAGES_EN, MESSAGES_JA, format } from './i18n.js';
export { parseBinding, eventStroke, Keymap, Commands } from './keymap.js';
export { DEFAULT_KEYS, VIM_KEYS } from './commands.js';
export { fuzzyMatch, fuzzyFilter } from './fuzzy.js';
export { parseMarkdown } from './markdown.js';
export { READER_CSS, installStyles } from './styles.js';
export { defineCodeReaderElement } from './element.js';
export { analyzeStructure } from './structure.js';
export { FileExplorer } from './explorer.js';
export { fileKind, symbolIcon } from './icons.js';
export { SearchView, parseResultFilter, matchesFilter } from './searchview.js';
export { FolderScope } from './folderscope.js';
export { parseFileLine } from './quick.js';
export { CallTree } from './calltree.js';
