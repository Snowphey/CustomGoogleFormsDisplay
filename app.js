(() => {
'use strict';
const C = window.Core;
const { norm, pct, TYPE_LABELS, SELECTABLE, buildItems } = C;

/* =====================================================================
 *  Utilitaires d'interface
 * ===================================================================== */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nl2br = s => esc(s).replace(/\n/g, '<br>');
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
const PIE = ['#3366cc','#dc3912','#ff9900','#109618','#990099','#0099c6','#dd4477','#66aa00','#b82e2e','#316395','#994499','#22aa99','#aaaa11','#6633cc','#e67300','#8b0707','#651067','#329262','#5574a6','#3b3eac','#b77322','#16d620','#b91383','#f4359e','#9c5935','#a9c413','#2a778d','#668d1c','#bea413','#0c5922','#743411'];
const THEMES = ['#673ab7', '#ffb300', '#4285f4', '#009688', '#4caf50', '#ff9800', '#ff5722', '#db4437', '#607d8b'];
const FONT = 'Roboto, Segoe UI, Arial, sans-serif';
const GREY = '#dadce0';

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } }
};

/* =====================================================================
 *  Projets enregistrés localement (IndexedDB) : le CSV + les réglages modifiés
 * ===================================================================== */
const DB = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    try {
      const r = indexedDB.open('cgfd', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('projects', { keyPath: 'id' });
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  }));
  const tx = (mode, fn) => open().then(db => new Promise((res, rej) => {
    const t = db.transaction('projects', mode), req = fn(t.objectStore('projects'));
    t.oncomplete = () => res(req ? req.result : undefined); t.onerror = () => rej(t.error);
  }));
  return {
    all: () => tx('readonly', s => s.getAll()).then(a => a || []).catch(() => []),
    get: id => tx('readonly', s => s.get(id)).catch(() => undefined),
    put: p => tx('readwrite', s => s.put(p)).catch(() => undefined),
    del: id => tx('readwrite', s => s.delete(id)).catch(() => undefined)
  };
})();

/* =====================================================================
 *  Etat
 * ===================================================================== */
const state = {
  screen: 'landing', fileName: '', title: '', questions: [], respondents: 0,
  view: 'summary', current: 0, theme: store.get('cgfd-theme', THEMES[0]),
  shuffle: store.get('cgfd-shuffle', true), hideMeta: store.get('cgfd-hidemeta', true),
  expanded: {}, editing: {},
  revealMode: store.get('cgfd-reveal', false), revealOrder: store.get('cgfd-reveal-order', 'random'), reveal: {},
  project: null, projects: []
};

let saveTimer;
function saveProject() {
  const p = state.project; if (!p) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => DB.put({
    id: p.id, title: state.title, fileName: p.fileName, csv: p.csv, createdAt: p.createdAt, updatedAt: Date.now(),
    respondents: state.respondents, nQuestions: state.questions.filter(q => !q.meta).length,
    settings: { ...C.collectSettings(state.questions), theme: state.theme }
  }), 250);
}
async function refreshProjects() {
  state.projects = (await DB.all()).sort((a, b) => b.updatedAt - a.updatedAt);
  if (state.screen === 'landing') render();
}

function loadCSV(text, fileName, { project = null, persist = true } = {}) {
  const rows = C.parseCSV(text);
  if (rows.length < 2) { alert('Ce fichier ne contient pas de réponses.'); return; }
  const header = rows[0].map(h => h.trim()), data = rows.slice(1);
  state.respondents = data.length;
  state.questions = C.buildQuestions(header, data);
  if (project) C.applySettings(state.questions, project.settings);
  C.computeInference(state.questions);
  state.title = (project && project.title) || fileName.replace(/\.csv$/i, '').replace(/[-_]+/g, ' ');
  if (project && project.settings && project.settings.theme) state.theme = project.settings.theme;
  state.project = persist ? { id: (project && project.id) || C.projectId(text), createdAt: (project && project.createdAt) || Date.now(), fileName, csv: text } : null;
  state.view = 'summary'; state.current = 0; state.expanded = {}; state.editing = {}; state.reveal = {}; state.screen = 'app';
  render();
  saveProject();
}
/* Import d'un fichier : si ce CSV a déjà été ouvert, on retrouve ses réglages */
async function openCSV(text, fileName) {
  const existing = await DB.get(C.projectId(text));
  loadCSV(text, fileName, { project: existing || null });
}
const visible = () => state.questions.filter(q => !(q.meta && state.hideMeta));
const currentQ = () => visible()[Math.min(state.current, visible().length - 1)];

/* =====================================================================
 *  Mode dévoilement
 * ===================================================================== */
const revealed = q => state.reveal[q.id] || (state.reveal[q.id] = new Set());
const revealActive = () => state.view === 'question' && state.revealMode;
const hider = q => revealActive() ? (k => !revealed(q).has(k)) : (() => false);
function resetReveal(q) { state.reveal[q.id] = new Set(); }
function revealNext() {
  const q = currentQ(); if (!q) return;
  const k = C.pickReveal(C.revealUnits(q, state.shuffle), revealed(q), state.revealOrder, C.randFloat);
  if (k !== null) revealed(q).add(k);
  render();
}

/* =====================================================================
 *  Icônes
 * ===================================================================== */
const ICON = {
  shuffle: '<svg viewBox="0 0 24 24"><path d="M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>',
  file: '<svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm-1 7V3.5L18.5 9H13z"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><path d="M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11v14z"/></svg>'
};

/* =====================================================================
 *  Graphiques (SVG, style Google Forms)
 * ===================================================================== */
const svgOpen = (W, H, extra = '') => `<svg class="chart copyable" viewBox="0 0 ${W} ${H}" width="100%" ${extra} font-family="${FONT}" data-w="${W}" data-h="${H}">`;
const niceStep = max => max <= 6 ? 1 : max <= 12 ? 2 : max <= 30 ? 5 : Math.ceil(max / 6 / 10) * 10;
const keyOf = it => it.key !== undefined ? it.key : norm(it.label);

function renderBars(items, total, hid = () => false) {
  const rowH = 22, top = 8, bottom = 30, W = 720, right = 110;
  const shown = items.filter(i => !hid(keyOf(i)));
  const left = Math.min(230, Math.round(Math.max(3, ...shown.map(i => i.label.length)) * 6.6) + 20);
  const plotW = W - left - right, H = top + items.length * rowH + bottom;
  const max = Math.max(...shown.map(i => i.count), 1), step = niceStep(max), axisMax = Math.ceil(max / step) * step;
  const x = v => left + (v / axisMax) * plotW;
  let g = '';
  for (let t = 0; t <= axisMax; t += step) g += `<line x1="${x(t)}" x2="${x(t)}" y1="${top}" y2="${H - bottom}" stroke="${t ? '#e8eaed' : '#202124'}"/><text x="${x(t)}" y="${H - 10}" text-anchor="middle" font-size="12" fill="#5f6368">${t}</text>`;
  items.forEach((it, i) => {
    const cy = top + i * rowH + rowH / 2;
    if (hid(keyOf(it))) { g += `<text x="${left - 8}" y="${cy + 4}" text-anchor="end" font-size="12" fill="#bdc1c6">???</text>`; return; }
    const w = (it.count / axisMax) * plotW, p = pct(it.count, total);
    g += `<g class="hit" data-tl="${esc(it.label)}" data-tv="${esc(`Nombre : <b>${it.count}</b> (${p})`)}">
      <rect x="0" y="${cy - rowH / 2}" width="${W}" height="${rowH}" fill="transparent"/>
      <text x="${left - 8}" y="${cy + 4}" text-anchor="end" font-size="12" fill="#202124">${esc(it.label.length > 34 ? it.label.slice(0, 33) + '…' : it.label)}</text>
      ${it.count ? `<rect x="${left}" y="${cy - 6}" width="${w}" height="12" fill="${it.color || 'var(--accent)'}"/>` : ''}
      <line x1="${left + w}" x2="${left + w + 8}" y1="${cy}" y2="${cy}" stroke="#5f6368"/>
      <text x="${left + w + 11}" y="${cy + 4}" font-size="12" fill="#202124">${it.count} (${p})</text></g>`;
  });
  return `${svgOpen(W, H)}${g}</svg>`;
}

/* Camembert + légende répartie sur plusieurs colonnes ; l'ensemble est centré dans la carte */
function renderPie(items, total, q, hid = () => false) {
  const r = 96, lh = 22, PER = 8, n = items.length;
  const rows = n <= PER ? n : Math.ceil(n / Math.ceil(n / PER)), cols = Math.ceil(n / rows);
  const hidden = items.map(it => hid(keyOf(it)));
  const maxLen = Math.min(44, Math.max(3, ...items.map((it, i) => hidden[i] ? 3 : it.label.length)));
  const colW = Math.round(maxLen * 7 + 32);
  const H = Math.max(2 * r + 28, rows * lh + 24), cy = H / 2, cx = 20 + r, lx0 = cx + r + 36, W = lx0 + cols * colW + 12;
  const colors = items.map((it, i) => it.color || PIE[i % PIE.length]);
  const sum = items.reduce((s, i) => s + i.count, 0) || 1;
  // segments : options visibles puis, regroupées en une seule part grise, les options masquées
  const segs = items.map((it, i) => ({ it, i })).filter(o => !hidden[o.i] && o.it.count > 0)
    .map(({ it, i }) => ({ count: it.count, fill: colors[i], tl: it.label, tv: `<b>${it.count} (${pct(it.count, total)})</b>`, label: true }));
  const hidSum = items.reduce((s, it, i) => s + (hidden[i] ? it.count : 0), 0);
  if (hidSum > 0) segs.push({ count: hidSum, fill: GREY, tl: 'Options masquées', tv: '?', label: false });
  let a = -Math.PI / 2, shapes = ''; const placed = [];
  segs.forEach(sg => {
    const ang = (sg.count / sum) * Math.PI * 2, mid = a + ang / 2, solo = segs.length === 1;
    const x1 = cx + r * Math.cos(a), y1 = cy + r * Math.sin(a); a += ang;
    const x2 = cx + r * Math.cos(a), y2 = cy + r * Math.sin(a);
    const shape = solo ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${sg.fill}"/>`
      : `<path d="M${cx} ${cy}L${x1.toFixed(2)} ${y1.toFixed(2)}A${r} ${r} 0 ${ang > Math.PI ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}Z" fill="${sg.fill}" stroke="#fff" stroke-width="1"/>`;
    const p = sg.count / sum * 100, rr = solo ? 0 : .66 * r, lx = cx + rr * Math.cos(mid), ly = cy + rr * Math.sin(mid);
    const crowded = placed.some(([px, py]) => Math.hypot(px - lx, py - ly) < 30);   // évite le chevauchement des petites parts
    const show = sg.label && p >= 4 && !crowded; if (show) placed.push([lx, ly]);
    const lab = show ? `<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="middle" font-size="13" font-weight="500" fill="#fff">${p.toFixed(1).replace('.', ',')}%</text>` : '';
    const mv = solo ? [0, 0] : [Math.cos(mid) * 9, Math.sin(mid) * 9];
    shapes += `<g class="slice hit" style="--dx:${mv[0].toFixed(1)}px;--dy:${mv[1].toFixed(1)}px" data-tl="${esc(sg.tl)}" data-tv="${esc(sg.tv)}">${shape}${lab}</g>`;
  });
  const legend = items.map((it, k) => {
    const x = lx0 + Math.floor(k / rows) * colW, y = cy - (rows * lh) / 2 + (k % rows) * lh + 15;
    const t = hidden[k] ? '???' : (it.label.length > 44 ? it.label.slice(0, 43) + '…' : it.label);
    return `<g><circle cx="${x}" cy="${y - 4}" r="5.5" fill="${hidden[k] ? GREY : colors[k]}"/><text x="${x + 14}" y="${y}" font-size="13" fill="${hidden[k] ? '#bdc1c6' : '#202124'}">${esc(t)}</text></g>`;
  }).join('');
  return `${svgOpen(W, H, `style="max-width:${W}px;display:block;margin:0 auto"`)}${shapes}${legend}</svg>`;
}

function renderScale(q, hid = () => false) {
  const d = C.scaleData(q.values), { range, counts } = d;
  const shown = range.filter(v => !hid(String(v)));
  const max = Math.max(...shown.map(v => counts[v] || 0), 1), step = niceStep(max), axisMax = Math.ceil(max / step) * step;
  const W = 720, H = 260, left = 40, right = 16, top = 22, bottom = 34, plotW = W - left - right, plotH = H - top - bottom;
  const y = v => top + plotH - (v / axisMax) * plotH, slot = plotW / range.length, bw = Math.min(90, slot * .84);
  let g = '';
  for (let t = 0; t <= axisMax; t += step) g += `<line x1="${left}" x2="${W - right}" y1="${y(t)}" y2="${y(t)}" stroke="${t ? '#e8eaed' : '#202124'}"/><text x="${left - 8}" y="${y(t) + 4}" text-anchor="end" font-size="12" fill="#5f6368">${t}</text>`;
  range.forEach((v, i) => {
    const c = counts[v] || 0, cx = left + slot * i + slot / 2, p = pct(c, d.n), isHid = hid(String(v));
    const xl = `<text x="${cx}" y="${H - 12}" text-anchor="middle" font-size="13" fill="#202124">${v}</text>`;
    if (isHid) { g += `${xl}<text x="${cx}" y="${y(0) - 6}" text-anchor="middle" font-size="12" fill="#bdc1c6">?</text>`; return; }
    g += `<g class="hit" data-tl="Valeur ${v}" data-tv="${esc(`Nombre : <b>${c}</b> (${p})`)}">
      <rect x="${cx - slot / 2}" y="${top}" width="${slot}" height="${plotH}" fill="transparent"/>
      ${c ? `<rect x="${cx - bw / 2}" y="${y(c)}" width="${bw}" height="${plotH + top - y(c)}" fill="var(--accent)"/>` : ''}
      <text x="${cx}" y="${y(c) - 6}" text-anchor="middle" font-size="12" fill="#202124">${c} (${p})</text>${xl}</g>`;
  });
  const stats = shown.length === range.length
    ? `<div class="stat-row"><div class="stat"><b>${d.mean.toFixed(2).replace('.', ',')}</b><span>Moyenne</span></div><div class="stat"><b>${d.median}</b><span>Médiane</span></div></div>` : '';
  return `${stats}${svgOpen(W, H)}${g}</svg>`;
}

function renderNumber(q) {
  const d = C.scaleData(q.values), f = v => (Math.round(v * 100) / 100).toString().replace('.', ',');
  return `<div class="stat-row">${[['Min', d.min], ['Moyenne', d.mean], ['Médiane', d.median], ['Max', d.max]].map(([l, v]) => `<div class="stat"><b>${f(v)}</b><span>${l}</span></div>`).join('')}</div>`;
}

function renderDates(q, hid = () => false) {
  return `<div class="dates">${C.dateGroups(q).map(g => `<div class="month"><div class="m">${g.label}</div><div class="chips">${g.days.map(d =>
    hid(d.key) ? `<span class="chip ghost">?</span>`
      : `<span class="chip" data-tl="${esc(d.text + ' ' + g.label)}" data-tv="${esc(`<b>${d.count}</b> ${d.count > 1 ? 'votes' : 'vote'}`)}">${d.text}${d.count > 1 ? `<small>×${d.count}</small>` : ''}</span>`).join('')}</div></div>`).join('')}</div>`;
}

function renderGrid(q, hid = () => false) {
  const { labels, rows } = C.gridData(q);
  return `<div class="grid-wrap"><table class="grid"><thead><tr><th></th>${labels.map(l => `<th>${esc(l.label)}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(r => hid(r.label)
      ? `<tr><th class="r">${esc(r.label)}</th>${labels.map(() => `<td class="ghost">?</td>`).join('')}</tr>`
      : `<tr><th class="r">${esc(r.label)}</th>${r.cnt.map((c, ci) => {
        const p = r.tot ? c / r.tot : 0;
        return `<td data-tl="${esc(r.label + ' — ' + labels[ci].label)}" data-tv="${esc(`<b>${c}</b> (${pct(c, r.tot)})`)}" style="background:color-mix(in srgb, var(--accent) ${Math.round(p * 85)}%, #fff);color:${p > .45 ? '#fff' : 'var(--text)'}">${c}<small>${pct(c, r.tot)}</small></td>`;
      }).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function renderText(q, large, hid = () => false) {
  const list = C.textList(q, state.shuffle);
  const limit = large ? list.length : (state.expanded[q.id] ? list.length : 8);
  return `<div class="answers">${list.slice(0, limit).map((v, i) => hid(String(i))
    ? `<div class="ans ghost">•••</div>` : `<div class="ans${large ? ' lg' : ''}">${nl2br(v)}</div>`).join('')}</div>
    ${list.length > limit ? `<div class="more"><button data-act="expand" data-id="${q.id}">Afficher les ${list.length - limit} autres réponses</button></div>` : ''}`;
}

function renderBody(q, large) {
  const hid = hider(q);
  switch (q.type) {
    case 'single': return renderPie(buildItems(q), q.n, q, hid);
    case 'multiple': return renderBars(buildItems(q), q.n, hid);
    case 'scale': return renderScale(q, hid);
    case 'number': return (revealActive() && C.revealUnits(q, state.shuffle).some(hid) ? '' : renderNumber(q)) + renderText(q, large, hid);
    case 'date': return renderDates(q, hid);
    case 'time': return renderBars(C.timeItems(q.values).map(i => ({ ...i, key: i.label })), q.n, hid);
    case 'grid': return renderGrid(q, hid);
    default: return renderText(q, large, hid);
  }
}

function optsEditor(q) {
  const cur = (q.options || buildItems(q).map(i => i.label)).join('\n');
  return `<div class="editor"><label>Liste des options (une par ligne, dans l'ordre voulu). Le CSV ne les contient pas : ajoutez celles qui n'ont reçu aucune réponse.</label>
    <textarea id="opts-${q.id}" rows="${Math.min(14, cur.split('\n').length + 2)}">${esc(cur)}</textarea>
    <div class="ed-actions"><button class="btn primary" data-act="opts-save" data-id="${q.id}">Appliquer</button><button class="btn" data-act="opts-sort" data-id="${q.id}">Trier A→Z</button><button class="btn" data-act="opts-reset" data-id="${q.id}">Réinitialiser</button><button class="btn" data-act="opts-cancel" data-id="${q.id}">Annuler</button></div></div>`;
}

function renderCard(q, large) {
  const isText = ['short', 'paragraph', 'number'].includes(q.type);
  const auto = q.type === q.detected && q.kind === 'col';
  const veil = revealActive() && revealed(q).size === 0;
  const nUnits = revealActive() ? C.revealUnits(q, state.shuffle).length : 0;
  return `<section class="card q" data-qid="${q.id}">
    <div class="q-top">
      <div><h3>${esc(q.title)}</h3><div class="count">${plural(q.n, 'réponse')}${q.n < state.respondents ? ` sur ${state.respondents}` : ''}</div></div>
      <div class="q-tools">
        ${['single', 'multiple', 'scale'].includes(q.type) && !veil ? `<button class="link-btn" data-act="copy" data-id="${q.id}" title="Copier le graphique en image">${ICON.copy}<span>Copier le graphique</span></button>` : ''}
        ${['single', 'multiple'].includes(q.type) ? `<button class="icon-btn" data-act="edit-opts" data-id="${q.id}" title="Modifier la liste des options">${ICON.edit}</button>` : ''}
        ${isText && state.shuffle ? `<button class="icon-btn" title="Mélanger à nouveau" data-act="reshuffle" data-id="${q.id}">${ICON.shuffle}</button>` : ''}
        ${q.kind === 'grid' ? `<span class="auto-tag">Grille détectée</span>` : `
        <select class="type-select" data-act="type" data-id="${q.id}" title="${auto ? 'Type détecté automatiquement — modifiable' : 'Type modifié manuellement'}">
          ${SELECTABLE.map(t => `<option value="${t}" ${t === q.type ? 'selected' : ''}>${TYPE_LABELS[t]}${t === q.detected ? ' · auto' : ''}</option>`).join('')}
        </select>`}
      </div>
    </div>
    ${state.editing[q.id] ? optsEditor(q) : ''}
    ${!state.editing[q.id] && !veil && ['single', 'multiple'].includes(q.type) && !q.options && q.inferred ? `<div class="note">Options à 0 réponse complétées depuis d'autres questions. <button class="link-btn sm" data-act="edit-opts" data-id="${q.id}">Modifier</button></div>` : ''}
    ${veil ? `<div class="reveal-empty"><div class="big">🙈</div><div>Réponses masquées — ${plural(nUnits, nUnits > 1 && ['short', 'paragraph', 'number'].includes(q.type) ? 'réponse' : 'élément')} à dévoiler</div><button class="btn primary" data-act="reveal-next">Dévoiler</button></div>`
      : `<div class="q-body">${renderBody(q, large)}</div>`}
  </section>`;
}

/* =====================================================================
 *  Ecrans
 * ===================================================================== */
const fmtDate = ts => new Date(ts).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

function projectsList() {
  if (!state.projects.length) return '';
  return `<div class="card projects"><h3>Projets enregistrés</h3>
    ${state.projects.map(p => `<div class="proj">
      <button class="proj-main" data-act="open-project" data-pid="${esc(p.id)}"><b>${esc(p.title)}</b><span>${plural(p.respondents, 'réponse')} · ${plural(p.nQuestions, 'question')} · modifié le ${fmtDate(p.updatedAt)}</span></button>
      <button class="link-btn sm danger" data-act="delete-project" data-pid="${esc(p.id)}" title="Supprimer ce projet de ce navigateur">Supprimer</button></div>`).join('')}
  </div>`;
}

function landing() {
  return `<div class="landing">
    <div class="brand"><div class="logo"></div><span>CustomGoogleFormsDisplay</span></div>
    <div class="card title-card">
      <h1>Lire les réponses d'un formulaire</h1>
      <p class="lead">Déposez l'export CSV de Google Forms : les types de questions sont devinés à partir des réponses, et chaque question est mélangée séparément pour garder l'anonymat.</p>
      <div class="drop" id="drop"><strong>Déposez le CSV des réponses ici</strong><span>ou</span>
        <div class="actions"><button class="btn primary" data-act="pick">Choisir un fichier</button><button class="btn" data-act="demo">Essayer avec un exemple</button></div>
        <input type="file" id="file" accept=".csv,text/csv" hidden>
      </div>
    </div>
    ${projectsList()}
    <div class="card options">
      <label><input type="checkbox" data-act="opt-shuffle" ${state.shuffle ? 'checked' : ''}><span>Mélanger les réponses question par question<small>L'ordre des lignes du CSV n'est jamais affiché : impossible de recouper deux réponses d'une même personne.</small></span></label>
      <label><input type="checkbox" data-act="opt-meta" ${state.hideMeta ? 'checked' : ''}><span>Masquer horodatage et adresses e-mail<small>Colonnes « Horodateur », « Adresse e-mail »… ignorées par défaut.</small></span></label>
    </div>
    <div class="privacy"><span>🔒</span><span>Tout reste dans votre navigateur : rien n'est envoyé. Les projets (CSV + réglages) sont enregistrés localement dans ce navigateur, sans chiffrement : supprimez-les ici quand vous n'en avez plus besoin.</span></div>
  </div>`;
}

function topbar() {
  return `<header class="topbar">
    <div class="logo"></div>
    <input class="ttl" value="${esc(state.title)}" data-act="title" aria-label="Titre">
    <span class="pill ${state.shuffle ? '' : 'off'}">${state.shuffle ? '🛡 Anonymisé · mélangé par question' : '⚠ Ordre d\'origine'}</span>
    ${state.project ? `<span class="saved" title="Enregistré localement dans ce navigateur">● Enregistré</span>` : ''}
    <div class="spacer"></div>
    <div class="swatches">${THEMES.map(c => `<button class="sw ${c === state.theme ? 'on' : ''}" style="background:${c}" data-act="theme" data-c="${c}" title="Couleur du thème"></button>`).join('')}</div>
    <button class="tool" data-act="shuffle-all">${ICON.shuffle}<span>Tout mélanger</span></button>
    <button class="tool" data-act="new">${ICON.file}<span>Projets</span></button>
  </header>`;
}

function revealBar(q) {
  const keys = C.revealUnits(q, state.shuffle), n = revealed(q).size;
  return `<div class="card reveal-bar">
    <label class="switch"><input type="checkbox" data-act="reveal-mode" ${state.revealMode ? 'checked' : ''}><span>Mode dévoilement</span></label>
    ${state.revealMode ? `
      <button class="btn primary" data-act="reveal-next" ${n >= keys.length ? 'disabled' : ''}>Dévoiler <kbd>Espace</kbd></button>
      <span class="count">${n} / ${keys.length}</span>
      <label class="inline">Parmi les masqués :
        <select data-act="reveal-order">
          ${[['random', 'au hasard'], ['first', 'les premiers'], ['last', 'les derniers']].map(([v, l]) => `<option value="${v}" ${state.revealOrder === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></label>
      <span class="spacer"></span>
      <button class="btn" data-act="reveal-all" ${n >= keys.length ? 'disabled' : ''}>Tout dévoiler</button>
      <button class="btn" data-act="reveal-reset" ${n === 0 ? 'disabled' : ''}>Tout masquer</button>` : ''}
  </div>`;
}

function app() {
  const qs = visible();
  const head = `<div class="card head">
      <div class="row"><h2>${plural(state.respondents, 'réponse')}</h2></div>
      <div class="tabs"><button class="tab ${state.view === 'summary' ? 'on' : ''}" data-act="view" data-v="summary">Résumé</button><button class="tab ${state.view === 'question' ? 'on' : ''}" data-act="view" data-v="question">Question</button></div>
    </div>`;
  let body = '';
  if (state.view === 'summary') body = qs.map(q => renderCard(q, false)).join('');
  else {
    const i = Math.min(state.current, qs.length - 1), q = qs[i];
    body = `<div class="card qnav"><button class="nav-btn" data-act="prev" ${i === 0 ? 'disabled' : ''} aria-label="Précédente">‹</button>
      <select data-act="jump">${qs.map((x, k) => `<option value="${k}" ${k === i ? 'selected' : ''}>${k + 1}. ${esc(x.title.slice(0, 80))}</option>`).join('')}</select>
      <span class="count">${i + 1} / ${qs.length}</span>
      <button class="nav-btn" data-act="next" ${i === qs.length - 1 ? 'disabled' : ''} aria-label="Suivante">›</button></div>
      ${revealBar(q)}
      ${renderCard(q, true)}
      <div class="hint"><kbd>←</kbd> <kbd>→</kbd> changer de question · <kbd>M</kbd> mélanger${state.revealMode ? ' · <kbd>Espace</kbd> dévoiler' : ''}</div>`;
  }
  return topbar() + `<main class="page">${head}${body}</main>`;
}

const $root = document.getElementById('root');
function render() {
  document.documentElement.style.setProperty('--accent', state.theme);
  const keepScroll = window.scrollY;
  const tipEl = document.getElementById('tip'); if (tipEl) tipEl.style.display = 'none';
  $root.innerHTML = state.screen === 'landing' ? landing() : app();
  document.title = state.screen === 'landing' ? 'CustomGoogleFormsDisplay' : state.title + ' – Réponses';
  if (state.screen === 'app') window.scrollTo(0, keepScroll);
}

/* =====================================================================
 *  Evénements
 * ===================================================================== */
function readFile(file) {
  file.arrayBuffer().then(buf => {
    let t = new TextDecoder('utf-8').decode(buf);
    if (t.includes('�')) t = new TextDecoder('windows-1252').decode(buf);   // export Excel
    openCSV(t, file.name);
  });
}
const setOptions = (q, lines) => { if (lines) q.options = lines; else delete q.options; resetReveal(q); state.editing[q.id] = false; saveProject(); render(); };

document.addEventListener('click', e => {
  const t = e.target.closest('[data-act]'); if (!t) return;
  const act = t.dataset.act, id = +t.dataset.id, qs = visible();
  if (act === 'pick') document.getElementById('file').click();
  else if (act === 'demo') loadCSV(window.SAMPLE_CSV, 'Soirée de fin d\'année.csv', { persist: false });
  else if (act === 'new') { state.screen = 'landing'; state.project = null; render(); refreshProjects(); }
  else if (act === 'open-project') { const p = state.projects.find(x => x.id === t.dataset.pid); if (p) loadCSV(p.csv, p.fileName, { project: p }); }
  else if (act === 'delete-project') {
    const p = state.projects.find(x => x.id === t.dataset.pid);
    if (p && confirm(`Supprimer « ${p.title} » de ce navigateur ?\nLe CSV enregistré et vos réglages seront effacés.`)) DB.del(p.id).then(refreshProjects);
  }
  else if (act === 'view') { state.view = t.dataset.v; render(); window.scrollTo(0, 0); }
  else if (act === 'theme') { state.theme = t.dataset.c; store.set('cgfd-theme', state.theme); saveProject(); render(); }
  else if (act === 'copy') copyChart(t.closest('.q').querySelector('svg.copyable'), t);
  else if (act === 'edit-opts') { state.editing[id] = true; render(); }
  else if (act === 'opts-cancel') { state.editing[id] = false; render(); }
  else if (act === 'opts-sort') { const ta = document.getElementById('opts-' + id); ta.value = ta.value.split('\n').map(x => x.trim()).filter(Boolean).sort((a, b) => a.localeCompare(b, 'fr')).join('\n'); }
  else if (act === 'opts-reset') setOptions(state.questions[id], null);
  else if (act === 'opts-save') setOptions(state.questions[id], document.getElementById('opts-' + id).value.split('\n').map(x => x.trim()).filter(Boolean));
  else if (act === 'expand') { state.expanded[id] = true; render(); }
  else if (act === 'reshuffle') { const q = state.questions[id]; q.seed = C.randSeed(); resetReveal(q); render(); }
  else if (act === 'shuffle-all') { state.questions.forEach(q => { q.seed = C.randSeed(); resetReveal(q); }); render(); }
  else if (act === 'prev') { state.current = Math.max(0, state.current - 1); render(); }
  else if (act === 'next') { state.current = Math.min(qs.length - 1, state.current + 1); render(); }
  else if (act === 'reveal-next') revealNext();
  else if (act === 'reveal-all') { const q = currentQ(); C.revealUnits(q, state.shuffle).forEach(k => revealed(q).add(k)); render(); }
  else if (act === 'reveal-reset') { resetReveal(currentQ()); render(); }
});
document.addEventListener('change', e => {
  const t = e.target.closest('[data-act]');
  if (e.target.id === 'file') { if (e.target.files[0]) readFile(e.target.files[0]); return; }
  if (!t) return;
  const act = t.dataset.act;
  if (act === 'type') {
    const q = state.questions[+t.dataset.id]; q.type = t.value;
    C.computeInference(state.questions); resetReveal(q); saveProject(); render();
  }
  else if (act === 'jump') { state.current = +t.value; render(); }
  else if (act === 'opt-shuffle') { state.shuffle = t.checked; store.set('cgfd-shuffle', state.shuffle); }
  else if (act === 'opt-meta') { state.hideMeta = t.checked; store.set('cgfd-hidemeta', state.hideMeta); }
  else if (act === 'title') { state.title = t.value; saveProject(); }
  else if (act === 'reveal-mode') { state.revealMode = t.checked; store.set('cgfd-reveal', state.revealMode); render(); }
  else if (act === 'reveal-order') { state.revealOrder = t.value; store.set('cgfd-reveal-order', state.revealOrder); render(); }
});
document.addEventListener('keydown', e => {
  if (state.screen !== 'app' || state.view !== 'question' || /INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName)) return;
  const n = visible().length;
  if (e.key === 'ArrowRight') { state.current = Math.min(n - 1, state.current + 1); render(); }
  else if (e.key === 'ArrowLeft') { state.current = Math.max(0, state.current - 1); render(); }
  else if (e.key.toLowerCase() === 'm') { const q = currentQ(); q.seed = C.randSeed(); resetReveal(q); render(); }
  else if ((e.key === ' ' || e.key === 'Enter') && state.revealMode) { e.preventDefault(); revealNext(); }
});
['dragover', 'dragenter'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); const d = document.getElementById('drop'); if (d) d.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); const d = document.getElementById('drop'); if (d) d.classList.remove('over'); }));
document.addEventListener('drop', e => { const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) readFile(f); });

/* Infobulle au survol (camembert, barres, grille...) */
const tip = document.createElement('div'); tip.id = 'tip'; document.body.appendChild(tip);
document.addEventListener('mousemove', e => {
  const t = e.target.closest && e.target.closest('[data-tl]');
  if (!t) { tip.style.display = 'none'; return; }
  tip.innerHTML = `<div>${t.dataset.tl}</div><div>${t.dataset.tv || ''}</div>`;
  tip.style.display = 'block';
  const w = tip.offsetWidth, x = Math.min(e.clientX + 14, window.innerWidth - w - 8);
  tip.style.left = x + 'px'; tip.style.top = (e.clientY - tip.offsetHeight - 12 < 4 ? e.clientY + 18 : e.clientY - tip.offsetHeight - 12) + 'px';
});

/* Copier le graphique : SVG -> PNG -> presse-papiers (ou téléchargement) */
function copyChart(svg, btn) {
  if (!svg) return;
  const w = +svg.dataset.w, h = +svg.dataset.h, c = svg.cloneNode(true);
  c.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); c.setAttribute('width', w * 2); c.setAttribute('height', h * 2);
  const acc = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  const xml = new XMLSerializer().serializeToString(c).replace(/var\(--accent\)/g, acc);
  const img = new Image();
  img.onload = () => {
    const cv = document.createElement('canvas'); cv.width = w * 2; cv.height = h * 2;
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0);
    cv.toBlob(async blob => {
      const span = btn.querySelector('span'), old = span.textContent;
      try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); span.textContent = 'Copié ✓'; }
      catch { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'graphique.png'; a.click(); span.textContent = 'Téléchargé ✓'; }
      setTimeout(() => { span.textContent = old; }, 1600);
    }, 'image/png');
  };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
}

/* Paramètres d'URL pratiques : #demo, #demo&v=question&q=3&reveal=1, &theme=4285f4 */
function boot() {
  const p = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (p.has('demo')) {
    if (p.get('theme')) state.theme = '#' + p.get('theme');
    state.shuffle = true; state.hideMeta = true;
    if (p.has('reveal')) state.revealMode = p.get('reveal') === '1';
    loadCSV(window.SAMPLE_CSV, 'Soirée de fin d\'année.csv', { persist: false });
    if (p.get('v') === 'question') { state.view = 'question'; state.current = +(p.get('q') || 0); render(); }
  } else { render(); refreshProjects(); }
}
window.cgfd = { loadCSV, openCSV, state, DB };
boot();
window.addEventListener('hashchange', () => { location.reload(); });
})();
