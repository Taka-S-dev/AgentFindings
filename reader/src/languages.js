// Built-in language definitions in the Monarch format.
// Token names follow common editor scopes so one theme colors every language:
// keyword, keyword.control, type, type.keyword, function, function.member, variable,
// variable.member, macro, constant, number, string, string.escape, comment, comment.doc,
// preprocessor, operator, delimiter, delimiter.bracket.

const C_CONTROL = ['if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'return', 'break', 'continue', 'goto'];

export const C_LANGUAGE = {
  name: 'c',
  defaultToken: '',
  keywords: [
    'auto', 'const', 'enum', 'extern', 'inline', 'register', 'restrict', 'sizeof', 'static', 'struct', 'typedef', 'union',
    'volatile', '_Alignas', '_Alignof', '_Atomic', '_Generic', '_Noreturn', '_Static_assert', '_Thread_local', 'asm', '__asm__',
    '__attribute__', '__inline', '__inline__', '__restrict', '__extension__', '__typeof__', 'typeof',
    // C++
    'class', 'namespace', 'template', 'typename', 'public', 'private', 'protected', 'virtual', 'override', 'final', 'new', 'delete',
    'this', 'using', 'operator', 'friend', 'explicit', 'mutable', 'constexpr', 'consteval', 'constinit', 'noexcept', 'decltype',
    'static_cast', 'dynamic_cast', 'reinterpret_cast', 'const_cast', 'static_assert', 'thread_local', 'alignas', 'alignof',
    'concept', 'requires', 'co_await', 'co_yield', 'co_return', 'export', 'import', 'module',
  ],
  controlKeywords: [...C_CONTROL, 'try', 'catch', 'throw'],
  typeKeywords: [
    'void', 'char', 'short', 'int', 'long', 'float', 'double', 'signed', 'unsigned', 'bool', '_Bool', '_Complex', '_Imaginary',
    'size_t', 'ssize_t', 'ptrdiff_t', 'intptr_t', 'uintptr_t', 'off_t', 'wchar_t', 'char8_t', 'char16_t', 'char32_t',
    'int8_t', 'int16_t', 'int32_t', 'int64_t', 'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t', 'auto',
  ],
  constants: ['NULL', 'true', 'false', 'nullptr', 'TRUE', 'FALSE', 'EOF', 'stdin', 'stdout', 'stderr'],
  escapes: /\\(?:[abfnrtv\\"'?]|[0-7]{1,3}|x[0-9A-Fa-f]+|u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8})/,
  ident: /[A-Za-z_]\w*/,
  tokenizer: {
    root: [
      // Preprocessor: the directive, then an include path
      [/^(\s*)(#\s*include\b)/, ['', { token: 'preprocessor', next: '@include' }]],
      [/^(\s*)(#\s*(?:define|undef)\b)/, ['', { token: 'preprocessor', next: '@define' }]],
      [/^(\s*)(#\s*[A-Za-z_]\w*)/, ['', 'preprocessor']],
      { include: '@whitespace' },
      // Calls and members
      [/(->|\.)(\s*)(@ident)(?=\s*\()/, ['delimiter', '', 'function.member']],
      [/(->|\.)(\s*)(@ident)/, ['delimiter', '', 'variable.member']],
      [/(::)(@ident)(?=\s*\()/, ['delimiter', 'function']],
      [/@ident(?=\s*\()/, {
        cases: {
          '@controlKeywords': 'keyword.control',
          '@keywords': 'keyword',
          '@typeKeywords': 'type.keyword',
          '~[A-Z][A-Z0-9_]+': 'macro',
          '@default': 'function',
        },
      }],
      [/@ident/, {
        cases: {
          '@controlKeywords': 'keyword.control',
          '@keywords': 'keyword',
          '@typeKeywords': 'type.keyword',
          '@constants': 'constant',
          '~[A-Z][A-Z0-9_]+': 'macro',
          '~[A-Z]\\w*[a-z]\\w*|\\w+_t': 'type',
          '@default': 'variable',
        },
      }],
      // Numbers
      [/0[xX][0-9A-Fa-f']+(?:[uUlL]*)/, 'number'],
      [/0[bB][01']+[uUlL]*/, 'number'],
      [/(?:\d[\d']*)?\.\d+(?:[eE][+-]?\d+)?[fFlL]?/, 'number'],
      [/\d[\d']*(?:\.\d*)?(?:[eE][+-]?\d+)?[uUlLfF]*/, 'number'],
      // Strings and characters
      [/(?:u8|[uUL])?R"(\w*)\(/, { token: 'string', next: '@rawstring' }],
      [/(?:u8|[uUL])?"/, { token: 'string', next: '@string' }],
      [/(?:u8|[uUL])?'(?:@escapes|[^\\'])'/, 'string'],
      [/'/, 'string'],
      [/[{}()[\]]/, 'delimiter.bracket'],
      [/[;,]/, 'delimiter'],
      [/[=><!~?:&|+\-*/^%]+/, 'operator'],
    ],
    whitespace: [
      [/[ \t]+/, ''],
      [/\/\*\*(?!\/)/, { token: 'comment.doc', next: '@doccomment' }],
      [/\/\*/, { token: 'comment', next: '@comment' }],
      [/\/\/.*$/, 'comment'],
    ],
    comment: [
      [/[^*]+/, 'comment'],
      [/\*\//, { token: 'comment', next: '@pop' }],
      [/\*/, 'comment'],
    ],
    doccomment: [
      [/[^*@\\]+/, 'comment.doc'],
      [/[@\\]\w+/, 'comment.doc.tag'],
      [/\*\//, { token: 'comment.doc', next: '@pop' }],
      [/./, 'comment.doc'],
    ],
    string: [
      [/[^\\"]+/, 'string'],
      [/@escapes/, 'string.escape'],
      [/\\$/, 'string.escape'],
      [/\\./, 'string.escape.invalid'],
      [/"/, { token: 'string', next: '@pop' }],
    ],
    rawstring: [
      [/\)\w*"/, { token: 'string', next: '@pop' }],
      [/./, 'string'],
    ],
    include: [
      [/\s+/, ''],
      [/<[^>]*>/, { token: 'string.include', next: '@pop' }],
      [/"[^"]*"/, { token: 'string.include', next: '@pop' }],
      [/$/, { token: '', next: '@pop' }],
      [/./, { token: '@rematch', next: '@pop' }],
    ],
    define: [
      [/\s+/, ''],
      [/@ident(?=\()/, { token: 'macro.definition', next: '@pop' }],
      [/@ident/, { token: 'macro.definition', next: '@pop' }],
      [/$/, { token: '', next: '@pop' }],
      [/./, { token: '@rematch', next: '@pop' }],
    ],
  },
};

export const JS_LANGUAGE = {
  name: 'javascript',
  defaultToken: '',
  keywords: ['const', 'let', 'var', 'function', 'class', 'extends', 'new', 'delete', 'typeof', 'instanceof', 'in', 'of', 'void', 'this', 'super',
    'import', 'export', 'from', 'as', 'async', 'await', 'yield', 'static', 'get', 'set', 'interface', 'type', 'enum', 'implements',
    'declare', 'readonly', 'public', 'private', 'protected', 'abstract', 'namespace', 'keyof'],
  controlKeywords: ['if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'return', 'break', 'continue', 'throw', 'try', 'catch', 'finally'],
  typeKeywords: ['string', 'number', 'boolean', 'any', 'unknown', 'never', 'object', 'symbol', 'bigint'],
  constants: ['true', 'false', 'null', 'undefined', 'NaN', 'Infinity'],
  ident: /[A-Za-z_$][\w$]*/,
  tokenizer: {
    root: [
      { include: '@whitespace' },
      [/(\.)(@ident)(?=\s*\()/, ['delimiter', 'function.member']],
      [/(\.)(@ident)/, ['delimiter', 'variable.member']],
      [/@ident(?=\s*\()/, { cases: { '@controlKeywords': 'keyword.control', '@keywords': 'keyword', '@default': 'function' } }],
      [/@ident/, { cases: { '@controlKeywords': 'keyword.control', '@keywords': 'keyword', '@typeKeywords': 'type.keyword', '@constants': 'constant', '~[A-Z][\\w$]*': 'type', '@default': 'variable' } }],
      [/0[xX][0-9A-Fa-f_]+n?|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?n?/, 'number'],
      [/"/, { token: 'string', next: '@dq' }],
      [/'/, { token: 'string', next: '@sq' }],
      [/`/, { token: 'string', next: '@tpl' }],
      [/[{}()[\]]/, 'delimiter.bracket'],
      [/[;,.]/, 'delimiter'],
      [/[=><!~?:&|+\-*/^%]+/, 'operator'],
    ],
    whitespace: [
      [/[ \t]+/, ''],
      [/\/\*\*(?!\/)/, { token: 'comment.doc', next: '@comment' }],
      [/\/\*/, { token: 'comment', next: '@comment' }],
      [/\/\/.*$/, 'comment'],
    ],
    comment: [[/[^*]+/, 'comment'], [/\*\//, { token: 'comment', next: '@pop' }], [/\*/, 'comment']],
    dq: [[/[^\\"]+/, 'string'], [/\\./, 'string.escape'], [/"/, { token: 'string', next: '@pop' }]],
    sq: [[/[^\\']+/, 'string'], [/\\./, 'string.escape'], [/'/, { token: 'string', next: '@pop' }]],
    tpl: [[/[^\\`$]+/, 'string'], [/\\./, 'string.escape'], [/\$\{/, { token: 'delimiter.bracket', next: '@tplexpr' }], [/\$/, 'string'], [/`/, { token: 'string', next: '@pop' }]],
    tplexpr: [[/\}/, { token: 'delimiter.bracket', next: '@pop' }], { include: '@root' }],
  },
};

export const PYTHON_LANGUAGE = {
  name: 'python',
  defaultToken: '',
  keywords: ['and', 'as', 'assert', 'async', 'await', 'class', 'def', 'del', 'from', 'global', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'with', 'yield'],
  controlKeywords: ['if', 'elif', 'else', 'for', 'while', 'break', 'continue', 'return', 'try', 'except', 'finally', 'raise', 'pass', 'match', 'case'],
  constants: ['True', 'False', 'None', 'self', 'cls'],
  ident: /[A-Za-z_]\w*/,
  tokenizer: {
    root: [
      [/[ \t]+/, ''],
      [/#.*$/, 'comment'],
      [/^\s*@[\w.]+/, 'macro'],
      [/(def|class)(\s+)(@ident)/, ['keyword', '', 'function']],
      [/(\.)(@ident)(?=\s*\()/, ['delimiter', 'function.member']],
      [/(\.)(@ident)/, ['delimiter', 'variable.member']],
      [/@ident(?=\s*\()/, { cases: { '@controlKeywords': 'keyword.control', '@keywords': 'keyword', '@default': 'function' } }],
      [/@ident/, { cases: { '@controlKeywords': 'keyword.control', '@keywords': 'keyword', '@constants': 'constant', '~[A-Z]\\w*[a-z]\\w*': 'type', '@default': 'variable' } }],
      [/\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?j?|0[xXoObB][\da-fA-F_]+/, 'number'],
      [/[rbuf]{0,2}"""/, { token: 'string', next: '@tdq' }],
      [/[rbuf]{0,2}'''/, { token: 'string', next: '@tsq' }],
      [/[rbuf]{0,2}"/, { token: 'string', next: '@dq' }],
      [/[rbuf]{0,2}'/, { token: 'string', next: '@sq' }],
      [/[{}()[\]]/, 'delimiter.bracket'],
      [/[;,.:]/, 'delimiter'],
      [/[=><!~&|+\-*/^%@]+/, 'operator'],
    ],
    tdq: [[/[^"\\]+/, 'string'], [/\\./, 'string.escape'], [/"""/, { token: 'string', next: '@pop' }], [/"/, 'string']],
    tsq: [[/[^'\\]+/, 'string'], [/\\./, 'string.escape'], [/'''/, { token: 'string', next: '@pop' }], [/'/, 'string']],
    dq: [[/[^\\"]+/, 'string'], [/\\./, 'string.escape'], [/"/, { token: 'string', next: '@pop' }], [/$/, { token: '', next: '@pop' }]],
    sq: [[/[^\\']+/, 'string'], [/\\./, 'string.escape'], [/'/, { token: 'string', next: '@pop' }], [/$/, { token: '', next: '@pop' }]],
  },
};

export const JSON_LANGUAGE = {
  name: 'json',
  defaultToken: '',
  tokenizer: {
    root: [
      [/[ \t]+/, ''],
      [/"(?:[^"\\]|\\.)*"(?=\s*:)/, 'variable.member'],
      [/"(?:[^"\\]|\\.)*"/, 'string'],
      [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, 'number'],
      [/\b(?:true|false|null)\b/, 'constant'],
      [/[{}[\]]/, 'delimiter.bracket'],
      [/[,:]/, 'delimiter'],
    ],
  },
};

export const SHELL_LANGUAGE = {
  name: 'shell',
  defaultToken: '',
  keywords: ['function', 'local', 'export', 'readonly', 'declare', 'set', 'unset', 'source', 'alias', 'echo', 'printf', 'cd', 'test'],
  controlKeywords: ['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac', 'in', 'return', 'exit', 'break', 'continue'],
  tokenizer: {
    root: [
      [/[ \t]+/, ''],
      [/#.*$/, 'comment'],
      [/\$\{[^}]*\}|\$[A-Za-z_]\w*|\$[0-9@#?$!*-]/, 'variable'],
      [/[A-Za-z_][\w-]*/, { cases: { '@controlKeywords': 'keyword.control', '@keywords': 'keyword', '@default': '' } }],
      [/"/, { token: 'string', next: '@dq' }],
      [/'[^']*'/, 'string'],
      [/\d+/, 'number'],
      [/[{}()[\]]/, 'delimiter.bracket'],
      [/[|&;<>]+/, 'operator'],
    ],
    dq: [[/[^\\"$]+/, 'string'], [/\$\{[^}]*\}|\$[A-Za-z_]\w*/, 'variable'], [/\\./, 'string.escape'], [/\$/, 'string'], [/"/, { token: 'string', next: '@pop' }]],
  },
};

export const BUILTIN_LANGUAGES = {
  c: C_LANGUAGE,
  cpp: { ...C_LANGUAGE, name: 'cpp' },
  javascript: JS_LANGUAGE,
  typescript: { ...JS_LANGUAGE, name: 'typescript' },
  python: PYTHON_LANGUAGE,
  json: JSON_LANGUAGE,
  shell: SHELL_LANGUAGE,
};

const EXT = {
  c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hh: 'cpp', hpp: 'cpp', hxx: 'cpp', inl: 'cpp', ipp: 'cpp',
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', mts: 'typescript',
  py: 'python', pyw: 'python', json: 'json', sh: 'shell', bash: 'shell', zsh: 'shell',
};

export function languageForPath(path) {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(path || ''));
  return (m && EXT[m[1].toLowerCase()]) || 'plaintext';
}
