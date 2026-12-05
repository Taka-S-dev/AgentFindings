// Fuzzy matching for quick pickers: the query letters must appear in order. Matches at the
// start, after a separator ('_', '.', '/', '-') or at a camelCase hump score higher, as do
// consecutive letters. Returns { score, positions } or null.

const SEP = /[_./\\\-\s:]/;

function isBoundary(text, lower, k) {
  return k === 0 || SEP.test(text[k - 1]) || (text[k] !== lower[k] && text[k - 1] === lower[k - 1]);
}

export function fuzzyMatch(query, text) {
  if (!query) return { score: 0, positions: [] };
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  let best = subsequence(q, text, t);
  // A substring counts for a lot when it starts a word, little in the middle of one
  const sub = t.indexOf(q);
  if (sub >= 0) {
    const positions = Array.from({ length: q.length }, (_, i) => sub + i);
    let score;
    if (isBoundary(text, t, sub)) {
      score = 100 + q.length * 10 - sub * 0.5 + (sub === 0 ? 50 : 30);
      if (q.length === t.length) score += 100;
    } else score = 15 + q.length * 3 - sub * 0.2;
    if (!best || score > best.score) best = { score, positions };
  }
  return best;
}

function subsequence(q, text, t) {
  const positions = [];
  let score = 0;
  let ti = 0;
  let prev = -2;
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi];
    let found = -1;
    // Prefer the letter right after the previous one, then a word start, then any
    for (let k = ti; k < t.length; k++) {
      if (t[k] !== c) continue;
      if (k === prev + 1 || isBoundary(text, t, k)) {
        found = k;
        break;
      }
      if (found < 0) found = k;
    }
    if (found < 0) return null;
    score += 1;
    if (found === prev + 1) score += 8;
    if (isBoundary(text, t, found)) score += 10;
    if (found === 0) score += 6;
    positions.push(found);
    prev = found;
    ti = found + 1;
  }
  score -= Math.min(20, (t.length - q.length) * 0.1);
  return { score, positions };
}

export function fuzzyFilter(query, items, key = (x) => x, limit = 200) {
  const out = [];
  for (const item of items) {
    const m = fuzzyMatch(query, key(item));
    if (m) out.push({ item, ...m });
  }
  out.sort((a, b) => b.score - a.score || key(a.item).length - key(b.item).length);
  return out.slice(0, limit);
}
