'use strict';

/* ===================== 共通 ===================== */
const $ = (s) => document.querySelector(s);
const KEY_DATA = 'cpk.data.v1';
const KEY_API = 'cpk.apikey';
const KEY_API_SHARED = 'meishi.apikey';   // 名刺アプリで登録済みのキーをそのまま使う（同じ端末のブラウザ内）
const KEY_MODEL = 'cpk.model';
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';
const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
const MODELS = [
  ['claude-sonnet-5-5', 'Sonnet 5.5（標準・おすすめ）'],
  ['claude-opus-5-5', 'Opus 5.5（高精度・料金高め）'],
  ['claude-haiku-5-5', 'Haiku 5.5（安い・手書きは誤りが増える）'],
];

function store(key, val) {
  try {
    if (val === undefined) return localStorage.getItem(key);
    if (val === null) localStorage.removeItem(key);
    else localStorage.setItem(key, val);
  } catch (e) { return null; }
  return null;
}

function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([k, v]) => {
    if (v === false || v == null) return;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  });
  kids.flat().forEach((kid) => {
    if (kid == null || kid === false) return;
    e.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
  });
  return e;
}

let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}

/* ===================== データ ===================== */
function blank() {
  return { app: 'cpk', version: 1, lot: { partNo: '', material: '', customer: '', machine: '', date: '' }, thr: 1.33, items: [], samples: {}, flags: {} };
}
function load() {
  try {
    const raw = store(KEY_DATA);
    if (raw) return Object.assign(blank(), JSON.parse(raw));
  } catch (e) { /* 壊れていたら空から */ }
  return blank();
}
let S = load();
function save() {
  try { localStorage.setItem(KEY_DATA, JSON.stringify(S)); } catch (e) { toast('保存できませんでした（端末の保存容量）'); }
}

const itemOf = (id) => S.items.find((i) => i.id === id);
const valuesOf = (id) => CPK.sampleValues(S, id);
function allNos() {
  const set = new Set();
  Object.values(S.samples).forEach((m) => Object.keys(m).forEach((n) => set.add(Number(n))));
  return [...set].sort((a, b) => a - b);
}
function ensureItem(id) {
  if (!itemOf(id)) S.items.push({ id, label: '', tol: 'none', nominal: null, plus: 0, minus: 0 });
}
const fmt = (x, d) => (x === null || x === undefined || !isFinite(x) ? '–' : x.toFixed(d));
function decimals(it) {
  const t = [it.nominal, it.plus, it.minus].map((x) => String(x === undefined || x === null ? '' : x));
  return Math.max(3, ...t.map((s) => (s.split('.')[1] || '').length));
}
function specText(it) {
  const { usl, lsl } = CPK.limits(it);
  const sg = (x) => (Number(x) > 0 ? '+' + x : String(x));
  if (it.tol === 'none' || usl === null && lsl === null) return '規格なし';
  if (it.tol === 'upper') return '上限 ' + usl;
  if (it.tol === 'lower') return '下限 ' + lsl;
  return it.nominal + ' (' + sg(it.plus || 0) + '/' + sg(it.minus || 0) + ')';
}

/* ===================== 画面切り替え ===================== */
let tab = 'eval';
function setTab(t) {
  tab = t;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  render();
}
function render() {
  const v = $('#view');
  v.replaceChildren();
  const lot = S.lot || {};
  $('#lot').textContent = [lot.partNo, lot.customer].filter(Boolean).join(' / ');
  ({ eval: viewEval, import: viewImport, data: viewData, settings: viewSettings })[tab](v);
  v.scrollTop = 0;
}
function openOverlay(node) {
  closeOverlay();
  $('#overlay').appendChild(node);
  document.body.classList.add('noscroll');
}
function closeOverlay() {
  $('#overlay').replaceChildren();
  document.body.classList.remove('noscroll');
}

/* ===================== 評価 ===================== */
let evalFilter = 'all';
function viewEval(v) {
  const root = el('div', { class: 'pad' });
  v.appendChild(root);
  const rows = S.items.map((it) => ({ it, st: CPK.stats(valuesOf(it.id).map((p) => p.v), it, S.thr) }));
  const withData = rows.filter((r) => r.st.n > 0);
  if (!withData.length) {
    root.appendChild(el('div', { class: 'empty' },
      el('div', { class: 'big', text: 'まだデータがありません' }),
      el('p', { text: '「取込」で原紙の写真・PDFを読み取るか、「設定」からバックアップやデモを読み込んでください。' }),
      el('button', { class: 'primary', onclick: () => setTab('import') }, '📷 写真・PDFを取り込む')));
    return;
  }
  const count = (lv) => withData.filter((r) => r.st.level === lv).length;
  const evaluated = withData.filter((r) => r.st.level);
  root.appendChild(el('div', { class: 'sum' },
    el('div', {}, el('b', { text: String(evaluated.length) }), '評価済み'),
    el('div', { class: 'ok' }, el('b', { text: String(count('ok')) }), '合格'),
    el('div', { class: 'imp' }, el('b', { text: String(count('improve')) }), '要改善'),
    el('div', { class: 'ng' }, el('b', { text: String(count('ng') + count('tol')) }), '不適合')));
  const sel = el('select', { 'aria-label': '表示', onchange: (e) => { evalFilter = e.target.value; render(); } },
    el('option', { value: 'all', text: 'すべて' }),
    el('option', { value: 'todo', text: '要改善・不適合のみ' }));
  sel.value = evalFilter;
  root.appendChild(el('div', { class: 'bar' }, sel,
    el('span', { class: 'hint', text: 'Cpk合格基準 ' + S.thr + ' ／ 標本数 ' + allNos().length + '個' })));
  const ul = el('ul', { class: 'list' });
  withData.filter((r) => evalFilter === 'all' || r.st.level === 'improve' || r.st.level === 'ng' || r.st.level === 'tol')
    .forEach(({ it, st }) => {
      const lv = st.level || 'none';
      const li = el('li', { class: 'card lv-' + lv, onclick: () => openDetail(it.id) },
        el('div', { class: 'id', text: it.id }),
        el('div', {},
          el('div', { class: 'name' }, it.label || '（名称なし）',
            st.level ? el('span', { class: 'tag', text: st.level === 'tol' ? '公差外れ' : st.level === 'ng' ? '能力不足' : st.level === 'improve' ? '要改善' : '合格' }) : null),
          el('div', { class: 'spec', text: specText(it) }),
          el('div', { class: 'sub', text: 'n=' + st.n + '　平均 ' + fmt(st.mean, decimals(it)) + '　s ' + fmt(st.s, 4) + '　Cp ' + fmt(st.cp, 2) })),
        el('div', { class: 'cpk' }, st.cpk === null ? '判定なし' : st.cpk.toFixed(2), st.cpk === null ? null : el('small', { text: 'Cpk' })));
      ul.appendChild(li);
    });
  root.appendChild(ul);
  const none = rows.length - withData.length;
  if (none > 0) root.appendChild(el('p', { class: 'hint', text: '測定値が入っていない項目：' + none + '件' }));
}

function openDetail(id) {
  const it = itemOf(id);
  const pairs = valuesOf(id);
  const st = CPK.stats(pairs.map((p) => p.v), it, S.thr);
  const d = decimals(it);
  const canvas = el('canvas', { class: 'hist' });
  const chips = el('div', { class: 'chips' });
  pairs.forEach((p) => {
    const out = (st.usl !== null && CPK.r6(p.v - st.usl) > 0) || (st.lsl !== null && CPK.r6(p.v - st.lsl) < 0);
    const f = S.flags[id + '|' + p.no];
    chips.appendChild(el('span', { class: 'chip' + (out ? ' out' : f ? ' flag' : ''), title: f || '', text: p.no + ': ' + p.v }));
  });
  const flagged = Object.keys(S.flags).filter((k) => k.startsWith(id + '|'));
  const node = el('section', { class: 'ov' },
    el('header', {}, el('button', { class: 'text', onclick: closeOverlay }, '‹ 戻る'),
      el('h2', { text: id + '　' + (it.label || '') }), el('span')),
    el('div', { class: 'scroll' },
      el('p', { class: 'hint', text: '規格：' + specText(it) + (st.level ? '　判定：' + st.judge : '') }),
      el('div', { class: 'kv' },
        kv('Cpk', fmt(st.cpk, 2)), kv('Cp', fmt(st.cp, 2)), kv('n', String(st.n)),
        kv('平均', fmt(st.mean, d)), kv('標準偏差 s', fmt(st.s, 5)), kv('範囲 R', fmt(st.range, d)),
        kv('MAX', fmt(st.max, d)), kv('MIN', fmt(st.min, d)), kv('USL / LSL', (st.usl ?? '–') + ' / ' + (st.lsl ?? '–'))),
      canvas,
      el('h2', { text: '測定値（赤＝規格外、橙＝要確認）' }), chips,
      flagged.length ? el('ul', { class: 'reasons' }, flagged.map((k) => el('li', { text: 'No' + k.split('|')[1] + '：' + S.flags[k] }))) : null));
  openOverlay(node);
  drawHist(canvas, pairs.map((p) => p.v), st, it);
}
function kv(k, v) { return el('div', {}, k, el('b', { text: v })); }

function drawHist(cv, vals, st, it) {
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth || 340, H = cv.clientHeight || 190;
  cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext('2d'); g.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement);
  const col = (n) => css.getPropertyValue(n).trim();
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (st.lsl !== null) lo = Math.min(lo, st.lsl);
  if (st.usl !== null) hi = Math.max(hi, st.usl);
  if (hi === lo) { hi += 1; lo -= 1; }
  const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
  const bins = 14, bw = (hi - lo) / bins, cnt = new Array(bins).fill(0);
  vals.forEach((v) => { cnt[Math.min(bins - 1, Math.floor((v - lo) / bw))]++; });
  const mx = Math.max(...cnt), L = 8, R = 8, T = 18, B = 22;
  const X = (v) => L + (v - lo) / (hi - lo) * (W - L - R);
  const Y = (c) => H - B - c / mx * (H - B - T);
  g.fillStyle = col('--accent'); g.globalAlpha = 0.55;
  cnt.forEach((c, i) => { if (c) g.fillRect(X(lo + i * bw) + 1, Y(c), X(lo + (i + 1) * bw) - X(lo + i * bw) - 2, H - B - Y(c)); });
  g.globalAlpha = 1;
  const vline = (v, color, label) => {
    g.strokeStyle = color; g.lineWidth = 2; g.beginPath(); g.moveTo(X(v), T - 4); g.lineTo(X(v), H - B); g.stroke();
    g.fillStyle = color; g.font = '11px system-ui'; g.textAlign = 'center'; g.fillText(label, Math.min(W - 20, Math.max(20, X(v))), 11);
  };
  if (st.lsl !== null) vline(st.lsl, col('--ng'), 'LSL');
  if (st.usl !== null) vline(st.usl, col('--ng'), 'USL');
  if (st.mean !== null) vline(st.mean, col('--ok'), 'x̄');
  g.fillStyle = col('--sub'); g.font = '11px system-ui'; g.textAlign = 'left';
  const d = Math.max(decimals(it) - 1, 2);
  g.fillText(lo.toFixed(d), L, H - 6); g.textAlign = 'right'; g.fillText(hi.toFixed(d), W - R, H - 6);
}

/* ===================== データ（表） ===================== */
function viewData(v) {
  const root = el('div', { class: 'pad' });
  v.appendChild(root);
  const nos = allNos();
  root.appendChild(el('div', { class: 'bar' },
    el('button', { onclick: addColumn }, '＋ サンプル番号を追加'),
    el('span', { class: 'hint', text: nos.length ? 'セルを直接直せます。番号をタップすると、その列を削除できます。' : '' })));
  if (!nos.length) {
    root.appendChild(el('div', { class: 'empty' }, el('div', { class: 'big', text: '表示できるデータがありません' }),
      el('p', { text: '「＋ サンプル番号を追加」で列を作って手入力するか、「取込」で写真・PDFから読み取ってください。' })));
    return;
  }
  const thead = el('tr', {}, el('th', { class: 'corner', text: '項目' }),
    nos.map((no) => el('th', { onclick: () => delColumn(no), title: 'タップで列を削除' }, el('span', { text: 'No' + no }))));
  const tbody = el('tbody');
  S.items.forEach((it) => {
    if (!S.samples[it.id] || !Object.keys(S.samples[it.id]).length) return;
    const lim = CPK.limits(it);
    const tr = el('tr', {}, el('th', {}, it.id, el('small', { text: it.label || '' })));
    nos.forEach((no) => {
      const val = (S.samples[it.id] || {})[no];
      const td = el('td', {});
      const inp = el('input', { class: 'cell', value: val === undefined ? '' : String(val), inputmode: 'decimal', autocomplete: 'off', 'data-id': it.id, 'data-no': String(no) });
      const mark = () => {
        const cur = (S.samples[it.id] || {})[no];
        const out = typeof cur === 'number' && ((lim.usl !== null && CPK.r6(cur - lim.usl) > 0) || (lim.lsl !== null && CPK.r6(cur - lim.lsl) < 0));
        td.classList.toggle('out', !!out);
        td.classList.toggle('flag', !!S.flags[it.id + '|' + no]);
      };
      inp.addEventListener('change', () => {
        const t = inp.value.trim();
        if (!t) { delete S.samples[it.id][no]; }
        else {
          const p = CPK.parseCell(t);
          if (p === null) { toast('数値（または OK）で入力してください'); inp.value = (S.samples[it.id] || {})[no] ?? ''; return; }
          S.samples[it.id][no] = p; inp.value = String(p);
        }
        delete S.flags[it.id + '|' + no];
        save(); mark();
      });
      mark();
      td.appendChild(inp); tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
  root.appendChild(el('div', { class: 'tablewrap' }, el('table', { class: 'grid' }, el('thead', {}, thead), tbody)));
}
function addColumn() {
  const t = prompt('追加するサンプル番号（例: 71）', String((allNos().pop() || 0) + 1));
  if (t === null) return;
  const no = parseInt(t, 10);
  if (!(no > 0)) { toast('番号を入力してください'); return; }
  if (allNos().includes(no)) { toast('その番号はすでにあります'); return; }
  // 値が1つもない列は表示されないので、先頭の項目に空の印を付ける代わりに、最初の項目へ入力欄を出す
  const first = S.items.find((i) => i.tol !== 'none') || S.items[0];
  if (!first) { toast('先に設定で項目を追加してください'); return; }
  S.samples[first.id] = S.samples[first.id] || {};
  S.samples[first.id][no] = 0;
  save(); render();
  toast('No' + no + ' の列を作りました（' + first.id + ' に仮の0を入れています。直してください）');
}
function delColumn(no) {
  if (!confirm('No' + no + ' の列（全項目の値）を削除しますか？')) return;
  Object.keys(S.samples).forEach((id) => { delete S.samples[id][no]; delete S.flags[id + '|' + no]; });
  save(); render();
}

/* ===================== 取込（写真・PDF） ===================== */
let pages = [];     // {name, canvas, rot}
let busy = false;

function viewImport(v) {
  const root = el('div', { class: 'pad' });
  v.appendChild(root);
  const hasKey = !!apiKey();
  if (!hasKey) {
    root.appendChild(el('div', { class: 'warn' }, '写真・PDFの読み取りには、AnthropicのAPIキーが必要です。',
      el('br'), el('button', { class: 'text', onclick: () => setTab('settings') }, '設定でAPIキーを入れる ›'),
      el('br'), '（名刺アプリで登録済みなら、そのまま使えます）'));
  }
  root.appendChild(el('div', { class: 'bar' },
    el('button', { class: 'primary', onclick: () => $('#file-cam').click(), disabled: busy }, '📷 撮影'),
    el('button', { onclick: () => $('#file-pick').click(), disabled: busy }, '🖼 写真・PDFを選ぶ')));
  root.appendChild(el('p', { class: 'hint', text: '工程内検査表（BM-14-02）を、真上から・影が入らないように撮ってください。PDFは複数ページでもOK。向きが違う場合は ↻ で回転します。' }));
  const grid = el('div', { class: 'pages' });
  pages.forEach((p, i) => {
    const c = el('canvas', {});
    paintThumb(c, p);
    grid.appendChild(el('div', { class: 'page' }, c,
      el('div', { class: 'row' }, el('span', { text: (i + 1) + '. ' + p.name.slice(0, 14) }),
        el('span', {}, el('button', { onclick: () => { p.rot = (p.rot + 90) % 360; render(); }, disabled: busy, 'aria-label': '回転' }, '↻'),
          el('button', { onclick: () => { pages.splice(i, 1); render(); }, disabled: busy, 'aria-label': '削除' }, '✕')))));
  });
  root.appendChild(grid);
  if (pages.length) {
    root.appendChild(el('div', { class: 'bar' },
      el('button', { class: 'primary', id: 'btn-read', onclick: readAll, disabled: busy || !hasKey }, '読み取る（' + pages.length + '枚）'),
      el('button', { onclick: () => { pages = []; render(); }, disabled: busy }, 'クリア')));
  }
  root.appendChild(el('div', { class: 'status', id: 'status' }));
  root.appendChild(el('p', { class: 'hint', text: '読み取った値は、その場で表に出して確認・修正してから取り込みます。手書きで判別しにくい値や、周りと比べて不自然な値は橙色で知らせます。写真は読み取りのために Anthropic に送信されます（保存はこの端末内だけ）。' }));
}

function paintThumb(c, p) {
  const sw = p.canvas.width, sh = p.canvas.height, rot = p.rot % 180 === 90;
  const w = rot ? sh : sw, h = rot ? sw : sh;
  const W = 320, scale = W / w;
  c.width = W; c.height = Math.round(h * scale);
  const g = c.getContext('2d');
  g.translate(c.width / 2, c.height / 2); g.rotate(p.rot * Math.PI / 180);
  g.drawImage(p.canvas, -sw * scale / 2, -sh * scale / 2, sw * scale, sh * scale);
}
function rotated(p, maxSide) {
  const sw = p.canvas.width, sh = p.canvas.height, rot = p.rot % 180 === 90;
  const w = rot ? sh : sw, h = rot ? sw : sh;
  const k = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.translate(c.width / 2, c.height / 2); g.rotate(p.rot * Math.PI / 180);
  g.drawImage(p.canvas, -sw * k / 2, -sh * k / 2, sw * k, sh * k);
  return c;
}

function loadImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      const k = Math.min(1, 2600 / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(c);
    };
    im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('画像を開けませんでした')); };
    im.src = url;
  });
}
function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('PDFの読み込み部品を取得できませんでした（ネット接続を確認してください）'));
    document.head.appendChild(s);
  });
}
async function loadPdf(file) {
  if (!window.pdfjsLib) await loadScript(PDFJS);
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
  const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  const out = [];
  for (let i = 1; i <= Math.min(pdf.numPages, 20); i++) {
    const pg = await pdf.getPage(i);
    const vp0 = pg.getViewport({ scale: 1 });
    const vp = pg.getViewport({ scale: 2600 / Math.max(vp0.width, vp0.height) });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    out.push({ name: file.name + ' p' + i, canvas: c, rot: 0 });
  }
  return out;
}
async function addFiles(files) {
  const st = $('#status');
  try {
    for (const f of files) {
      if (st) st.textContent = f.name + ' を読み込み中…';
      if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) pages.push(...await loadPdf(f));
      else pages.push({ name: f.name, canvas: await loadImage(f), rot: 0 });
    }
  } catch (e) { toast(e.message || '読み込めませんでした'); }
  if (tab !== 'import') tab = 'import';
  setTab('import');
}

function apiKey() { return (store(KEY_API) || store(KEY_API_SHARED) || '').trim(); }

async function claudeRequest(content, maxTokens) {
  const key = apiKey();
  if (!key) throw new Error('設定画面でAPIキーを入力してください。');
  const model = store(KEY_MODEL) || MODELS[0][0];
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 150000);
  let res;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: 'user', content }] }),
    });
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? '時間切れになりました。' : '通信できませんでした。ネット接続を確認してください。');
  } finally { clearTimeout(timer); }
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json()).error.message || ''; } catch (e) { /* 本文なし */ }
    if (res.status === 401) throw new Error('APIキーが正しくありません。設定画面で確認してください。');
    if (res.status === 429) throw new Error('利用が集中しています。少し待ってからやり直してください。');
    throw new Error('APIエラー(' + res.status + ')' + (detail ? '：' + detail : ''));
  }
  const j = await res.json();
  return (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
}

function buildPrompt() {
  const spec = S.items.filter((i) => i.tol !== 'none' && i.nominal !== null && i.nominal !== '')
    .map((i) => i.id + ': ' + specText(i)).join(' / ');
  return [
    'これは「工程内検査表（BM-14-02）」の写真またはスキャンです。',
    '表の左端に項目記号（Stt: A, B, C … Z, AA, AC。ABはありません）が印刷されており、右側の縦の各列が測定1個ぶん（サンプル）です。各列の上に「No 61」のような手書き（赤ペンのことあり）の番号があります。画像は回転・傾きがあることがあります。',
    '手書きの測定値を、サンプル列ごとに、項目記号に対応させて読み取ってください。',
    spec ? '参考（項目: 基準寸法と公差）: ' + spec : '',
    'ルール:',
    '- 書いてあるとおりに写す。補正や推測で書き換えない。小数点は半角の . で書く。',
    '- 空欄の項目は values に入れない。',
    '- 項目K（ねじ GP/IP の2段）は文字: 2段ともOKなら "OK"、どちらかがNGなら "NG"。',
    '- 一番上の「VD φ32」の行、下の「Đánh giá / OK-NG」以下の評価・署名の欄は読まない。',
    '- 訂正線・上書き・かすれ・判別しにくい手書き、または参考の規格と大きく食い違う値は uncertain に入れる（read=読んだ値、alt=ほかの読み方、reason=短い理由）。',
    '- 列の番号が読めないときは no を null にする。左から右の順に並べる。',
    '出力はJSONだけ（前後に文章を付けない）:',
    '{"samples":[{"no":61,"values":{"A":13.94,"B":6.51,"K":"OK"}}],"uncertain":[{"no":63,"item":"B","read":"6.57","alt":"6.51","reason":"7か1か判別しにくい"}]}',
  ].filter(Boolean).join('\n');
}

async function readAll() {
  if (busy) return;
  busy = true; render();
  const st = () => $('#status');
  const batch = { cols: [], uncertain: [], imgs: [] };
  try {
    for (let i = 0; i < pages.length; i++) {
      if (st()) st().textContent = (i + 1) + ' / ' + pages.length + ' 枚目を読み取り中…（1枚あたり数十秒かかります）';
      const c = rotated(pages[i], 1568);
      const dataUrl = c.toDataURL('image/jpeg', 0.9);
      const text = await claudeRequest([
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: dataUrl.split(',')[1] } },
        { type: 'text', text: buildPrompt() },
      ], 8000);
      const r = CPK.parseModelReply(text);
      r.samples.forEach((s) => batch.cols.push({ no: s.no, values: s.values, page: i }));
      r.uncertain.forEach((u) => batch.uncertain.push(u));
      batch.imgs.push(dataUrl);
    }
  } catch (e) {
    busy = false; render(); toast(e.message || '読み取れませんでした'); return;
  }
  busy = false; render();
  if (!batch.cols.length) { toast('読み取れる列が見つかりませんでした。向きや写り方を確認してください。'); return; }
  openReview(batch);
}

/* ---- 確認・取り込み ---- */
function openReview(batch) {
  const cols = batch.cols;
  const flags = {};   // 'id|colIndex' → 理由
  const colKey = (i) => i;
  // 読み取りで自信がない値（モデル申告）
  batch.uncertain.forEach((u) => {
    const ci = cols.findIndex((c) => c.no === u.no);
    if (ci < 0) return;
    flags[u.item + '|' + ci] = '読み：' + u.read + (u.alt ? '（' + u.alt + 'かも）' : '') + (u.reason ? ' — ' + u.reason : '');
  });
  // 周りと比べて不自然な値（今ある値＋今回の値でみる）
  const ids = [];
  cols.forEach((c) => Object.keys(c.values).forEach((id) => { if (!ids.includes(id)) ids.push(id); }));
  const order = S.items.map((i) => i.id);
  ids.sort((a, b) => (order.indexOf(a) < 0 ? 999 : order.indexOf(a)) - (order.indexOf(b) < 0 ? 999 : order.indexOf(b)) || a.length - b.length || a.localeCompare(b));
  ids.forEach((id) => {
    const it = itemOf(id) || { id, tol: 'none' };
    const pairs = valuesOf(id).map((p) => ({ no: 'e' + p.no, v: p.v }));
    cols.forEach((c, ci) => { if (typeof c.values[id] === 'number') pairs.push({ no: ci, v: c.values[id] }); });
    CPK.suspects(pairs, it).forEach((k) => {
      if (typeof k === 'number' && !flags[id + '|' + k]) flags[id + '|' + k] = '周りの値と大きく違います。読み違い・書き損じでないか確認してください';
    });
  });

  const tableBox = el('div', { class: 'tablewrap' });
  const summary = el('p', { class: 'hint' });
  const reasons = el('ul', { class: 'reasons' });
  const refresh = () => {
    const keys = Object.keys(flags);
    summary.textContent = cols.length + '列（' + cols.map((c) => c.no ?? '?').join(', ') + '）・' + ids.length + '項目を読み取りました。' + (keys.length ? ' 橙色の ' + keys.length + ' か所を確認してください。' : '');
    reasons.replaceChildren(...keys.map((k) => {
      const [id, ci] = k.split('|');
      return el('li', { text: id + ' / No' + (cols[ci].no ?? '?') + '：' + flags[k] });
    }));
  };
  const buildTable = () => {
    const head = el('tr', {}, el('th', { class: 'corner', text: '項目' }),
      cols.map((c, ci) => {
        const inp = el('input', { value: c.no ?? '', placeholder: 'No', inputmode: 'numeric' });
        inp.addEventListener('change', () => { const n = parseInt(inp.value, 10); c.no = n > 0 ? n : null; refresh(); });
        return el('th', {}, inp);
      }));
    const body = el('tbody');
    ids.forEach((id) => {
      const it = itemOf(id) || { id, tol: 'none' };
      const lim = CPK.limits(it);
      const tr = el('tr', {}, el('th', {}, id, el('small', { text: itemOf(id) ? (itemOf(id).label || '') : '規格未登録' })));
      cols.forEach((c, ci) => {
        const td = el('td', {});
        const val = c.values[id];
        const inp = el('input', { class: 'cell', value: val === undefined ? '' : String(val), inputmode: 'decimal', autocomplete: 'off' });
        const mark = () => {
          const cur = c.values[id];
          const out = typeof cur === 'number' && ((lim.usl !== null && CPK.r6(cur - lim.usl) > 0) || (lim.lsl !== null && CPK.r6(cur - lim.lsl) < 0));
          td.classList.toggle('out', !!out); td.classList.toggle('flag', !!flags[id + '|' + ci]);
        };
        inp.addEventListener('change', () => {
          const t = inp.value.trim();
          if (!t) delete c.values[id];
          else { const p = CPK.parseCell(t); if (p === null) { toast('数値（または OK）で入力してください'); inp.value = c.values[id] ?? ''; return; } c.values[id] = p; inp.value = String(p); }
          delete flags[id + '|' + ci]; mark(); refresh();
        });
        mark(); td.appendChild(inp); tr.appendChild(td);
      });
      body.appendChild(tr);
    });
    tableBox.replaceChildren(el('table', { class: 'grid' }, el('thead', {}, head), body));
  };
  buildTable(); refresh();

  const doImport = () => {
    if (cols.some((c) => c.no === null)) { toast('番号が空の列があります。列の上の欄にサンプル番号を入れてください'); return; }
    const nos = cols.map((c) => c.no);
    if (new Set(nos).size !== nos.length) { toast('同じ番号の列があります。番号を直してください'); return; }
    const dup = nos.filter((n) => Object.keys(S.samples).some((id) => S.samples[id][n] !== undefined));
    if (dup.length && !confirm('No' + dup.join(', ') + ' はすでに値があります。上書きしますか？')) return;
    cols.forEach((c, ci) => {
      Object.entries(c.values).forEach(([id, val]) => {
        ensureItem(id);
        S.samples[id] = S.samples[id] || {};
        S.samples[id][c.no] = val;
        const k = id + '|' + c.no;
        if (flags[id + '|' + ci]) S.flags[k] = flags[id + '|' + ci]; else delete S.flags[k];
      });
    });
    save();
    pages = [];
    closeOverlay();
    toast(cols.length + '列を取り込みました');
    setTab('eval');
  };

  const node = el('section', { class: 'ov' },
    el('header', {}, el('button', { class: 'text', onclick: () => { if (confirm('読み取り結果を破棄しますか？')) closeOverlay(); } }, 'キャンセル'),
      el('h2', { text: '読み取り結果の確認' }), el('button', { class: 'text', onclick: doImport, style: 'font-weight:700' }, '取り込む')),
    el('div', { class: 'scroll' }, summary, reasons, tableBox,
      el('details', {}, el('summary', { text: '元の画像を見る（拡大して見比べられます）' }),
        batch.imgs.map((u) => el('img', { class: 'src', src: u, alt: '読み取った原紙' })))));
  openOverlay(node);
}

/* ===================== 設定 ===================== */
function viewSettings(v) {
  const root = el('div', { class: 'pad' });
  v.appendChild(root);

  const lotRow = (k, label, type) => el('label', {}, label,
    el('input', { value: S.lot[k] || '', type: type || 'text', onchange: (e) => { S.lot[k] = e.target.value.trim(); save(); render(); } }));
  root.appendChild(el('h2', { text: '部品・ロット' }));
  root.appendChild(el('div', { class: 'set' }, lotRow('partNo', '図番/品番'), lotRow('material', '材質'), lotRow('customer', '顧客名'), lotRow('machine', '加工機'), lotRow('date', '検査日'),
    el('label', {}, 'Cpk合格基準', el('input', { value: S.thr, inputmode: 'decimal', onchange: (e) => { const n = parseFloat(e.target.value); if (n > 0) { S.thr = n; save(); toast('合格基準を ' + n + ' にしました'); } else e.target.value = S.thr; } }))));

  root.appendChild(el('h2', { text: '写真・PDFの読み取り（Claude API）' }));
  const keyIn = el('input', { type: 'password', value: store(KEY_API) || '', placeholder: store(KEY_API_SHARED) ? '名刺アプリのキーを使用中' : 'sk-ant-…', autocomplete: 'off' });
  const modelSel = el('select', { onchange: (e) => store(KEY_MODEL, e.target.value) }, MODELS.map(([v2, t]) => el('option', { value: v2, text: t })));
  modelSel.value = store(KEY_MODEL) || MODELS[0][0];
  root.appendChild(el('div', { class: 'set' },
    el('label', {}, 'APIキー', keyIn), el('label', {}, 'モデル', modelSel),
    el('div', { class: 'btns' }, el('button', { onclick: () => { const t = keyIn.value.trim(); store(KEY_API, t || null); toast(t ? 'APIキーを保存しました' : 'APIキーを消しました'); render(); } }, 'キーを保存')),
    el('p', { class: 'hint', text: 'キーはこの端末のブラウザ内だけに保存されます（このリポジトリには入りません）。読み取りに使うと、写真が Anthropic に送信され、従量課金になります。Console側で月の上限を設定しておくと安心です。' })));

  root.appendChild(el('h2', { text: '項目と規格（' + S.items.length + '件）' }));
  const box = el('div', { class: 'set' });
  S.items.forEach((it) => box.appendChild(el('div', { class: 'itemrow', onclick: () => editItem(it.id) },
    el('span', { text: it.id + '　' + (it.label || '') }), el('span', { text: specText(it) }))));
  box.appendChild(el('div', { class: 'btns' }, el('button', { onclick: () => editItem(null) }, '＋ 項目を追加')));
  root.appendChild(box);

  root.appendChild(el('h2', { text: 'バックアップ・書き出し' }));
  root.appendChild(el('div', { class: 'set' }, el('div', { class: 'btns' },
    el('button', { onclick: exportJson }, 'バックアップを保存（JSON）'),
    el('button', { onclick: () => $('#file-backup').click() }, 'バックアップを読み込む'),
    el('button', { onclick: exportCsv }, '評価一覧を保存（CSV）')),
    el('p', { class: 'hint', text: 'データはこの端末のブラウザ内にだけあります。ブラウザのデータ削除や機種変更で消えるので、ときどきバックアップを保存してください。' })));

  root.appendChild(el('h2', { text: 'その他' }));
  root.appendChild(el('div', { class: 'set' }, el('div', { class: 'btns' },
    el('button', { onclick: loadDemo }, 'デモを読み込む（架空のデータ）'),
    el('button', { class: 'danger', onclick: clearAll }, 'すべてのデータを削除'))));
}

function editItem(id) {
  const isNew = id === null;
  const it = isNew ? { id: '', label: '', tol: 'both', nominal: '', plus: 0, minus: 0 } : Object.assign({}, itemOf(id));
  const f = (label, key, attrs) => el('label', {}, label, el('input', Object.assign({ value: it[key] ?? '', onchange: (e) => { it[key] = e.target.value; } }, attrs || {})));
  const tolSel = el('select', { onchange: (e) => { it.tol = e.target.value; } },
    [['both', '両側公差'], ['upper', '片側上限（MAX）'], ['lower', '片側下限（MIN）'], ['none', '評価しない（OK/NG確認など）']].map(([v2, t]) => el('option', { value: v2, text: t })));
  tolSel.value = it.tol;
  const node = el('section', { class: 'ov' },
    el('header', {}, el('button', { class: 'text', onclick: closeOverlay }, 'キャンセル'),
      el('h2', { text: isNew ? '項目を追加' : '項目 ' + id }),
      el('button', { class: 'text', style: 'font-weight:700', onclick: () => {
        const nid = String(it.id).trim().toUpperCase();
        if (!/^[A-Z]{1,2}$/.test(nid)) { toast('記号は A〜Z、AA のように英字1〜2文字で入力してください'); return; }
        if (isNew && itemOf(nid)) { toast('その記号はすでにあります'); return; }
        const num = (x) => (x === '' || x === null || x === undefined || !isFinite(Number(x)) ? null : Number(x));
        const out = { id: nid, label: String(it.label || '').trim(), tol: it.tol, nominal: num(it.nominal), plus: num(it.plus) || 0, minus: num(it.minus) || 0 };
        if (isNew) S.items.push(out); else S.items[S.items.findIndex((x) => x.id === id)] = out;
        save(); closeOverlay(); render();
      } }, '保存')),
    el('div', { class: 'scroll' }, el('div', { class: 'set' },
      f('記号', 'id', { placeholder: 'A', maxlength: '2', disabled: !isNew }), f('名称', 'label', { placeholder: '例: Φ（外径）' }),
      el('label', {}, '規格タイプ', tolSel),
      f('基準寸法', 'nominal', { inputmode: 'decimal' }), f('上許容差 (+)', 'plus', { inputmode: 'decimal' }), f('下許容差 (−)', 'minus', { inputmode: 'decimal', placeholder: '例: -0.15' })),
      el('p', { class: 'hint', text: '片側上限は「基準寸法＋上許容差」を上限規格（USL）、片側下限は「基準寸法＋下許容差」を下限規格（LSL）として計算します。' }),
      isNew ? null : el('button', { class: 'danger', onclick: () => {
        if (!confirm('項目 ' + id + ' と、その測定値をすべて削除しますか？')) return;
        S.items = S.items.filter((x) => x.id !== id); delete S.samples[id];
        Object.keys(S.flags).forEach((k) => { if (k.startsWith(id + '|')) delete S.flags[k]; });
        save(); closeOverlay(); render();
      } }, 'この項目を削除')));
  openOverlay(node);
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el('a', { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
const stamp = () => new Date().toISOString().slice(0, 10);
function exportJson() { download('cpk-backup-' + stamp() + '.json', JSON.stringify(S, null, 1), 'application/json'); }
function exportCsv() { download('cpk-eval-' + stamp() + '.csv', '﻿' + CPK.evalCsv(S), 'text/csv'); }
function importJson(file) {
  const rd = new FileReader();
  rd.onload = () => {
    try {
      const d = JSON.parse(rd.result);
      if (d.app !== 'cpk' || !Array.isArray(d.items) || typeof d.samples !== 'object') throw new Error('x');
      if (!confirm('いまのデータを、このバックアップで置き換えます。よろしいですか？')) return;
      S = Object.assign(blank(), d); save(); render(); toast('バックアップを読み込みました');
    } catch (e) { toast('CPK評価アプリのバックアップではありません'); }
  };
  rd.readAsText(file);
}
function loadDemo() {
  if (S.items.length && !confirm('いまのデータをデモ（架空のデータ）で置き換えます。先にバックアップを保存しましたか？')) return;
  S = Object.assign(blank(), JSON.parse(JSON.stringify(window.CPK_DEMO))); save(); setTab('eval');
}
function clearAll() {
  if (!confirm('すべてのデータ（項目・規格・測定値）を削除します。元に戻せません。よろしいですか？')) return;
  S = blank(); save(); render(); toast('削除しました');
}

/* ===================== 起動 ===================== */
document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => { closeOverlay(); setTab(b.dataset.tab); }));
$('#file-cam').addEventListener('change', (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) addFiles(fs); });
$('#file-pick').addEventListener('change', (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) addFiles(fs); });
$('#file-backup').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importJson(f); });
render();
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
