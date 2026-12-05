// 共通の小さな道具。Node でもブラウザでも動く（Node の API を使わない）。
// ビルドでは import / export の行を外して 1 つのスクリプトにつなぐので、
// ここで決める名前はほかのファイルと重ねない。

export const CONFIDENCE_ORDER = { high: 3, medium: 2, low: 1 };

// 確かさの順位。未評価（null）は 0 で、どの評価よりも下に置く
// （未評価を「確か」に見せないため）。
export function confRank(c) {
  return CONFIDENCE_ORDER[c] || 0;
}

// 2 つの確かさのうち弱いほう。片方だけ評価があるときは評価のあるほう
// （未評価の言及が、評価のある辺を強く見せることはない）。
export function weakerConf(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return confRank(a) <= confRank(b) ? a : b;
}

// 入力の確かさを high / medium / low にそろえる。知らない値は null（未評価）にする
export function normConf(v) {
  if (typeof v !== 'string') return null;
  const c = v.trim().toLowerCase();
  return c === 'high' || c === 'medium' || c === 'low' ? c : null;
}

export function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function arr(v) {
  return Array.isArray(v) ? v : [];
}

export function str(v) {
  return typeof v === 'string' ? v : '';
}

export function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

// file:line の文字。line が無ければ file だけ。
export function locText(file, line) {
  if (!file) return '';
  return line ? `${file}:${line}` : file;
}

// 文字を短くする（途中で切ったことが分かるように … を付ける）。
export function clip(s, n) {
  s = str(s);
  return s.length > n ? s.slice(0, Math.max(0, n - 1)) + '…' : s;
}

export function uniq(list) {
  return [...new Set(list)];
}

// ファイルの形式名（"agentfindings": "investigation/1" など）。無ければ空
export function formatOf(v) {
  return isObj(v) && typeof v.agentfindings === 'string' ? v.agentfindings : '';
}

// パスの区切りを / にそろえる（Windows の出力も同じ鍵で並ぶように）。
export function normPath(p) {
  return str(p).replace(/\\/g, '/');
}

// Cond（#if の欄）を短い文にする。likely / built を必ず入れる
// （「たぶん切れている」を落とすと、切れている行が普通の行に見える）。
export function condText(cond) {
  if (!isObj(cond)) return '';
  const parts = [];
  const ifs = arr(cond.if);
  if (ifs.length) parts.push('#if ' + ifs.join(' && '));
  if (cond.built === 'no') parts.push('ビルドの設定で無効');
  else if (cond.built === 'yes') parts.push('ビルドの設定で入る');
  else if (cond.built === 'unknown') parts.push('ビルドの設定では決まらない');
  else if (cond.likely === 'off') parts.push('たぶん無効');
  else if (cond.likely === 'on') parts.push('たぶん入る');
  const unset = arr(cond.unset);
  if (unset.length) parts.push('どこでも定義されない: ' + unset.join(', '));
  if (cond.by) parts.push(String(cond.by));
  return parts.join(' / ');
}

// #if で、その行がたぶん（または設定で）コンパイルされないこと。
export function condOff(cond) {
  return isObj(cond) && (cond.built === 'no' || (!cond.built && cond.likely === 'off'));
}

export function hasCond(cond) {
  return isObj(cond) && (arr(cond.if).length > 0 || !!cond.built || !!cond.likely);
}

// 簡単なハッシュ（id を安定させるため。暗号用ではない）。
export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}
