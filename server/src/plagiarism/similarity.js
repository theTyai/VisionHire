// Code similarity, the way MOSS does it (the tool universities use), in plain steps:
//
// 1. Normalize: remove comments and spaces, and replace every variable name with "V", every number
//    with "N" and every string with "S". Renaming `sum` to `total` or reformatting changes nothing.
// 2. Fingerprint: slide a window of K tokens over the code and hash each window. Keep only the
//    smallest hash in every group of W windows ("winnowing"), so the set stays small but any copied
//    stretch of at least K + W - 1 tokens is always caught.
// 3. Compare: two programs are as similar as the share of fingerprints they have in common.

const K = 5;
const W = 4;

const KEYWORDS = new Set([
  // C, C++, Java
  'auto',
  'bool',
  'break',
  'case',
  'catch',
  'char',
  'class',
  'const',
  'continue',
  'default',
  'delete',
  'do',
  'double',
  'else',
  'enum',
  'extends',
  'false',
  'final',
  'float',
  'for',
  'if',
  'implements',
  'import',
  'include',
  'int',
  'long',
  'namespace',
  'new',
  'null',
  'nullptr',
  'package',
  'private',
  'protected',
  'public',
  'return',
  'short',
  'signed',
  'sizeof',
  'static',
  'struct',
  'switch',
  'template',
  'this',
  'throw',
  'true',
  'try',
  'typedef',
  'unsigned',
  'using',
  'vector',
  'void',
  'while',
  'string',
  'std',
  'cin',
  'cout',
  'endl',
  'main',
  'map',
  'set',
  'pair',
  'String',
  'System',
  'Scanner',
  'printf',
  'scanf',
  'push_back',
  'size',
  'length',
  'sort',
  'max',
  'min',
  // Python
  'and',
  'as',
  'def',
  'elif',
  'except',
  'from',
  'in',
  'is',
  'lambda',
  'None',
  'not',
  'or',
  'pass',
  'print',
  'range',
  'True',
  'False',
  'input',
  'len',
  'list',
  'dict',
  'with',
  'yield',
  'split',
  'append',
]);

/** Turns source code into a list of tokens with names, numbers and strings replaced. */
export function tokenize(code) {
  const src = code
    .replace(/\/\*[\s\S]*?\*\//g, ' ') // /* block comments */
    .replace(/\/\/[^\n]*/g, ' ') // // line comments
    .replace(/^\s*#\s*include[^\n]*/gm, ' ') // #include lines are the same for everyone
    .replace(/(^|\s)#[^\n]*/g, ' ') // # Python comments and other preprocessor lines
    .replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, ' S ');
  const out = [];
  const re =
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?|==|!=|<=|>=|&&|\|\||<<|>>|\+\+|--|[{}()[\];,.<>+\-*/%=!&|^~?:]/g;
  for (const m of src.matchAll(re)) {
    const t = m[0];
    if (t[0] === '"' || t[0] === "'") out.push('S');
    else if (/^\d/.test(t)) out.push('N');
    else if (/^[A-Za-z_]/.test(t)) out.push(KEYWORDS.has(t) ? t : 'V');
    else out.push(t);
  }
  return out;
}

// A small, fast string hash (FNV-1a). Collisions only add a tiny bit of noise.
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The fingerprint set of a program. */
export function fingerprints(code) {
  const tokens = tokenize(code);
  const grams = [];
  for (let i = 0; i + K <= tokens.length; i++) grams.push(hash(tokens.slice(i, i + K).join(' ')));
  const out = new Set();
  if (grams.length <= W) {
    grams.forEach((g) => out.add(g));
    return out;
  }
  for (let i = 0; i + W <= grams.length; i++) {
    let m = grams[i];
    for (let j = 1; j < W; j++) if (grams[i + j] < m) m = grams[i + j];
    out.add(m);
  }
  return out;
}

/**
 * Similarity in percent: shared fingerprints divided by the smaller program's fingerprints.
 * Using the smaller one means copying a short solution into a longer file still shows up.
 * `ignore` holds fingerprints most students share (starter code, the sample I/O pattern).
 */
export function similarity(a, b, ignore = new Set()) {
  let na = 0;
  let nb = 0;
  let both = 0;
  for (const x of a)
    if (!ignore.has(x)) {
      na++;
      if (b.has(x)) both++;
    }
  for (const x of b) if (!ignore.has(x)) nb++;
  const base = Math.min(na, nb);
  if (base < 8) return 0; // too little real code to judge
  return Math.round((both / base) * 100);
}

/** Fingerprints that appear in more than half of the programs: boilerplate everyone has. */
export function commonFingerprints(all) {
  const count = new Map();
  for (const s of all) for (const x of s) count.set(x, (count.get(x) ?? 0) + 1);
  const limit = Math.max(3, all.length / 2);
  return new Set([...count].filter(([, n]) => n > limit).map(([x]) => x));
}
