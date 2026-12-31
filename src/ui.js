'use strict';
/* Başlangıç DOM'u: çevrimdışı HTML dışa aktarımında yalnız bu düğümler (kullanıcı verisi olmadan) yazılır. */
const PRISTINE = [...document.head.children, ...document.body.children];
const VERSION = MANIFEST.version;
const $ = (s, r = document) => r.querySelector(s);
const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem('pdfstudio.' + k); localStorage.setItem('pdfstudio.' + k, v); } catch { return null; } };
let lang = pref('lang') || 'tr';
const EN = {'Dosya':'File','Düzenle':'Edit','Görünüm':'View','Sayfalar':'Pages','Dönüştür':'Convert','Belge':'Document','Modüller':'Modules','Yardım':'Help','Aç / ekle…':'Open / add…','PDF dışa aktar…':'Export PDF…','Geri al':'Undo','Yinele':'Redo','Sil':'Delete','Çoğalt':'Duplicate','Sola döndür':'Rotate left','Sağa döndür':'Rotate right','Seç':'Select','Metin':'Text','Görsel':'Image','İmza':'Signature','Dikdörtgen':'Rectangle','Elips':'Ellipse','Çizgi':'Line','Serbest':'Draw','Vurgu':'Highlight','Redaksiyon':'Redact','Kırp':'Crop','Tamam':'OK','İptal':'Cancel','Kapat':'Close','Tümü':'All','Seçili':'Selected','Etkin sayfa':'Current page','Tümünü seç':'Select all','Hiçbiri':'None','Ters çevir (seçim)':'Invert selection','Ara…':'Search…','Kaynaklar':'Sources','Özellikler':'Properties','Bilgi':'Info','Tema':'Theme','Dil':'Language','Izgara':'Grid','Liste':'List','Sığdır':'Fit page','Genişlik':'Fit width','Tam ekran':'Fullscreen','Çevrimdışı hazır':'Offline ready','Eksik modül':'Missing module','Dosyaları buraya sürükleyin veya':'Drop files here or'};
const t = s => lang === 'en' ? EN[s] || s : s;
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) el[k] = v; else if (k === 'class') el.className = v; else if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v); }
  el.append(...kids.flat().filter(x => x != null && x !== false)); return el;
}
const app = $('#app');
const ui = { cur: 0, zoom: 1, fit: 'page', tool: 'select', obj: null, anchor: 0, view: 'grid', query: '', tab: 'props', status: '', style: { color: '#d11a2a', lw: 2, size: 16, op: 1, fill: false } };
const fmtSize = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB';
const page = () => Store.pages[ui.cur];
const selected = () => Store.pages.filter(p => p.selected);
const targets = () => selected().length ? selected() : page() ? [page()] : [];
const hasRedact = l => l.some(p => p.overlays.some(o => o.t === 'redact'));
const baseName = () => (page() ? Sources.get(page().src).name : 'belge').replace(/\.[^.]+$/, '');
const safeName = s => s.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim() || 'belge';
function download(data, name, type = 'application/pdf') {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const a = h('a', { href: url, download: safeName(name) }); app.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function toast(msg, err) {
  const d = h('div', { class: 'toast' + (err ? ' err' : ''), role: err ? 'alert' : 'status' }, msg); $('#toasts').append(d); setTimeout(() => d.remove(), err ? 9000 : 4000);
}
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { if (e.message === 'iptal') toast('İşlem iptal edildi.'); else { console.error(e); toast('Hata: ' + (e.message || e), true); } } };

/* ---------- diyaloglar ---------- */
function modal(title, body, buttons = [[t('Kapat'), null]]) {
  return new Promise(res => {
    const d = h('dialog', { 'aria-label': title });
    const close = v => { d.close(); d.remove(); res(v); };
    d.append(h('form', { method: 'dialog', onsubmit: e => { e.preventDefault(); const b = buttons.find(b => b[2]); if (b) close(b[1]); } }, h('h2', {}, title), h('div', { class: 'body' }, body),
      h('div', { class: 'btns' }, buttons.map(([label, val, primary]) => h('button', { type: primary ? 'submit' : 'button', class: primary ? 'primary' : '', onclick: primary ? null : () => close(val) }, label)))));
    d.oncancel = e => { e.preventDefault(); close(null); };
    app.append(d); d.showModal();
  });
}
/* fields: [ad, etiket, tür, varsayılan, seçenekler] */
async function ask(title, fields, note, ok = t('Tamam')) {
  const els = {};
  const rows = fields.map(([name, label, type, def, opts]) => {
    let el;
    if (type === 'select') { el = h('select', { name }, opts.map(([v, l]) => h('option', { value: v }, l))); el.value = def; }
    else if (type === 'textarea') el = h('textarea', { name, rows: 5, value: def ?? '' });
    else if (type === 'checkbox') el = h('input', { name, type, checked: !!def });
    else el = h('input', { name, type, value: def ?? '', ...(type === 'number' ? { step: 'any' } : {}), autocomplete: type === 'password' ? 'off' : null });
    els[name] = [el, type];
    return h('label', { class: type === 'checkbox' ? 'check' : '' }, type === 'checkbox' ? [el, label] : [label, el]);
  });
  const okv = await modal(title, [note ? h('div', { class: 'note' }, note) : null, ...rows], [[t('İptal'), false], [ok, true, true]]);
  if (!okv) return null;
  return Object.fromEntries(Object.entries(els).map(([k, [el, type]]) => [k, type === 'checkbox' ? el.checked : type === 'number' ? +el.value : el.value]));
}
const confirmDlg = async (title, text, ok = t('Tamam')) => !!(await ask(title, [], text, ok));
function pickFiles(accept, multiple = true) {
  return new Promise(res => { const i = h('input', { type: 'file', accept, multiple, hidden: true, onchange: () => { res([...i.files]); i.remove(); } }); i.oncancel = () => { res([]); i.remove(); }; app.append(i); i.click(); });
}
/* uzun işlem: ilerleme + iptal */
async function job(title, fn) {
  let stop = false, rej;
  const bar = h('progress', { max: 1 }), msg = h('div', {}, 'Hazırlanıyor…');
  const d = h('dialog', {}, h('h2', {}, title), h('div', { class: 'body' }, msg, bar), h('div', { class: 'btns' }, h('button', { onclick: () => { stop = true; rej(new Error('iptal')); OcrEngine.cancel(); } }, t('İptal'))));
  d.oncancel = e => e.preventDefault(); app.append(d); d.showModal(); ui.status = title; renderStatus();
  const cancelled = new Promise((_, no) => rej = no);
  const tell = (i, n, text) => { if (stop) throw new Error('iptal'); bar.value = n ? i / n : 0; msg.textContent = text || `${i + 1} / ${n}`; };
  try { return await Promise.race([fn(tell), cancelled]); }
  finally { d.close(); d.remove(); ui.status = ''; renderStatus(); }
}

/* ---------- içe aktarma ---------- */
async function loadFile(file) {
  if (file.size > 500 * 1048576) throw new Error(file.name + ': 500 MB sınırını aşıyor.');
  let bytes = new Uint8Array(await file.arrayBuffer());
  const kind = PdfEngine.sniff(bytes);
  if (!kind) throw new Error(file.name + ': desteklenmeyen dosya türü (PDF, JPEG, PNG, WebP, GIF, BMP açılır).');
  if (kind !== 'pdf') return PdfEngine.addSource(file.name, await PdfEngine.imageToPdf(bytes, kind, 'auto'), 'image', { originalSize: file.size });
  const enc = await PdfEngine.isEncrypted(bytes), extra = { originalSize: file.size, version: String.fromCharCode(...bytes.subarray(0, 8)).replace('%PDF-', '') };
  if (enc === true) {
    let note = `"${file.name}" şifreli. Bildiğiniz parolayı girin (kısıtlamalı dosyalarda sahip parolası). Parola saklanmaz; çıktı siz istemedikçe şifresiz olur.`;
    for (;;) {
      const r = await ask('Parola gerekli', [['pw', 'Parola', 'password', '']], note); if (!r) return null;
      try {
        if (!r.pw) throw new Error('boş parola');
        const plain = await PdfEngine.decrypt(bytes, r.pw);
        if (await PdfEngine.isEncrypted(plain) !== false) throw new Error('çözülemedi');
        bytes = plain; extra.wasEncrypted = true; break;
      } catch { note = 'Parola kabul edilmedi veya bu şifreleme türü desteklenmiyor. Yeniden deneyin.'; }
    }
  }
  try {
    if (enc === 'broken') throw new Error('yapı okunamadı');
    return await PdfEngine.addSource(file.name, bytes, 'pdf', extra);
  } catch (e) {
    if (!await confirmDlg('Hasarlı PDF', `"${file.name}" normal yolla işlenemedi (${e.message}). Sayfalar görüntü olarak kurtarılmaya çalışılsın mı? Metin, bağlantı ve formlar kaybolur.`, 'Kurtarmayı dene')) return null;
    const doc = await PDFLib.PDFDocument.create();
    await job('Kurtarılıyor', tell => PdfEngine.raster(bytes, { dpi: 150 }, async (c, i, n) => { tell(i, n); const img = await doc.embedJpg(await PdfEngine.canvasBytes(c, 'image/jpeg', 0.9)); doc.addPage([c.width * 0.48, c.height * 0.48]).drawImage(img, { x: 0, y: 0, width: c.width * 0.48, height: c.height * 0.48 }); }));
    return PdfEngine.addSource(file.name, await doc.save(), 'pdf', { ...extra, repaired: true });
  }
}
async function addFiles(files, at = Store.pages.length) {
  const added = [];
  for (const f of files) {
    try { ui.status = f.name + ' açılıyor…'; renderStatus(); const id = await loadFile(f); if (id) added.push(...Sources.get(id).pages.map((_, i) => newPage(id, i))); }
    catch (e) { console.error(e); toast(f.name + ': ' + (e.name === 'InvalidPDFException' ? 'Geçersiz veya bozuk PDF.' : e.message), true); }
  }
  ui.status = '';
  if (added.length) { History.push(); Store.pages.splice(at, 0, ...added); ui.cur = at; ui.obj = null; }
  refresh();
}
const openDialog = async () => addFiles(await pickFiles('.pdf,.jpg,.jpeg,.png,.webp,.gif,.bmp,.psproj'));
async function importAny(files) {
  const proj = files.find(f => f.name.endsWith('.psproj'));
  if (proj) return openProject(proj); return addFiles(files);
}

/* ---------- çalışma projesi ---------- */
async function saveProject() {
  if (!Store.pages.length) return;
  if (!await confirmDlg('Projeyi dışa aktar', 'Proje dosyası kaynak belgelerin TAMAMINI (silinen/redaksiyonlu içerik dahil, varsa şifresi çözülmüş olarak) ve OCR metinlerini şifresiz içerir. Yalnız güvenli bir yere kaydedin.')) return;
  const ids = [...new Set(Store.pages.map(p => p.src))], assets = [...new Set(Store.pages.flatMap(p => p.overlays.map(o => o.asset).filter(Boolean)))];
  const files = {}, m = { v: 1, pages: Store.pages, meta: Store.meta, outline: Store.outline, sources: [], assets, attach: [], ocr: Store.pages.filter(p => Ocr.has(p.uid)).map(p => [p.uid, Ocr.get(p.uid)]) };
  ids.forEach(id => { const s = Sources.get(id); m.sources.push({ id, name: s.name, type: s.type, flags: s.flags }); files['src/' + id] = s.bytes; });
  assets.forEach(id => files['asset/' + id] = Blobs.get(id).bytes);
  Store.attach.forEach((a, i) => { m.attach.push({ name: a.name, type: a.type }); files['att/' + i] = a.bytes; });
  files['project.json'] = fflate.strToU8(JSON.stringify(m));
  download(fflate.zipSync(files, { level: 1 }), baseName() + '.psproj', 'application/zip'); History.dirty = false;
}
const addAsset = bytes => { const id = uid(); Blobs.set(id, { bytes, url: URL.createObjectURL(new Blob([bytes])) }); return id; };
async function openProject(file) {
  if (Store.pages.length && !await confirmDlg('Proje aç', 'Mevcut çalışma alanı kapatılacak.')) return;
  const z = fflate.unzipSync(new Uint8Array(await file.arrayBuffer()));
  const m = JSON.parse(fflate.strFromU8(z['project.json'] || new Uint8Array()));
  if (m.v !== 1) throw new Error('Tanınmayan proje sürümü.');
  const map = {};
  for (const s of m.sources) { map[s.id] = await PdfEngine.addSource(String(s.name), z['src/' + s.id], s.type === 'image' ? 'image' : 'pdf', s.flags); }
  for (const id of m.assets) { const b = z['asset/' + id]; Blobs.set(id, { bytes: b, url: URL.createObjectURL(new Blob([b])) }); }
  const ok = p => map[p.src] && Sources.get(map[p.src]).pages[p.idx];
  Store.pages = m.pages.map(p => ({ ...p, src: map[p.src] ?? p.src })).filter(p => Sources.get(p.src)?.pages[p.idx]);
  Store.meta = m.meta; Store.outline = m.outline || ''; Store.attach = m.attach.map((a, i) => ({ ...a, bytes: z['att/' + i] }));
  Ocr.clear(); m.ocr.forEach(([k, v]) => Ocr.set(k, v)); History.reset(); ui.cur = 0; ui.obj = null; refresh();
}

/* ---------- sayfa işlemleri ---------- */
function mutate(fn) { if (!Store.pages.length) return; const keep = page()?.uid; History.push(); fn(); const i = Store.pages.findIndex(p => p.uid === keep); ui.cur = i >= 0 ? i : Math.max(0, Math.min(ui.cur, Store.pages.length - 1)); refresh(); }
const rotate = d => mutate(() => targets().forEach(p => p.rot = Geo.norm(p.rot + d)));
const removePages = () => mutate(() => { const del = new Set(targets()); Store.pages = Store.pages.filter(p => !del.has(p)); ui.obj = null; });
const clonePage = p => { const c = { ...structuredClone(p), uid: uid(), selected: false }; if (Ocr.has(p.uid)) Ocr.set(c.uid, structuredClone(Ocr.get(p.uid))); return c; };
const duplicate = () => mutate(() => { const set = targets(), last = Store.pages.indexOf(set.at(-1)); Store.pages.splice(last + 1, 0, ...set.map(clonePage)); });
/* at: taşınacak sayfalar çıkarılmadan önceki hedef indeks; göreli sıra korunur */
function moveTo(list, at) { mutate(() => { const set = new Set(list); const before = Store.pages.slice(0, at).filter(p => !set.has(p)), after = Store.pages.slice(at).filter(p => !set.has(p)); Store.pages = [...before, ...Store.pages.filter(p => set.has(p)), ...after]; }); }
function parseRange(s, n = Store.pages.length) {
  const out = [];
  for (const part of s.split(',').map(x => x.trim()).filter(Boolean)) {
    const m = part.match(/^(\d+)(?:\s*-\s*(\d+))?$/); if (!m) throw new Error('Geçersiz aralık: ' + part);
    const a = +m[1], b = +(m[2] || a); if (a < 1 || b < 1 || a > n || b > n) throw new Error(`Aralık 1-${n} içinde olmalı: ${part}`);
    for (let i = a; a <= b ? i <= b : i >= b; i += a <= b ? 1 : -1) out.push(i - 1);
  }
  return out;
}
function selectBy(fn) { Store.pages.forEach((p, i) => p.selected = fn(p, i)); refresh(); }
async function rangeSelect() { const r = await ask('Aralık seç', [['r', 'Sayfalar (ör. 1-3,5,8-10)', 'text', '']]); if (r) { const s = new Set(parseRange(r.r)); selectBy((_, i) => s.has(i)); } }
async function moveDialog() { const r = await ask('Sayfaları taşı', [['pos', `Hedef konum (1-${Store.pages.length + 1}; bu sayfanın önüne)`, 'number', 1]]); if (r) moveTo(targets(), Math.max(0, Math.min(Store.pages.length, r.pos - 1))); }
const paperFields = def => [['paper', 'Kağıt', 'select', def, [...Object.keys(PAPER).map(k => [k, k]), ['custom', 'Özel']]], ['orient', 'Yön', 'select', 'p', [['p', 'Dikey'], ['l', 'Yatay']]], ['w', 'Özel genişlik (mm)', 'number', 210], ['hh', 'Özel yükseklik (mm)', 'number', 297]];
function paperSize(r) { let [w, h_] = r.paper === 'custom' ? [r.w * MM, r.hh * MM] : PAPER[r.paper]; if (!(w > 10 && h_ > 10 && w < 14400 && h_ < 14400)) throw new Error('Geçersiz sayfa ölçüsü.'); if (r.orient === 'l' !== w > h_) [w, h_] = [h_, w]; return [w, h_]; }
const posField = ['where', 'Konum', 'select', 'after', [['before', 'Etkin sayfanın önüne'], ['after', 'Etkin sayfanın arkasına'], ['end', 'Sona']]];
const insertAt = w => !Store.pages.length || w === 'end' ? Store.pages.length : ui.cur + (w === 'after' ? 1 : 0);
async function insertBlank() {
  const r = await ask('Boş sayfa ekle', [...paperFields('A4'), posField]); if (!r) return;
  const [w, hh] = paperSize(r), id = await PdfEngine.addSource('Boş sayfa', await PdfEngine.blank(w, hh));
  const at = insertAt(r.where); History.push(); Store.pages.splice(at, 0, newPage(id, 0)); ui.cur = at; refresh();
}
async function insertFile() { const r = await ask('PDF/görsel ekle', [posField]); if (r) await addFiles(await pickFiles('.pdf,.jpg,.jpeg,.png,.webp,.gif,.bmp'), insertAt(r.where)); }
async function interleave() {
  const ids = [...new Set(Store.pages.map(p => p.src))]; if (ids.length < 1) return;
  const opts = ids.map(i => [i, Sources.get(i).name]);
  const r = await ask('Tek/çift desteleri harmanla', [['a', 'Ön yüzler (tek sayfalar)', 'select', ids[0], opts], ['b', 'Arka yüzler (çift sayfalar)', 'select', ids[1] || ids[0], opts], ['rev', 'Arka yüz destesi ters sırada taranmış', 'checkbox', true]], 'İki ayrı kaynak dosya gerekir.'); if (!r) return;
  if (r.a === r.b) throw new Error('İki farklı kaynak seçin.');
  mutate(() => { const A = Store.pages.filter(p => p.src === r.a), B = Store.pages.filter(p => p.src === r.b); if (r.rev) B.reverse(); const rest = Store.pages.filter(p => p.src !== r.a && p.src !== r.b), mix = []; for (let i = 0; i < Math.max(A.length, B.length); i++) { if (A[i]) mix.push(A[i]); if (B[i]) mix.push(B[i]); } Store.pages = [...mix, ...rest]; });
}
/* kırpma: görünüm kenar boşlukları (pt) */
function cropMargins(list, l, tp, r, b) {
  mutate(() => list.forEach(p => {
    const [vw, vh] = pageSize(p), R = pageRot(p), box = pageBox(p); if (vw - l - r < 5 || vh - tp - b < 5) throw new Error('Kırpma alanı çok küçük.');
    const a = Geo.toUser([l, tp], box, R), c = Geo.toUser([vw - r, vh - b], box, R);
    p.crop = [Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.abs(a[0] - c[0]), Math.abs(a[1] - c[1])];
  }));
}
async function cropDialog() {
  const r = await ask('Kenarlardan kırp', [['l', 'Sol (mm)', 'number', 10], ['t', 'Üst (mm)', 'number', 10], ['r', 'Sağ (mm)', 'number', 10], ['b', 'Alt (mm)', 'number', 10]], 'Kırpma yalnız görünümü sınırlar; gizlenen içerik PDF içinde kalır. Sansür için Redaksiyon kullanın.');
  if (r) cropMargins(targets(), r.l * MM, r.t * MM, r.r * MM, r.b * MM);
}
const uncrop = () => mutate(() => targets().forEach(p => p.crop = null));

/* yeni düzen: seçili sayfaları yeni bir kaynağa dönüştürür (geri alınabilir) */
async function replacePages(list, bytes, name) {
  const id = await PdfEngine.addSource(name, bytes), pages = Sources.get(id).pages.map((_, i) => newPage(id, i));
  History.push(); const at = Store.pages.indexOf(list[0]), set = new Set(list); Store.pages = Store.pages.filter(p => !set.has(p)); Store.pages.splice(at, 0, ...pages); ui.cur = at; ui.obj = null; refresh();
}
async function resizeDialog() {
  const list = targets(); if (!list.length) return;
  if (hasRedact(list)) throw new Error('Redaksiyon işaretli sayfalarda önce güvenli dışa aktarım yapın.');
  const f = paperFields('A4'); f[1] = ['orient', 'Yön', 'select', 'auto', [['auto', 'Sayfaya göre'], ['p', 'Dikey'], ['l', 'Yatay']]];
  const r = await ask('Sayfa ölçüsü / ölçekle ve ortala', [...f, ['margin', 'Kenar boşluğu (mm)', 'number', 0], ['scale', 'İçerik ölçeği (% — 100 = alana sığdır)', 'number', 100]], `${list.length} sayfa. Vektör/metin korunur; bağlantılar, form alanları ve açıklamalar kaybolur. Eklenen öğeler sayfaya işlenir.`); if (!r) return;
  const out = await PDFLib.PDFDocument.create();
  await job('Sayfalar yeniden boyutlandırılıyor', async tell => {
    for (let i = 0; i < list.length; i++) {
      tell(i, list.length); const [vw, vh] = pageSize(list[i]), [w, hh] = paperSize({ ...r, orient: r.orient === 'auto' ? (vw > vh ? 'l' : 'p') : r.orient });
      const one = await PDFLib.PDFDocument.load(await PdfEngine.impose([list[i]], { w, h: hh, margin: r.margin * MM, scale: r.scale / 100 }));
      const [pg] = await out.copyPages(one, [0]); out.addPage(pg);
    }
  });
  await replacePages(list, await out.save(), 'Yeniden boyutlandırılmış.pdf');
}
async function nupDialog() {
  const list = selected().length ? selected() : Store.pages.slice(); if (!list.length) return;
  if (hasRedact(list)) throw new Error('Redaksiyon işaretli sayfalarda önce güvenli dışa aktarım yapın.');
  const r = await ask('N-up (yaprağa çoklu sayfa)', [['n', 'Yaprak başına', 'select', '2', [['2', '2'], ['4', '4'], ['6', '6'], ['9', '9']]], ['paper', 'Kağıt', 'select', 'A4', Object.keys(PAPER).map(k => [k, k])], ['margin', 'Kenar boşluğu (mm)', 'number', 8], ['gap', 'Sayfa arası (mm)', 'number', 4]], `${list.length} sayfa. Bağlantı ve form alanları kaybolur.`); if (!r) return;
  const [cols, rows] = { 2: [2, 1], 4: [2, 2], 6: [3, 2], 9: [3, 3] }[r.n]; let [w, hh] = PAPER[r.paper]; if (cols > rows) [w, hh] = [hh, w];
  await replacePages(list, await job('N-up', () => PdfEngine.impose(list, { w, h: hh, cols, rows, margin: r.margin * MM, gap: r.gap * MM })), `N-up ${r.n}.pdf`);
}

/* ---------- metin ölçümü, damga/numara ---------- */
const measure = (text, size) => { const g = measure.g || (measure.g = document.createElement('canvas').getContext('2d')); g.font = `100px PSDejaVu`; const lines = text.split('\n'); return [Math.max(4, ...lines.map(l => g.measureText(l).width * size / 100)) + 1, size * 1.2 * lines.length]; };
function textOverlay(p, text, vx, vy, extra = {}) {
  const size = extra.size || ui.style.size, [w, hh] = measure(text, size), [cx, cy] = Geo.toUser([vx + w / 2, vy + hh / 2], pageBox(p), pageRot(p));
  return { id: uid(), t: 'text', text, size, cx, cy, w, h: hh, r: pageRot(p), a: 0, color: ui.style.color, op: ui.style.op, ...extra };
}
const scopeFields = () => [['scope', 'Sayfalar', 'select', selected().length ? 'sel' : 'all', [['all', t('Tümü')], ['sel', t('Seçili')], ['cur', t('Etkin sayfa')], ['range', 'Aralık']]], ['range', 'Aralık (seçildiyse)', 'text', '']];
function scopeList(r) { return r.scope === 'all' ? Store.pages.slice() : r.scope === 'sel' ? selected() : r.scope === 'cur' ? (page() ? [page()] : []) : parseRange(r.range).map(i => Store.pages[i]); }
const POS = [['tl', 'Üst sol'], ['tc', 'Üst orta'], ['tr', 'Üst sağ'], ['bl', 'Alt sol'], ['bc', 'Alt orta'], ['br', 'Alt sağ']];
async function numbering() {
  const r = await ask('Sayfa numarası / Bates / üst-alt bilgi', [['kind', 'İşlem', 'select', 'num', [['num', 'Sayfa numarası'], ['bates', 'Bates numarası'], ['head', 'Üstbilgi / altbilgi'], ['remove', 'Eklenmiş numara ve bilgileri kaldır']]], ['text', 'Şablon: {n} {toplam} {bates} {tarih}', 'text', '{n} / {toplam}'], ['pos', 'Konum', 'select', 'bc', POS], ['start', 'Başlangıç sayısı', 'number', 1], ['prefix', 'Bates öneki', 'text', 'BLG-'], ['digits', 'Bates hane sayısı', 'number', 6], ['size', 'Punto', 'number', 10], ['color', 'Renk', 'color', '#000000'], ['margin', 'Kenardan uzaklık (mm)', 'number', 10], ...scopeFields()]); if (!r) return;
  const list = scopeList(r);
  mutate(() => {
    if (r.kind === 'remove') return list.forEach(p => p.overlays = p.overlays.filter(o => !['num', 'bates', 'head'].includes(o.gen)));
    let tpl = r.text; if (r.kind === 'bates' && !tpl.includes('{bates}')) tpl = '{bates}';
    const gen = r.kind === 'head' ? 'head' + r.pos : r.kind;
    list.forEach((p, i) => {
      p.overlays = p.overlays.filter(o => o.gen !== gen);
      const n = r.start + i, s = tpl.replaceAll('{n}', n).replaceAll('{toplam}', r.start + list.length - 1).replaceAll('{bates}', r.prefix + String(n).padStart(Math.min(20, r.digits), '0')).replaceAll('{tarih}', new Date().toLocaleDateString('tr-TR'));
      const [vw, vh] = pageSize(p), [w, hh] = measure(s, r.size), m = r.margin * MM;
      const x = r.pos[1] === 'l' ? m : r.pos[1] === 'r' ? vw - m - w : (vw - w) / 2, y = r.pos[0] === 't' ? m : vh - m - hh;
      p.overlays.push(textOverlay(p, s, x, y, { size: r.size, color: r.color, op: 1, gen }));
    });
  });
}
async function watermark() {
  const r = await ask('Filigran / damga', [['kind', 'Tür', 'select', 'water', [['water', 'Çapraz filigran'], ['stamp', 'Damga (üst sağ, çerçeveli)'], ['remove', 'Filigran ve damgaları kaldır']]], ['text', 'Metin', 'text', 'TASLAK'], ['size', 'Punto (filigran: 0 = otomatik)', 'number', 0], ['color', 'Renk', 'color', '#c0392b'], ['op', 'Opaklık (0-1)', 'number', 0.25], ...scopeFields()]); if (!r) return;
  const list = scopeList(r);
  mutate(() => list.forEach(p => {
    if (r.kind === 'remove') return p.overlays = p.overlays.filter(o => o.gen !== 'water' && o.gen !== 'stamp');
    if (!r.text) return;
    const [vw, vh] = pageSize(p), op = Math.max(0.05, Math.min(1, r.op));
    const size = r.size || (r.kind === 'water' ? Math.min(160, Math.hypot(vw, vh) * 0.65 / measure(r.text, 1)[0]) : 20), [w, hh] = measure(r.text, size);
    if (r.kind === 'water') p.overlays.push(textOverlay(p, r.text, (vw - w) / 2, (vh - hh) / 2, { size, color: r.color, op, a: -Math.atan2(vh, vw) * 180 / Math.PI, gen: 'water' }));
    else { const o = textOverlay(p, r.text, vw - w - 30, 30, { size, color: r.color, op: Math.max(op, 0.8), gen: 'stamp' }); p.overlays.push(o, { ...o, id: uid(), t: 'rect', w: w + 14, h: hh + 8, lw: 2, fill: false }); }
  }));
}
async function signatureDialog() {
  const c = h('canvas', { width: 500, height: 180, class: 'sigpad', 'aria-label': 'İmza çizim alanı' }), g = c.getContext('2d'); g.lineWidth = 2.5; g.lineCap = 'round'; g.strokeStyle = '#10237a';
  let down = false, used = false; const at = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * 500 / r.width, (e.clientY - r.top) * 180 / r.height]; };
  c.onpointerdown = e => { down = used = true; c.setPointerCapture(e.pointerId); g.beginPath(); g.moveTo(...at(e)); }; c.onpointermove = e => { if (down) { g.lineTo(...at(e)); g.stroke(); } }; c.onpointerup = () => down = false;
  const v = await modal('Görsel imza', [h('div', { class: 'note' }, 'Bu yalnız bir RESİMDİR; kriptografik dijital imza değildir.'), c], [[t('İptal'), null], ['Temizle', 'clr'], ['Resim dosyası…', 'file'], ['Çizimi ekle', 'ok', true]]);
  if (v === 'clr') return signatureDialog(); if (v === 'file') return addImageOverlay(); if (v === 'ok' && used) placeImage(await PdfEngine.canvasBytes(c, 'image/png'), 500, 180, 180);
}
async function addImageOverlay() {
  const [f] = await pickFiles('.png,.jpg,.jpeg,.webp', false); if (!f) return;
  const bm = await createImageBitmap(f), c = h('canvas', { width: bm.width, height: bm.height }); c.getContext('2d').drawImage(bm, 0, 0);
  placeImage(await PdfEngine.canvasBytes(c, f.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.92), bm.width, bm.height, 200);
}
function placeImage(bytes, w, hh, width) {
  const p = page(); if (!p) return; const [vw, vh] = pageSize(p), k = Math.min(width, vw * 0.6) / w, [cx, cy] = Geo.toUser([vw / 2, vh / 2], pageBox(p), pageRot(p));
  mutate(() => { const o = { id: uid(), t: 'image', asset: addAsset(bytes), cx, cy, w: w * k, h: hh * k, r: pageRot(p), a: 0, op: 1 }; p.overlays.push(o); ui.obj = o.id; ui.tool = 'select'; });
}

/* ---------- öğe katmanı ---------- */
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, a) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); return e; };
function overlayEl(p, o, s) {
  const [vx, vy] = Geo.toView([o.cx, o.cy], pageBox(p), pageRot(p)), rot = pageRot(p) - o.r + (o.a || 0);
  const d = h('div', { class: 'ov' + (o.t === 'highlight' ? ' hl' : '') });
  d.dataset.id = o.id; Object.assign(d.style, { left: (vx - o.w / 2) * s + 'px', top: (vy - o.h / 2) * s + 'px', width: o.w * s + 'px', height: o.h * s + 'px', transform: `rotate(${rot}deg)`, opacity: o.t === 'redact' ? 1 : o.op ?? 1 });
  const g = svg('svg', { viewBox: `0 0 ${o.w || 1} ${o.h || 1}`, preserveAspectRatio: 'none' }), c = o.color || '#000';
  if (o.t === 'text') o.text.split('\n').forEach((line, i) => { const e = svg('text', { x: 0, y: o.size * (0.95 + i * 1.2), fill: c, 'font-size': o.size, 'font-family': 'PSDejaVu', 'xml:space': 'preserve' }); e.textContent = line; g.append(e); });
  else if (o.t === 'image') g.append(svg('image', { href: Blobs.get(o.asset).url, width: o.w, height: o.h, preserveAspectRatio: 'none' }));
  else if (o.t === 'rect') g.append(svg('rect', { width: o.w, height: o.h, stroke: c, 'stroke-width': o.lw, fill: o.fill ? c : 'none' }));
  else if (o.t === 'highlight') g.append(svg('rect', { width: o.w, height: o.h, fill: c }));
  else if (o.t === 'redact') g.append(svg('rect', { width: o.w, height: o.h, fill: '#000' }));
  else if (o.t === 'ellipse') g.append(svg('ellipse', { cx: o.w / 2, cy: o.h / 2, rx: o.w / 2, ry: o.h / 2, stroke: c, 'stroke-width': o.lw, fill: o.fill ? c : 'none' }));
  else g.append(svg('polyline', { points: o.pts.map(([u, v]) => `${u * o.w},${v * o.h}`).join(' '), stroke: c, 'stroke-width': o.lw, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  d.append(g);
  if (o.id === ui.obj) d.append(h('i', { class: 'handle', title: 'Boyutlandır' }));
  return d;
}
function drawLayer(layer, p, s) { layer.replaceChildren(...p.overlays.map(o => overlayEl(p, o, s))); }
const curObj = () => page()?.overlays.find(o => o.id === ui.obj);
function objOp(kind) {
  const o = curObj(); if (!o) return;
  mutate(() => {
    const a = page().overlays, i = a.findIndex(x => x.id === ui.obj), [x] = a.splice(i, 1);
    if (kind === 'up') a.splice(i + 1, 0, x);
    else if (kind === 'down') a.splice(Math.max(0, i - 1), 0, x);
    else if (kind === 'dup') { const c = { ...structuredClone(x), id: uid(), cx: x.cx + 10, cy: x.cy - 10 }; a.splice(i, 0, x, c); ui.obj = c.id; }
    else ui.obj = null;
  });
}
function setupPointer(holder) {
  holder.onpointerdown = e => {
    const p = page(); if (!p || e.button) return;
    const rect = holder.getBoundingClientRect(), s = ui.scale, box = pageBox(p), R = pageRot(p);
    const at = ev => [(ev.clientX - rect.left) / s, (ev.clientY - rect.top) / s], start = at(e);
    const drag = (move, up) => { holder.setPointerCapture(e.pointerId); holder.onpointermove = move; holder.onpointerup = holder.onpointercancel = ev => { holder.onpointermove = holder.onpointerup = holder.onpointercancel = null; up?.(ev); }; };
    const layer = $('#ovl');
    if (ui.tool === 'select') {
      const el = e.target.closest('.ov');
      if (!el) { if (ui.obj) { ui.obj = null; drawLayer(layer, p, s); renderRight(); } return; }
      e.preventDefault(); ui.obj = el.dataset.id; ui.tab = 'props'; const o = curObj(), orig = structuredClone(o), resize = e.target.classList.contains('handle'), before = History.snap();
      drawLayer(layer, p, s); renderRight(); let moved = false;
      drag(ev => {
        const q = at(ev), dx = q[0] - start[0], dy = q[1] - start[1]; moved = moved || Math.hypot(dx, dy) * s > 2; if (!moved) return;
        const c0 = Geo.toView([orig.cx, orig.cy], box, R);
        if (resize) {
          const th = (R - o.r + (o.a || 0)) * Math.PI / 180, cs = Math.cos(th), sn = Math.sin(th);
          let w = Math.max(4, orig.w + dx * cs + dy * sn), hh = Math.max(4, orig.h - dx * sn + dy * cs);
          if (o.t === 'text') { const k = hh / orig.h; o.size = orig.size * k; w = orig.w * k; }
          if (o.t === 'image' && !ev.altKey) hh = w * orig.h / orig.w;
          o.w = w; o.h = hh; const ddx = (w - orig.w) / 2, ddy = (hh - orig.h) / 2;
          [o.cx, o.cy] = Geo.toUser([c0[0] + ddx * cs - ddy * sn, c0[1] + ddx * sn + ddy * cs], box, R);
        } else [o.cx, o.cy] = Geo.toUser([c0[0] + dx, c0[1] + dy], box, R);
        drawLayer(layer, p, s);
      }, () => { if (moved) { History.u.push(before); History.r = []; History.dirty = true; refresh(); } });
      return;
    }
    e.preventDefault();
    const st = ui.style, mk = (type, a, b, extra) => { const [cx, cy] = Geo.toUser([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], box, R); return { id: uid(), t: type, cx, cy, w: Math.max(1, Math.abs(b[0] - a[0])), h: Math.max(1, Math.abs(b[1] - a[1])), r: R, a: 0, color: st.color, lw: st.lw, fill: st.fill, op: st.op, ...extra }; };
    const add = o => mutate(() => { p.overlays.push(o); ui.obj = null; });
    if (ui.tool === 'text') {
      return void guard(async () => { const r = await ask('Metin kutusu', [['text', 'Metin', 'textarea', ''], ['size', 'Punto', 'number', st.size]]); if (r && r.text.trim()) { st.size = r.size || 16; add(textOverlay(p, r.text, start[0], start[1])); ui.tool = 'select'; refresh(); } })();
    }
    const type = ui.tool, pts = [start]; let tmp = null;
    const make = q => {
      if (type === 'ink' || type === 'line') {
        const P = type === 'line' ? [start, q] : pts, xs = P.map(v => v[0]), ys = P.map(v => v[1]), a = [Math.min(...xs), Math.min(...ys)], w = Math.max(1, Math.max(...xs) - a[0]), hh = Math.max(1, Math.max(...ys) - a[1]);
        return mk(type, a, [a[0] + w, a[1] + hh], { pts: P.map(v => [(v[0] - a[0]) / w, (v[1] - a[1]) / hh]) });
      }
      if (type === 'highlight') return mk(type, start, q, { color: '#ffe600', op: 0.6 });
      return mk(type === 'crop' ? 'rect' : type, start, q, type === 'crop' ? { color: '#2563eb', lw: 1.5, fill: false, op: 1 } : type === 'redact' ? { op: 1 } : {});
    };
    drag(ev => { const q = at(ev); pts.push(q); tmp = make(q); layer.querySelector('[data-id=tmp]')?.remove(); const el = overlayEl(p, { ...tmp, id: 'tmp' }, s); el.dataset.id = 'tmp'; layer.append(el); }, guard(async ev => {
      const q = at(ev); if (!tmp || Math.hypot(q[0] - start[0], q[1] - start[1]) < 3 && type !== 'ink') return drawLayer(layer, p, s);
      if (type !== 'crop') return add(make(q));
      const [vw, vh] = pageSize(p), l = Math.max(0, Math.min(start[0], q[0])), tp = Math.max(0, Math.min(start[1], q[1])), r_ = Math.max(0, vw - Math.max(start[0], q[0])), b = Math.max(0, vh - Math.max(start[1], q[1]));
      const r = await ask('Kırp', [['all', `Seçili sayfalara da uygula (${selected().length})`, 'checkbox', false]], 'Gizlenen içerik PDF içinde kalır; bu bir sansür değildir.'); drawLayer(layer, p, s);
      if (r) { cropMargins(r.all && selected().length ? selected() : [p], l, tp, r_, b); ui.tool = 'select'; refresh(); }
    }));
  };
}

/* ---------- görüntüleyici ---------- */
let renderTask = null, textTask = null, renderSeq = 0, shownKey = '';
async function renderViewer(force) {
  const p = page(), stage = $('#stage');
  if (!p) { shownKey = ''; stage.replaceChildren(h('div', { class: 'empty' }, h('p', {}, t('Dosyaları buraya sürükleyin veya')), h('button', { class: 'primary', onclick: guard(openDialog) }, t('Aç / ekle…')), h('p', { class: 'muted' }, 'PDF · JPEG · PNG · WebP · GIF · BMP — belgeler bu cihazdan dışarı çıkmaz.'))); return; }
  const [vw, vh] = pageSize(p);
  const cw = stage.clientWidth - 40, ch = stage.clientHeight - 40;
  if (ui.fit) ui.zoom = ui.fit === 'width' ? cw / (vw * 96 / 72) : Math.min(cw / (vw * 96 / 72), ch / (vh * 96 / 72));
  ui.zoom = Math.max(0.1, Math.min(6, ui.zoom));
  const s = ui.scale = ui.zoom * 96 / 72, key = [p.uid, p.src, p.rot, p.crop, s, ui.query].join('|');
  if (key === shownKey && !force) { drawLayer($('#ovl'), p, s); return; }
  const seq = ++renderSeq; renderTask?.cancel(); textTask?.cancel();
  const pdf = await PdfEngine.pdfOf(p.src), pg = await pdf.getPage(p.idx + 1); if (seq !== renderSeq) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(20e6 / (vw * s * vh * s)));
  const full = pg.getViewport({ scale: s, rotation: pageRot(p) }), box = pageBox(p);
  const a = full.convertToViewportPoint(box[0], box[1]), b = full.convertToViewportPoint(box[0] + box[2], box[1] + box[3]), ox = Math.min(a[0], b[0]), oy = Math.min(a[1], b[1]);
  const canvas = h('canvas', { width: Math.max(1, Math.round(vw * s * dpr)), height: Math.max(1, Math.round(vh * s * dpr)) });
  Object.assign(canvas.style, { width: vw * s + 'px', height: vh * s + 'px' });
  renderTask = pg.render({ canvas, viewport: pg.getViewport({ scale: s * dpr, rotation: pageRot(p) }), transform: [1, 0, 0, 1, -ox * dpr, -oy * dpr], background: '#fff' });
  try { await renderTask.promise; } catch (e) { if (e.name === 'RenderingCancelledException') return; throw e; }
  if (seq !== renderSeq) return;
  const tl = h('div', { class: 'textLayer' }), ovl = h('div', { id: 'ovl' }), holder = h('div', { id: 'holder', class: 'tool-' + ui.tool }, canvas, h('div', { class: 'textWrap' }, tl), ovl);
  Object.assign(holder.style, { width: vw * s + 'px', height: vh * s + 'px' });
  holder.style.setProperty('--total-scale-factor', s); holder.style.setProperty('--scale-factor', s);
  stage.replaceChildren(holder); drawLayer(ovl, p, s); setupPointer(holder); shownKey = key;
  textTask = new pdfjsLib.TextLayer({ textContentSource: await pg.getTextContent(), container: tl, viewport: full });
  try { await textTask.render(); } catch { return; }
  Object.assign(tl.style, { left: -ox + 'px', top: -oy + 'px' });
  if (ui.query) { const q = ui.query.toLocaleLowerCase('tr'); tl.querySelectorAll('span').forEach(sp => { if (sp.textContent.toLocaleLowerCase('tr').includes(q)) sp.classList.add('match'); }); }
}
function go(i) { if (!Store.pages.length) return; const n = Math.max(0, Math.min(Store.pages.length - 1, i)); if (n !== ui.cur) ui.obj = null; ui.cur = n; refresh(); thumbEls.get(page().uid)?.el.scrollIntoView({ block: 'nearest' }); }
function zoomBy(f) { ui.fit = null; ui.zoom *= f; refresh(); }
async function search(dir = 1) {
  const q = ui.query.toLocaleLowerCase('tr'); if (!q) { refresh(); return; }
  const n = Store.pages.length, found = [];
  for (let k = 0; k < n; k++) { const p = Store.pages[k]; let text = await PdfEngine.textOf(p); if (!text.trim()) text = Ocr.get(p.uid)?.text || ''; if (text.toLocaleLowerCase('tr').includes(q)) found.push(k); }
  if (!found.length) return toast('Bulunamadı.');
  const next = dir > 0 ? found.find(i => i > ui.cur) ?? found[0] : [...found].reverse().find(i => i < ui.cur) ?? found.at(-1);
  toast(`${found.length} sayfada bulundu.`); go(next);
}

/* ---------- küçük resimler (tembel + sınırlı kuyruk) ---------- */
const thumbEls = new Map(), queue = []; let running = 0;
function pump() {
  while (running < 2 && queue.length) {
    const it = queue.shift(); if (!it.el.isConnected || !it.visible || it.drawn === it.key) continue;
    running++; drawThumb(it).catch(e => console.error(e)).finally(() => { running--; pump(); });
  }
}
async function drawThumb(it) {
  const p = it.p, key = it.key, [vw, vh] = pageSize(p), s = Math.min(130 / vw, 170 / vh);
  const pg = await (await PdfEngine.pdfOf(p.src)).getPage(p.idx + 1), full = pg.getViewport({ scale: s, rotation: pageRot(p) }), box = pageBox(p);
  const a = full.convertToViewportPoint(box[0], box[1]), b = full.convertToViewportPoint(box[0] + box[2], box[1] + box[3]);
  const c = h('canvas', { width: Math.ceil(vw * s), height: Math.ceil(vh * s) });
  await pg.render({ canvas: c, viewport: full, transform: [1, 0, 0, 1, -Math.min(a[0], b[0]), -Math.min(a[1], b[1])], background: '#fff' }).promise;
  const layer = h('div', { class: 'ovlT' }); drawLayer(layer, p, s); layer.querySelectorAll('.handle').forEach(x => x.remove());
  const wrap = h('div', { class: 'tw' }, c, layer); Object.assign(wrap.style, { width: vw * s + 'px', height: vh * s + 'px' });
  it.box.replaceChildren(wrap); it.drawn = key;
}
const io = new IntersectionObserver(es => { for (const e of es) { const it = thumbEls.get(e.target.dataset.uid); if (!it) continue; it.visible = e.isIntersecting; if (it.visible) { if (it.drawn !== it.key) queue.push(it); } else if (thumbEls.size > 60) { it.box.replaceChildren(); it.drawn = null; } } pump(); }, { rootMargin: '300px' });
function renderThumbs() {
  const host = $('#thumbs'); host.className = ui.view;
  const alive = new Set(Store.pages.map(p => p.uid));
  for (const [k, it] of thumbEls) if (!alive.has(k)) { io.unobserve(it.el); it.el.remove(); thumbEls.delete(k); }
  Store.pages.forEach((p, i) => {
    let it = thumbEls.get(p.uid);
    if (!it) {
      const box = h('div', { class: 'tbox' }), cap = h('div', { class: 'cap' }), el = h('div', { class: 'thumb', draggable: true, tabIndex: 0, role: 'option' }, box, cap); el.dataset.uid = p.uid;
      it = { el, box, cap, drawn: null, visible: false }; thumbEls.set(p.uid, it);
      const idx = () => Store.pages.findIndex(x => x.uid === el.dataset.uid);
      el.onclick = e => { const i = idx(), pg = Store.pages[i]; if (e.shiftKey) { const [a, b] = [ui.anchor, i].sort((x, y) => x - y); Store.pages.forEach((x, j) => x.selected = j >= a && j <= b); } else if (e.ctrlKey || e.metaKey) { pg.selected = !pg.selected; ui.anchor = i; } else { Store.pages.forEach(x => x.selected = false); pg.selected = true; ui.anchor = i; } if (ui.cur !== i) ui.obj = null; ui.cur = i; refresh(); };
      el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); } };
      el.ondragstart = e => { const pg = Store.pages[idx()]; if (!pg.selected) { Store.pages.forEach(x => x.selected = x === pg); } e.dataTransfer.setData('text/x-pages', '1'); };
      el.ondragover = e => { e.preventDefault(); const r = el.getBoundingClientRect(), after = ui.view === 'grid' ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2; el.classList.toggle('drop-after', after); el.classList.toggle('drop-before', !after); };
      el.ondragleave = () => el.classList.remove('drop-after', 'drop-before');
      el.ondrop = e => { e.preventDefault(); e.stopPropagation(); const at = idx() + (el.classList.contains('drop-after') ? 1 : 0); el.ondragleave(); if (e.dataTransfer.types.includes('text/x-pages')) moveTo(selected(), at); else addFiles([...e.dataTransfer.files], at); };
      io.observe(el);
    }
    it.p = p;
    const [vw, vh] = pageSize(p), name = Sources.get(p.src).name;
    it.key = JSON.stringify([p.src, p.idx, p.rot, p.crop, p.overlays]);
    it.cap.replaceChildren(h('b', {}, i + 1), h('span', { title: name }, ` ${name}`), h('small', {}, `${Math.round(vw / MM)}×${Math.round(vh / MM)} mm ${vw > vh ? 'yatay' : 'dikey'}${Ocr.has(p.uid) ? ' · OCR' : ''}`));
    it.el.classList.toggle('sel', p.selected); it.el.classList.toggle('cur', i === ui.cur); it.el.setAttribute('aria-selected', p.selected);
    if (host.children[i] !== it.el) host.insertBefore(it.el, host.children[i] || null);
    if (it.visible && it.drawn !== it.key) queue.push(it);
  });
  pump();
}
