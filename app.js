'use strict';

/* ===================== 共通 ===================== */
const $ = (s) => document.querySelector(s);
const TESS_SRC = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';

const FIELDS = [
  { k: 'name', label: '氏名', type: 'text' },
  { k: 'kana', label: 'ふりがな', type: 'text' },
  { k: 'company', label: '会社名', type: 'text' },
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
    localStorage.setItem(key, val);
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
const state = { q: '', sort: store('meishi.sort') || 'new' };

const norm = (s) => String(s || '').normalize('NFKC').toLowerCase();
const searchText = (c) => norm(FIELDS.map((f) => c[f.k]).join(' '));

async function reload() {
  cards = await dbAll();
  renderList();
}

function renderList() {
  const q = norm(state.q).trim();
  let rows = cards.filter((c) => !q || searchText(c).includes(q));
  const byText = (a, b) => String(a).localeCompare(String(b), 'ja');
  if (state.sort === 'name') rows.sort((a, b) => byText(a.kana || a.name || '\uffff', b.kana || b.name || '\uffff'));
  else if (state.sort === 'company') rows.sort((a, b) => byText(a.company || '\uffff', b.company || '\uffff'));
  else rows.sort((a, b) => (b.created || '').localeCompare(a.created || ''));

  $('#list').replaceChildren(...rows.map(itemNode));
  $('#count').textContent = q ? `${rows.length}件 / 全${cards.length}件` : `全${cards.length}件`;
  $('#empty').hidden = cards.length > 0;
  $('#count').hidden = cards.length === 0;
}

function itemNode(c) {
  const label = (c.name || c.company || '?').trim().charAt(0);
  const thumb = c.thumb || c.photo;
  const avatar = thumb
    ? el('img', { class: 'avatar', src: thumb, alt: '', loading: 'lazy', decoding: 'async' })
    : el('div', { class: 'avatar', text: label });
  const sub = [c.company, c.title].filter(Boolean).join(' / ');
  const contact = c.mobile || c.tel || c.email || '';
  return el('li', null,
    el('button', { class: 'item', onclick: () => openDetail(c.id) },
      avatar,
      el('div', { class: 'meta' },
        el('strong', { text: c.name || c.company || '(名称なし)' }),
        sub ? el('span', { text: sub }) : null,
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
  if (!id) return;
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
      : el('input', { name: fd.k, type: fd.type, inputmode: fd.mode || null, autocapitalize: 'off' });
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
  const w = img.naturalWidth;
  const h = img.naturalHeight;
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

async function runOcr() {
  if (!form.ocrCanvas) return;
  const token = ++form.token;
  $('#ocr-retry').disabled = true;
  setOcr('準備中…', null);
  try {
    const text = await recognize(form.ocrCanvas);
    if (token !== form.token) return;
    $('#ocr-raw').textContent = text;
    if (!text.trim()) {
      setOcr('文字を読み取れませんでした。明るい場所で、名刺全体がまっすぐ写るように撮り直すか、手入力してください。', null, true);
    } else {
      fillForm(parseCard(text), { overwrite: true });
      form.dirty = true;
      setOcr('読み取り完了。内容を確認して、間違いを直してから保存してください。', null);
    }
  } catch (e) {
    if (token === form.token) setOcr('読み取りに失敗しました：' + e.message + ' 手入力で登録できます。', null, true);
  } finally {
    if (token === form.token) $('#ocr-retry').disabled = false;
  }
}

async function handlePhoto(file) {
  if (!file) return;
  openForm({ card: null, ocr: true });
  setOcr('画像を読み込み中…', null);
  try {
    const img = await loadImage(file);
    const ocrCanvas = scaleToCanvas(img, 1800);
    const saveCanvas = scaleToCanvas(img, 1000);
    URL.revokeObjectURL(img.src);
    form.ocrCanvas = ocrCanvas;
    form.photo = saveCanvas.toDataURL('image/jpeg', 0.8);
    $('#form-photo').src = form.photo;
    await runOcr();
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
  const payload = { app: 'meishi', version: 1, exported: new Date().toISOString(), cards };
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

  $('#q').addEventListener('input', (e) => { state.q = e.target.value; renderList(); });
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
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

init();
