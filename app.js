'use strict';

/* ===================== 共通 ===================== */
const $ = (s) => document.querySelector(s);
const TESS_SRC = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';

const FIELDS = [
  { k: 'name', label: '氏名', type: 'text' },
  { k: 'kana', label: 'ふりがな', type: 'text' },
  { k: 'company', label: '会社名', type: 'text' },
  { k: 'industry', label: '業種', type: 'text', list: 'industry-list' },
  { k: 'dept', label: '部署', type: 'text' },
  { k: 'title', label: '役職', type: 'text' },
  { k: 'tel', label: '電話', type: 'tel', mode: 'tel' },
  { k: 'mobile', label: '携帯', type: 'tel', mode: 'tel' },
  { k: 'email', label: 'メール', type: 'email', mode: 'email' },
  { k: 'address', label: '住所', type: 'textarea' },
  { k: 'url', label: 'Webサイト', type: 'text', mode: 'url' },
  { k: 'memo', label: 'メモ', type: 'textarea' },
];

function store(key, val) {
  try {
    if (val === undefined) return localStorage.getItem(key);
    if (val === null) localStorage.removeItem(key);
    else localStorage.setItem(key, val);
  } catch (e) { /* 保存できない環境では何もしない */ }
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
    e.append(kid.nodeType ? kid : document.createTextNode(kid));
  });
  return e;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2800);
}

function newId() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

/* ===================== 端末内データベース(IndexedDB) ===================== */
const DB_NAME = 'meishi-db';
const STORE = 'cards';
const dbPromise = new Promise((resolve, reject) => {
  const r = indexedDB.open(DB_NAME, 1);
  r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: 'id' }); };
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

async function tx(mode, fn) {
  const db = await dbPromise;
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const rq = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(rq ? rq.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const dbAll = () => tx('readonly', (s) => s.getAll());
const dbPut = (c) => tx('readwrite', (s) => s.put(c));
const dbDel = (id) => tx('readwrite', (s) => s.delete(id));
const dbClear = () => tx('readwrite', (s) => s.clear());

/* ===================== 一覧 ===================== */
let cards = [];
const state = { q: '', sort: store('meishi.sort') || 'new', group: store('meishi.group') || 'folder', industry: '', folder: null };
const NO_INDUSTRY = '__none';
if (!['new', 'name'].includes(state.sort)) state.sort = 'new';
if (!['folder', 'none', 'company', 'industry'].includes(state.group)) state.group = 'folder';

const norm = (s) => String(s || '').normalize('NFKC').toLowerCase();
const searchText = (c) => norm(FIELDS.map((f) => c[f.k]).join(' '));

async function reload() {
  cards = await dbAll();
  renderList();
}

// 会社名の表記ゆれ（株式会社の有無・全角半角・大文字小文字・Co., Ltd など）をそろえて、同じ会社をまとめる
function companyKey(name) {
  return norm(name)
    .replace(/株式会社|有限会社|合同会社|\(株\)|\(有\)/g, '')
    .replace(/công ty( tnhh| cổ phần)?|cty|tnhh|co\.?,?\s*ltd\.?|ltd\.?|inc\.?|corp(oration)?\.?|jsc|llc|company|limited/g, '')
    .replace(/[\s.,()・'’"\-_]/g, '');
}

const byText = (a, b) => String(a).localeCompare(String(b), 'ja');
const nameKey = (c) => c.kana || c.name || '￿';
function sortCards(rows) {
  if (state.sort === 'name') rows.sort((a, b) => byText(nameKey(a), nameKey(b)));
  else rows.sort((a, b) => (b.created || '').localeCompare(a.created || ''));
  return rows;
}

function renderChips() {
  const box = $('#chips');
  if (state.group === 'folder') { box.hidden = true; state.industry = ''; return; }
  const counts = new Map();
  let none = 0;
  cards.forEach((c) => {
    const k = (c.industry || '').trim();
    if (k) counts.set(k, (counts.get(k) || 0) + 1); else none++;
  });
  if (!counts.size) { // 業種がまだ1件もない間は出さない
    box.hidden = true;
    state.industry = '';
    return;
  }
  const order = [...counts.entries()].sort((a, b) => b[1] - a[1] || byText(a[0], b[0]));
  const chip = (value, label, n) => el('button', {
    class: 'chip' + (state.industry === value ? ' active' : ''),
    type: 'button',
    onclick: () => { state.industry = value; renderList(); },
  }, label, el('small', { text: String(n) }));
  const nodes = [chip('', 'すべて', cards.length), ...order.map(([k, n]) => chip(k, k, n))];
  if (none) nodes.push(chip(NO_INDUSTRY, '未分類', none));
  if (state.industry && state.industry !== NO_INDUSTRY && !counts.has(state.industry)) state.industry = '';
  box.replaceChildren(...nodes);
  box.hidden = false;
}

function updateIndustryList() {
  const set = new Set(window.INDUSTRIES || []);
  cards.forEach((c) => { if (c.industry) set.add(c.industry.trim()); });
  $('#industry-list').replaceChildren(...[...set].map((v) => el('option', { value: v })));
}

function groupHead(label, n) {
  return el('li', { class: 'group-head' }, el('span', { text: label }), el('small', { text: n + '件' }));
}

// 行をグループ（会社ごと／業種ごと）に分けて、見出しつきの並びを返す
function groupNodes(rows, mode) {
  const byCompany = mode === 'company';
  const groups = new Map();
  rows.forEach((c) => {
    const raw = byCompany ? (c.company || '').trim() : (c.industry || '').trim();
    const key = byCompany ? companyKey(raw) : raw;
    if (!groups.has(key)) groups.set(key, { label: raw || (byCompany ? '（会社名なし）' : '（未分類）'), items: [] });
    groups.get(key).items.push(c);
  });
  const list = [...groups.entries()].sort((a, b) => {
    if (!a[0] !== !b[0]) return a[0] ? -1 : 1; // 空のグループは最後
    return byText(a[1].label, b[1].label);
  });
  const nodes = [];
  list.forEach(([, g]) => {
    nodes.push(groupHead(g.label, g.items.length));
    g.items.forEach((c) => nodes.push(itemNode(c)));
  });
  return nodes;
}

function renderList() {
  renderChips();
  const q = norm(state.q).trim();
  if (state.group === 'folder' && !q) { renderFolders(); updateIndustryList(); return; }
  const mode = state.group === 'folder' ? 'company' : state.group; // フォルダ表示中の検索は、会社ごとの検索結果にする
  const rows = cards.filter((c) => {
    if (q && !searchText(c).includes(q)) return false;
    if (state.industry === NO_INDUSTRY) return !(c.industry || '').trim();
    if (state.industry) return (c.industry || '').trim() === state.industry;
    return true;
  });
  sortCards(rows);

  const nodes = mode === 'none' ? rows.map(itemNode) : groupNodes(rows, mode);
  $('#list').replaceChildren(...nodes);
  const filtered = q || state.industry;
  $('#count').textContent = filtered ? `${rows.length}件 / 全${cards.length}件` : `全${cards.length}件`;
  $('#empty').hidden = cards.length > 0;
  $('#count').hidden = cards.length === 0;
  updateIndustryList();
}

/* ===================== フォルダ（業種 → 会社 → 名刺） ===================== */
const FOLDERS_KEY = 'meishi.folders';
function extraFolders() {
  try {
    const a = JSON.parse(store(FOLDERS_KEY) || '[]');
    return Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x.trim()) : [];
  } catch (e) { return []; }
}
function saveExtraFolders(list) { store(FOLDERS_KEY, JSON.stringify([...new Set(list.map((x) => x.trim()).filter(Boolean))])); }
function allFolderNames() {
  const set = new Set(extraFolders());
  cards.forEach((c) => { const k = (c.industry || '').trim(); if (k) set.add(k); });
  return set;
}
function folderOptions() { return [...new Set([...(window.INDUSTRIES || []), ...allFolderNames()])]; }

function folderStats() {
  const map = new Map();
  allFolderNames().forEach((n) => map.set(n, { items: [], companies: new Set() }));
  const none = { items: [], companies: new Set() };
  cards.forEach((c) => {
    const k = (c.industry || '').trim();
    const t = k ? map.get(k) : none;
    t.items.push(c);
    const ck = companyKey(c.company);
    if (ck) t.companies.add(ck);
  });
  return { map, none };
}

function folderTile(name, t, value) {
  return el('li', null,
    el('button', { class: 'folder', type: 'button', onclick: () => openFolder(value === undefined ? name : value) },
      el('span', { class: 'ficon', text: '📁' }),
      el('div', { class: 'meta' },
        el('strong', { text: name }),
        el('span', { text: !t.items.length ? '（空のフォルダ）' : t.companies.size ? `${t.companies.size}社・${t.items.length}件` : `${t.items.length}件` }))));
}

function renderFolders() {
  const { map, none } = folderStats();
  const nodes = [];
  if (state.folder !== null && state.folder !== NO_INDUSTRY && !map.has(state.folder)) state.folder = null;
  let count;
  if (state.folder === null) {
    nodes.push(el('li', { class: 'folder-actions' },
      el('button', { type: 'button', onclick: createFolder, text: '＋ フォルダを作る' }),
      el('button', { type: 'button', onclick: autoSort, text: '🤖 自動で振り分け' })));
    const entries = [...map.entries()].sort((a, b) => b[1].items.length - a[1].items.length || byText(a[0], b[0]));
    entries.forEach(([name, t]) => nodes.push(folderTile(name, t)));
    if (none.items.length) nodes.push(folderTile('未分類', none, NO_INDUSTRY));
    count = `${entries.length + (none.items.length ? 1 : 0)}フォルダ / 全${cards.length}件`;
  } else {
    const isNone = state.folder === NO_INDUSTRY;
    const t = isNone ? none : map.get(state.folder);
    nodes.push(el('li', { class: 'folder-bar' },
      el('button', { type: 'button', onclick: closeFolder, text: '‹ フォルダ' }),
      el('strong', { text: '📁 ' + (isNone ? '未分類' : state.folder) }),
      isNone ? null : el('button', { type: 'button', onclick: renameFolder, text: '名前を変更' }),
      isNone ? null : el('button', { type: 'button', class: 'danger', onclick: deleteFolder, text: '削除' })));
    const rows = sortCards(t.items.slice());
    if (!rows.length) nodes.push(el('li', { class: 'folder-empty', text: 'このフォルダは空です。名刺の詳細画面の「フォルダ」から、ここに移せます。' }));
    nodes.push(...groupNodes(rows, 'company'));
    count = `${t.companies.size}社 / ${rows.length}件`;
  }
  $('#list').replaceChildren(...nodes);
  $('#count').textContent = count;
  $('#count').hidden = false;
  $('#empty').hidden = cards.length > 0 || extraFolders().length > 0;
  if (!$('#empty').hidden) $('#count').hidden = true;
}

function openFolder(value) {
  state.folder = value;
  history.pushState({ folder: 1 }, '');
  renderList();
  window.scrollTo(0, 0);
}
function closeFolder() {
  if (history.state && history.state.folder) history.back();
  else { state.folder = null; renderList(); }
}

function validFolderName(name) {
  if (!name) return false;
  if (name === '未分類' || name === NO_INDUSTRY) { toast('その名前は使えません'); return false; }
  if (name.length > 30) { toast('名前は30文字までです'); return false; }
  return true;
}

function createFolder() {
  const name = (prompt('新しいフォルダ（業種）の名前') || '').trim();
  if (!name) return;
  if (!validFolderName(name)) return;
  if (allFolderNames().has(name)) { toast('同じ名前のフォルダがあります'); return; }
  saveExtraFolders([...extraFolders(), name]);
  renderList();
  toast('「' + name + '」を作りました');
}

async function renameFolder() {
  const old = state.folder;
  if (old === null || old === NO_INDUSTRY) return;
  const nv = (prompt('フォルダの新しい名前', old) || '').trim();
  if (!nv || nv === old || !validFolderName(nv)) return;
  if (allFolderNames().has(nv) && !confirm('「' + nv + '」は既にあります。2つのフォルダを1つにまとめますか？')) return;
  const now = new Date().toISOString();
  for (const c of cards.filter((x) => (x.industry || '').trim() === old)) {
    c.industry = nv; c.updated = now;
    await dbPut(c);
  }
  saveExtraFolders(extraFolders().filter((x) => x !== old).concat(nv));
  state.folder = nv;
  await reload();
  toast('名前を変更しました');
}

async function deleteFolder() {
  const name = state.folder;
  if (name === null || name === NO_INDUSTRY) return;
  const inside = cards.filter((x) => (x.industry || '').trim() === name);
  const msg = inside.length
    ? '「' + name + '」を削除します。中の名刺' + inside.length + '件は削除されず、「未分類」に移ります。よろしいですか？'
    : '空のフォルダ「' + name + '」を削除しますか？';
  if (!confirm(msg)) return;
  const now = new Date().toISOString();
  for (const c of inside) { c.industry = ''; c.updated = now; await dbPut(c); }
  saveExtraFolders(extraFolders().filter((x) => x !== name));
  await reload();
  closeFolder();
  toast('フォルダを削除しました');
}

// 未分類の名刺を、会社名から自動でフォルダ（業種）に振り分ける
async function autoSort() {
  const targets = cards.filter((c) => !(c.industry || '').trim() && (c.company || '').trim());
  if (!targets.length) { toast('振り分けできる未分類の名刺はありません'); return; }
  const hasKey = !!(store(KEY_API) || '').trim();
  let msg = '未分類の' + targets.length + '件を、会社名から自動で振り分けます。\nまず会社名のキーワードで判定します（外れることもあります）。';
  if (hasKey) msg += '\nわからなかったものは Claude で判定します。会社名・部署・肩書・メモ・Webサイトの文字だけを Anthropic に送ります（画像は送りません）。';
  if (!confirm(msg)) return;
  const now = new Date().toISOString();
  let byKeyword = 0;
  let byClaude = 0;
  const rest = [];
  for (const c of targets) {
    const g = window.guessIndustry(c.company);
    if (g) { c.industry = g; c.updated = now; await dbPut(c); byKeyword++; } else rest.push(c);
  }
  let failed = '';
  if (hasKey && rest.length) {
    toast('Claudeで判定中…');
    try { byClaude = await classifyWithClaude(rest); } catch (e) { failed = e.message; }
  }
  await reload();
  const total = byKeyword + byClaude;
  const left = targets.length - total;
  toast(total + '件を振り分けました' + (left ? '（' + left + '件は判定できませんでした）' : '') + (failed ? '／Claude：' + failed : ''));
}

// 詳細画面のフォルダ移動
function folderSelect(c) {
  const cur = (c.industry || '').trim();
  const names = folderOptions();
  if (cur && !names.includes(cur)) names.push(cur);
  const sel = el('select', { 'aria-label': 'フォルダ' },
    el('option', { value: '', text: '未分類' }),
    ...names.map((n) => el('option', { value: n, text: n })),
    el('option', { value: '__new', text: '＋ 新しいフォルダ…' }));
  sel.value = cur;
  sel.addEventListener('change', async () => {
    let v = sel.value;
    if (v === '__new') {
      v = (prompt('新しいフォルダ（業種）の名前') || '').trim();
      if (!v || !validFolderName(v)) { sel.value = cur; return; }
    }
    c.industry = v;
    c.updated = new Date().toISOString();
    await dbPut(c);
    await reload();
    renderDetail();
    toast(v ? '「' + v + '」に移しました' : '未分類に戻しました');
  });
  return sel;
}

function itemNode(c) {
  const label = (c.name || c.company || '?').trim().charAt(0);
  const thumb = c.thumb || c.photo;
  const avatar = thumb
    ? el('img', { class: 'avatar', src: thumb, alt: '', loading: 'lazy', decoding: 'async' })
    : el('div', { class: 'avatar', text: label });
  const sub = [c.company, c.title].filter(Boolean).join(' / ');
  const tag = (c.industry || '').trim();
  const contact = c.mobile || c.tel || c.email || '';
  return el('li', null,
    el('button', { class: 'item', onclick: () => openDetail(c.id) },
      avatar,
      el('div', { class: 'meta' },
        el('strong', { text: c.name || c.company || '(名称なし)' }),
        sub ? el('span', { text: sub }) : null,
        tag && (state.group === 'none' || state.group === 'company') ? el('span', null, el('i', { class: 'tag', text: tag })) : null,
        contact ? el('span', { text: contact }) : null)));
}

/* ===================== 画面(オーバーレイ)管理 ===================== */
const stack = [];
function openOv(id) {
  const ov = $(id);
  ov.style.zIndex = String(10 + stack.length); // 後から開いた画面を必ず手前に出す
  ov.hidden = false;
  stack.push(id);
  history.pushState({ ov: id }, '');
  document.body.classList.add('noscroll');
}
function closeOv() { if (stack.length) history.back(); }
window.addEventListener('popstate', () => {
  const id = stack.pop();
  if (!id) {
    if (state.folder !== null) { state.folder = null; renderList(); } // フォルダを開いているときの「戻る」
    return;
  }
  $(id).hidden = true;
  if (!stack.length) document.body.classList.remove('noscroll');
  if (id === '#form-view') onFormClosed();
});

/* ===================== 詳細 ===================== */
let detailId = null;

function openDetail(id) {
  detailId = id;
  renderDetail();
  openOv('#detail-view');
}

function renderDetail() {
  const c = cards.find((x) => x.id === detailId);
  const body = $('#detail-body');
  if (!c) { body.replaceChildren(); return; }

  const rows = [];
  const add = (label, value, href) => {
    if (!value) return;
    rows.push(el('div', { class: 'row' },
      el('dt', { text: label }),
      el('dd', null, href ? el('a', { href, target: href.startsWith('http') ? '_blank' : null, rel: 'noopener' }, value) : value)));
  };
  add('会社名', c.company);
  add('部署', c.dept);
  add('役職', c.title);
  add('電話', c.tel, c.tel && 'tel:' + c.tel.replace(/[^\d+]/g, ''));
  add('携帯', c.mobile, c.mobile && 'tel:' + c.mobile.replace(/[^\d+]/g, ''));
  add('メール', c.email, c.email && 'mailto:' + c.email);
  add('住所', c.address, c.address && 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(c.address.replace(/\n/g, ' ')));
  add('Webサイト', c.url, c.url && (/^https?:\/\//i.test(c.url) ? c.url : 'https://' + c.url));
  add('メモ', c.memo);
  add('登録日', c.created ? new Date(c.created).toLocaleDateString('ja-JP') : '');

  const phone = c.mobile || c.tel;
  rows.splice(Math.min(1, rows.length), 0, el('div', { class: 'row' }, el('dt', { text: 'フォルダ' }), el('dd', null, folderSelect(c))));
  const quick = el('div', { class: 'quick' },
    phone ? el('a', { href: 'tel:' + phone.replace(/[^\d+]/g, ''), text: '📞 電話' }) : null,
    c.email ? el('a', { href: 'mailto:' + c.email, text: '✉️ メール' }) : null,
    el('button', { onclick: () => downloadVCard(c), text: '👤 連絡先に追加' }));

  body.replaceChildren(
    c.photo ? el('img', { class: 'detail-photo', src: c.photo, alt: '名刺の写真' }) : null,
    el('div', { class: 'detail-head' },
      el('div', { class: 'name', text: c.name || c.company || '(名称なし)' }),
      c.kana ? el('div', { class: 'kana', text: c.kana }) : null),
    quick,
    el('dl', { class: 'rows', style: 'margin:12px 0' }, rows),
    el('button', { class: 'danger detail-del', onclick: () => removeCard(c.id), text: 'この名刺を削除' }));
}

async function removeCard(id) {
  if (!confirm('この名刺を削除しますか？（元に戻せません）')) return;
  await dbDel(id);
  await reload();
  // 一番上の画面を閉じる。編集画面からの場合は、閉じたあと onFormClosed が詳細画面も閉じる
  closeOv();
  toast('削除しました');
}

function toVCard(c) {
  const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
  const L = ['BEGIN:VCARD', 'VERSION:3.0',
    'FN:' + esc(c.name || c.company),
    'N:' + esc(c.name) + ';;;;'];
  if (c.company || c.dept) L.push('ORG:' + esc(c.company) + (c.dept ? ';' + esc(c.dept) : ''));
  if (c.title) L.push('TITLE:' + esc(c.title));
  if (c.industry) L.push('CATEGORIES:' + esc(c.industry));
  if (c.tel) L.push('TEL;TYPE=WORK,VOICE:' + esc(c.tel));
  if (c.mobile) L.push('TEL;TYPE=CELL:' + esc(c.mobile));
  if (c.email) L.push('EMAIL;TYPE=INTERNET:' + esc(c.email));
  if (c.address) L.push('ADR;TYPE=WORK:;;' + esc(c.address) + ';;;;');
  if (c.url) L.push('URL:' + esc(c.url));
  if (c.memo) L.push('NOTE:' + esc(c.memo));
  L.push('END:VCARD');
  return L.join('\r\n');
}
function downloadVCard(c) {
  const name = (c.name || c.company || 'meishi').replace(/[\\/:*?"<>|\s]+/g, '_');
  download(name + '.vcf', new Blob([toVCard(c)], { type: 'text/vcard;charset=utf-8' }));
}

/* ===================== 登録・編集フォーム ===================== */
const form = { id: null, base: null, photo: '', ocrCanvas: null, token: 0, dirty: false, isNew: true };

function buildForm() {
  const f = $('#card-form');
  f.replaceChildren(...FIELDS.map((fd) => {
    const input = fd.type === 'textarea'
      ? el('textarea', { name: fd.k, rows: 3 })
      : el('input', { name: fd.k, type: fd.type, inputmode: fd.mode || null, list: fd.list || null, autocapitalize: 'off' });
    input.addEventListener('input', () => { form.dirty = true; });
    return el('label', null, fd.label, input);
  }));
}

function fillForm(data, { overwrite = true } = {}) {
  FIELDS.forEach((fd) => {
    const input = $('#card-form').elements[fd.k];
    if (!input) return;
    if (overwrite || !input.value) input.value = data[fd.k] || '';
  });
}
function readForm() {
  const out = {};
  FIELDS.forEach((fd) => { out[fd.k] = ($('#card-form').elements[fd.k].value || '').trim(); });
  return out;
}

function openForm({ card, ocr = false }) {
  form.base = card || null;
  form.isNew = !card;
  form.id = card ? card.id : newId();
  form.photo = card ? card.photo || '' : '';
  form.ocrCanvas = null;
  form.dirty = false;
  form.token++;

  fillForm(card || {}, { overwrite: true });
  $('#form-title').textContent = card ? '名刺を編集' : '名刺を登録';
  $('#form-delete').hidden = !card;
  $('#ocr-box').hidden = !ocr;
  $('#crop-box').hidden = true;
  $('#card-form').hidden = false;
  $('#form-save').disabled = false;
  $('#recrop').hidden = true;
  crop.src = null;
  if (ocr) initEngineSelect();
  $('#ocr-raw').textContent = '';
  $('#form-photo').removeAttribute('src');
  const edit = $('#form-photo-edit');
  edit.hidden = !(card && card.photo);
  if (card && card.photo) edit.src = card.photo;
  $('#form-view .scroll').scrollTop = 0;
  openOv('#form-view');
}

function onFormClosed() {
  form.token++; // 進行中のOCR結果を捨てる
  if (stack.includes('#detail-view')) {
    if (!cards.some((c) => c.id === detailId)) closeOv();
    else renderDetail();
  }
}

async function saveForm() {
  const data = readForm();
  if (!(data.name || data.company || data.email || data.tel || data.mobile)) {
    toast('氏名・会社名・連絡先のどれかを入力してください');
    return;
  }
  if (form.isNew) {
    const dup = cards.find((c) =>
      (data.email && c.email && norm(c.email) === norm(data.email)) ||
      (data.name && c.name && norm(c.name) === norm(data.name) && norm(c.company) === norm(data.company)));
    if (dup && !confirm('同じ名刺が登録済みかもしれません（' + (dup.name || dup.company) + '）。\nそれでも保存しますか？')) return;
  }
  const now = new Date().toISOString();
  const card = Object.assign({}, form.base || {}, data, {
    id: form.id,
    created: (form.base && form.base.created) || now,
    updated: now,
    photo: form.photo || '',
  });
  if (form.photo && form.photo !== (form.base && form.base.photo)) card.thumb = await makeThumb(form.photo);
  if (!form.photo) delete card.thumb;
  try {
    await dbPut(card);
  } catch (e) {
    toast('保存できませんでした（端末の空き容量を確認してください）');
    return;
  }
  await reload();
  form.dirty = false;
  closeOv();
  toast('保存しました');
}

function cancelForm() {
  if (form.dirty && !confirm('保存せずに閉じますか？')) return;
  form.dirty = false;
  closeOv();
}

/* ===================== 画像処理・OCR ===================== */
function loadImage(file) {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('画像を読み込めませんでした')); };
    img.src = url;
  });
}
function scaleToCanvas(img, max) {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const r = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * r));
  c.height = Math.max(1, Math.round(h * r));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}
function makeThumb(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(scaleToCanvas(img, 160).toDataURL('image/jpeg', 0.7));
    img.onerror = () => resolve('');
    img.src = dataUrl;
  });
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (window.Tesseract) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('文字認識ライブラリを読み込めませんでした。ネット接続を確認してください。'));
    document.head.appendChild(s);
  });
}

function setOcr(msg, progress, isError) {
  const m = $('#ocr-msg');
  m.textContent = msg;
  m.className = isError ? 'err' : '';
  const bar = $('#ocr-bar');
  bar.hidden = progress == null;
  if (progress != null) bar.value = progress;
}

async function recognize(canvas) {
  await loadScript(TESS_SRC);
  const langs = $('#ocr-lang').value.split('+');
  const worker = await Tesseract.createWorker(langs, 1, {
    logger: (m) => {
      if (m.status === 'recognizing text') setOcr('文字を読み取り中… ' + Math.round(m.progress * 100) + '%', m.progress);
      else setOcr('言語データを準備中…（初回は時間がかかります）', null);
    },
  });
  try {
    const { data } = await worker.recognize(canvas);
    return data.text || '';
  } finally {
    await worker.terminate();
  }
}

/* ===================== 名刺の自動検出・切り抜き ===================== */
const crop = { src: null, quad: null };

// 大津の方法：hist[0..nb-1] を2つに分けるしきい値（この番号以下が「低いほう」）を返す
function otsuThreshold(hist, nb) {
  let total = 0;
  let sum = 0;
  for (let i = 0; i < nb; i++) { total += hist[i]; sum += i * hist[i]; }
  let sumB = 0, wB = 0, best = -1, thr = Math.floor(nb / 2);
  for (let t = 0; t < nb; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

function polyArea(q) {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const [x1, y1] = q[i];
    const [x2, y2] = q[(i + 1) % 4];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

// 4近傍でつながった一番大きなかたまりだけ残す
function largestComponent(mask, w, h) {
  const n = w * h;
  const seen = new Uint8Array(n);
  const stack = new Int32Array(n);
  const order = new Int32Array(n);
  let best = null;
  for (let s = 0; s < n; s++) {
    if (!mask[s] || seen[s]) continue;
    let sp = 0;
    let cnt = 0;
    stack[sp++] = s; seen[s] = 1;
    while (sp) {
      const p = stack[--sp];
      order[cnt++] = p;
      const x = p % w;
      if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
      if (p >= w && mask[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[sp++] = p - w; }
      if (p < n - w && mask[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[sp++] = p + w; }
    }
    if (!best || cnt > best.length) best = order.slice(0, cnt);
  }
  const out = new Uint8Array(n);
  if (best) for (let i = 0; i < best.length; i++) out[best[i]] = 1;
  return { mask: out, area: best ? best.length : 0 };
}

// 文字やロゴの部分（穴）を埋める
function fillHoles(mask, w, h) {
  const n = w * h;
  const bg = new Uint8Array(n);
  const stack = new Int32Array(n);
  let sp = 0;
  const push = (p) => { if (!mask[p] && !bg[p]) { bg[p] = 1; stack[sp++] = p; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (sp) {
    const p = stack[--sp];
    const x = p % w;
    if (x > 0) push(p - 1);
    if (x < w - 1) push(p + 1);
    if (p >= w) push(p - w);
    if (p < n - w) push(p + w);
  }
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = mask[i] || !bg[i] ? 1 : 0;
  return out;
}

// 縮小(erode)・膨張(dilate)。縮小→膨張で、細いつながりやギザギザを消す
function morph(mask, w, h, erode) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const c = mask[p];
      const l = x > 0 ? mask[p - 1] : 0;
      const r = x < w - 1 ? mask[p + 1] : 0;
      const u = y > 0 ? mask[p - w] : 0;
      const d = y < h - 1 ? mask[p + w] : 0;
      out[p] = erode ? (c && l && r && u && d ? 1 : 0) : (c || l || r || u || d ? 1 : 0);
    }
  }
  return out;
}

// 名刺の紙は「色味が少ない（無彩色に近い）」ことを手がかりに、背景（机など）と見分けて
// 4つの角を返す。順番は 左上, 右上, 右下, 左下（元画像の座標）。
// 明るさでは見分けない（照明や反射で背景のほうが明るいことがあるため）。
function detectCard(canvas) {
  const W = canvas.width;
  const H = canvas.height;
  const fallback = () => {
    const q = [[W * 0.04, H * 0.04], [W * 0.96, H * 0.04], [W * 0.96, H * 0.96], [W * 0.04, H * 0.96]];
    q.auto = false; // 自動で見つけられなかった
    return q;
  };
  try {
    const r = Math.min(1, 360 / Math.max(W, H));
    const w = Math.max(8, Math.round(W * r));
    const h = Math.max(8, Math.round(H * r));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    const n = w * h;
    const NB = 512;
    const bin = new Int16Array(n).fill(-1); // 色味の段階（暗すぎる画素は -1）
    const hist = new Uint32Array(NB);
    for (let i = 0; i < n; i++) {
      const mx = Math.max(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
      if (mx < 51) continue; // 暗すぎて色味が当てにならない
      const mn = Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
      const s = (mx - mn) / mx;
      const b = Math.min(NB - 1, Math.floor(s * 2 * (NB - 1))); // 彩度0〜0.5を細かく分ける
      bin[i] = b;
      hist[b]++;
    }
    // 2段階で絞り込む（無彩色 → さらに無彩色に近いもの）
    const t1 = otsuThreshold(hist, NB);
    const hist2 = new Uint32Array(NB);
    for (let b = 0; b <= t1; b++) hist2[b] = hist[b];
    const t2 = otsuThreshold(hist2, t1 + 1);

    const mask0 = new Uint8Array(n);
    for (let i = 0; i < n; i++) mask0[i] = bin[i] >= 0 && bin[i] <= t2 ? 1 : 0;
    let m = largestComponent(mask0, w, h).mask;
    m = fillHoles(m, w, h);
    for (let k = 0; k < 2; k++) m = morph(m, w, h, true);
    for (let k = 0; k < 2; k++) m = morph(m, w, h, false);
    const lc = largestComponent(m, w, h);
    if (!lc.area) return fallback();
    const frac = lc.area / n;
    if (frac < 0.06 || frac > 0.92) return fallback();

    let tl = [1e9, 0, 0], br = [-1e9, 0, 0], tr = [-1e9, 0, 0], bl = [1e9, 0, 0];
    for (let p = 0; p < n; p++) {
      if (!lc.mask[p]) continue;
      const x = p % w;
      const y = (p / w) | 0;
      const a = x + y;
      const b = x - y;
      if (a < tl[0]) tl = [a, x, y];
      if (a > br[0]) br = [a, x, y];
      if (b > tr[0]) tr = [b, x, y];
      if (b < bl[0]) bl = [b, x, y];
    }
    // 画素の中心→外周へ半画素ぶん広げて、元の座標に戻す
    const quad = [
      [tl[1] - 0.5, tl[2] - 0.5],
      [tr[1] + 1.5, tr[2] - 0.5],
      [br[1] + 1.5, br[2] + 1.5],
      [bl[1] - 0.5, bl[2] + 1.5],
    ].map(([x, y]) => [Math.max(0, Math.min(W, x / r)), Math.max(0, Math.min(H, y / r))]);
    if (polyArea(quad) < W * H * 0.05) return fallback();
    quad.auto = true;
    return quad;
  } catch (e) {
    return fallback();
  }
}

// 出力の長方形(dst) → 元画像の四角形(src) の射影変換（8つの係数）を解く
function solveHomography(dst, src) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = dst[i];
    const [x, y] = src[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y);
  }
  const n = 8;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]];
    [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i];
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  const hh = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let c = i + 1; c < n; c++) s -= A[i][c] * hh[c];
    hh[i] = s / A[i][i];
  }
  return hh;
}

function warpCard(srcCanvas, quad, W, H) {
  const hm = solveHomography([[0, 0], [W, 0], [W, H], [0, H]], quad);
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;
  const sd = srcCanvas.getContext('2d').getImageData(0, 0, sw, sh).data;
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const octx = out.getContext('2d');
  const img = octx.createImageData(W, H);
  const o = img.data;
  let k = 0;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const d = hm[6] * (i + 0.5) + hm[7] * (j + 0.5) + 1;
      let x = (hm[0] * (i + 0.5) + hm[1] * (j + 0.5) + hm[2]) / d - 0.5;
      let y = (hm[3] * (i + 0.5) + hm[4] * (j + 0.5) + hm[5]) / d - 0.5;
      x = Math.max(0, Math.min(sw - 1, x));
      y = Math.max(0, Math.min(sh - 1, y));
      const x0 = x | 0;
      const y0 = y | 0;
      const x1 = Math.min(sw - 1, x0 + 1);
      const y1 = Math.min(sh - 1, y0 + 1);
      const fx = x - x0;
      const fy = y - y0;
      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      o[k]     = sd[i00] * w00 + sd[i10] * w10 + sd[i01] * w01 + sd[i11] * w11;
      o[k + 1] = sd[i00 + 1] * w00 + sd[i10 + 1] * w10 + sd[i01 + 1] * w01 + sd[i11 + 1] * w11;
      o[k + 2] = sd[i00 + 2] * w00 + sd[i10 + 2] * w10 + sd[i01 + 2] * w01 + sd[i11 + 2] * w11;
      o[k + 3] = 255;
      k += 4;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

// 照明のムラや影をならす（紙の明るさの分布を推定して、全体を同じ明るさの白にそろえる）。
// 紙が明るい色の名刺にだけ使う（暗い色の名刺では逆効果なため）。
function flattenLight(canvas) {
  const W = canvas.width;
  const H = canvas.height;
  const ctx = canvas.getContext('2d');
  const sw = Math.max(16, Math.round(W / 10));
  const sh = Math.max(16, Math.round(H / 10));
  const small = document.createElement('canvas');
  small.width = sw; small.height = sh;
  const sctx = small.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(canvas, 0, 0, sw, sh);
  const sd = sctx.getImageData(0, 0, sw, sh).data;
  let lum = new Float32Array(sw * sh);
  for (let i = 0; i < lum.length; i++) lum[i] = (sd[i * 4] * 299 + sd[i * 4 + 1] * 587 + sd[i * 4 + 2] * 114) / 1000;

  // 紙の明るさの中央値が低い（暗い色の名刺）ときは何もしない
  const sorted = Float32Array.from(lum).sort();
  if (sorted[Math.floor(sorted.length * 0.5)] < 120) return canvas;

  // 文字やロゴを消すために最大値フィルタ → なめらかにするために平均フィルタ（どちらも縦横に分けて計算）
  const filt = (src, r, useMax) => {
    const tmp = new Float32Array(sw * sh);
    const out = new Float32Array(sw * sh);
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        let acc = useMax ? 0 : 0, cnt = 0;
        for (let k = -r; k <= r; k++) {
          const xx = Math.min(sw - 1, Math.max(0, x + k));
          const v = src[y * sw + xx];
          if (useMax) acc = Math.max(acc, v); else { acc += v; cnt++; }
        }
        tmp[y * sw + x] = useMax ? acc : acc / cnt;
      }
    }
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        let acc = 0, cnt = 0;
        for (let k = -r; k <= r; k++) {
          const yy = Math.min(sh - 1, Math.max(0, y + k));
          const v = tmp[yy * sw + x];
          if (useMax) acc = Math.max(acc, v); else { acc += v; cnt++; }
        }
        out[y * sw + x] = useMax ? acc : acc / cnt;
      }
    }
    return out;
  };
  const r1 = Math.max(3, Math.round(Math.min(sw, sh) / 8));
  let bg = filt(lum, r1, true);
  bg = filt(bg, Math.max(2, Math.round(r1 * 0.7)), false);
  bg = filt(bg, Math.max(2, Math.round(r1 * 0.7)), false);

  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  const TARGET = 238;
  let k = 0;
  for (let y = 0; y < H; y++) {
    const gy = Math.min(sh - 1.001, Math.max(0, (y + 0.5) / H * sh - 0.5));
    const y0 = gy | 0;
    const fy = gy - y0;
    for (let x = 0; x < W; x++) {
      const gx = Math.min(sw - 1.001, Math.max(0, (x + 0.5) / W * sw - 0.5));
      const x0 = gx | 0;
      const fx = gx - x0;
      const b = bg[y0 * sw + x0] * (1 - fx) * (1 - fy) + bg[y0 * sw + x0 + 1] * fx * (1 - fy) +
        bg[(y0 + 1) * sw + x0] * (1 - fx) * fy + bg[(y0 + 1) * sw + x0 + 1] * fx * fy;
      const g = Math.min(2.2, Math.max(0.9, TARGET / Math.max(b, 1)));
      d[k] *= g; d[k + 1] *= g; d[k + 2] *= g;
      k += 4;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

// 紙の白を白く、文字を黒くして、スキャンしたような見た目にする
function enhanceCard(canvas) {
  const ctx = canvas.getContext('2d');
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const hist = new Uint32Array(256);
  const total = d.length / 4;
  for (let i = 0; i < d.length; i += 4) {
    hist[Math.round((d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000)]++;
  }
  const pct = (p) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * p) return v; }
    return 255;
  };
  const lo = Math.min(pct(0.01), 80);
  const hi = Math.max(pct(0.92), 140);
  if (hi - lo < 30) return canvas;
  const scale = 255 / (hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = (d[i] - lo) * scale;
    d[i + 1] = (d[i + 1] - lo) * scale;
    d[i + 2] = (d[i + 2] - lo) * scale;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function outSize(q) {
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const w = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2;
  const h = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  const long = Math.min(2000, Math.max(1200, Math.round(Math.max(w, h) * 1.5)));
  const k = long / Math.max(w, h, 1);
  return [Math.max(16, Math.round(w * k)), Math.max(16, Math.round(h * k))];
}

/* --- 切り抜き画面 --- */
function layoutCrop() {
  const { src, quad } = crop;
  $('#crop-svg').setAttribute('viewBox', '0 0 ' + src.width + ' ' + src.height);
  $('#crop-poly').setAttribute('points', quad.map((p) => p[0] + ',' + p[1]).join(' '));
  $('#crop-stage').querySelectorAll('.handle').forEach((hd, i) => {
    hd.style.left = (quad[i][0] / src.width * 100) + '%';
    hd.style.top = (quad[i][1] / src.height * 100) + '%';
  });
}

function buildHandles() {
  const stage = $('#crop-stage');
  stage.querySelectorAll('.handle').forEach((hd) => hd.remove());
  for (let i = 0; i < 4; i++) {
    const hd = el('div', { class: 'handle' });
    let dragging = false;
    hd.addEventListener('pointerdown', (e) => { dragging = true; hd.setPointerCapture(e.pointerId); e.preventDefault(); });
    hd.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const r = stage.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      crop.quad[i] = [x * crop.src.width, y * crop.src.height];
      layoutCrop();
    });
    const end = () => { dragging = false; };
    hd.addEventListener('pointerup', end);
    hd.addEventListener('pointercancel', end);
    stage.append(hd);
  }
}

// 写真を時計回りに90°回転し、4つの角も一緒に動かす
function rotateCrop() {
  if (!crop.src) return;
  const src = crop.src;
  const H = src.height;
  const c = document.createElement('canvas');
  c.width = src.height;
  c.height = src.width;
  const ctx = c.getContext('2d');
  ctx.translate(c.width, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(src, 0, 0);
  const m = crop.quad.map(([x, y]) => [H - y, x]);
  crop.quad = [m[3], m[0], m[1], m[2]];
  crop.src = c;
  const cv = $('#crop-canvas');
  cv.width = c.width;
  cv.height = c.height;
  cv.getContext('2d').drawImage(c, 0, 0);
  layoutCrop();
}

function setCropSource(src) {
  crop.src = src;
  crop.quad = detectCard(src);
  const cv = $('#crop-canvas');
  cv.width = src.width;
  cv.height = src.height;
  cv.getContext('2d').drawImage(src, 0, 0);
}

function showCrop(src, keep) {
  if (!keep) setCropSource(src);
  buildHandles();
  layoutCrop();
  $('#crop-box').hidden = false;
  $('#ocr-box').hidden = true;
  $('#card-form').hidden = true;
  $('#form-save').disabled = true;
  $('#form-view .scroll').scrollTop = 0;
}

async function confirmCrop(useFull) {
  if (!crop.src) return;
  const token = form.token;
  const { src } = crop;
  const quad = useFull
    ? [[0, 0], [src.width, 0], [src.width, src.height], [0, src.height]]
    : crop.quad.map((p) => p.slice());
  $('#crop-box').hidden = true;
  $('#ocr-box').hidden = false;
  $('#card-form').hidden = false;
  $('#form-save').disabled = false;
  $('#recrop').hidden = false;
  $('#ocr-retry').disabled = true;
  setOcr('名刺を切り抜いています…', null);
  await new Promise((res) => setTimeout(res, 30)); // 表示を先に更新させる
  try {
    const [W, H] = outSize(quad);
    const warped = warpCard(src, quad, W, H);
    if (!useFull) { flattenLight(warped); enhanceCard(warped); }
    if (token !== form.token) return;
    form.ocrCanvas = warped;
    form.photo = scaleToCanvas(warped, 1200).toDataURL('image/jpeg', 0.85);
    form.dirty = true;
    $('#form-photo').src = form.photo;
  } catch (e) {
    setOcr('切り抜きに失敗しました：' + e.message, null, true);
    $('#ocr-retry').disabled = false;
    return;
  }
  await runOcr();
}

/* ===================== 読み取り（Claude / 端末内） ===================== */
const KEY_API = 'meishi.apikey';
const KEY_MODEL = 'meishi.model';
const KEY_ENGINE = 'meishi.engine';
const CLAUDE_PROMPT = [
  'これは名刺の画像です。書かれている内容を読み取り、次のJSONだけを返してください（説明文やコードブロックは付けない）。',
  'キー: name(氏名), kana(ふりがな), company(会社名), industry(業種), dept(部署), title(役職), tel(電話), mobile(携帯), email(メール), address(住所), url(Webサイト), memo(その他)',
  'ルール:',
  '- 書かれていない項目、読めない項目は空文字にする。推測で補わない。ただし industry だけは、会社名や事業内容から明らかな場合に限り、次の候補から最も近いものを1つ選ぶ（不明なら空文字）: ' + (window.INDUSTRIES || []).join('、') + '。',
  '- 日本語・ベトナム語・英語は、書かれているとおりに書き写す。翻訳しない。ベトナム語の声調記号も正確に写す。',
  '- 氏名は姓と名のあいだに空白を入れない（日本語の場合）。資格名（一級建築士など）は氏名や役職に入れず memo に入れる。',
  '- 事務所や支店が複数ある場合は、最初に書かれている事務所の住所・電話を address / tel に入れ、2か所目以降は memo に「事務所2: 住所 / Tel …」の形で書く。',
  '- FAX は memo に「FAX: …」と書く。',
  '- 電話番号は名刺の表記のまま（国番号・括弧・ハイフンもそのまま）。',
].join('\n');

function initEngineSelect() {
  const sel = $('#ocr-engine');
  const hasKey = !!(store(KEY_API) || '').trim();
  sel.value = hasKey && store(KEY_ENGINE) !== 'tess' ? 'claude' : 'tess';
  sel.querySelector('option[value=claude]').textContent = hasKey ? '高精度（Claude）' : '高精度（Claude）※設定でAPIキーが必要';
  $('#ocr-lang-wrap').hidden = sel.value === 'claude';
}

async function claudeRequest(content, maxTokens) {
  const key = (store(KEY_API) || '').trim();
  if (!key) throw new Error('設定画面でAPIキーを入力してください。');
  const model = store(KEY_MODEL) || 'claude-haiku-5-5';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 60000);
  let res;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctl.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: 'user', content }] }),
    });
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? '時間切れになりました。' : '通信できませんでした。ネット接続を確認してください。');
  } finally {
    clearTimeout(timer);
  }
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

async function recognizeWithClaude(canvas) {
  const b64 = scaleToCanvas(canvas, 1568).toDataURL('image/jpeg', 0.85).split(',')[1];
  const text = await claudeRequest([
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } },
    { type: 'text', text: CLAUDE_PROMPT },
  ], 1024);
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('読み取り結果を解釈できませんでした。');
  let obj;
  try { obj = JSON.parse(m[0]); } catch (e) { throw new Error('読み取り結果を解釈できませんでした。'); }
  const out = {};
  FIELDS.forEach((f) => { out[f.k] = obj[f.k] == null ? '' : String(obj[f.k]).trim(); });
  return out;
}

// 会社の情報（文字だけ）から業種を判定して保存する。判定できた件数を返す
async function classifyWithClaude(list) {
  const cats = folderOptions();
  let done = 0;
  for (let i = 0; i < list.length; i += 40) {
    const chunk = list.slice(i, i + 40);
    const items = chunk.map((c, n) => ({
      n,
      company: c.company || '',
      dept: c.dept || '',
      title: c.title || '',
      memo: (c.memo || '').slice(0, 120),
      url: c.url || '',
      emailDomain: (c.email || '').split('@')[1] || '',
    }));
    const prompt = [
      '次の会社それぞれについて、業種を下の候補から1つ選んでください。',
      '会社名・部署・肩書・メモ・Webサイトなどから明らかな場合だけ選び、わからない場合は空文字にしてください（推測しない）。',
      '候補: ' + cats.join('、'),
      'JSONの配列だけを返してください（説明やコードブロックは不要）。形式: [{"n":番号,"industry":"候補のどれか、または空文字"}]',
      JSON.stringify(items),
    ].join('\n');
    const text = await claudeRequest([{ type: 'text', text: prompt }], 2048);
    const m = text.match(/\[[\s\S]*\]/);
    if (!m) throw new Error('結果を解釈できませんでした。');
    let arr;
    try { arr = JSON.parse(m[0]); } catch (e) { throw new Error('結果を解釈できませんでした。'); }
    const now = new Date().toISOString();
    for (const r of arr) {
      const c = r && chunk[r.n];
      const v = r && typeof r.industry === 'string' ? r.industry.trim() : '';
      if (!c || !v || !cats.includes(v)) continue; // 候補にないものは採用しない
      c.industry = v;
      c.updated = now;
      await dbPut(c);
      done++;
    }
  }
  return done;
}

async function runOcr() {
  if (!form.ocrCanvas) return;
  const token = ++form.token;
  $('#ocr-retry').disabled = true;
  const engine = $('#ocr-engine').value;
  try {
    let data;
    if (engine === 'claude') {
      setOcr('Claudeで読み取り中…（数秒〜十数秒かかります）', null);
      data = await recognizeWithClaude(form.ocrCanvas);
      if (token !== form.token) return;
      $('#ocr-raw').textContent = JSON.stringify(data, null, 2);
    } else {
      const text = await recognize(form.ocrCanvas);
      if (token !== form.token) return;
      $('#ocr-raw').textContent = text;
      if (!text.trim()) {
        setOcr('文字を読み取れませんでした。明るい場所で、名刺全体がまっすぐ写るように撮り直すか、手入力してください。', null, true);
        return;
      }
      data = parseCard(text);
    }
    fillForm(data, { overwrite: true });
    form.dirty = true;
    setOcr('読み取り完了。内容を確認して、間違いを直してから保存してください。', null);
  } catch (e) {
    if (token === form.token) {
      setOcr('読み取りに失敗しました：' + e.message + (engine === 'claude'
        ? ' 「無料（この端末内）」に切り替えて、再読み取りもできます。'
        : ' 手入力でも登録できます。'), null, true);
    }
  } finally {
    if (token === form.token) $('#ocr-retry').disabled = false;
  }
}

async function handlePhoto(file) {
  if (!file) return;
  openForm({ card: null, ocr: true });
  const token = form.token;
  setOcr('画像を読み込み中…', null);
  try {
    const img = await loadImage(file);
    const src = scaleToCanvas(img, 2400);
    URL.revokeObjectURL(img.src);
    if (token !== form.token) return;
    setCropSource(src);
    // 名刺が自動で見つかったら、確認画面を飛ばして切り抜き・補正・読み取りまで進める
    if (crop.quad.auto && store('meishi.autocrop') !== '0') await confirmCrop(false);
    else showCrop(null, true);
  } catch (e) {
    setOcr('画像を処理できませんでした：' + e.message, null, true);
  }
}

/* ===================== バックアップ・書き出し ===================== */
function download(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const stamp = () => new Date().toISOString().slice(0, 10);

function exportJson() {
  const payload = { app: 'meishi', version: 1, exported: new Date().toISOString(), cards, folders: extraFolders() };
  download('meishi-backup-' + stamp() + '.json', new Blob([JSON.stringify(payload)], { type: 'application/json' }));
  toast('バックアップを書き出しました');
}
function exportCsv() {
  const q = (s) => '"' + String(s || '').replace(/"/g, '""') + '"';
  const head = FIELDS.map((f) => q(f.label)).concat(q('登録日')).join(',');
  const rows = cards.map((c) => FIELDS.map((f) => q(c[f.k])).concat(q(c.created || '')).join(','));
  download('meishi-' + stamp() + '.csv', new Blob(['\ufeff' + [head, ...rows].join('\r\n')], { type: 'text/csv;charset=utf-8' }));
}

async function importJson(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const list = Array.isArray(data) ? data : data.cards;
    if (!Array.isArray(list)) throw new Error('形式が違います');
    let n = 0;
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const c = { id: typeof raw.id === 'string' && raw.id ? raw.id : newId() };
      FIELDS.forEach((f) => { c[f.k] = typeof raw[f.k] === 'string' ? raw[f.k] : ''; });
      c.created = typeof raw.created === 'string' ? raw.created : new Date().toISOString();
      c.updated = typeof raw.updated === 'string' ? raw.updated : c.created;
      c.photo = typeof raw.photo === 'string' && raw.photo.startsWith('data:image/') ? raw.photo : '';
      c.thumb = typeof raw.thumb === 'string' && raw.thumb.startsWith('data:image/') ? raw.thumb : '';
      await dbPut(c);
      n++;
    }
    if (!Array.isArray(data) && Array.isArray(data.folders)) saveExtraFolders([...extraFolders(), ...data.folders.filter((x) => typeof x === 'string')]);
    await reload();
    toast(n + '件を読み込みました');
  } catch (e) {
    toast('読み込めませんでした：' + e.message);
  }
}

async function refreshStorageInfo() {
  let text = '登録数：' + cards.length + '件';
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const { usage, quota } = await navigator.storage.estimate();
      text += '／使用量：約' + (usage / 1048576).toFixed(1) + 'MB';
      if (quota) text += '（上限の目安 ' + Math.round(quota / 1048576) + 'MB）';
    }
    if (navigator.storage && navigator.storage.persisted) {
      text += (await navigator.storage.persisted()) ? '／保存：保護されています' : '／保存：ブラウザの判断で消える場合があります';
    }
  } catch (e) { /* 取得できなければそのまま */ }
  $('#storage-info').textContent = text;
}

/* ===================== 初期化 ===================== */
function init() {
  buildForm();

  const lang = store('meishi.lang') || 'jpn+eng';
  $('#ocr-lang').value = lang;
  $('#default-lang').value = lang;
  $('#sort').value = state.sort;
  $('#group').value = state.group;

  $('#q').addEventListener('input', (e) => { state.q = e.target.value; renderList(); });
  $('#group').addEventListener('change', (e) => { state.group = e.target.value; state.folder = null; store('meishi.group', state.group); renderList(); });
  $('#sort').addEventListener('change', (e) => { state.sort = e.target.value; store('meishi.sort', state.sort); renderList(); });

  $('#btn-cam').addEventListener('click', () => $('#file-cam').click());
  $('#btn-gallery').addEventListener('click', () => $('#file-gallery').click());
  $('#btn-manual').addEventListener('click', () => openForm({ card: null }));
  ['#file-cam', '#file-gallery'].forEach((id) => {
    $(id).addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      handlePhoto(f);
    });
  });

  $('#form-cancel').addEventListener('click', cancelForm);
  $('#form-save').addEventListener('click', saveForm);
  $('#form-delete').addEventListener('click', () => form.base && removeCard(form.base.id));
  $('#ocr-retry').addEventListener('click', runOcr);
  $('#crop-ok').addEventListener('click', () => confirmCrop(false));
  $('#crop-full').addEventListener('click', () => confirmCrop(true));
  $('#crop-rotate').addEventListener('click', rotateCrop);
  $('#recrop').addEventListener('click', () => { if (crop.src) showCrop(crop.src, true); });
  $('#ocr-engine').addEventListener('change', (e) => {
    if (e.target.value === 'claude' && !(store(KEY_API) || '').trim()) {
      toast('先に設定画面でAPIキーを入力してください');
      e.target.value = 'tess';
    }
    store(KEY_ENGINE, e.target.value);
    $('#ocr-lang-wrap').hidden = e.target.value === 'claude';
  });
  $('#auto-crop').checked = store('meishi.autocrop') !== '0';
  $('#auto-crop').addEventListener('change', (e) => store('meishi.autocrop', e.target.checked ? '1' : '0'));
  $('#api-key').value = store(KEY_API) || '';
  $('#api-model').value = store(KEY_MODEL) || 'claude-haiku-5-5';
  $('#api-save').addEventListener('click', () => {
    const k = $('#api-key').value.trim();
    if (!k) { toast('APIキーを入力してください'); return; }
    if (!/^sk-ant-/.test(k) && !confirm('APIキーは通常「sk-ant-」で始まります。このまま保存しますか？')) return;
    store(KEY_API, k);
    store(KEY_MODEL, $('#api-model').value);
    store(KEY_ENGINE, 'claude');
    toast('保存しました。次の撮影から高精度で読み取ります');
  });
  $('#api-clear').addEventListener('click', () => {
    store(KEY_API, null);
    $('#api-key').value = '';
    toast('APIキーを削除しました');
  });
  $('#api-model').addEventListener('change', (e) => store(KEY_MODEL, e.target.value));
  $('#ocr-lang').addEventListener('change', (e) => { store('meishi.lang', e.target.value); $('#default-lang').value = e.target.value; });

  $('#detail-back').addEventListener('click', closeOv);
  $('#detail-edit').addEventListener('click', () => {
    const c = cards.find((x) => x.id === detailId);
    if (c) openForm({ card: c });
  });

  $('#btn-settings').addEventListener('click', () => { refreshStorageInfo(); openOv('#settings-view'); });
  $('#settings-back').addEventListener('click', closeOv);
  $('#export-json').addEventListener('click', exportJson);
  $('#export-csv').addEventListener('click', exportCsv);
  $('#import-json').addEventListener('click', () => $('#file-import').click());
  $('#file-import').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; importJson(f); });
  $('#default-lang').addEventListener('change', (e) => { store('meishi.lang', e.target.value); $('#ocr-lang').value = e.target.value; });
  $('#delete-all').addEventListener('click', async () => {
    if (!cards.length) return;
    if (!confirm('登録した名刺' + cards.length + '件をすべて削除します。バックアップは取りましたか？')) return;
    if (!confirm('本当にすべて削除しますか？（元に戻せません）')) return;
    await dbClear();
    await reload();
    refreshStorageInfo();
    toast('すべて削除しました');
  });

  reload().catch(() => toast('この環境ではデータを保存できません（プライベートブラウズ等）'));

  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !window.__reloaded) { window.__reloaded = true; location.reload(); }
    });
  }
}

init();
