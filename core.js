/* =====================================================================
 *  core.js : logique pure (aucun accès au DOM), utilisable dans le navigateur
 *  (window.Core) et dans Node (require) pour les tests.
 * ===================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

/* ---------- Utilitaires ---------- */
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const pct = (v, t) => (v && t ? ((v / t) * 100).toFixed(1).replace('.', ',') : '0') + ' %';
const num = v => parseFloat(String(v).replace(',', '.'));
const randSeed = () => (typeof crypto !== 'undefined' && crypto.getRandomValues)
  ? crypto.getRandomValues(new Uint32Array(1))[0] : Math.floor(Math.random() * 4294967296);
const randFloat = () => randSeed() / 4294967296;

function mulberry32(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
/* Fisher-Yates ; la graine ne sert qu'à garder le même ordre entre deux rendus */
function shuffled(arr, seed) {
  const a = arr.slice(), r = mulberry32(seed);
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/* ---------- Parsing CSV (guillemets, retours à la ligne, ; ou ,) ---------- */
function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  let inq = false, commas = 0, semis = 0;
  for (const ch of text) {
    if (ch === '"') inq = !inq;
    else if (!inq) { if (ch === '\n') break; if (ch === ',') commas++; else if (ch === ';') semis++; }
  }
  const delim = semis > commas ? ';' : ',';
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true;
    else if (ch === delim) { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; rows.push(row); row = []; }
    else f += ch;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim() !== ''));
}

/* ---------- Détection des types, à partir des seules réponses ---------- */
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$|^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const TIME_RE = /^(\d{1,2}):(\d{2})(:\d{2})?$/;

/* Google Forms exporte "A, B" mais certains exports donnent "A;B" */
const SEPS = { semi: /\s*;\s*/, comma: /,\s*/ };
const splitBy = (v, kind) => v.split(SEPS[kind]).map(t => t.trim()).filter(Boolean);
const sepKind = values => values.filter(v => v.includes(';')).length >= values.filter(v => /,\s*\S/.test(v)).length ? 'semi' : 'comma';

/* 'semi' | 'comma' si la colonne ressemble à des cases à cocher, sinon null */
function multiInfo(values) {
  const n = values.length, D = new Set(values.map(norm)).size;
  for (const kind of ['semi', 'comma']) {
    const cells = values.filter(v => kind === 'semi' ? v.includes(';') : /,\s*\S/.test(v)).length;
    if (cells < Math.max(2, n * 0.12)) continue;
    const tokens = values.flatMap(v => splitBy(v, kind));
    const vocab = new Set(tokens.map(norm));
    if (!vocab.size || vocab.size > 40 || tokens.some(t => t.length > 45)) continue;
    const reuse = tokens.length / vocab.size;
    // ";" est sans ambiguïté ; avec "," on exige plus de combinaisons distinctes que d'options
    // (sinon "Oui, une seule fois" / "Oui, deux fois" serait pris pour des cases à cocher)
    if (kind === 'semi' ? reuse >= 1.3 : (reuse >= 2 && D > vocab.size)) return kind;
  }
  return null;
}

function detect(values) {
  const n = values.length;
  if (!n) return 'short';
  if (values.every(v => DATE_RE.test(v))) return 'date';
  if (values.every(v => TIME_RE.test(v))) return 'time';
  if (values.every(v => /^-?\d+([.,]\d+)?$/.test(v))) {
    const nums = values.map(num);
    return nums.every(Number.isInteger) && Math.min(...nums) >= 0 && Math.max(...nums) <= 10 ? 'scale' : 'number';
  }
  const distinct = new Set(values.map(norm));
  const maxLen = Math.max(...values.map(v => v.length));
  const avgLen = values.reduce((s, v) => s + v.length, 0) / n;
  if (multiInfo(values)) return 'multiple';
  if (distinct.size <= 10 && maxLen <= 60 && (distinct.size <= n * 0.45 || (n < 8 && distinct.size < n))) return 'single';
  if (avgLen > 70 || values.some(v => v.includes('\n'))) return 'paragraph';
  return 'short';
}

const TYPE_LABELS = {
  single: 'Choix unique', multiple: 'Cases à cocher', scale: 'Échelle / nombre',
  date: 'Date', time: 'Heure', number: 'Nombre', short: 'Réponse courte', paragraph: 'Paragraphe', grid: 'Grille'
};
const SELECTABLE = ['single', 'multiple', 'scale', 'date', 'time', 'number', 'short', 'paragraph'];

/* Échelles d'étiquettes connues : le CSV ne donne pas l'ordre des options */
const KNOWN_SCALES = [
  ['oui', 'non'],
  ['oui souvent', 'oui parfois', 'oui tres rarement', 'non jamais'],
  ['oui plus de 2 fois', 'oui deux fois', 'oui une seule fois', 'non jamais'],
  ['pas du tout', 'pas vraiment', 'un peu', 'plutot', 'tout a fait'],
  ['decevant', 'moyen', 'bien', 'excellent'],
  ['jamais', 'rarement', 'parfois', 'souvent', 'toujours'],
  ['non', 'plutot non', 'neutre', 'plutot oui', 'oui'],
  ['tres mauvais', 'mauvais', 'moyen', 'bon', 'tres bon', 'excellent'],
  ['pas du tout d accord', 'plutot pas d accord', 'ni d accord ni pas d accord', 'plutot d accord', 'tout a fait d accord']
];
function orderItems(items, byCount = true) {
  if (items.every(i => /^-?\d+([.,]\d+)?$/.test(i.label))) return items.sort((a, b) => num(a.label) - num(b.label));
  const keys = items.map(i => norm(i.label));
  const sc = KNOWN_SCALES.find(s => keys.every(k => s.includes(k)));
  if (sc) return items.sort((a, b) => sc.indexOf(norm(a.label)) - sc.indexOf(norm(b.label)));
  return byCount ? items.sort((a, b) => b.count - a.count) : items;
}

/* Comptage de valeurs ; "Lilas (#BF84DC)" => libellé "Lilas" + couleur */
function tally(list) {
  const map = new Map();
  list.forEach(raw => {
    const hex = (raw.match(/#[0-9a-fA-F]{6}\b/) || [null])[0];
    const label = raw.replace(/\s*\(?\s*#[0-9a-fA-F]{6}\s*\)?\s*$/, '').trim() || raw;
    const key = norm(label);
    if (!map.has(key)) map.set(key, { label, color: hex, count: 0 });
    const it = map.get(key); it.count++; if (hex && !it.color) it.color = hex;
  });
  return [...map.values()];
}

/* ---------- Questions ---------- */
const META_RE = /^(horodat|timestamp|adresse e ?-?mail|e-?mail|email|score)/i;
const GRID_RE = /^(.*?)\s*\[(.+)\]\s*$/;

/* Vocabulaire global : les options des questions à cases à cocher (ex. la liste des membres)
 * servent à reconnaître les autres questions dont les réponses sont des éléments de cette même liste. */
function applyVocab(qs) {
  const V = new Set();
  qs.filter(q => q.kind === 'col' && !q.meta && q.type === 'multiple').forEach(q =>
    q.values.flatMap(v => splitBy(v, q.sep)).forEach(t => V.add(norm(t))));
  if (V.size < 6) return;
  qs.filter(q => q.kind === 'col' && !q.meta && ['short', 'single'].includes(q.type) && q.values.length >= 3).forEach(q => {
    const kind = q.values.some(v => v.includes(';')) ? 'semi' : null;
    const toks = q.values.flatMap(v => kind ? splitBy(v, kind) : [v.trim()]);
    if (toks.filter(t => V.has(norm(t))).length / toks.length >= 0.8) {
      q.detected = q.type = kind ? 'multiple' : 'single'; q.sep = kind || undefined; q.fromVocab = true;
    }
  });
}

function buildQuestions(header, data) {
  const qs = [], used = new Set();
  const col = i => data.map(r => (r[i] || '').trim()).filter(Boolean);
  header.forEach((h, i) => {
    if (used.has(i)) return;
    const m = h.match(GRID_RE);
    if (m) {
      const sibs = header.map((x, j) => [x.match(GRID_RE), j]).filter(([mm]) => mm && mm[1] === m[1]);
      if (sibs.length >= 2) {
        sibs.forEach(([, j]) => used.add(j));
        qs.push({ kind: 'grid', title: m[1], key: 'grid:' + m[1], cols: sibs.map(([mm, j]) => ({ label: mm[2], values: col(j) })) });
        return;
      }
    }
    qs.push({ kind: 'col', title: h, key: 'col:' + h, meta: META_RE.test(h.trim()), values: col(i) });
  });
  qs.forEach((q, i) => {
    q.id = i; q.seed = randSeed();
    q.detected = q.kind === 'grid' ? 'grid' : detect(q.values);
    q.type = q.detected;
    q.n = q.kind === 'grid' ? Math.max(...q.cols.map(c => c.values.length)) : q.values.length;
    if (q.detected === 'multiple') q.sep = multiInfo(q.values) || sepKind(q.values);
  });
  applyVocab(qs);
  return qs;
}

/* ---------- Options : le CSV ne contient que les réponses données ---------- */
const rawChoices = q => q.type === 'multiple' ? q.values.flatMap(v => splitBy(v, q.sep || sepKind(q.values))) : q.values;

/* Options déduites : deux questions qui partagent un gros vocabulaire se complètent mutuellement
 * (seulement avec des options vues dans au moins 2 questions). */
function computeInference(questions) {
  const info = questions.filter(q => q.kind === 'col' && (q.type === 'single' || q.type === 'multiple')).map(q => {
    const m = new Map(); tally(rawChoices(q)).forEach(t => m.set(norm(t.label), t.label)); return { q, m };
  });
  questions.forEach(q => { q.inferred = null; });
  const freq = new Map(); info.forEach(({ m }) => m.forEach((_, k) => freq.set(k, (freq.get(k) || 0) + 1)));
  info.forEach(({ q, m }) => {
    if (m.size < 4) return;
    const union = new Map(m); let used = false;
    info.forEach(o => {
      if (o.q === q || o.m.size < 6) return;
      let shared = 0; m.forEach((_, k) => { if (o.m.has(k)) shared++; });
      if (shared >= 0.6 * m.size) o.m.forEach((l, k) => { if (!union.has(k) && freq.get(k) >= 2) { union.set(k, l); used = true; } });
    });
    if (used) q.inferred = [...union.values()].sort((a, b) => a.localeCompare(b, 'fr'));
  });
}

/* Options affichées d'un choix unique / multiple : [{label, color, count}] */
function buildItems(q) {
  const items = tally(rawChoices(q));
  const declared = q.options || q.inferred;
  if (!declared) {
    const ks = items.map(i => norm(i.label));
    if (q.type === 'single' && items.length === 1 && (ks[0] === 'oui' || ks[0] === 'non')) items.push({ label: ks[0] === 'oui' ? 'Non' : 'Oui', color: null, count: 0 });
    return orderItems(items);
  }
  const map = new Map(items.map(i => [norm(i.label), i])), out = [];
  declared.forEach(l => { const t = tally([l])[0]; if (!t) return; const k = norm(t.label); out.push(map.get(k) || { label: t.label, color: t.color, count: 0 }); map.delete(k); });
  map.forEach(i => out.push(i));
  return out;
}

/* ---------- Données pour les autres types de graphiques ---------- */
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const DAYS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];

function scaleData(values) {
  const nums = values.map(num).filter(v => !isNaN(v));
  const lo = Math.min(...nums), hi = Math.max(...nums);
  const from = lo <= 1 ? Math.min(lo, 1) : lo, to = hi <= 5 ? 5 : hi;
  const counts = {}; nums.forEach(v => counts[v] = (counts[v] || 0) + 1);
  const range = []; for (let v = from; v <= to; v++) range.push(v);
  const sorted = [...nums].sort((a, b) => a - b);
  return { range, counts, n: nums.length, mean: nums.reduce((a, b) => a + b, 0) / nums.length, median: sorted[Math.floor(sorted.length / 2)], min: sorted[0], max: sorted[sorted.length - 1] };
}

function parseDate(v) {
  const m = v.match(DATE_RE); if (!m) return null;
  return m[1] ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(+m[6], +m[5] - 1, +m[4]);
}
const p2 = n => String(n).padStart(2, '0');
function dateGroups(q) {
  const groups = new Map();
  q.values.map(parseDate).filter(Boolean).sort((a, b) => a - b).forEach(d => {
    const k = d.getFullYear() * 100 + d.getMonth();
    if (!groups.has(k)) groups.set(k, { label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, days: new Map() });
    const g = groups.get(k).days, day = d.getDate();
    g.set(day, { key: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(day)}`, text: `${DAYS[d.getDay()]} ${day}`, count: (g.get(day)?.count || 0) + 1 });
  });
  return [...groups.values()].map(g => ({ label: g.label, days: [...g.days.values()] }));
}

function timeItems(values) {
  const map = new Map();
  values.forEach(v => { const m = v.match(TIME_RE); const k = m ? `${m[1].padStart(2, '0')}:${m[2]}` : v; map.set(k, (map.get(k) || 0) + 1); });
  return [...map.entries()].sort().map(([label, count]) => ({ label, count }));
}

function gridData(q) {
  const labels = orderItems(tally(q.cols.flatMap(c => c.values)), true);
  const keys = labels.map(l => norm(l.label));
  const rows = q.cols.map(c => {
    const t = tally(c.values);
    return { label: c.label, cnt: keys.map(k => (t.find(x => norm(x.label) === k) || { count: 0 }).count), tot: c.values.length };
  });
  return { labels, rows };
}

const textList = (q, shuffleOn) => shuffleOn ? shuffled(q.values, q.seed) : q.values;

/* ---------- Mode dévoilement ---------- */
/* Éléments dévoilables d'une question, dans l'ordre d'affichage (clés = chaînes) */
function revealUnits(q, shuffleOn) {
  switch (q.type) {
    case 'single': case 'multiple': return buildItems(q).map(i => norm(i.label));
    case 'scale': return scaleData(q.values).range.map(String);
    case 'date': return dateGroups(q).flatMap(g => g.days.map(d => d.key));
    case 'time': return timeItems(q.values).map(i => i.label);
    case 'grid': return q.cols.map(c => c.label);
    default: return textList(q, shuffleOn).map((_, i) => String(i));
  }
}
/* Prochain élément à dévoiler parmi les masqués : 'random' | 'first' | 'last' (null si tout est visible) */
function pickReveal(keys, revealed, mode, rnd = Math.random) {
  const hidden = keys.filter(k => !revealed.has(k));
  if (!hidden.length) return null;
  if (mode === 'first') return hidden[0];
  if (mode === 'last') return hidden[hidden.length - 1];
  return hidden[Math.min(hidden.length - 1, Math.floor(rnd() * hidden.length))];
}

/* ---------- Projets (persistance locale) ---------- */
function projectId(text) {            // FNV-1a 32 bits : même CSV => même projet
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return 'p' + h.toString(16).padStart(8, '0') + text.length.toString(36);
}
/* Réglages modifiés par l'utilisateur (types corrigés, listes d'options) */
function collectSettings(questions) {
  const types = {}, options = {};
  questions.forEach(q => {
    if (q.kind === 'col' && q.type !== q.detected) types[q.key] = q.type;
    if (Array.isArray(q.options)) options[q.key] = q.options;
  });
  return { types, options };
}
function applySettings(questions, s) {
  if (!s) return;
  questions.forEach(q => {
    if (q.kind === 'col' && s.types && SELECTABLE.includes(s.types[q.key])) q.type = s.types[q.key];
    if (s.options && Array.isArray(s.options[q.key])) q.options = s.options[q.key].map(String);
  });
}

return {
  norm, pct, num, randSeed, randFloat, mulberry32, shuffled, parseCSV,
  DATE_RE, TIME_RE, SEPS, splitBy, sepKind, multiInfo, detect, TYPE_LABELS, SELECTABLE, KNOWN_SCALES,
  orderItems, tally, META_RE, applyVocab, buildQuestions, rawChoices, computeInference, buildItems,
  MONTHS, DAYS, scaleData, parseDate, dateGroups, timeItems, gridData, textList,
  revealUnits, pickReveal, projectId, collectSettings, applySettings
};
});
