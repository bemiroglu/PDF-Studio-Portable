'use strict';
/* ---------- dışa aktarma ---------- */
function lossWarnings(list) {
  const w = [], srcs = [...new Set(list.map(p => p.src))].map(i => Sources.get(i)), keep = PdfEngine.canPreserve(list), any = k => srcs.some(s => s.flags[k]);
  if (any('signature')) w.push('Kaynakta dijital imza izi var: yeniden kaydetme imzayı GEÇERSİZ kılar.');
  if (!keep) { if (any('form')) w.push('Form alanları çalışmayabilir (önce Belge > Form doldur ile düzleştirin).'); if (any('outline')) w.push('Yer imleri aktarılmaz.'); if (any('attach')) w.push('Kaynaktaki ek dosyalar aktarılmaz.'); if (srcs.length > 1 || list.length !== srcs[0].pages.length) w.push('Belgeler arası / sayfalar arası bağlantılar bozulabilir.'); }
  if (any('wasEncrypted')) w.push('Kaynak şifreliydi: aşağıda parola vermezseniz çıktı şifresiz olur.');
  if (list.some(p => p.crop)) w.push('Kırpılan içerik dosyanın içinde kalır.');
  return w;
}
const needSecure = list => { if (hasRedact(list)) { toast('Redaksiyon işareti var. Yalnız "Dönüştür > Güvenli redaksiyonlu PDF" kullanılabilir.', true); return true; } return false; };
async function exportPdf(onlySelected, ocr = false) {
  if (!Store.pages.length) return;
  const sel = selected();
  const fields = [['name', 'Dosya adı', 'text', baseName() + (ocr ? '-aranabilir' : '-düzenlenmiş')], ['scope', 'Kapsam', 'select', onlySelected && sel.length ? 'sel' : 'all', [['all', `Tüm çalışma alanı (${Store.pages.length})`], ['sel', `Seçili sayfalar (${sel.length})`]]], ['pw', 'Açılış parolası (boş = şifresiz, AES-256)', 'password', ''], ['pw2', 'Parola (tekrar)', 'password', '']];
  const warn = lossWarnings(Store.pages);
  const r = await ask(ocr ? 'Aranabilir PDF' : 'PDF dışa aktar', fields, [PdfEngine.canPreserve(Store.pages) ? 'Özgün belge korunarak kaydedilecek (form, yer imi, ekler dahil).' : 'Sayfalar rasterize edilmeden yeni PDF\'e kopyalanacak.', ...warn].join('\n')); if (!r) return;
  const list = r.scope === 'sel' ? selected() : Store.pages; if (needSecure(list)) return;
  if (r.pw !== r.pw2) throw new Error('Parolalar eşleşmiyor.');
  const out = await job('PDF oluşturuluyor', async () => { let b = await PdfEngine.build(list, { ocr: true }); if (r.pw) b = await PdfEngine.encrypt(b, r.pw); return b; });
  download(out, r.name + '.pdf'); toast(`${list.length} sayfa, ${fmtSize(out.length)} indirildi.`); if (r.scope === 'all') History.dirty = false;
}
async function splitDialog() {
  if (!Store.pages.length) return;
  const r = await ask('Böl / ayıkla', [['mode', 'Yöntem', 'select', 'each', [['each', 'Her sayfa ayrı'], ['n', 'Her N sayfada bir'], ['ranges', 'Aralık grupları (; ile ayırın)'], ['sel', 'Seçili ardışık gruplar']]], ['n', 'N', 'number', 2], ['ranges', 'Gruplar (ör. 1-3;4,6;7-9)', 'text', ''], ['name', 'Ad öneki', 'text', baseName()]], lossWarnings(Store.pages).join('\n')); if (!r) return;
  const all = Store.pages; let groups = [];
  if (r.mode === 'each') groups = all.map(p => [p]);
  else if (r.mode === 'n') { const n = Math.max(1, Math.floor(r.n)); for (let i = 0; i < all.length; i += n) groups.push(all.slice(i, i + n)); }
  else if (r.mode === 'ranges') groups = r.ranges.split(';').map(g => parseRange(g).map(i => all[i])).filter(g => g.length);
  else { let g = []; all.forEach(p => { if (p.selected) g.push(p); else if (g.length) { groups.push(g); g = []; } }); if (g.length) groups.push(g); }
  if (!groups.length) throw new Error('Çıktı grubu yok.');
  if (needSecure(groups.flat())) return;
  const files = {};
  await job('Bölünüyor', async tell => { for (let i = 0; i < groups.length; i++) { tell(i, groups.length); files[`${safeName(r.name)}-${String(i + 1).padStart(3, '0')}.pdf`] = await PdfEngine.build(groups[i], { ocr: true, extras: false }); } });
  const names = Object.keys(files);
  if (names.length === 1) download(files[names[0]], names[0]); else download(fflate.zipSync(files, { level: 0 }), r.name + '-bölünmüş.zip', 'application/zip');
  toast(`${names.length} dosya oluşturuldu.`);
}
async function imageExport() {
  if (!page()) return;
  const r = await ask('PDF → görsel', [...scopeFields(), ['fmt', 'Biçim', 'select', 'png', [['png', 'PNG'], ['jpg', 'JPEG']]], ['dpi', 'DPI', 'select', '150', [['72', '72'], ['150', '150'], ['200', '200'], ['300', '300']]], ['q', 'JPEG kalitesi (0.1-1)', 'number', 0.85], ['bg', 'Arka plan', 'color', '#ffffff'], ['name', 'Ad öneki', 'text', baseName()], ['preview', 'İndirmeden önce önizle', 'checkbox', true]]); if (!r) return;
  const list = scopeList(r), files = {};
  await job('Görsel üretiliyor', async tell => {
    for (let i = 0; i < list.length; i++) {
      tell(i, list.length); const red = hasRedact([list[i]]);
      const bytes = red ? await PdfEngine.flattenRaster([list[i]], { dpi: +r.dpi, quality: 0.95, redact: true }) : await PdfEngine.build([list[i]], { extras: false });
      await PdfEngine.raster(bytes, { dpi: +r.dpi, bg: r.bg }, async c => { files[`${safeName(r.name)}-${String(Store.pages.indexOf(list[i]) + 1).padStart(3, '0')}.${r.fmt}`] = await PdfEngine.canvasBytes(c, r.fmt === 'png' ? 'image/png' : 'image/jpeg', Math.min(1, Math.max(0.1, r.q))); });
    }
  });
  const names = Object.keys(files); if (!names.length) return;
  if (r.preview) {
    const urls = names.slice(0, 12).map(n => URL.createObjectURL(new Blob([files[n]])));
    const ok = await modal(`Önizleme (${urls.length}/${names.length})`, h('div', { class: 'pgrid' }, urls.map(u => h('img', { src: u, alt: 'önizleme' }))), [[t('İptal'), false], ['İndir', true, true]]);
    urls.forEach(u => URL.revokeObjectURL(u)); if (!ok) return;
  }
  if (names.length === 1) download(files[names[0]], names[0], 'image/' + (r.fmt === 'png' ? 'png' : 'jpeg')); else download(fflate.zipSync(files, { level: 0 }), r.name + '-görseller.zip', 'application/zip');
}
async function textExport() {
  if (!page()) return;
  const r = await ask('PDF → TXT', scopeFields(), 'Metin katmanı (yoksa OCR sonucu) UTF-8 olarak aktarılır. Sayfa düzeni birebir korunmaz.'); if (!r) return;
  const out = [];
  for (const p of scopeList(r)) {
    const n = Store.pages.indexOf(p) + 1; if (hasRedact([p])) { out.push(`--- Sayfa ${n} ---\n[redaksiyon işaretli sayfa atlandı]`); continue; }
    const o = Ocr.get(p.uid); let text = o?.edited ? o.text : await PdfEngine.textOf(p); if (!text.trim()) text = o?.text || ''; out.push(`--- Sayfa ${n} ---\n${text.trim()}`);
  }
  const all = out.join('\n\n');
  if (await modal('Metin önizleme', h('textarea', { rows: 16, readOnly: true, value: all }), [[t('Kapat'), false], ['TXT indir', true, true]])) download(all, baseName() + '.txt', 'text/plain;charset=utf-8');
}
async function compressDialog() {
  if (!page()) return;
  const r = await ask('Optimizasyon / sıkıştırma', [['mode', 'Yöntem', 'select', 'lossless', [['lossless', 'Kayıpsız yeniden yazım'], ['high', 'Raster — yüksek kalite (200 DPI)'], ['mid', 'Raster — orta (150 DPI)'], ['low', 'Raster — düşük (100 DPI)']]], ['gray', 'Gri tonlama (yalnız raster; taramalar için)', 'checkbox', false], ...scopeFields()], 'Raster modda metin, vektör, bağlantı ve formlar KAYBOLUR. Boyutun küçülmesi garanti değildir.'); if (!r) return;
  const list = scopeList(r); if (!list.length || needSecure(list)) return;
  const { before, out } = await job('Sıkıştırılıyor', async tell => {
    const before = await PdfEngine.build(list);
    const q = { high: [200, 0.85], mid: [150, 0.7], low: [100, 0.55] }[r.mode];
    return { before, out: q ? await PdfEngine.flattenRaster(list, { dpi: q[0], quality: q[1], gray: r.gray, progress: tell }) : before };
  });
  const src = [...new Set(list.map(p => p.src))].reduce((n, i) => n + (Sources.get(i).flags.originalSize || Sources.get(i).bytes.length), 0);
  const pct = (100 * (out.length / before.length - 1)).toFixed(1);
  const msg = `Kaynak dosya(lar): ${fmtSize(src)}\nNormal dışa aktarım: ${fmtSize(before.length)}\nBu çıktı: ${fmtSize(out.length)}${r.mode === 'lossless' ? '' : ` (normal dışa aktarıma göre ${pct}%)`}${out.length >= src ? '\n\nUyarı: çıktı kaynaktan küçük değil.' : ''}`;
  if (await ask('Sonuç', [], msg, 'İndir')) download(out, baseName() + (r.mode === 'lossless' ? '-yeniden-yazım' : '-sıkıştırılmış') + '.pdf');
}
async function secureRedact() {
  const list = Store.pages.slice(); if (!hasRedact(list)) return toast('Önce araç çubuğundaki Redaksiyon aracıyla alan işaretleyin.', true);
  const r = await ask('Güvenli redaksiyonlu PDF', [['dpi', 'DPI', 'select', '150', [['150', '150'], ['200', '200'], ['300', '300']]]], 'TÜM sayfalar görüntüye çevrilip yeni bir belge oluşturulur; özgün metin, nesne, ek, yer imi ve metadata taşınmaz. Çıktıda metin seçilemez. İndirmeden önce otomatik denetlenir; görsel kontrolü yine siz yapın.'); if (!r) return;
  const out = await job('Redaksiyon', tell => PdfEngine.flattenRaster(list, { dpi: +r.dpi, quality: 0.9, redact: true, progress: tell }));
  const pdf = await PdfEngine.open(out); let chars = 0, ann = 0;
  for (let i = 1; i <= pdf.numPages; i++) { const pg = await pdf.getPage(i); chars += (await pg.getTextContent()).items.length; ann += (await pg.getAnnotations()).length; }
  const meta = await pdf.getMetadata(), att = await pdf.getAttachments(); await pdf.loadingTask.destroy();
  if (chars || ann || att || meta.metadata || meta.info.Title || meta.info.Author) throw new Error('Redaksiyon denetimi başarısız; dosya verilmedi.');
  download(out, baseName() + '-redaksiyonlu.pdf'); toast('Denetim geçti: metin, açıklama, ek ve belge bilgisi yok.');
}
async function printPreview() {
  if (!page()) return; const list = selected().length > 1 ? selected() : Store.pages;
  const urls = [];
  await job('Yazdırma önizlemesi', async tell => {
    const bytes = hasRedact(list) ? await PdfEngine.flattenRaster(list, { dpi: 150, redact: true, progress: tell }) : await PdfEngine.build(list);
    await PdfEngine.raster(bytes, { dpi: 150 }, async (c, i, n) => { tell(i, n); urls.push(URL.createObjectURL(new Blob([await PdfEngine.canvasBytes(c, 'image/jpeg', 0.9)]))); });
  });
  const ok = await modal(`Yazdırma önizlemesi — ${urls.length} sayfa`, h('div', { class: 'pgrid' }, urls.map(u => h('img', { src: u, alt: 'sayfa' }))), [[t('Kapat'), false], ['Yazdır', true, true]]);
  const host = $('#print'); const done = () => { urls.forEach(u => URL.revokeObjectURL(u)); host.replaceChildren(); };
  if (!ok) return done();
  host.replaceChildren(...urls.map(u => h('img', { src: u }))); await Promise.all([...host.children].map(i => i.decode())); window.onafterprint = () => { done(); window.onafterprint = null; }; window.print();
}

/* ---------- OCR ---------- */
async function ocrDialog(scope) {
  if (!page()) return toast('Önce belge açın.', true);
  if (!Assets.has('tesscore')) throw new Error('OCR modülü bu kopyada yok.');
  const r = await ask('OCR', [['langs', 'Dil', 'select', pref('ocr') || 'tur+eng', [['tur', 'Türkçe'], ['eng', 'İngilizce'], ['tur+eng', 'Türkçe + İngilizce']]], ['scope', 'Sayfalar', 'select', scope || (selected().length > 1 ? 'sel' : 'cur'), [['cur', 'Etkin sayfa'], ['sel', `Seçili (${selected().length})`], ['all', `Tümü (${Store.pages.length})`]]], ['dpi', 'Çözünürlük', 'select', '200', [['150', '150 DPI'], ['200', '200 DPI'], ['300', '300 DPI']]], ['maxmp', 'En fazla megapiksel (bellek sınırı)', 'number', 16], ['force', 'Metin katmanı olan sayfalarda da çalıştır', 'checkbox', false], ['gray', 'Gri tonlama', 'checkbox', false], ['contrast', 'Kontrast artır', 'checkbox', false], ['threshold', 'Siyah-beyaz eşikle', 'checkbox', false]], 'Yan yatmış taramaları önce döndürün (otomatik yön algılama yoktur).', 'Başlat'); if (!r) return;
  pref('ocr', r.langs);
  await runOcr(r.scope === 'all' ? Store.pages.slice() : r.scope === 'sel' ? selected() : [page()], { langs: r.langs, dpi: +r.dpi, maxPx: Math.max(2, Math.min(40, r.maxmp)) * 1e6, force: r.force, gray: r.gray, contrast: r.contrast, threshold: r.threshold });
}
async function runOcr(list, opts) {
  const res = await job('OCR çalışıyor', tell => OcrEngine.run(list, opts, p => tell(p.frac, 1, `Sayfa ${p.i + 1}/${p.n} · ${p.stage} · %${Math.round(p.frac * 100)} · ${p.sec.toFixed(0)} sn`)));
  ui.tab = 'ocr'; refresh(true);
  toast(`OCR: ${res.done} sayfa tanındı, ${res.skipped} sayfada metin zaten vardı${res.cancelled ? ', iptal edildi' : ''}.`);
  if (res.failed.length && await ask('OCR hatası', [], `${res.failed.length} sayfa başarısız: ${res.failed[0].msg}`, 'Yeniden dene')) await runOcr(list.filter(p => res.failed.some(f => f.uid === p.uid)), opts);
}
function ocrExport(kind) {
  if (needSecure(Store.pages)) return;
  const list = Store.pages.filter(p => Ocr.has(p.uid)); if (!list.length) return toast('OCR sonucu yok.', true);
  const n = p => Store.pages.indexOf(p) + 1;
  if (kind === 'txt') download(list.map(p => `--- Sayfa ${n(p)} ---\n${Ocr.get(p.uid).text.trim()}`).join('\n\n'), baseName() + '-ocr.txt', 'text/plain;charset=utf-8');
  else if (kind === 'tsv') download('level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n' + list.map(p => (Ocr.get(p.uid).tsv || '').replace(/^(\d+)\t1\t/gm, `$1\t${n(p)}\t`)).join(''), baseName() + '-ocr.tsv', 'text/tab-separated-values;charset=utf-8');
  else { const bodies = list.map(p => (Ocr.get(p.uid).hocr || '').replaceAll("id='", `id='s${n(p)}_`)); download(`<?xml version="1.0" encoding="UTF-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8"/><title>OCR</title></head><body>\n${bodies.join('\n')}\n</body></html>`, baseName() + '-ocr.hocr', 'text/html;charset=utf-8'); }
}

/* ---------- belge araçları ---------- */
async function metadataDialog() {
  if (!page()) return;
  const s = Sources.get(page().src), info = (await (await PdfEngine.pdfOf(s.id)).getMetadata()).info, m = Store.meta;
  const r = await ask('Belge bilgileri (metadata)', [['title', 'Başlık', 'text', m.title || info.Title || ''], ['author', 'Yazar', 'text', m.author || info.Author || ''], ['subject', 'Konu', 'text', m.subject || info.Subject || ''], ['keywords', 'Anahtar sözcükler (virgülle)', 'text', m.keywords || info.Keywords || ''], ['clean', 'Çıktıda tüm metadata\'yı temizle', 'checkbox', m.clean]], 'Değişiklik dışa aktarımda uygulanır. Boş alanlar, özgün belge korunarak kaydedilirken eski değerini korur.');
  if (r) mutate(() => Store.meta = r);
}
async function formDialog() {
  const ids = [...new Set(Store.pages.map(p => p.src))].filter(i => Sources.get(i).flags.form); if (!ids.length) return toast('Çalışma alanında AcroForm alanı olan belge yok.');
  const sid = ids.includes(page()?.src) ? page().src : ids[0], s = Sources.get(sid), L = PDFLib;
  const doc = await L.PDFDocument.load(s.bytes), form = doc.getForm(), fields = [], setters = [];
  form.getFields().forEach((f, i) => {
    if (f.isReadOnly()) return; const k = 'f' + i, label = f.getName();
    if (f instanceof L.PDFTextField) { fields.push([k, label, f.isMultiline() ? 'textarea' : 'text', f.getText() || '']); setters.push([k, v => f.setText(v || undefined)]); }
    else if (f instanceof L.PDFCheckBox) { fields.push([k, label, 'checkbox', f.isChecked()]); setters.push([k, v => v ? f.check() : f.uncheck()]); }
    else if (f instanceof L.PDFDropdown || f instanceof L.PDFRadioGroup || f instanceof L.PDFOptionList) { const cur = f.getSelected(); fields.push([k, label, 'select', (Array.isArray(cur) ? cur[0] : cur) || '', [['', '—'], ...f.getOptions().map(o => [o, o])]]); setters.push([k, v => v ? f.select(v) : f.clear()]); }
  });
  if (!fields.length) return toast('Doldurulabilir desteklenen alan yok.');
  const r = await ask('Form doldur — ' + s.name, [...fields, ['flatten', 'Düzleştir (alanları sabit içeriğe çevir)', 'checkbox', false]], 'Desteklenen: metin, onay kutusu, radyo, açılır liste, liste. XFA ve imza alanları desteklenmez.', 'Uygula'); if (!r) return;
  setters.forEach(([k, set]) => set(r[k]));
  form.updateFieldAppearances(await (doc.registerFontkit(fontkit), doc.embedFont(await PdfEngine.font(), { subset: false })));
  if (r.flatten) form.flatten({ updateFieldAppearances: false });
  const nid = await PdfEngine.addSource(s.name, await doc.save({ updateFieldAppearances: false }), s.type, { originalSize: s.flags.originalSize });
  mutate(() => Store.pages.forEach(p => { if (p.src === sid) p.src = nid; }));
}
async function attachmentsDialog() {
  if (!page()) return;
  const found = [];
  for (const id of new Set(Store.pages.map(p => p.src))) { const pdf = await PdfEngine.pdfOf(id), a = await pdf.getAttachments(); if (!a) continue; for (const [key, v] of (a instanceof Map ? a : Object.entries(a))) found.push({ id, pdf, key: v.id ?? key, name: v.filename || key, content: v.content }); }
  const list = h('ul', {}, found.map(f => h('li', {}, `${f.name} `, h('button', { type: 'button', onclick: guard(async () => { const c = f.content || await f.pdf.getAttachmentContent(f.key); download(c, f.name, 'application/octet-stream'); }) }, 'Çıkar'))), Store.attach.map(a => h('li', {}, `${a.name} (eklenecek, ${fmtSize(a.bytes.length)})`)));
  const r = await modal('Ek dosyalar', [h('div', { class: 'note' }, 'Ekler çalıştırılmaz. Güvenmediğiniz ekleri açmayın.'), found.length || Store.attach.length ? list : h('p', {}, 'Ek yok.')], [[t('Kapat'), null], ['Eklenecekleri temizle', 'clr'], ['Dosya ekle…', 'add', true]]);
  if (r === 'clr') Store.attach = [];
  if (r === 'add') for (const f of await pickFiles('')) Store.attach.push({ name: f.name, type: f.type, bytes: new Uint8Array(await f.arrayBuffer()) });
}
async function outlineDialog() {
  if (!page()) return;
  const r = await ask('Yer imleri', [['o', 'Her satır: Başlık | sayfa numarası', 'textarea', Store.outline]], 'Çıktıdaki sayfa sırasına göre tek düzeyli yer imi listesi yazılır ve varsa özgün yer imlerinin yerine geçer.'); if (r) Store.outline = r.o;
}
async function analysis() {
  const p = page(); if (!p) return 'Belge yok.';
  const s = Sources.get(p.src), pdf = await PdfEngine.pdfOf(p.src), pg = await pdf.getPage(p.idx + 1), ops = await pg.getOperatorList(), O = pdfjsLib.OPS;
  const count = (...k) => ops.fnArray.filter(f => k.some(n => f === O[n])).length, items = (await pg.getTextContent()).items.length, ann = (await pg.getAnnotations()).length;
  const [vw, vh] = pageSize(p), mm = b => `${(b[2] / MM).toFixed(1)}×${(b[3] / MM).toFixed(1)} mm`, f = s.flags, yn = v => v ? 'var' : 'yok';
  return [['Kaynak', s.name], ['Boyut', fmtSize(f.originalSize || s.bytes.length)], ['Sayfa adedi', s.pages.length], ['PDF sürümü', f.version || '—'], ['Şifreleme', f.wasEncrypted ? 'şifreli açıldı' : 'yok'], ['Dijital imza izi', yn(f.signature)], ['Form alanları', yn(f.form)], ['Yer imleri', yn(f.outline)], ['Ek dosya', yn(f.attach)], ['Kaynak sayfa', p.idx + 1], ['Görünen ölçü', `${(vw / MM).toFixed(1)}×${(vh / MM).toFixed(1)} mm`], ['Sayfa kutusu', mm(s.pages[p.idx].box)], ['Kırpma', p.crop ? mm(p.crop) : 'yok'], ['Döndürme', `${pageRot(p)}° (özgün ${s.pages[p.idx].rot}°)`], ['Metin öğesi', items], ['Görsel çizimi', count('paintImageXObject', 'paintInlineImageXObject', 'paintImageMaskXObject')], ['Vektör yolu', count('constructPath')], ['Açıklama/bağlantı', ann]];
}

/* ---------- modüller ve yardım ---------- */
const resSize = m => fmtSize(m.bytes);
const resTable = rows => h('table', {}, h('tr', {}, ['Modül', 'Sürüm', 'Lisans', 'Boyut', 'SHA-256', 'Durum'].map(x => h('th', {}, x))), rows.map(m => h('tr', {}, h('td', {}, m.name), h('td', {}, m.version), h('td', {}, m.license), h('td', {}, resSize(m)), h('td', { class: 'mono', title: m.sha256 }, m.sha256.slice(0, 16) + '…'), h('td', {}, m.ok === undefined ? (Assets.has(m.id) ? 'gömülü' : 'EKSİK') : m.ok ? '✓ doğrulandı' : '✗ HATALI'))));
async function modulesDialog() {
  const box = h('div', { class: 'scroll' }, resTable(MANIFEST.resources));
  for (;;) {
    const r = await modal(t('Modüller'), [h('div', { class: 'note' }, 'Bütün modüller bu HTML dosyasının içindedir; uygulama ağa bağlanmaz. İnternetten modül kurma/güncelleme ve paket içe aktarma bu sürümde yoktur. SHA-256 değerleri, npm kayıt bütünlük denetiminden geçen paketlerden derleme sırasında hesaplanmıştır.'), box], [[t('Kapat'), null], ['Bütünlüğü doğrula', 'v'], ['Tam çevrimdışı HTML oluştur', 'x', true]]);
    if (r === 'v') { toast('Doğrulanıyor…'); box.replaceChildren(resTable(await Assets.verify())); continue; }
    if (r === 'x') await exportHtml();
    return;
  }
}
function selfHtml() {
  const clone = n => { const c = n.cloneNode(true); if (c.id === 'app') c.replaceChildren(); return c.outerHTML; };
  const head = PRISTINE.filter(n => n.parentNode === document.head).map(clone).join('\n'), body = PRISTINE.filter(n => n.parentNode === document.body).map(clone).join('\n');
  return `<!DOCTYPE html>\n<html lang="tr">\n<head>\n${head}\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
}
async function exportHtml() {
  const bad = (await Assets.verify()).filter(m => !m.ok); if (bad.length) throw new Error('Doğrulanamayan modül var: ' + bad.map(m => m.name).join(', '));
  download(selfHtml(), 'PDF_Studio_Portable.html', 'text/html'); toast('Uygulama kopyası oluşturuldu (belgeleriniz dahil edilmedi).');
}
function help() {
  const d = JSON.parse($('#helpdata').textContent);
  const sec = (title, ...body) => h('details', {}, h('summary', {}, title), ...body);
  const pre = s => h('pre', {}, s);
  return modal(t('Yardım'), h('div', { class: 'scroll' },
    h('p', {}, h('b', {}, `PDF Studio Portable ${VERSION}`), ` · derleme ${MANIFEST.built} · dosya boyutu yaklaşık ${fmtSize(MANIFEST.htmlBytes || 0)}`),
    sec('Çevrimdışı kullanım ve kısayollar', pre(d.usage)), sec('İşlev matrisi ve sınırlar', pre(d.matrix)), sec('Kabul testi özeti (gerçek sonuçlar)', pre(d.tests)),
    sec('Bağımlılık manifesti ve boyutlar', resTable(MANIFEST.resources)), sec('Lisans metinleri', ...d.licenses.map(l => sec(l.name, pre(l.text))))));
}

/* ---------- arayüz ---------- */
const has = () => Store.pages.length > 0;
const need = 'Önce belge açın';
/* [etiket, eylem, koşul, pasiflik nedeni] */
const MENUS = () => [
  ['Dosya', [['Aç / ekle…', openDialog], ['PDF dışa aktar…', () => exportPdf(false), has], ['Seçili sayfaları PDF aktar…', () => exportPdf(true), () => selected().length, 'Sayfa seçin'], ['Yazdırma önizlemesi…', printPreview, has], ['Projeyi dışa aktar (.psproj)', saveProject, has], ['Proje içe aktar…', async () => { const [f] = await pickFiles('.psproj', false); if (f) await openProject(f); }], ['Çalışma alanını kapat', async () => { if (await confirmDlg('Kapat', 'Kaydedilmemiş değişiklikler silinir.')) { Store.pages = []; Store.attach = []; Store.outline = ''; Store.meta = { title: '', author: '', subject: '', keywords: '', clean: false }; Sources.forEach(s => s.pdf?.then(p => p.loadingTask.destroy())); Sources.clear(); Blobs.forEach(b => URL.revokeObjectURL(b.url)); Blobs.clear(); Ocr.clear(); History.reset(); ui.cur = 0; ui.obj = null; refresh(); } }, () => Sources.size, need]]],
  ['Düzenle', [['Geri al', () => { History.undo(); refresh(true); }, () => History.u.length, 'Geri alınacak işlem yok'], ['Yinele', () => { History.redo(); refresh(true); }, () => History.r.length, 'Yinelenecek işlem yok'], ['Tümünü seç', () => selectBy(() => true), has], ['Hiçbiri', () => selectBy(() => false), has], ['Ters çevir (seçim)', () => selectBy(p => !p.selected), has], ['Tek sayfaları seç', () => selectBy((_, i) => i % 2 === 0), has], ['Çift sayfaları seç', () => selectBy((_, i) => i % 2 === 1), has], ['Aralıkla seç…', rangeSelect, has]]],
  ['Görünüm', [['Sığdır', () => { ui.fit = 'page'; refresh(); }], ['Genişlik', () => { ui.fit = 'width'; refresh(); }], ['%100', () => { ui.fit = null; ui.zoom = 1; refresh(); }], ['Tam ekran', () => document.fullscreenElement ? document.exitFullscreen() : $('#center').requestFullscreen()], ['Sol paneli aç/kapat', () => { app.classList.toggle('noleft'); refresh(); }], ['Sağ paneli aç/kapat', () => { app.classList.toggle('noright'); refresh(); }], ['Tema: sistem', () => setTheme('system')], ['Tema: açık', () => setTheme('light')], ['Tema: koyu', () => setTheme('dark')], ['Türkçe', () => setLang('tr')], ['English', () => setLang('en')]]],
  ['Sayfalar', [['Sola döndür', () => rotate(-90), has], ['Sağa döndür', () => rotate(90), has], ['180° döndür', () => rotate(180), has], ['Çoğalt', duplicate, has], ['Sil', removePages, has], ['Başa taşı', () => moveTo(targets(), 0), has], ['Sona taşı', () => moveTo(targets(), Store.pages.length), has], ['Konuma taşı…', moveDialog, has], ['Sırayı ters çevir', () => mutate(() => Store.pages.reverse()), has], ['Tek/çift desteleri harmanla…', interleave, has], ['PDF/görsel araya ekle…', insertFile, has], ['Boş sayfa ekle…', insertBlank], ['Kenarlardan kırp…', cropDialog, has], ['Kırpmayı kaldır', uncrop, has], ['Ölçü değiştir / kenar boşluğu / ölçekle…', resizeDialog, has], ['N-up…', nupDialog, has]]],
  ['Dönüştür', [['Böl / ayıkla…', splitDialog, has], ['PDF → PNG/JPEG…', imageExport, has], ['PDF → TXT…', textExport, has], ['Optimizasyon / sıkıştırma…', compressDialog, has], ['Güvenli redaksiyonlu PDF…', secureRedact, () => hasRedact(Store.pages), 'Önce Redaksiyon aracıyla alan işaretleyin']]],
  ['OCR', [['OCR çalıştır…', () => ocrDialog(), has], ['Aranabilir PDF dışa aktar…', () => exportPdf(false, true), () => Ocr.size, 'Önce OCR çalıştırın'], ['OCR metni (TXT)', () => ocrExport('txt'), () => Ocr.size, 'Önce OCR çalıştırın'], ['TSV dışa aktar', () => ocrExport('tsv'), () => Ocr.size, 'Önce OCR çalıştırın'], ['hOCR dışa aktar', () => ocrExport('hocr'), () => Ocr.size, 'Önce OCR çalıştırın']]],
  ['Belge', [['Metadata…', metadataDialog, has], ['Form doldur / düzleştir…', formDialog, has], ['Filigran / damga…', watermark, has], ['Numara / Bates / üst-alt bilgi…', numbering, has], ['Yer imleri…', outlineDialog, has], ['Ek dosyalar…', attachmentsDialog, has], ['Belge analizi', () => { ui.tab = 'info'; app.classList.remove('noright'); renderRight(); }, has]]],
  ['Modüller', [['Modül yöneticisi…', modulesDialog], ['Tam çevrimdışı HTML oluştur', exportHtml]]],
  ['Yardım', [['Yardım, sürüm, lisanslar…', help]]]
];
function closeMenus() { document.querySelectorAll('.menu.open').forEach(m => m.classList.remove('open')); }
function renderMenu() {
  $('#menu').replaceChildren(h('strong', {}, 'PDF Studio'), ...MENUS().map(([title, items]) => {
    const drop = h('div', { class: 'drop', role: 'menu' });
    const m = h('div', { class: 'menu' }, h('button', { 'aria-haspopup': 'true', onclick: e => { e.stopPropagation(); const open = m.classList.contains('open'); closeMenus(); if (!open) { drop.replaceChildren(...items.map(([label, fn, cond, why]) => { const ok = !cond || cond(); return h('button', { role: 'menuitem', disabled: !ok, title: ok ? '' : why || need, onclick: () => { closeMenus(); guard(fn)(); } }, t(label)); })); m.classList.add('open'); } } }, t(title)), drop);
    return m;
  }));
}
const TOOLS = [['select', '↖', 'Seç'], ['text', 'T', 'Metin'], ['image', '▣', 'Görsel'], ['sign', '✍', 'İmza'], ['rect', '▭', 'Dikdörtgen'], ['ellipse', '◯', 'Elips'], ['line', '╱', 'Çizgi'], ['ink', '✎', 'Serbest'], ['highlight', '▰', 'Vurgu'], ['crop', '⌗', 'Kırp'], ['redact', '█', 'Redaksiyon']];
function renderBar() {
  const btn = (icon, label, fn, ok = true, why = need, pressed) => h('button', { disabled: !ok, title: ok ? t(label) : why, 'aria-label': t(label), 'aria-pressed': pressed === undefined ? null : String(pressed), onclick: guard(fn) }, h('span', { 'aria-hidden': 'true' }, icon), h('em', {}, t(label)));
  $('#bar').replaceChildren(
    btn('＋', 'Aç / ekle…', openDialog), btn('⤓', 'PDF dışa aktar…', () => exportPdf(false), has()), btn('↶', 'Geri al', () => { History.undo(); refresh(true); }, !!History.u.length, 'Geri alınacak işlem yok'), btn('↷', 'Yinele', () => { History.redo(); refresh(true); }, !!History.r.length, 'Yinelenecek işlem yok'), h('span', { class: 'sep' }),
    btn('⟲', 'Sola döndür', () => rotate(-90), has()), btn('⟳', 'Sağa döndür', () => rotate(90), has()), btn('⧉', 'Çoğalt', duplicate, has()), btn('✕', 'Sil', removePages, has()), h('span', { class: 'sep' }),
    ...TOOLS.map(([id, icon, label]) => btn(icon, label, () => { if (id === 'image') return addImageOverlay(); if (id === 'sign') return signatureDialog(); ui.tool = id; ui.tab = 'props'; ui.obj = null; refresh(); if ($('#holder')) $('#holder').className = 'tool-' + id; }, has(), need, id === 'image' || id === 'sign' ? undefined : ui.tool === id)));
}
async function renderRight() {
  const host = $('#right');
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, [['props', 'Özellikler'], ['ocr', 'OCR'], ['info', 'Bilgi']].map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(ui.tab === k), onclick: () => { ui.tab = k; renderRight(); } }, t(l))));
  const body = h('div', { class: 'pbody' });
  host.replaceChildren(tabs, body);
  const p = page();
  if (ui.tab === 'info') { const rows = await analysis(); if (body.isConnected) body.append(typeof rows === 'string' ? rows : h('table', {}, rows.map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v))))); return; }
  if (ui.tab === 'ocr') {
    const o = p && Ocr.get(p.uid);
    if (!o) return body.append(h('p', {}, 'Bu sayfada OCR sonucu yok.'), h('button', { class: 'primary', disabled: !p, title: p ? '' : need, onclick: guard(() => ocrDialog('cur')) }, 'OCR çalıştır…'));
    const ta = h('textarea', { rows: 20, value: o.text, oninput: () => { o.text = ta.value; o.edited = true; History.dirty = true; } });
    return body.append(h('p', {}, `Güven: %${Math.round(o.conf)} · ${o.langs} · ${o.words.length} sözcük`), ta, h('button', { onclick: guard(async () => { try { await navigator.clipboard.writeText(ta.value); } catch { ta.select(); document.execCommand('copy'); } toast('Kopyalandı.'); }) }, 'Kopyala'), h('button', { onclick: guard(() => ocrExport('txt')) }, 'TXT'), h('button', { onclick: guard(() => ocrExport('tsv')) }, 'TSV'), h('button', { onclick: guard(() => ocrExport('hocr')) }, 'hOCR'), h('button', { class: 'primary', onclick: guard(() => exportPdf(false, true)) }, 'Aranabilir PDF…'), h('p', { class: 'muted' }, 'Metin düzeltmeleri TXT çıktısına yansır; aranabilir PDF tanınan sözcükleri ve konumlarını kullanır.'));
  }
  const o = curObj(), target = o || ui.style;
  const field = (label, prop, type, attrs = {}) => h('label', { class: type === 'checkbox' ? 'check' : '' }, label, h('input', { type, ...attrs, [type === 'checkbox' ? 'checked' : 'value']: target[prop] ?? 0, onchange: e => { const v = type === 'checkbox' ? e.target.checked : type === 'color' || type === 'text' ? e.target.value : +e.target.value; if (!o) { ui.style[prop] = v; return; } mutate(() => { const x = curObj(); x[prop] = v; if (x.t === 'text') { const [w, hh] = measure(x.text, x.size); x.w = w; x.h = hh; } }); } }));
  body.append(h('h3', {}, o ? 'Seçili öğe' : 'Yeni öğe ayarları'));
  if (o && o.t === 'text') body.append(h('label', {}, 'Metin', h('textarea', { rows: 3, value: o.text, onchange: e => mutate(() => { const x = curObj(); x.text = e.target.value; [x.w, x.h] = measure(x.text, x.size); }) })));
  if (!o || !['image', 'redact'].includes(o.t)) body.append(field('Renk', 'color', 'color'));
  if (!o || o.t !== 'redact') body.append(field('Opaklık', 'op', 'number', { min: 0.05, max: 1, step: 0.05 }));
  if (!o || o.t === 'text') body.append(field('Punto', 'size', 'number', { min: 4, max: 400 }));
  if (!o || ['rect', 'ellipse', 'line', 'ink'].includes(o.t)) body.append(field('Çizgi kalınlığı', 'lw', 'number', { min: 0.5, max: 40, step: 0.5 }));
  if (!o || ['rect', 'ellipse'].includes(o.t)) body.append(field('Dolgulu', 'fill', 'checkbox'));
  if (o) body.append(field('Açı (°)', 'a', 'number'), h('div', { class: 'row' }, [['Öne', 'up'], ['Arkaya', 'down'], ['Çoğalt', 'dup'], ['Sil', 'del']].map(([l, k]) => h('button', { onclick: () => objOp(k) }, l))));
  body.append(h('p', { class: 'muted' }, ui.tool === 'redact' ? 'Siyah alanlar yalnız "Güvenli redaksiyonlu PDF" ile gerçekten kaldırılır.' : 'Eklenen görsel imza, kriptografik dijital imza değildir. PDF\'in mevcut metni yeniden düzenlenemez.'));
}
let assetState = '';
function renderStatus() {
  $('#status').replaceChildren(h('span', {}, `${new Set(Store.pages.map(p => p.src)).size} dosya · ${Store.pages.length} sayfa · ${selected().length} seçili`), h('span', {}, `%${Math.round(ui.zoom * 100)}`), h('span', { role: 'status' }, ui.status || (History.dirty ? '● Kaydedilmemiş değişiklik' : '')), h('span', { class: 'right' }, assetState));
}
let pending = 0;
function refresh(force) {
  cancelAnimationFrame(pending);
  pending = requestAnimationFrame(() => {
    ui.cur = Math.max(0, Math.min(ui.cur, Store.pages.length - 1));
    renderBar(); renderThumbs(); renderViewer(force).catch(e => { console.error(e); toast('Sayfa gösterilemedi: ' + e.message, true); }); renderRight().catch(e => console.error(e)); renderStatus();
    $('#pageno').value = Store.pages.length ? ui.cur + 1 : ''; $('#pagecount').textContent = '/ ' + Store.pages.length;
    $('#sources').replaceChildren(...[...new Set(Store.pages.map(p => p.src))].map(id => { const s = Sources.get(id); return h('li', { title: s.name, onclick: () => go(Store.pages.findIndex(p => p.src === id)) }, h('span', {}, s.name), h('small', {}, `${s.pages.length} s · ${fmtSize(s.flags.originalSize || s.bytes.length)}`)); }));
  });
}
function setTheme(v) { pref('theme', v); if (v === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v; }
function setLang(v) { lang = v; pref('lang', v); buildShell(); refresh(true); }
function buildShell() {
  const nav = (icon, label, fn) => h('button', { title: label, 'aria-label': label, onclick: guard(fn) }, icon);
  app.replaceChildren(
    h('header', { id: 'menu' }), h('div', { id: 'bar', role: 'toolbar' }),
    h('aside', { id: 'left' }, h('div', { class: 'lhead' }, h('b', {}, t('Kaynaklar')), nav('▦', t('Izgara'), () => { ui.view = 'grid'; renderThumbs(); }), nav('☰', t('Liste'), () => { ui.view = 'list'; renderThumbs(); })), h('ul', { id: 'sources' }), h('div', { id: 'thumbs', role: 'listbox', 'aria-multiselectable': 'true' })),
    h('div', { id: 'split', title: 'Paneli boyutlandır', onpointerdown: e => { const el = e.target; el.setPointerCapture(e.pointerId); el.onpointermove = ev => app.style.setProperty('--left', Math.max(170, Math.min(600, ev.clientX)) + 'px'); el.onpointerup = () => { el.onpointermove = el.onpointerup = null; refresh(); }; } }),
    h('main', { id: 'center' },
      h('div', { id: 'view-tools' }, nav('‹', 'Önceki sayfa', () => go(ui.cur - 1)), h('input', { id: 'pageno', type: 'number', min: 1, 'aria-label': 'Sayfa numarası', onchange: e => go(+e.target.value - 1) }), h('span', { id: 'pagecount' }), nav('›', 'Sonraki sayfa', () => go(ui.cur + 1)), h('span', { class: 'sep' }), nav('−', 'Uzaklaştır', () => zoomBy(1 / 1.2)), nav('+', 'Yakınlaştır', () => zoomBy(1.2)), nav(t('Sığdır'), t('Sığdır'), () => { ui.fit = 'page'; refresh(); }), nav(t('Genişlik'), t('Genişlik'), () => { ui.fit = 'width'; refresh(); }), nav('⛶', t('Tam ekran'), () => document.fullscreenElement ? document.exitFullscreen() : $('#center').requestFullscreen()), h('input', { id: 'search', type: 'search', placeholder: t('Ara…'), 'aria-label': t('Ara…'), value: ui.query, oninput: e => ui.query = e.target.value, onkeydown: guard(async e => { if (e.key === 'Enter') { await search(e.shiftKey ? -1 : 1); refresh(true); } }) })),
      h('div', { id: 'stage', tabIndex: 0 })),
    h('aside', { id: 'right' }), h('footer', { id: 'status' }), h('div', { id: 'toasts', 'aria-live': 'polite' }), h('div', { id: 'print' }));
  renderMenu(); thumbEls.clear(); shownKey = ''; queue.length = 0;
}
document.addEventListener('click', closeMenus);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeMenus(); if (ui.obj || ui.tool !== 'select') { ui.obj = null; ui.tool = 'select'; refresh(true); } return; }
  if (document.querySelector('dialog[open]') || e.target.closest?.('input,textarea,select,[contenteditable]')) return;
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  let fn;
  if (mod && k === 'o') fn = openDialog;
  else if (mod && k === 'z') fn = () => { e.shiftKey ? History.redo() : History.undo(); refresh(true); };
  else if (mod && k === 'y') fn = () => { History.redo(); refresh(true); };
  else if (mod && k === 'a') fn = () => selectBy(() => true);
  else if (mod && (k === '+' || k === '=')) fn = () => zoomBy(1.2);
  else if (mod && k === '-') fn = () => zoomBy(1 / 1.2);
  else if (mod && k === '0') fn = () => { ui.fit = 'page'; refresh(); };
  else if (k === 'delete' || k === 'backspace') fn = () => ui.obj ? objOp('del') : removePages();
  else if (k === 'arrowleft' || k === 'pageup') fn = () => go(ui.cur - 1);
  else if (k === 'arrowright' || k === 'pagedown') fn = () => go(ui.cur + 1);
  if (fn) { e.preventDefault(); guard(fn)(); }
});
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', guard(async e => { e.preventDefault(); if (e.dataTransfer.files.length) await importAny([...e.dataTransfer.files]); }));
window.addEventListener('beforeunload', e => { if (History.dirty && Store.pages.length) { e.preventDefault(); e.returnValue = ''; } });
let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => refresh(), 150); });

(async function boot() {
  setTheme(pref('theme') || 'system'); buildShell(); if (innerWidth < 900) app.classList.add('noright');
  const problems = [];
  const missing = MANIFEST.resources.filter(m => !Assets.has(m.id));
  for (const [ok, msg] of [[typeof DecompressionStream === 'function', 'DecompressionStream yok'], [typeof Worker === 'function', 'Web Worker yok'], [typeof WebAssembly === 'object', 'WebAssembly yok'], [!!crypto.subtle, 'WebCrypto yok']]) if (!ok) problems.push(msg);
  assetState = '⏳ Kaynaklar denetleniyor'; refresh();
  try {
    const face = new FontFace('PSDejaVu', await Assets.get('font')); await face.load(); document.fonts.add(face);
    await new Promise((ok, no) => { const u = URL.createObjectURL(new Blob(['postMessage(typeof WebAssembly)'], { type: 'text/javascript' })), w = new Worker(u); w.onmessage = () => { w.terminate(); URL.revokeObjectURL(u); ok(); }; w.onerror = () => no(new Error('Blob worker başlatılamadı')); setTimeout(() => no(new Error('Blob worker yanıt vermiyor')), 8000); });
    await PdfEngine.open(await PdfEngine.blank(100, 100)).then(p => p.loadingTask.destroy());
  } catch (e) { console.error(e); problems.push(e.message); }
  assetState = missing.length ? `⚠ ${t('Eksik modül')}: ${missing.map(m => m.name).join(', ')}` : problems.length ? '⚠ Tarayıcı sorunu: ' + problems.join(', ') : '● ' + t('Çevrimdışı hazır');
  if (problems.length) toast('Bu tarayıcıda çalışma sorunu: ' + problems.join(', ') + '. Güncel Chrome, Edge veya Firefox deneyin.', true);
  renderStatus(); document.body.dataset.ready = '1';
})();
