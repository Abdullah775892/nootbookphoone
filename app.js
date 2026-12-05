'use strict';
// ===== الكراسة الرقمية - تطبيق الجوال (PWA): عرض ملفات .nbphone مع إضافة ملاحظات، يعمل دون إنترنت =====
const $ = id => document.getElementById(id);
const toast = (t, ms = 2200) => { const e = $('toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(toast.t); if (ms) toast.t = setTimeout(() => e.style.display = 'none', ms); };

// ---------- قاعدة البيانات المحلية (IndexedDB) ----------
let _db;
function db() {
  return _db || (_db = new Promise((res, rej) => {
    const r = indexedDB.open('nbphone-v1', 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('books', { keyPath: 'id' }); d.createObjectStore('pages'); d.createObjectStore('notes'); d.createObjectStore('kv'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
}
function tx(store, mode, fn) {
  return db().then(d => new Promise((res, rej) => {
    const t = d.transaction(store, mode); const r = fn(t.objectStore(store));
    t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  }));
}
const dbGet = (s, k) => tx(s, 'readonly', o => o.get(k));
const dbAll = s => tx(s, 'readonly', o => o.getAll());
const dbPut = (s, v, k) => tx(s, 'readwrite', o => k === undefined ? o.put(v) : o.put(v, k));
const dbDel = (s, k) => tx(s, 'readwrite', o => o.delete(k));

// ---------- قراءة ملف ZIP (بدون تحميله كاملاً في الذاكرة) ----------
async function openZip(file) {
  const tailLen = Math.min(file.size, 66000);
  const tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer());
  let e = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('الملف ليس ملف جوال صالحاً');
  const cnt = tail.getUint16(e + 10, true), cdSize = tail.getUint32(e + 12, true), cdOff = tail.getUint32(e + 16, true);
  const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const ents = {}; let p = 0; const dec = new TextDecoder();
  for (let i = 0; i < cnt; i++) {
    if (cd.getUint32(p, true) !== 0x02014b50) throw new Error('ملف تالف');
    const method = cd.getUint16(p + 10, true), csize = cd.getUint32(p + 20, true), nl = cd.getUint16(p + 28, true), xl = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true), lo = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl));
    ents[name] = { method, csize, lo }; p += 46 + nl + xl + cl;
  }
  const read = async name => {
    const en = ents[name]; if (!en) return null;
    const lh = new DataView(await file.slice(en.lo, en.lo + 30).arrayBuffer());
    const off = en.lo + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    const raw = file.slice(off, off + en.csize);
    if (en.method === 0) return raw;
    if (en.method === 8) return await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    throw new Error('نوع ضغط غير مدعوم');
  };
  return { names: Object.keys(ents), read };
}

// ---------- إضافة ملفات ----------
async function importFile(file, opt) {
  const z = await openZip(file);
  const mb = await z.read('meta.json'); if (!mb) throw new Error('meta.json مفقود');
  const meta = JSON.parse(await mb.text());
  const books = await dbAll('books');
  const old = books.find(b => b.title === meta.title);           // نفس العنوان = تحديث لنفس الكراسة (الملاحظات تبقى)
  const id = old ? old.id : 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const n = meta.pages.length;
  for (let i = 1; i <= n; i++) {
    toast(`جاري حفظ «${meta.title}» ${i}/${n}`, 0);
    const bl = await z.read(`p${i}.jpg`); if (!bl) throw new Error('صفحة مفقودة ' + i);
    await dbPut('pages', new Blob([bl], { type: 'image/jpeg' }), id + ':' + i);
  }
  if (old) for (let i = n + 1; i <= old.pages.length; i++) await dbDel('pages', id + ':' + i);
  await dbPut('books', { id, title: meta.title, pages: meta.pages, added: Date.now(), size: file.size, folder: old ? (old.folder || '') : (opt && opt.folder !== undefined ? opt.folder : curFolder), ver: opt && opt.ver ? opt.ver : (old ? old.ver : undefined) });
  const pend = await dbGet('notes', 'title:' + meta.title);                 // ملاحظات استُوردت قبل وصول الملف
  if (pend && !(await dbGet('notes', id))) { await dbPut('notes', pend, id); await dbDel('notes', 'title:' + meta.title); }
  return meta.title;
}
$('add').onclick = () => $('file').click();
$('file').onchange = async e => {
  const fs = [...e.target.files]; e.target.value = '';
  for (const f of fs) { try { const t = await importFile(f); toast(`تمت إضافة «${t}» ✓ — تعمل الآن بدون إنترنت`, 3500); } catch (err) { toast('تعذّر فتح الملف: ' + err.message, 5000); } }
  showList();
};

const KINDS = { s: '✏️ رسم', e: '🧽 مسح', t: '🅣 ملاحظة جديدة', te: '🅣 تعديل ملاحظة', td: '🗑 حذف ملاحظة', u: '↩ تراجع', imp: '🗒 ملاحظات' };
function logEdit(k, n, t) {   // سجلّ التعديلات: يُصدَّر مع الملاحظات ويظهر في جدول الكمبيوتر
  (notes.log = notes.log || []).push({ ts: Date.now(), k, n, t: t || '' }); if (notes.log.length > 500) notes.log.splice(0, notes.log.length - 500);
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- الجهاز + المجلدات ----------
let device = localStorage.getItem('nbdevice') || '', curFolder = '', foldersCache = [];
const getFolders = async () => (await dbGet('kv', 'folders')) || [];
const setFolders = async f => { foldersCache = f; await dbPut('kv', f, 'folders'); };
const cmp = (a, b) => a.name.localeCompare(b.name, 'ar');
function modal(html, setup, onCancel) {
  const m = $('modal'); m.innerHTML = '<div class="box">' + html + '</div>'; m.style.display = 'flex';
  m.onclick = e => { if (e.target === m) { closeModal(); onCancel && onCancel(); } };
  setup && setup(m.firstChild);
}
const closeModal = () => { $('modal').style.display = 'none'; $('modal').innerHTML = ''; };
function pickFolder(title) {
  return new Promise(async res => {
    const fs = await getFolders(), rows = [];
    const walk = (p, d) => fs.filter(f => f.parent === p).sort(cmp).forEach(f => { rows.push([f.id, '\u3000'.repeat(d) + '📁 ' + f.name]); walk(f.id, d + 1); });
    walk('', 0);
    modal('<h3>' + esc(title) + '</h3><div class="opts"></div><button class="btn sec" id="mc">إلغاء</button>', box => {
      const o = box.querySelector('.opts');
      const add = (id, t) => { const x = document.createElement('button'); x.className = 'opt'; x.textContent = t; x.onclick = () => { closeModal(); res(id); }; o.appendChild(x); };
      add('', '🏠 الرئيسية'); rows.forEach(r => add(r[0], r[1]));
      box.querySelector('#mc').onclick = () => { closeModal(); res(null); };
    }, () => res(null));
  });
}
async function newFolder() {
  const name = (prompt('اسم المجلد الجديد:') || '').trim(); if (!name) return;
  const fs = await getFolders(); fs.push({ id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, parent: curFolder });
  await setFolders(fs); showList();
}
async function renameFolder(f) {
  const name = (prompt('الاسم الجديد:', f.name) || '').trim(); if (!name) return;
  const fs = await getFolders(); const x = fs.find(q => q.id === f.id); if (x) x.name = name; await setFolders(fs); showList();
}
async function deleteFolder(f) {
  if (!confirm(`حذف المجلد «${f.name}»؟ تنتقل محتوياته إلى المجلد الأعلى (لا تُحذف الكراسات).`)) return;
  let fs = await getFolders(); fs.filter(q => q.parent === f.id).forEach(q => q.parent = f.parent); fs = fs.filter(q => q.id !== f.id); await setFolders(fs);
  for (const b of (await dbAll('books')).filter(b => (b.folder || '') === f.id)) { b.folder = f.parent; await dbPut('books', b); }
  showList();
}
async function moveBook(b) {
  const to = await pickFolder('نقل «' + b.title + '» إلى:'); if (to === null) return;
  b.folder = to; await dbPut('books', b); showList();
}
$('newf').onclick = newFolder;

// ---------- مكتبة الموقع (الكراسات المنشورة من الكمبيوتر) ----------
// برنامج الكمبيوتر ينشر الكراسة داخل مجلد library في الموقع نفسه (ملف .nbphone + index.json)، فتظهر هنا في أي جهاز يفتح الموقع.
let remote = [];
async function loadRemote() {
  try {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 5000);
    const r = await fetch('library/index.json?t=' + Date.now(), { cache: 'no-store', signal: c.signal }); clearTimeout(t);
    if (!r.ok) throw new Error('no library'); remote = (await r.json()).items || [];
  } catch (e) { remote = []; }
}
async function fetchBlob(url, onP) {
  const r = await fetch(url); if (!r.ok) throw new Error('تعذر التنزيل (' + r.status + ')');
  const total = +r.headers.get('content-length') || 0;
  if (!r.body || !r.body.getReader) return await r.blob();
  const rd = r.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; if (total && onP) onP(got / total); }
  return new Blob(parts);
}
async function ensureFolderPath(path) {            // "كلية/الفصل الأول" → ينشئ المجلدات إن لم توجد ويرجع معرّف الأخير
  let parent = ''; const fs = await getFolders();
  for (const name of String(path || '').split('/').map(s => s.trim()).filter(Boolean)) {
    let f = fs.find(q => q.parent === parent && q.name === name);
    if (!f) { f = { id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, parent }; fs.push(f); }
    parent = f.id;
  }
  await setFolders(fs); return parent;
}
async function downloadItem(it) {
  try {
    const blob = await fetchBlob('library/' + encodeURIComponent(it.file) + '?v=' + encodeURIComponent(it.ver || ''), p => toast(`تنزيل «${it.title}» ${Math.round(p * 100)}%`, 0));
    const folder = await ensureFolderPath(it.folder || '');
    await importFile(blob, { ver: it.ver, folder });
    toast(`تم تنزيل «${it.title}» ✓ — تعمل الآن بدون إنترنت`, 3500); return true;
  } catch (err) { toast('تعذّر التنزيل: ' + err.message, 5000); return false; }
}
async function renderRemote(L) {
  if (curFolder) return 0;
  await loadRemote();
  const local = await dbAll('books'), pend = [];
  for (const it of remote) { const b = local.find(q => q.title === it.title); if (!b || b.ver !== it.ver) pend.push({ it, upd: !!b }); }
  if (!pend.length) return 0;
  const h = document.createElement('div'); h.className = 'secl'; h.style.gridColumn = '1/-1';
  h.innerHTML = `<span>☁ متاح في الموقع (${pend.length})</span><button class="btn">⬇ تنزيل الكل</button>`;
  h.querySelector('button').onclick = async () => { for (const p of pend) await downloadItem(p.it); showList(); };
  L.appendChild(h);
  for (const p of pend) {
    const c = document.createElement('div'); c.className = 'card rem';
    c.innerHTML = `<div class="cov"></div><div class="info"><b>${esc(p.it.title)}</b><small>${p.upd ? '⬆ تحديث متوفر' : '🆕 جديد'} · ${p.it.pages || '؟'} صفحة · ${((p.it.size || 0) / 1048576).toFixed(1)} MB</small></div><button class="btn">⬇</button>`;
    c.onclick = async () => { if (await downloadItem(p.it)) showList(); };
    L.appendChild(c);
  }
  return pend.length;
}

// ---------- القائمة ----------
async function showList() {
  cur = null; document.body.classList.remove('pen', 'eraser', 'text');
  $('viewer').style.display = 'none'; $('bar').style.display = 'none';
  $('add').style.display = ''; $('list').style.display = 'grid'; $('sub').style.display = 'flex';
  foldersCache = await getFolders();
  if (curFolder && !foldersCache.find(f => f.id === curFolder)) curFolder = '';
  const path = []; for (let f = foldersCache.find(q => q.id === curFolder); f; f = foldersCache.find(q => q.id === f.parent)) path.unshift(f.name);
  $('back').style.display = curFolder ? '' : 'none';
  $('title').textContent = curFolder ? '📁 ' + path[path.length - 1] : 'الكراسة الرقمية';
  $('crumb').style.display = curFolder ? 'block' : 'none'; $('crumb').textContent = '🏠 ' + path.join(' ‹ ');
  const books = (await dbAll('books')).filter(b => (b.folder || '') === curFolder).sort((a, b) => b.added - a.added);
  const lastMap = (await dbGet('kv', 'last')) || {};
  const newBy = {}; if (device === 'pc') (await allEdits()).forEach(e => { if (e.isNew) newBy[e.key] = (newBy[e.key] || 0) + 1; });
  updateBadge();
  const L = $('list'); L.innerHTML = '';
  const remoteShown = await renderRemote(L);
  const subs = foldersCache.filter(f => f.parent === curFolder).sort(cmp);
  for (const f of subs) {
    const n = foldersCache.filter(q => q.parent === f.id).length + (await dbAll('books')).filter(b => (b.folder || '') === f.id).length;
    const c = document.createElement('div'); c.className = 'card fold';
    c.innerHTML = `<div class="cov"></div><div class="info"><b>${esc(f.name)}</b><small>${n} عنصر</small></div><button class="ico" title="إعادة تسمية">✎</button><button class="x" title="حذف المجلد">🗑</button>`;
    c.onclick = () => { curFolder = f.id; showList(); };
    c.querySelector('.ico').onclick = ev => { ev.stopPropagation(); renameFolder(f); };
    c.querySelector('.x').onclick = ev => { ev.stopPropagation(); deleteFolder(f); };
    L.appendChild(c);
  }
  for (const b of books) {
    const c = document.createElement('div'); c.className = 'card';
    c.innerHTML = `<div class="cov"></div><div class="info"><b>${esc(b.title)}${newBy[b.id] ? '<span class="bd" title="تعديلات جديدة من الجوال">' + newBy[b.id] + '</span>' : ''}</b><small>${b.pages.length} صفحة${lastMap[b.id] > 1 ? ' · آخر صفحة ' + lastMap[b.id] : ''} · ${(b.size / 1048576).toFixed(1)} MB</small></div><button class="ico mv" title="نقل إلى مجلد">📂</button><button class="ico ex tool" title="تصدير ملاحظاتي">📤</button><button class="x" title="حذف">🗑</button>`;
    c.onclick = () => openBook(b.id);
    c.querySelector('.mv').onclick = ev => { ev.stopPropagation(); moveBook(b); };
    c.querySelector('.ex').onclick = ev => { ev.stopPropagation(); exportNotes(b); };
    c.querySelector('.x').onclick = async ev => {
      ev.stopPropagation(); if (!confirm(`حذف «${b.title}» من هذا الجهاز (مع ملاحظاتك)؟`)) return;
      for (let i = 1; i <= b.pages.length; i++) await dbDel('pages', b.id + ':' + i);
      await dbDel('books', b.id); await dbDel('notes', b.id); showList();
    };
    L.appendChild(c);
  }
  if (!subs.length && !books.length && !remoteShown) L.innerHTML = '<div class="empty" style="grid-column:1/-1">' + (curFolder ? 'المجلد فارغ.' : 'لا توجد كراسات بعد.<br>في برنامج الكمبيوتر: ملف وتصدير ← «تصدير للجوال»، ثم انقل ملف <b>.nbphone</b> إلى هذا الجهاز واضغط «إضافة ملف».') + '</div>';
}

// ---------- نقل الملاحظات بين الجوال والكمبيوتر ----------
// الموقع بلا خادم، لذلك الجوال يصدّر ملف ملاحظات صغير (.nbnotes.json) تنقله للكمبيوتر، وهناك يُعرض فوق الصفحات.
async function exportNotes(b) {
  const n = (await dbGet('notes', b.id)) || { s: {}, t: {} };
  if (!Object.keys(n.s || {}).length && !Object.keys(n.t || {}).length) return toast('لا توجد ملاحظات على هذه الكراسة بعد');
  const data = JSON.stringify({ nbnotes: 1, title: b.title, pages: b.pages.length, exported: Date.now(), notes: n });
  const file = new File([data], b.title.replace(/[\\/:*?"<>|]/g, '_') + '.nbnotes.json', { type: 'application/json' });
  try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: b.title }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); toast('تم حفظ ملف الملاحظات — انقله للكمبيوتر');
}
$('exp').onclick = () => cur && exportNotes(cur);
$('impn').onclick = () => $('nfile').click();
$('nfile').onchange = async e => {
  const fs = [...e.target.files]; e.target.value = '';
  for (const f of fs) {
    try {
      const j = JSON.parse(await f.text()); if (!j.nbnotes || !j.title || !j.notes) throw new Error('ليس ملف ملاحظات صالحاً');
      const b = (await dbAll('books')).find(q => q.title === j.title), key = b ? b.id : 'title:' + j.title;
      const old = await dbGet('notes', key);
      if (!old || (old.exported || 0) <= j.exported) { j.notes.exported = j.exported; await dbPut('notes', j.notes, key); }
      updateBadge();
      toast(b ? `تم استيراد ملاحظات «${j.title}» ✓` : `حُفظت ملاحظات «${j.title}» — أضف ملف .nbphone لنفس الكراسة لرؤيتها فوق الصفحات`, 4500);
    } catch (err) { toast('تعذّر الاستيراد: ' + err.message, 5000); }
  }
};

// ---------- العارض ----------
let cur = null, notes = { s: {}, t: {} }, mode = 'view', obs = null, curPage = 1, undoStack = [];
const COLORS = ['#e11d48', '#2563eb', '#16a34a', '#111827', '#f59e0b'], WIDTHS = [2, 4, 8];
let ci = 0, wi = 1;
const pgEls = [], urls = new Map();
const saveNotes = (() => { let t; return () => { clearTimeout(t); t = setTimeout(() => cur && dbPut('notes', notes, cur.id), 500); }; })();
const saveLast = (() => { let t; return () => { clearTimeout(t); t = setTimeout(async () => { if (!cur) return; const m = (await dbGet('kv', 'last')) || {}; m[cur.id] = curPage; dbPut('kv', m, 'last'); }, 800); }; })();

async function openBook(id, startPage) {
  cur = await dbGet('books', id); if (!cur) return;
  notes = (await dbGet('notes', id)) || { s: {}, t: {} }; notes.s = notes.s || {}; notes.t = notes.t || {}; undoStack = [];
  $('list').style.display = 'none'; $('add').style.display = 'none'; $('sub').style.display = 'none'; $('crumb').style.display = 'none'; $('back').style.display = '';
  $('title').textContent = cur.title; const V = $('viewer'); V.innerHTML = ''; V.style.display = 'block'; $('bar').style.display = 'flex';
  pgEls.length = 0; urls.forEach(u => URL.revokeObjectURL(u)); urls.clear();
  if (obs) obs.disconnect();
  obs = new IntersectionObserver(onVis, { rootMargin: '1400px 0px' });
  cur.pages.forEach((pg, i) => {
    const n = i + 1, d = document.createElement('div'); d.className = 'pg'; d.dataset.n = n; d.style.aspectRatio = pg.w + ' / ' + pg.h;
    d.innerHTML = '<img alt=""><canvas></canvas><div class="tn"></div><span class="pn">' + n + '</span>';
    wireCanvas(d.querySelector('canvas'), n, d);
    d.addEventListener('click', ev => onPageTap(ev, n, d));
    V.appendChild(d); pgEls.push(d); obs.observe(d);
  });
  setMode('view'); setColor(); setWidth();
  const last = startPage || ((await dbGet('kv', 'last')) || {})[id] || 1; curPage = last;
  if (device === 'pc') markSeen(id, editsOf(notes).reduce((m, e) => Math.max(m, e.ts), 0));
  requestAnimationFrame(() => { const t = pgEls[Math.min(last, pgEls.length) - 1]; if (t) t.scrollIntoView(); updCur(); });
}

async function onVis(entries) {
  for (const en of entries) {
    const d = en.target, n = +d.dataset.n, img = d.querySelector('img');
    if (en.isIntersecting) {
      if (!img.src) { const bl = await dbGet('pages', cur.id + ':' + n); if (bl) { const u = URL.createObjectURL(bl); urls.set(n, u); img.src = u; } }
      renderInk(d, n); renderNotes(d, n);
    } else if (img.src && !en.isIntersecting) {                     // بعيدة عن الشاشة: نحرّر الذاكرة
      const u = urls.get(n); img.removeAttribute('src'); if (u) { URL.revokeObjectURL(u); urls.delete(n); }
    }
  }
}

function updCur() {
  if (!cur) return; const mid = innerHeight * .35; let best = 1;
  for (let i = 0; i < pgEls.length; i++) { if (pgEls[i].getBoundingClientRect().top <= mid) best = i + 1; else break; }
  curPage = best; $('cur').textContent = best + ' / ' + cur.pages.length; saveLast();
}
addEventListener('scroll', () => { if (cur) updCur(); }, { passive: true });
function goPage(n) { if (!cur) return; n = Math.max(1, Math.min(cur.pages.length, n | 0)); const t = pgEls[n - 1]; if (t) t.scrollIntoView(); updCur(); }
const toNum = v => parseInt(String(v).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)), 10);
$('go').onclick = () => { const n = toNum($('goto').value); if (n > 0) { goPage(n); $('goto').blur(); $('goto').value = ''; } };
$('goto').addEventListener('keydown', e => { if (e.key === 'Enter') $('go').onclick(); });
$('back').onclick = () => { if (cur) showList(); else { const f = foldersCache.find(q => q.id === curFolder); curFolder = f ? f.parent : ''; showList(); } };

// ---------- الرسم (قلم/ممحاة) ----------
function renderInk(d, n) {
  const c = d.querySelector('canvas'), r = d.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
  const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const g = c.getContext('2d'); g.clearRect(0, 0, W, H); g.lineCap = 'round'; g.lineJoin = 'round';
  for (const s of notes.s[n] || []) drawStroke(g, s, W, H);
}
function drawStroke(g, s, W, H) {
  g.strokeStyle = s.c; g.lineWidth = s.w * W / 600; g.beginPath();
  g.moveTo(s.p[0] * W, s.p[1] * H);
  if (s.p.length <= 2) g.lineTo(s.p[0] * W + .1, s.p[1] * H);
  for (let i = 2; i < s.p.length; i += 2) g.lineTo(s.p[i] * W, s.p[i + 1] * H);
  g.stroke();
}
function wireCanvas(c, n, d) {
  let s = null;
  const pt = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  c.addEventListener('pointerdown', e => {
    if (device === 'pc' || (mode !== 'pen' && mode !== 'eraser')) return; e.preventDefault(); c.setPointerCapture(e.pointerId);
    const [x, y] = pt(e);
    if (mode === 'pen') { s = { c: COLORS[ci], w: WIDTHS[wi], p: [x, y] }; }
    else { s = { er: [] }; erase(n, d, x, y, s); }
  });
  c.addEventListener('pointermove', e => {
    if (!s) return; e.preventDefault(); const [x, y] = pt(e);
    if (s.er) { erase(n, d, x, y, s); return; }
    s.p.push(x, y);
    const g = c.getContext('2d'), W = c.width, H = c.height, k = s.p.length;
    g.strokeStyle = s.c; g.lineWidth = s.w * W / 600; g.lineCap = 'round'; g.beginPath(); g.moveTo(s.p[k - 4] * W, s.p[k - 3] * H); g.lineTo(x * W, y * H); g.stroke();
  });
  const end = () => {
    if (!s) return;
    if (s.er) { if (s.er.length) { undoStack.push({ n, kind: 's', add: [], del: s.er }); logEdit('e', n, s.er.length + ' رسمة'); } }
    else { (notes.s[n] = notes.s[n] || []).push(s); undoStack.push({ n, kind: 's', add: [s], del: [] }); logEdit('s', n); }
    s = null; saveNotes();
  };
  c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
}
function erase(n, d, x, y, s) {
  const list = notes.s[n] || [], r = d.getBoundingClientRect(), th = 14; let hit = false;
  for (let i = list.length - 1; i >= 0; i--) {
    const st = list[i], p = st.p; let near = false;
    for (let j = 0; j < p.length; j += 2) { const dx = (p[j] - x) * r.width, dy = (p[j + 1] - y) * r.height; if (dx * dx + dy * dy < th * th) { near = true; break; } }
    if (near) { s.er.push(list.splice(i, 1)[0]); hit = true; }
  }
  if (hit) renderInk(d, n);
}

// ---------- الملاحظات النصية ----------
function renderNotes(d, n) {
  const box = d.querySelector('.tn'); box.innerHTML = '';
  for (const t of notes.t[n] || []) {
    const e = document.createElement('div'); e.className = 'note'; e.textContent = t.txt; e.style.left = (t.x * 100) + '%'; e.style.top = (t.y * 100) + '%';
    e.addEventListener('click', ev => { ev.stopPropagation(); editNote(n, d, t); });
    box.appendChild(e);
  }
}
function editNote(n, d, t) {
  if (device === 'pc') { alert(t.txt); return; }
  const v = prompt('الملاحظة (اتركها فارغة لحذفها):', t.txt); if (v === null) return;
  const list = notes.t[n];
  if (!v.trim()) { list.splice(list.indexOf(t), 1); undoStack.push({ n, kind: 't', add: [], del: [t] }); logEdit('td', n, t.txt); }
  else { t.txt = v.trim(); logEdit('te', n, t.txt); }
  renderNotes(d, n); saveNotes();
}
function onPageTap(ev, n, d) {
  if (device === 'pc' || mode !== 'text') return;
  const r = d.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width, y = (ev.clientY - r.top) / r.height;
  const v = prompt('اكتب الملاحظة:'); if (!v || !v.trim()) return;
  const t = { x: Math.min(.9, x), y: Math.min(.97, y), txt: v.trim() };
  (notes.t[n] = notes.t[n] || []).push(t); undoStack.push({ n, kind: 't', add: [t], del: [] }); logEdit('t', n, t.txt);
  renderNotes(d, n); saveNotes();
}

// ---------- الشريط السفلي ----------
function setMode(m) {
  mode = m; document.body.classList.remove('pen', 'eraser', 'text'); if (m !== 'view') document.body.classList.add(m);
  [['mView', 'view'], ['mPen', 'pen'], ['mEr', 'eraser'], ['mTxt', 'text']].forEach(([id, k]) => $(id).classList.toggle('on', k === m));
}
function setColor() { $('dot').style.background = COLORS[ci]; }
function setWidth() { $('wid').style.fontSize = (12 + WIDTHS[wi] * 3) + 'px'; }
$('mView').onclick = () => setMode('view'); $('mPen').onclick = () => setMode('pen'); $('mEr').onclick = () => setMode('eraser'); $('mTxt').onclick = () => setMode('text');
$('col').onclick = () => { ci = (ci + 1) % COLORS.length; setColor(); if (mode !== 'pen') setMode('pen'); };
$('wid').onclick = () => { wi = (wi + 1) % WIDTHS.length; setWidth(); };
$('undo').onclick = () => {
  const a = undoStack.pop(); if (!a) return toast('لا يوجد ما يُتراجع عنه');
  const map = a.kind === 's' ? notes.s : notes.t; const list = (map[a.n] = map[a.n] || []);
  for (const o of a.add) { const i = list.indexOf(o); if (i >= 0) list.splice(i, 1); }
  for (const o of a.del) list.push(o);
  logEdit('u', a.n);
  const d = pgEls[a.n - 1]; if (d) { renderInk(d, a.n); renderNotes(d, a.n); } saveNotes();
};
addEventListener('resize', () => { pgEls.forEach(d => { if (d.querySelector('img').src) renderInk(d, +d.dataset.n); }); });

$('nbtn').onclick = () => {
  if (!cur) return; const rows = [];
  const pages = new Set([...Object.keys(notes.s || {}).filter(k => (notes.s[k] || []).length), ...Object.keys(notes.t || {}).filter(k => (notes.t[k] || []).length)].map(Number));
  [...pages].sort((a, b) => a - b).forEach(n => {
    const ss = (notes.s[n] || []).length, tt = notes.t[n] || [];
    rows.push(`<div class="nrow" data-n="${n}"><b>صفحة ${n}</b> — ${ss ? '✏️ ' + ss + ' رسمة ' : ''}${tt.length ? '🅣 ' + tt.length + ' ملاحظة' : ''}${tt.map(t => '<br>• ' + esc(t.txt)).join('')}</div>`);
  });
  modal('<h3>ملاحظات الجوال على «' + esc(cur.title) + '»</h3>' + (rows.join('') || '<div class="empty">لا توجد ملاحظات. استورد ملف الملاحظات من الجوال في القائمة الرئيسية.</div>') + '<button class="btn sec" id="mc">إغلاق</button>', box => {
    box.querySelectorAll('.nrow').forEach(r => r.onclick = () => { closeModal(); goPage(+r.dataset.n); });
    box.querySelector('#mc').onclick = closeModal;
  });
};
// ---------- جدول التعديلات والدائرة (وضع الكمبيوتر) ----------
function editsOf(n) {
  if (n && n.log && n.log.length) return n.log;
  const out = [], ts = (n && n.exported) || 0;                       // ملاحظات قديمة بلا سجلّ: نلخّصها لكل صفحة
  for (const p of new Set([...Object.keys((n && n.s) || {}), ...Object.keys((n && n.t) || {})].map(Number)))
    if (((n.s || {})[p] || []).length || ((n.t || {})[p] || []).length) out.push({ ts, k: 'imp', n: p, t: '' });
  return out;
}
async function allEdits() {
  const books = await dbAll('books'), seen = (await dbGet('kv', 'seen')) || {}, out = [];
  const keys = await tx('notes', 'readonly', o => o.getAllKeys());
  for (const key of keys) {
    const b = books.find(q => q.id === key), title = b ? b.title : String(key).startsWith('title:') ? String(key).slice(6) : null;
    if (!title) continue;
    const n = await dbGet('notes', key);
    for (const e of editsOf(n)) out.push({ ts: e.ts, k: e.k, n: e.n, t: e.t || '', title, key, bookId: b ? b.id : null, isNew: e.ts > (seen[key] || 0) });
  }
  return out.sort((a, b) => b.ts - a.ts);
}
async function markSeen(key, ts) {
  const seen = (await dbGet('kv', 'seen')) || {}; if (ts > (seen[key] || 0)) { seen[key] = ts; await dbPut('kv', seen, 'seen'); }
  updateBadge();
}
async function updateBadge() {
  const el = $('chgn'); if (!el) return;
  if (device !== 'pc') { el.style.display = 'none'; return; }
  const c = (await allEdits()).filter(e => e.isNew).length;
  el.textContent = c > 99 ? '99+' : c; el.style.display = c ? 'flex' : 'none';
}
const fmtTime = ts => { if (!ts) return '—'; try { return new Date(ts).toLocaleString('ar-SA', { dateStyle: 'short', timeStyle: 'short' }); } catch (e) { return new Date(ts).toLocaleString(); } };
async function showChanges() {
  const list = await allEdits(), shown = list.slice(0, 150), newN = list.filter(e => e.isNew).length;
  const rows = shown.map((e, i) => `<tr class="row ${e.isNew ? 'new' : ''}" data-i="${i}"><td>${fmtTime(e.ts)}</td><td>${esc(e.title)}</td><td>${e.n}</td><td>${KINDS[e.k] || esc(e.k)}</td><td>${esc(e.t)}</td></tr>`).join('');
  modal(`<h3>آخر التعديلات من الجوال ${newN ? '— <span class="bd">' + newN + '</span> جديد' : ''}</h3>` +
    (rows ? `<div class="tw"><table class="chg"><thead><tr><th>الوقت</th><th>الكراسة</th><th>الصفحة</th><th>التعديل</th><th>التفاصيل</th></tr></thead><tbody>${rows}</tbody></table></div>`
          : '<div class="empty">لا توجد تعديلات بعد. صدّر ملف الملاحظات من الجوال (📤) ثم استورده هنا من الصفحة الرئيسية (🗒).</div>') +
    '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="mread">✔ تعليم الكل كمقروء</button><button class="btn sec" id="mc">إغلاق</button></div>',
    box => {
      box.classList.add('wide');
      box.querySelectorAll('tr.row').forEach(r => r.onclick = () => { const e = shown[+r.dataset.i]; closeModal(); if (e.bookId) openBook(e.bookId, e.n); else toast('أضف ملف .nbphone لهذه الكراسة لعرض صفحاتها'); });
      box.querySelector('#mread').onclick = async () => {
        const mx = {}; list.forEach(e => { mx[e.key] = Math.max(mx[e.key] || 0, e.ts); });
        const seen = (await dbGet('kv', 'seen')) || {}; Object.assign(seen, mx); await dbPut('kv', seen, 'seen'); closeModal(); updateBadge(); if (!cur) showList();
      };
      box.querySelector('#mc').onclick = closeModal;
    });
}
$('chg').onclick = showChanges;

function applyDevice() {
  document.body.classList.remove('pc', 'phone'); document.body.classList.add(device === 'pc' ? 'pc' : 'phone');
  $('dev').textContent = device === 'pc' ? '💻' : '📱'; $('device').style.display = 'none';
  if (device === 'pc' && mode !== 'view') setMode('view');
  showList();
}
function chooseDevice(d) { device = d; localStorage.setItem('nbdevice', d); applyDevice(); }
$('dPhone').onclick = () => chooseDevice('phone'); $('dPc').onclick = () => chooseDevice('pc');
$('dev').onclick = () => { $('device').style.display = 'flex'; };

// ---------- تثبيت التطبيق + العمل دون إنترنت ----------
let installEv = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEv = e; $('install').style.display = ''; });
$('install').onclick = async () => { if (!installEv) return; installEv.prompt(); await installEv.userChoice; installEv = null; $('install').style.display = 'none'; };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

window.__ok = true;
if (device) applyDevice(); else $('device').style.display = 'flex';
