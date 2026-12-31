'use strict';
/* ===== AssetManager: gömülü kaynaklar, SHA-256, Blob URL ===== */
const MANIFEST = JSON.parse(document.getElementById('manifest').textContent);
const Assets = (() => {
  const cache = new Map();
  async function raw(name) {
    const el = document.getElementById('res-' + name);
    if (!el) throw new Error('Eksik modül: ' + name);
    if (el.dataset.enc === 'text') return new TextEncoder().encode(el.textContent);
    const bin = atob(el.textContent.trim()), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    if (el.dataset.enc !== 'gzip') return u;
    if (typeof DecompressionStream === 'undefined') throw new Error('Tarayıcı DecompressionStream desteklemiyor; güncel bir tarayıcı kullanın.');
    return new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  }
  const get = n => { if (!cache.has(n)) cache.set(n, raw(n)); return cache.get(n); };
  const sha = async u => [...new Uint8Array(await crypto.subtle.digest('SHA-256', u))].map(b => b.toString(16).padStart(2, '0')).join('');
  return {
    get, sha, has: n => !!document.getElementById('res-' + n),
    text: async n => new TextDecoder().decode(await get(n)),
    async verify() { const out = []; for (const m of MANIFEST.resources) { try { out.push({ ...m, ok: (await sha(await get(m.id))) === m.sha256 }); } catch (e) { out.push({ ...m, ok: false, err: e.message }); } } return out; }
  };
})();

/* ===== Geometri: görünüm (sol üst, pt) <-> PDF kullanıcı uzayı ===== */
const Geo = {
  norm: a => ((a % 360) + 360) % 360,
  size: (box, R) => R % 180 ? [box[3], box[2]] : [box[2], box[3]],
  toUser([vx, vy], [x, y, w, h], R) { return R === 90 ? [x + vy, y + vx] : R === 180 ? [x + w - vx, y + vy] : R === 270 ? [x + w - vy, y + h - vx] : [x + vx, y + h - vy]; },
  toView([ux, uy], [x, y, w, h], R) { return R === 90 ? [uy - y, ux - x] : R === 180 ? [x + w - ux, uy - y] : R === 270 ? [y + h - uy, x + w - ux] : [ux - x, y + h - uy]; }
};
const PAPER = { A4: [595.28, 841.89], A3: [841.89, 1190.55], A5: [419.53, 595.28], Letter: [612, 792], Legal: [612, 1008] };
const MM = 72 / 25.4;
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

/* ===== DocumentRegistry / PageStore / History ===== */
const Sources = new Map();   // id -> {name,type,bytes,pages:[{box,rot}],flags,pdf}
const Blobs = new Map();     // görsel/imza: id -> {bytes,url}
const Ocr = new Map();       // sayfa uid -> {words,text,edited,conf,langs}
const Store = { pages: [], meta: { title: '', author: '', subject: '', keywords: '', clean: false }, attach: [], outline: '' };
const History = {
  u: [], r: [], dirty: false,
  snap: () => JSON.stringify({ p: Store.pages, m: Store.meta }),
  push() { this.u.push(this.snap()); if (this.u.length > 100) this.u.shift(); this.r = []; this.dirty = true; },
  swap(from, to) { if (!from.length) return false; to.push(this.snap()); const s = JSON.parse(from.pop()); Store.pages = s.p; Store.meta = s.m; this.dirty = true; return true; },
  undo() { return this.swap(this.u, this.r); }, redo() { return this.swap(this.r, this.u); },
  reset() { this.u = []; this.r = []; this.dirty = false; }
};
const srcPage = p => Sources.get(p.src).pages[p.idx];
const pageBox = p => p.crop || srcPage(p).box;
const pageRot = p => Geo.norm(srcPage(p).rot + p.rot);
const pageSize = p => Geo.size(pageBox(p), pageRot(p));
const newPage = (src, idx) => ({ uid: uid(), src, idx, rot: 0, crop: null, selected: false, overlays: [] });

/* ===== PdfEngine ===== */
const PdfEngine = (() => {
  let worker, fontBytes, cpack;
  async function getWorker() {
    if (!worker) worker = (async () => {
      const url = URL.createObjectURL(new Blob([await Assets.get('pdfworker')], { type: 'text/javascript' }));
      const w = new Worker(url); w.onerror = e => console.error('pdf worker', e.message);
      return new pdfjsLib.PDFWorker({ port: w });
    })();
    return worker;
  }
  const pack = () => cpack || (cpack = Assets.get('pdfres').then(u => fflate.unzipSync(u)));
  class EmbeddedFactory {
    async fetch({ kind, filename }) {
      const dir = { cMapUrl: 'cmaps', standardFontDataUrl: 'standard_fonts', wasmUrl: 'wasm', iccUrl: 'iccs' }[kind];
      const f = (await pack())[dir + '/' + filename];
      if (!f) throw new Error('Gömülü kaynak yok: ' + filename);
      return f.slice();
    }
  }
  async function open(bytes, password) {
    return pdfjsLib.getDocument({
      data: bytes.slice(), password, worker: await getWorker(), BinaryDataFactory: EmbeddedFactory, useWorkerFetch: false,
      cMapUrl: 'embedded:/', cMapPacked: true, standardFontDataUrl: 'embedded:/', wasmUrl: 'embedded:/', iccUrl: 'embedded:/',
      enableXfa: false, useSystemFonts: false
    }).promise;
  }
  const pdfOf = id => { const s = Sources.get(id); return s.pdf || (s.pdf = open(s.bytes)); };
  const font = async () => fontBytes || (fontBytes = await Assets.get('font'));
  const find = (b, s) => { const n = [...s].map(c => c.charCodeAt(0)); outer: for (let i = b.indexOf(n[0]); i >= 0; i = b.indexOf(n[0], i + 1)) { for (let j = 1; j < n.length; j++) if (b[i + j] !== n[j]) continue outer; return true; } return false; };

  async function addSource(name, bytes, type = 'pdf', extra = {}) {
    const pdf = await open(bytes);
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) { const pg = await pdf.getPage(i); const [a, b, c, d] = pg.view; pages.push({ box: [a, b, c - a, d - b], rot: pg.rotate }); }
    const flags = {
      signature: find(bytes, '/ByteRange'),
      form: !!(await pdf.getFieldObjects()), outline: !!(await pdf.getOutline()),
      attach: !!(await pdf.getAttachments()), ...extra
    };
    const id = uid();
    Sources.set(id, { id, name, type, bytes, pages, flags, pdf: Promise.resolve(pdf) });
    return id;
  }

  /* --- görsel içe aktarma --- */
  const canvasBytes = (c, type, q) => new Promise((ok, no) => c.toBlob(b => b ? b.arrayBuffer().then(a => ok(new Uint8Array(a))) : no(new Error('Görüntü kodlanamadı (bellek sınırı olabilir).')), type, q));
  function sniff(b) {
    const h = String.fromCharCode(...b.subarray(0, 1024));
    if (h.includes('%PDF-')) return 'pdf';
    if (b[0] === 0xFF && b[1] === 0xD8) return 'jpg';
    if (b[0] === 0x89 && h.slice(1, 4) === 'PNG') return 'png';
    if (h.slice(0, 4) === 'RIFF' && h.slice(8, 12) === 'WEBP') return 'webp';
    if (h.startsWith('GIF8')) return 'gif';
    if (h.startsWith('BM')) return 'bmp';
    return null;
  }
  async function normalizeImage(bytes, kind) {
    const bm = await createImageBitmap(new Blob([bytes]), { imageOrientation: 'from-image' });
    const exifRot = kind === 'jpg' && find(bytes.subarray(0, 65536), 'Exif');
    let out = bytes, k = kind;
    if (exifRot || (kind !== 'jpg' && kind !== 'png')) {
      const c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height; c.getContext('2d').drawImage(bm, 0, 0);
      k = kind === 'jpg' ? 'jpg' : 'png'; out = await canvasBytes(c, k === 'jpg' ? 'image/jpeg' : 'image/png', 0.95);
    }
    const r = { bytes: out, kind: k, w: bm.width, h: bm.height }; bm.close(); return r;
  }
  async function imageToPdf(bytes, kind, size) {
    const im = await normalizeImage(bytes, kind);
    const doc = await PDFLib.PDFDocument.create();
    const img = im.kind === 'jpg' ? await doc.embedJpg(im.bytes) : await doc.embedPng(im.bytes);
    let pw = im.w * 0.75, ph = im.h * 0.75;
    if (PAPER[size]) { [pw, ph] = PAPER[size]; if (im.w > im.h) [pw, ph] = [ph, pw]; }
    const k = Math.min(pw / im.w, ph / im.h);
    doc.addPage([pw, ph]).drawImage(img, { x: (pw - im.w * k) / 2, y: (ph - im.h * k) / 2, width: im.w * k, height: im.h * k });
    return doc.save();
  }
  async function blank(w, h) { const d = await PDFLib.PDFDocument.create(); d.addPage([w, h]); return d.save(); }

  /* --- PDF üretimi --- */
  const hex = c => { const n = parseInt(c.slice(1), 16); return PDFLib.rgb((n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
  async function drawOverlays(doc, pg, overlays, ctx) {
    const L = PDFLib;
    for (const o of overlays) {
      if (o.t === 'redact') continue;
      const ang = (o.r - (o.a || 0)) * Math.PI / 180, c = Math.cos(ang), s = Math.sin(ang);
      pg.pushOperators(L.pushGraphicsState(), L.concatTransformationMatrix(c, s, -s, c, o.cx, o.cy));
      const x = -o.w / 2, y = -o.h / 2, col = hex(o.color || '#000000'), op = o.op ?? 1;
      const P = ([u, v]) => ({ x: x + u * o.w, y: y + (1 - v) * o.h });
      if (o.t === 'text') {
        const f = await ctx.font();
        o.text.split('\n').forEach((line, i) => { if (line) pg.drawText(line, { x, y: o.h / 2 - o.size * (0.95 + i * 1.2), size: o.size, font: f, color: col, opacity: op }); });
      } else if (o.t === 'image') {
        pg.drawImage(await ctx.image(o.asset), { x, y, width: o.w, height: o.h, opacity: op });
      } else if (o.t === 'rect') {
        pg.drawRectangle({ x, y, width: o.w, height: o.h, borderColor: col, borderWidth: o.lw, borderOpacity: op, ...(o.fill ? { color: col, opacity: op } : {}) });
      } else if (o.t === 'highlight') {
        pg.drawRectangle({ x, y, width: o.w, height: o.h, color: col, opacity: op, blendMode: L.BlendMode.Multiply });
      } else if (o.t === 'ellipse') {
        pg.drawEllipse({ x: 0, y: 0, xScale: o.w / 2, yScale: o.h / 2, borderColor: col, borderWidth: o.lw, borderOpacity: op, ...(o.fill ? { color: col, opacity: op } : {}) });
      } else if (o.t === 'line' || o.t === 'ink') {
        for (let i = 1; i < o.pts.length; i++) pg.drawLine({ start: P(o.pts[i - 1]), end: P(o.pts[i]), thickness: o.lw, color: col, opacity: op, lineCap: L.LineCapStyle.Round });
      }
      pg.pushOperators(L.popGraphicsState());
    }
  }
  async function drawOcr(pg, words, f) {
    const L = PDFLib, key = pg.node.newFontDictionary('OCR', f.ref);
    for (const w of words) {
      const text = w.text + ' ';
      let enc; try { enc = f.encodeText(text); } catch { continue; }
      const tw = f.widthOfTextAtSize(text, w.size) || 1, sx = (w.w + f.widthOfTextAtSize(' ', w.size)) / tw;
      const a = w.r * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      pg.pushOperators(L.pushGraphicsState(), L.beginText(), L.setTextRenderingMode(L.TextRenderingMode.Invisible), L.setFontAndSize(key, w.size),
        L.setTextMatrix(c * sx, s * sx, -s, c, w.x, w.y), L.showText(enc), L.endText(), L.popGraphicsState());
    }
  }
  const canPreserve = list => { if (!list.length) return false; const s = Sources.get(list[0].src); return list.length === s.pages.length && list.every((p, i) => p.src === list[0].src && p.idx === i); };

  async function build(list, { ocr = false, meta = Store.meta, extras = true } = {}) {
    if (!list.length) throw new Error('Dışa aktarılacak sayfa yok.');
    const L = PDFLib;
    let doc, out;
    if (canPreserve(list)) {
      doc = await L.PDFDocument.load(Sources.get(list[0].src).bytes, { updateMetadata: false });
      out = doc.getPages();
    } else {
      doc = await L.PDFDocument.create();
      const loaded = new Map(), batches = new Map(), seen = new Map();
      list.forEach((p, i) => { const n = seen.get(p.src + ':' + p.idx) || 0; seen.set(p.src + ':' + p.idx, n + 1); const k = p.src + '|' + n; if (!batches.has(k)) batches.set(k, []); batches.get(k).push(i); });
      out = [];
      for (const [k, ids] of batches) {
        const sid = k.split('|')[0];
        if (!loaded.has(sid)) loaded.set(sid, await L.PDFDocument.load(Sources.get(sid).bytes));
        const copied = await doc.copyPages(loaded.get(sid), ids.map(i => list[i].idx));
        ids.forEach((i, j) => out[i] = copied[j]);
      }
      out.forEach(p => doc.addPage(p));
    }
    let fontP; const images = new Map();
    const ctx = {
      font: () => fontP || (fontP = (async () => { doc.registerFontkit(fontkit); return doc.embedFont(await font(), { subset: true }); })()),
      image: async id => { if (!images.has(id)) { const b = Blobs.get(id); images.set(id, b.bytes[0] === 0xFF ? await doc.embedJpg(b.bytes) : await doc.embedPng(b.bytes)); } return images.get(id); }
    };
    for (let i = 0; i < list.length; i++) {
      const p = list[i], pg = out[i];
      pg.setRotation(L.degrees(pageRot(p)));
      if (p.crop) pg.setCropBox(...p.crop);
      if (p.overlays.length) await drawOverlays(doc, pg, p.overlays, ctx);
      const o = ocr && Ocr.get(p.uid);
      if (o && o.words.length) await drawOcr(pg, o.words, await ctx.font());
    }
    const info = doc.context.trailerInfo;
    if (meta.clean) { info.Info = undefined; doc.catalog.delete(L.PDFName.of('Metadata')); }
    else {
      if (meta.title) doc.setTitle(meta.title); if (meta.author) doc.setAuthor(meta.author);
      if (meta.subject) doc.setSubject(meta.subject); if (meta.keywords) doc.setKeywords(meta.keywords.split(',').map(s => s.trim()));
    }
    if (extras) {
      for (const a of Store.attach) await doc.attach(a.bytes, a.name, { mimeType: a.type || 'application/octet-stream' });
      addOutline(doc, Store.outline);
    }
    return doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  }
  function addOutline(doc, spec) {
    const items = spec.split('\n').map(l => l.split('|')).filter(a => a.length === 2 && +a[1] >= 1 && +a[1] <= doc.getPageCount());
    if (!items.length) return;
    const { PDFName, PDFHexString, PDFNumber } = PDFLib, cx = doc.context, root = cx.nextRef(), refs = items.map(() => cx.nextRef()), N = PDFName.of.bind(PDFName);
    items.forEach(([t, n], i) => {
      const d = cx.obj({}); d.set(N('Title'), PDFHexString.fromText(t.trim())); d.set(N('Parent'), root);
      d.set(N('Dest'), cx.obj([doc.getPage(+n - 1).ref, N('Fit')]));
      if (i) d.set(N('Prev'), refs[i - 1]); if (i < items.length - 1) d.set(N('Next'), refs[i + 1]);
      cx.assign(refs[i], d);
    });
    const r = cx.obj({ Type: 'Outlines' }); r.set(N('First'), refs[0]); r.set(N('Last'), refs.at(-1)); r.set(N('Count'), PDFNumber.of(items.length));
    cx.assign(root, r); doc.catalog.set(N('Outlines'), root);
  }

  /* --- yerleşim: sayfaları yeni kağıda vektör olarak yerleştir (ölçekle/kenar boşluğu/N-up) --- */
  async function impose(list, { w, h, cols = 1, rows = 1, margin = 0, gap = 0, scale = 0, meta }) {
    const L = PDFLib, src = await L.PDFDocument.load(await build(list, { extras: false, meta: meta || Store.meta }));
    const doc = await L.PDFDocument.create(), per = cols * rows;
    const cw = (w - 2 * margin - gap * (cols - 1)) / cols, ch = (h - 2 * margin - gap * (rows - 1)) / rows;
    if (cw <= 1 || ch <= 1) throw new Error('Kenar boşluğu kağıda göre çok büyük.');
    let pg;
    for (let i = 0; i < src.getPageCount(); i++) {
      if (i % per === 0) pg = doc.addPage([w, h]);
      const sp = src.getPage(i), cb = sp.getCropBox(), R = Geo.norm(sp.getRotation().angle);
      if (!sp.node.Contents()) continue;
      const em = await doc.embedPage(sp, { left: cb.x, bottom: cb.y, right: cb.x + cb.width, top: cb.y + cb.height });
      const [vw, vh] = Geo.size([0, 0, cb.width, cb.height], R), k = scale ? scale * Math.min(cw / vw, ch / vh) : Math.min(cw / vw, ch / vh);
      const col = i % per % cols, row = Math.floor(i % per / cols);
      const x0 = margin + col * (cw + gap) + (cw - vw * k) / 2, y0 = h - margin - (row + 1) * ch - row * gap + (ch - vh * k) / 2;
      const at = R === 90 ? [x0, y0 + vh * k] : R === 180 ? [x0 + vw * k, y0 + vh * k] : R === 270 ? [x0 + vw * k, y0] : [x0, y0];
      pg.drawPage(em, { x: at[0], y: at[1], xScale: k, yScale: k, rotate: L.degrees(-R) });
    }
    return doc.save();
  }

  /* --- raster --- */
  async function renderDocPage(pdf, n, { dpi = 150, maxPx = 24e6, bg = '#ffffff' } = {}) {
    const page = await pdf.getPage(n);
    let vp = page.getViewport({ scale: dpi / 72 });
    if (vp.width * vp.height > maxPx) vp = page.getViewport({ scale: dpi / 72 * Math.sqrt(maxPx / (vp.width * vp.height)) });
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(vp.width)); c.height = Math.max(1, Math.round(vp.height));
    await page.render({ canvas: c, viewport: vp, background: bg }).promise;
    return c;
  }
  /* bytes'ın her sayfasını sırayla rasterle; canvas geri çağrıdan sonra serbest bırakılır */
  async function raster(bytes, opts, cb) {
    const pdf = await open(bytes);
    try { for (let i = 1; i <= pdf.numPages; i++) { const c = await renderDocPage(pdf, i, opts); await cb(c, i - 1, pdf.numPages); c.width = c.height = 0; } }
    finally { await pdf.loadingTask.destroy(); }
  }
  /* Tüm sayfalar görüntüye çevrilir; özgün PDF nesnelerinin hiçbiri çıktıya taşınmaz. */
  async function flattenRaster(list, { dpi = 150, quality = 0.75, gray = false, progress, redact = false } = {}) {
    const L = PDFLib, doc = await L.PDFDocument.create();
    for (let i = 0; i < list.length; i++) {
      progress?.(i, list.length);
      const p = list[i], [vw, vh] = pageSize(p);
      await raster(await build([p], { extras: false, meta: { clean: true } }), { dpi }, async c => {
        const g = c.getContext('2d');
        if (redact) for (const o of p.overlays.filter(o => o.t === 'redact')) {
          const a = (o.r) * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a);
          const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => Geo.toView([o.cx + u * o.w / 2 * cs - v * o.h / 2 * sn, o.cy + u * o.w / 2 * sn + v * o.h / 2 * cs], pageBox(p), pageRot(p)));
          const xs = pts.map(q => q[0] * c.width / vw), ys = pts.map(q => q[1] * c.height / vh);
          g.fillStyle = '#000'; g.fillRect(Math.floor(Math.min(...xs)) - 1, Math.floor(Math.min(...ys)) - 1, Math.ceil(Math.max(...xs) - Math.min(...xs)) + 3, Math.ceil(Math.max(...ys) - Math.min(...ys)) + 3);
        }
        if (gray) { const d = g.getImageData(0, 0, c.width, c.height), a = d.data; for (let j = 0; j < a.length; j += 4) a[j] = a[j + 1] = a[j + 2] = 0.3 * a[j] + 0.59 * a[j + 1] + 0.11 * a[j + 2]; g.putImageData(d, 0, 0); }
        const img = await doc.embedJpg(await canvasBytes(c, 'image/jpeg', quality));
        doc.addPage([vw, vh]).drawImage(img, { x: 0, y: 0, width: vw, height: vh });
      });
    }
    return doc.save();
  }

  /* --- şifreleme (isteğe bağlı modül: @cantoo/pdf-lib) --- */
  async function decrypt(bytes, password) {
    const d = await SecLib.PDFDocument.load(bytes, { password, updateMetadata: false });
    return d.save();
  }
  async function encrypt(bytes, userPassword, ownerPassword) {
    const d = await SecLib.PDFDocument.load(bytes, { updateMetadata: false });
    d.encrypt({ userPassword, ownerPassword: ownerPassword || uid(), permissions: { printing: 'highResolution', copying: true, modifying: false } });
    return d.save();
  }
  async function isEncrypted(bytes) {
    try { await PDFLib.PDFDocument.load(bytes, { updateMetadata: false }); return false; }
    catch (e) { return /encrypt/i.test(e.message) ? true : 'broken'; }
  }
  async function textOf(p) {
    const pg = await (await pdfOf(p.src)).getPage(p.idx + 1), tc = await pg.getTextContent();
    let items = tc.items;
    if (p.crop) items = items.filter(i => { const [x, y, w, h] = p.crop; return i.transform[4] >= x - 1 && i.transform[4] <= x + w && i.transform[5] >= y - 1 && i.transform[5] <= y + h; });
    return items.map(i => (i.str || '') + (i.hasEOL ? '\n' : '')).join('');
  }
  return { open, pdfOf, addSource, sniff, imageToPdf, blank, build, canPreserve, impose, raster, flattenRaster, renderDocPage, canvasBytes, decrypt, encrypt, isEncrypted, textOf, font, find };
})();

/* ===== OcrEngine ===== */
const OcrEngine = (() => {
  let worker = null, key = '', onProgress = null, cancelled = false, abort = null;
  /* Tesseract.js 7, dil verisi nesne olarak verilince başlatmada hata veriyor (dil adı yerine veriyi kullanıyor).
     Bu yüzden worker içinde yalnız "embedded:" adreslerini gömülü Blob'lara yönlendiren bir kaynak eşlemesi kurulur. */
  async function ensure(langs) {
    if (worker && key === langs) return worker;
    await terminate();
    /* file:// altında worker, ana sayfanın Blob URL'lerini okuyamaz; veri worker kaynağına base64 olarak eklenir. */
    const parts = ['const __m={'];
    for (const code of langs.split('+')) parts.push(`"embedded:/lang/${code}.traineddata.gz":"`, document.getElementById('res-lang-' + code).textContent.trim(), '",');
    parts.push('},__f=self.fetch.bind(self);self.fetch=(u,o)=>__m[u]?Promise.resolve(new Response(Uint8Array.from(atob(__m[u]),c=>c.charCodeAt(0)))):__f(u,o);\n');
    const url = URL.createObjectURL(new Blob([...parts, await Assets.get('tesscore'), '\n;\n', await Assets.get('tessworker')], { type: 'text/javascript' }));
    let fail; const failed = new Promise((_, no) => fail = no); failed.catch(() => {});
    const timer = setTimeout(() => fail(new Error('OCR motoru 60 sn içinde başlatılamadı.')), 60000);
    try {
      worker = await Promise.race([failed, Tesseract.createWorker(langs, 1, {
        workerPath: url, workerBlobURL: false, corePath: 'embedded.js', langPath: 'embedded:/lang', cacheMethod: 'none', gzip: true,
        logger: m => onProgress?.(m), errorHandler: e => { console.error('ocr', e); fail(new Error(String(e))); }
      })]);
    } finally { clearTimeout(timer); URL.revokeObjectURL(url); }
    key = langs; return worker;
  }
  async function terminate() { const w = worker; worker = null; key = ''; if (w) await w.terminate(); }
  function preprocess(c, { gray, contrast, threshold }) {
    if (!gray && !contrast && !threshold) return;
    const g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height), a = d.data, k = contrast ? 1.5 : 1;
    for (let i = 0; i < a.length; i += 4) { let v = 0.3 * a[i] + 0.59 * a[i + 1] + 0.11 * a[i + 2]; v = (v - 128) * k + 128; if (threshold) v = v > 140 ? 255 : 0; a[i] = a[i + 1] = a[i + 2] = v; }
    g.putImageData(d, 0, 0);
  }
  async function page(p, opts) {
    const w = await ensure(opts.langs);
    const bytes = await PdfEngine.build([{ ...p, overlays: [] }], { extras: false, meta: { clean: true } });
    let result;
    await PdfEngine.raster(bytes, { dpi: opts.dpi, maxPx: opts.maxPx }, async c => {
      preprocess(c, opts);
      await w.setParameters({ tessedit_pageseg_mode: opts.psm || '3', user_defined_dpi: String(opts.dpi) });
      const { data } = await w.recognize(c, {}, { text: true, blocks: true, tsv: true, hocr: true });
      const [vw, vh] = pageSize(p), kx = vw / c.width, ky = vh / c.height, box = pageBox(p), R = pageRot(p), words = [];
      for (const b of data.blocks || []) for (const par of b.paragraphs) for (const ln of par.lines) for (const wd of ln.words) {
        const { x0, y0, x1, y1 } = wd.bbox, bl = ln.baseline, lineH = (ln.bbox.y1 - ln.bbox.y0);
        const t = bl && bl.x1 !== bl.x0 ? (x0 - bl.x0) / (bl.x1 - bl.x0) : 0;
        let by = bl ? bl.y0 + t * (bl.y1 - bl.y0) : y1;
        if (!(by > y0 && by <= y1 + lineH * 0.3)) by = y1;
        const [x, y] = Geo.toUser([x0 * kx, by * ky], box, R);
        words.push({ text: wd.text, x, y, w: (x1 - x0) * kx, size: Math.max(2, lineH * ky * 0.85), r: R, conf: wd.confidence });
      }
      result = { words, text: data.text, conf: data.confidence, langs: opts.langs, tsv: data.tsv, hocr: data.hocr };
    });
    return result;
  }
  return {
    ensure, terminate,
    async run(list, opts, report) {
      cancelled = false;
      const cancel = new Promise((_, no) => abort = no); cancel.catch(() => {});
      const res = { done: 0, skipped: 0, failed: [] }, t0 = Date.now();
      for (let i = 0; i < list.length; i++) {
        if (cancelled) break;
        const p = list[i];
        const tell = (stage, f) => report({ i, n: list.length, stage, frac: (i + f) / list.length, sec: (Date.now() - t0) / 1000 });
        tell('metin katmanı denetleniyor', 0);
        try {
          if (!opts.force && (await PdfEngine.textOf(p)).trim().length > 10) { res.skipped++; continue; }
          onProgress = m => tell(m.status, m.status === 'recognizing text' ? m.progress : 0);
          const r = await Promise.race([page(p, opts), cancel]);
          Ocr.set(p.uid, r); res.done++; History.dirty = true;
        } catch (e) { if (cancelled) break; console.error(e); res.failed.push({ uid: p.uid, msg: String(e.message || e) }); await terminate(); }
      }
      res.cancelled = cancelled; onProgress = null; return res;
    },
    cancel() { cancelled = true; abort?.(new Error('iptal')); terminate(); }
  };
})();
