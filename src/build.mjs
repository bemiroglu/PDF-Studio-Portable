import fs from 'fs'; import path from 'path'; import zlib from 'zlib'; import crypto from 'crypto';
import * as esbuild from '../node_modules/esbuild/lib/main.js';
import * as fflate from '../node_modules/fflate/esm/index.mjs';
const NM = path.resolve('../node_modules'), rd = p => fs.readFileSync(path.join(NM, p));
const lock = JSON.parse(fs.readFileSync('../package-lock.json')).packages;
const VERSION = '1.0.0';
const bundle = async (code, extra = {}) => (await esbuild.build({ stdin: { contents: code, resolveDir: path.resolve('..') }, bundle: true, minify: true, format: 'iife', target: 'es2022', write: false, platform: 'browser', legalComments: 'inline', logLevel: 'error', ...extra })).outputFiles[0].text;
const inline = s => s.replace(/\r\n?/g, '\n').replace(/\0/g, '\\0').replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const info = pkg => ({ pkg, version: lock['node_modules/' + pkg].version, license: JSON.parse(rd(pkg + '/package.json')).license, integrity: lock['node_modules/' + pkg].integrity });
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const resources = [], blocks = [], scripts = [];
function lib(id, name, pkg, code) { const text = '\n' + inline(code) + '\n'; resources.push({ id, name, ...info(pkg), bytes: Buffer.byteLength(text), sha256: sha(text) }); scripts.push({ id: 'res-' + id, text }); }
function res(id, name, pkg, buf, gz = true) {
  const stored = gz ? zlib.gzipSync(buf, { level: 9 }) : buf;
  resources.push({ id, name, ...info(pkg), bytes: buf.length, sha256: sha(buf) });
  blocks.push(`<script type="application/octet-stream" id="res-${id}" data-enc="${gz ? 'gzip' : 'raw'}">${Buffer.from(stored).toString('base64')}</script>`);
}
lib('js-pdfjs', 'PDF.js (okuma/çizim)', 'pdfjs-dist', await bundle("import * as p from 'pdfjs-dist/legacy/build/pdf.mjs'; window.pdfjsLib = p;"));
lib('js-pdflib', 'pdf-lib', 'pdf-lib', rd('pdf-lib/dist/pdf-lib.min.js').toString());
lib('js-fontkit', 'fontkit', '@pdf-lib/fontkit', rd('@pdf-lib/fontkit/dist/fontkit.umd.min.js').toString());
lib('js-fflate', 'fflate (ZIP)', 'fflate', rd('fflate/umd/index.js').toString());
lib('js-tess', 'Tesseract.js', 'tesseract.js', rd('tesseract.js/dist/tesseract.min.js').toString());
lib('js-sec', '@cantoo/pdf-lib (şifreleme)', '@cantoo/pdf-lib', await bundle("import * as s from '@cantoo/pdf-lib'; window.SecLib = s;"));
res('pdfworker', 'PDF.js worker', 'pdfjs-dist', Buffer.from(await bundle("import 'pdfjs-dist/legacy/build/pdf.worker.mjs';")));
const zip = {};
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) for (const f of fs.readdirSync(path.join(NM, 'pdfjs-dist', dir))) if (!/quickjs|nowasm/.test(f)) zip[dir + '/' + f] = new Uint8Array(rd(`pdfjs-dist/${dir}/${f}`));
res('pdfres', 'PDF.js CMap/font/WASM/ICC', 'pdfjs-dist', Buffer.from(fflate.zipSync(zip, { level: 9, mtime: new Date('2000-01-01') })), false);
res('font', 'DejaVu Sans', 'dejavu-fonts-ttf', rd('dejavu-fonts-ttf/ttf/DejaVuSans.ttf'));
res('tessworker', 'Tesseract worker', 'tesseract.js', rd('tesseract.js/dist/worker.min.js'));
res('tesscore', 'Tesseract core (SIMD LSTM, WASM)', 'tesseract.js-core', rd('tesseract.js-core/tesseract-core-simd-lstm.wasm.js'));
for (const [c, n] of [['tur', 'Türkçe'], ['eng', 'İngilizce']]) res('lang-' + c, `OCR dil verisi: ${n}`, `@tesseract.js-data/${c}`, rd(`@tesseract.js-data/${c}/4.0.0_best_int/${c}.traineddata.gz`), false);

const app = '\n' + inline(['engine.js', 'ui.js', 'ui2.js'].map(f => fs.readFileSync(f, 'utf8').replace(/^'use strict';\n/, '')).join('\n').replace(/^/, "'use strict';\n")) + '\n';
scripts.push({ id: 'app-code', text: app });
const licenses = [];
const pkgs = [...new Set([...resources.map(r => r.pkg), 'culori', 'html-entities', 'node-html-better-parser', 'tslib', 'pako'])];
for (const p of pkgs) {
  if (!fs.existsSync(path.join(NM, p))) continue;
  const files = fs.readdirSync(path.join(NM, p)).filter(f => /^(licen[sc]e|copying)/i.test(f) && fs.statSync(path.join(NM, p, f)).isFile());
  let text = files.map(f => rd(p + '/' + f).toString()).join('\n\n');
  if (!text) text = `Paket ayrı bir lisans dosyası içermiyor. package.json lisans alanı: ${JSON.parse(rd(p + '/package.json')).license}`;
  licenses.push({ name: `${p} ${lock['node_modules/' + p]?.version}`, text });
}
for (const f of fs.readdirSync(path.join(NM, 'pdfjs-dist/wasm')).filter(f => /^LICENSE/.test(f) && !/QUICKJS/.test(f))) licenses.push({ name: 'PDF.js wasm: ' + f, text: rd('pdfjs-dist/wasm/' + f).toString() });
for (const d of ['standard_fonts', 'cmaps', 'iccs']) for (const f of fs.readdirSync(path.join(NM, 'pdfjs-dist', d)).filter(f => /^LICENSE/.test(f))) licenses.push({ name: `PDF.js ${d}: ${f}`, text: rd(`pdfjs-dist/${d}/${f}`).toString() });
licenses.unshift({ name: 'PDF Studio Portable (bu uygulama) — MIT', text: fs.readFileSync('../LICENSE', 'utf8') });
const doc = f => fs.readFileSync('docs-' + f + '.txt', 'utf8');
const json = o => JSON.stringify(o).replace(/</g, '\\u003c');
const csp = `default-src 'none'; script-src ${scripts.map(s => `'sha256-${crypto.createHash('sha256').update(s.text).digest('base64')}'`).join(' ')} 'wasm-unsafe-eval' blob:; worker-src blob:; child-src blob:; style-src 'unsafe-inline'; img-src blob: data:; font-src blob: data:; connect-src blob: data:; base-uri 'none'; form-action 'none'`;
const manifest = { version: VERSION, built: new Date().toISOString().slice(0, 10), htmlBytes: 0, resources };
const make = () => `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="author" content="bemiroglu">
<meta name="copyright" content="(c) 2026-2027 bemiroglu, MIT License, https://github.com/bemiroglu/PDF-Studio-Portable">
<title>PDF Studio Portable</title>
<style>${fs.readFileSync('style.css', 'utf8')}</style>
</head>
<body>
<noscript>Bu uygulama JavaScript gerektirir.</noscript>
<div id="app"></div>
<script type="application/json" id="manifest">${json(manifest)}</script>
<script type="application/json" id="helpdata">${json({ usage: doc('usage'), matrix: doc('matrix'), tests: doc('tests'), licenses })}</script>
${blocks.join('\n')}
${scripts.map(s => `<script id="${s.id}"${s.id === 'app-code' ? '' : ' data-enc="text"'}>${s.text}</script>`).join('\n')}
</body>
</html>
`;
manifest.htmlBytes = Buffer.byteLength(make());
fs.writeFileSync('../PDF_Studio_Portable.html', make());
console.log('bytes', manifest.htmlBytes); for (const r of resources) console.log(r.id, r.version, r.license, r.bytes);
