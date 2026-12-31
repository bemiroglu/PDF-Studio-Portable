import sys, io, json, subprocess, zipfile, shutil, traceback, os
from playwright.sync_api import sync_playwright
import pypdf
APP_ARG=os.path.abspath(sys.argv[1]) if len(sys.argv)>1 else None
os.chdir(os.path.dirname(os.path.abspath(__file__))); ROOT=os.path.dirname(os.getcwd())
APP=APP_ARG or ROOT+'/PDF_Studio_Portable.html'
R=[]; os.makedirs('out',exist_ok=True)
def rec(name, ok, detail=''):
    R.append((name,bool(ok),str(detail))); print('PASS' if ok else 'FAIL', name, str(detail)[:300], flush=True)
def test(name):
    def deco(fn):
        try: d=fn(); rec(name, True, d or '')
        except Exception as e: rec(name, False, ' / '.join(traceback.format_exc().splitlines()[-7:])+' | '+str([l for l in logs if 'fake' not in l][-2:])[:300])
    return deco
pw=sync_playwright().start(); b=pw.chromium.launch(); ctx=b.new_context(offline=True, viewport={'width':1400,'height':850}, accept_downloads=True); pg=ctx.new_page()
req=[]; logs=[]
ctx.on('request', lambda r: req.append(r.url[:100]))
pg.on('console', lambda m: logs.append(m.type+': '+m.text[:250]) if m.type in ('error','warning') else None); pg.on('pageerror', lambda e: logs.append('PAGEERR '+str(e)[:400]))
pg.set_default_timeout(90000)
def wait(expr, timeout=90000):
    import time; end=time.time()+timeout/1000
    while time.time()<end:
        if pg.evaluate(expr): return
        pg.wait_for_timeout(100)
    raise TimeoutError(expr)
def load():
    pg.goto('file://'+APP); pg.wait_for_selector('body[data-ready]')
load()
def reset():
    for d in pg.query_selector_all('dialog'): pg.evaluate('d=>{d.close();d.remove()}', d)
    pg.evaluate("()=>{Store.pages=[];Store.attach=[];Store.outline='';Store.meta={title:'',author:'',subject:'',keywords:'',clean:false};Ocr.clear();History.reset();ui.cur=0;ui.obj=null;ui.tool='select';refresh()}")
def add(*f):
    n=pg.evaluate('Store.pages.length')
    with pg.expect_file_chooser() as fc: pg.click('#bar button[aria-label="Aç / ekle…"]')
    fc.value.set_files(['fx/'+x for x in f])
    wait(f'Store.pages.length>{n} && !ui.status', timeout=90000)
def menu(top,item):
    pg.click(f'#menu .menu>button:text-is("{top}")'); pg.click(f'.menu.open .drop button:text-is("{item}")')
def dlg(values=None, ok=None):
    d=pg.locator('dialog[open]').last; d.wait_for()
    for k,v in (values or {}).items():
        el=d.locator(f'[name="{k}"]'); tag=el.evaluate('e=>e.tagName+":"+e.type')
        if tag.startswith('SELECT'): el.select_option(v)
        elif 'checkbox' in tag: el.set_checked(v)
        else: el.fill(str(v))
    (d.locator(f'.btns button:text-is("{ok}")') if ok else d.locator('.btns button.primary')).click()
def dl(fn, name):
    with pg.expect_download(timeout=120000) as i: fn()
    p='out/'+name; i.value.save_as(p); return p
def export(name, extra=None):
    menu('Dosya','PDF dışa aktar…'); return dl(lambda: dlg(extra or {}), name)
def texts(p, pw_=None):
    r=pypdf.PdfReader(p)
    if pw_: r.decrypt(pw_)
    return [x.extract_text() for x in r.pages]
def ptxt(p): return subprocess.run(['pdftotext',p,'-'],capture_output=True,text=True).stdout
def check(p): 
    r=subprocess.run(['qpdf','--check',p],capture_output=True,text=True); assert r.returncode in (0,3), r.stdout+r.stderr

@test('Açılış: çevrimdışı hazır ve modül SHA-256 doğrulaması')
def _():
    assert 'Çevrimdışı hazır' in pg.inner_text('#status'); v=pg.evaluate('Assets.verify().then(a=>a.filter(x=>!x.ok).map(x=>x.id))'); assert v==[], v; return '13 kaynak doğrulandı'
@test('3 PDF birleştirme + sıralama + export yeniden açma')
def _():
    reset(); add('A.pdf','B.pdf','C.pdf'); assert pg.evaluate('Store.pages.length')==7
    pg.locator('.thumb').nth(6).click(); menu('Sayfalar','Başa taşı'); pg.wait_for_timeout(300)
    p=export('merge.pdf'); check(p); t=texts(p); assert len(t)==7 and 'GAMMA sayfa 2' in t[0] and 'ALFA sayfa 1' in t[1] and 'BETA sayfa 2' in t[5], t
    assert 'çğıİöşü' in t[1]; return '7 sayfa, sıra doğru, metin korunmuş'
@test('Sürükle-bırak ile sayfa sıralama')
def _():
    reset(); add('A.pdf'); pg.wait_for_timeout(400)
    pg.locator('.thumb').nth(2).drag_to(pg.locator('.thumb').nth(0), target_position={'x':3,'y':30}); pg.wait_for_timeout(300)
    o=pg.evaluate('Store.pages.map(p=>p.idx)'); assert o==[2,0,1], o
@test('Araya ekleme, ayıklama, son sayfa silme, undo/redo')
def _():
    reset(); add('A.pdf'); pg.locator('.thumb').nth(0).click()
    menu('Sayfalar','PDF/görsel araya ekle…')
    with pg.expect_file_chooser() as fc: dlg({'where':'after'})
    fc.value.set_files('fx/C.pdf'); wait('Store.pages.length==5')
    t=texts(export('ins.pdf')); assert ['ALFA' in t[0],'GAMMA' in t[1],'GAMMA' in t[2],'ALFA sayfa 2' in t[3]]==[True]*4, t
    pg.locator('.thumb').nth(4).click(); pg.keyboard.press('Delete'); wait('Store.pages.length==4')
    pg.keyboard.press('Control+z'); wait('Store.pages.length==5'); pg.keyboard.press('Control+Shift+z'); wait('Store.pages.length==4')
    pg.locator('.thumb').nth(1).click(); pg.locator('.thumb').nth(2).click(modifiers=['Shift'])
    menu('Dosya','Seçili sayfaları PDF aktar…'); t=texts(dl(lambda: dlg(),'extract.pdf')); assert len(t)==2 and all('GAMMA' in x for x in t), t
@test('Önceden döndürülmüş sayfa + kullanıcı dönüşü')
def _():
    reset(); add('Brot.pdf'); pg.evaluate('Store.pages.forEach(p=>p.selected=true)'); menu('Sayfalar','Sağa döndür'); pg.wait_for_timeout(300)
    r=pypdf.PdfReader(export('rot.pdf')); a=[x.rotation for x in r.pages]; assert a==[90,180], a; return str(a)
@test('CropBox korunması ve ek kırpma')
def _():
    reset(); add('crop.pdf'); s=pg.evaluate('pageSize(Store.pages[0])'); assert [round(x) for x in s]==[420,300], s
    menu('Sayfalar','Kenarlardan kırp…'); dlg({'l':10,'t':10,'r':10,'b':10}); pg.wait_for_timeout(300)
    r=pypdf.PdfReader(export('crop.pdf')); c=[round(float(x),1) for x in r.pages[0].cropbox]; assert c==[58.3,528.3,421.7,771.7], c; return str(c)
@test('A4 + yatay + boş özel boyut karışık boyut korunur; blank ekleme')
def _():
    reset(); add('A.pdf','B.pdf'); menu('Sayfalar','Boş sayfa ekle…'); dlg({'paper':'A3','where':'end'}); wait('Store.pages.length==6')
    r=pypdf.PdfReader(export('mixed.pdf')); s=[(round(float(x.mediabox.width)),round(float(x.mediabox.height))) for x in r.pages]; assert s[0]==(595,842) and s[3]==(842,595) and s[5]==(842,1191), s
@test('Metin/şekil ekleme: Türkçe Unicode ve döndürülmüş sayfada konum')
def _():
    reset(); add('Brot.pdf'); pg.locator('.thumb').nth(1).click(); pg.wait_for_selector('#holder'); pg.wait_for_timeout(800)
    pg.click('#bar button[aria-label="Metin"]'); bb=pg.locator('#holder').bounding_box()
    pg.mouse.click(bb['x']+bb['width']*0.2, bb['y']+bb['height']*0.5); dlg({'text':'Çığ öğüt İIışŞ','size':24}); pg.wait_for_timeout(500)
    pg.click('#bar button[aria-label="Dikdörtgen"]'); pg.mouse.move(bb['x']+bb['width']*0.6,bb['y']+bb['height']*0.6); pg.mouse.down(); pg.mouse.move(bb['x']+bb['width']*0.8,bb['y']+bb['height']*0.75,steps=5); pg.mouse.up(); pg.wait_for_timeout(500)
    assert pg.evaluate('Store.pages[1].overlays.length')==2
    pg.screenshot(path='s_edit.png'); p=export('text.pdf'); assert 'Çığ öğüt İIışŞ' in ptxt(p), ptxt(p)[-200:]
    subprocess.run(['pdftoppm','-r','60','-f','2','-l','2','-png',p,'out/textpg'],check=True)
    j=subprocess.run(['pdftotext','-f','2','-l','2','-bbox',p,'-'],capture_output=True,text=True).stdout
    import re; m=re.search(r'xMin="([\d.]+)" yMin="([\d.]+)"[^>]*>Çığ',j); W,H=map(float,re.search(r'page width="([\d.]+)" height="([\d.]+)"',j).groups())
    x,y=float(m.group(1))/min(W,H), float(m.group(2))/max(W,H); assert abs(x-0.2)<0.03 and abs(y-0.5)<0.04, (x,y); return f'metin konumu önizlemeyle uyumlu ({x:.2f},{y:.2f})'
@test('Seç aracı: öğe taşıma, boyutlandırma, silme')
def _():
    pg.click('#bar button[aria-label="Seç"]'); pg.wait_for_timeout(500); el=pg.locator('#ovl .ov').nth(1); bb=el.bounding_box(); a=pg.evaluate('({...Store.pages[1].overlays[1]})')
    pg.mouse.move(bb['x']+bb['width']/2,bb['y']+bb['height']/2); pg.mouse.down(); pg.mouse.move(bb['x']+bb['width']/2+40,bb['y']+bb['height']/2+20,steps=4); pg.mouse.up(); pg.wait_for_timeout(500)
    c=pg.evaluate('({...Store.pages[1].overlays[1]})'); assert (a['cx'],a['cy'])!=(c['cx'],c['cy'])
    bb=pg.locator('#ovl .handle').bounding_box(); pg.mouse.move(bb['x']+7,bb['y']+7); pg.mouse.down(); pg.mouse.move(bb['x']+47,bb['y']+37,steps=4); pg.mouse.up(); pg.wait_for_timeout(500)
    d=pg.evaluate('({...Store.pages[1].overlays[1]})'); assert d['w']>c['w'] and d['h']>c['h']
    pg.keyboard.press('Delete'); wait('Store.pages[1].overlays.length==1')
@test('Filigran, sayfa numarası, Bates, metadata')
def _():
    reset(); add('A.pdf'); menu('Belge','Filigran / damga…'); dlg({'text':'GİZLİ ÖRNEK','scope':'all'}); pg.wait_for_timeout(300)
    menu('Belge','Numara / Bates / üst-alt bilgi…'); dlg({'scope':'all'}); pg.wait_for_timeout(300)
    menu('Belge','Numara / Bates / üst-alt bilgi…'); dlg({'kind':'bates','pos':'tr','scope':'all'}); pg.wait_for_timeout(300)
    menu('Belge','Metadata…'); dlg({'title':'Başlık Ğ','author':'Ayşe'}); pg.wait_for_timeout(300)
    p=export('wm.pdf'); t=' '.join(texts(p)); assert '2 / 3' in t and 'BLG-000003' in t, t; r=pypdf.PdfReader(p); assert r.metadata.title=='Başlık Ğ' and 'GİZLİ' in r.pages[0].extract_text()
    pg.wait_for_timeout(500); pg.screenshot(path='s_wm.png')
    menu('Belge','Metadata…'); dlg({'clean':True}); pg.wait_for_timeout(200); r=pypdf.PdfReader(export('clean.pdf')); assert not r.metadata, r.metadata
@test('Görsel açma (JPEG/PNG), görsel ekleme')
def _():
    reset(); add('photo.jpg','scan.png'); assert pg.evaluate('Store.pages.length')==2
    pg.locator('.thumb').nth(0).click(); pg.wait_for_timeout(300)
    with pg.expect_file_chooser() as fc: pg.click('#bar button[aria-label="Görsel"]')
    fc.value.set_files('fx/photo.jpg'); wait('Store.pages[0].overlays.length==1'); p=export('img.pdf'); check(p); assert len(pypdf.PdfReader(p).pages)==2
@test('Bölme (tek tek / her N) ZIP')
def _():
    reset(); add('A.pdf','B.pdf'); menu('Dönüştür','Böl / ayıkla…'); p=dl(lambda: dlg({'mode':'n','n':2}),'split.zip'); z=zipfile.ZipFile(p); n=[len(pypdf.PdfReader(io.BytesIO(z.read(x))).pages) for x in z.namelist()]; assert n==[2,2,1], n; return str(n)
@test('PDF→PNG/JPEG ve TXT')
def _():
    reset(); add('A.pdf'); menu('Dönüştür','PDF → PNG/JPEG…'); p=dl(lambda: dlg({'fmt':'png','dpi':'150','preview':False,'scope':'all'}),'img.zip'); z=zipfile.ZipFile(p)
    from PIL import Image
    s=Image.open(io.BytesIO(z.read(z.namelist()[0]))).size; assert len(z.namelist())==3 and abs(s[0]-1240)<3, s
    menu('Dönüştür','PDF → TXT…'); dlg({'scope':'all'}); p=dl(lambda: dlg(),'a.txt'); assert 'ALFA sayfa 3' in open(p,encoding='utf8').read()
@test('Sıkıştırma: kayıpsız ve raster, boyut ölçümü')
def _():
    reset(); add('scan.pdf'); out=[]
    for m in ['lossless','low']:
        menu('Dönüştür','Optimizasyon / sıkıştırma…'); dlg({'mode':m,'scope':'all'}); pg.locator('dialog[open] h2:text-is("Sonuç")').wait_for(); p=dl(lambda: dlg(),f'c_{m}.pdf'); check(p); out.append(os.path.getsize(p))
    return f'kaynak {os.path.getsize("fx/scan.pdf")} B, kayıpsız {out[0]} B, düşük {out[1]} B'
@test('Ölçü değiştirme ve N-up (vektör korunur)')
def _():
    reset(); add('A.pdf','Brot.pdf'); pg.evaluate('Store.pages.forEach(p=>p.selected=true)'); menu('Sayfalar','Ölçü değiştir / kenar boşluğu / ölçekle…'); dlg({'paper':'A5','margin':5}); wait('!ui.status && Store.pages.every(p=>Sources.get(p.src).name.startsWith("Yeniden"))')
    r=pypdf.PdfReader(export('a5.pdf')); s=sorted(set((round(float(x.mediabox.width)),round(float(x.mediabox.height))) for x in r.pages)); assert s==[(420,595),(595,420)], s
    assert 'ALFA sayfa 1' in ptxt('out/a5.pdf')
    pg.keyboard.press('Control+z'); pg.wait_for_timeout(300); menu('Sayfalar','N-up…'); dlg({'n':'4'}); wait('Store.pages.length==2'); p=export('nup.pdf'); t=ptxt(p); assert 'ALFA sayfa 3' in t and 'BETA sayfa 2' in t; subprocess.run(['pdftoppm','-r','50','-png',p,'out/nup'],check=True)
@test('Harmanlama ve ters sıra')
def _():
    reset(); add('A.pdf','C.pdf'); menu('Sayfalar','Tek/çift desteleri harmanla…'); dlg(); pg.wait_for_timeout(300)
    o=[x.split('\n')[0] for x in texts(export('mix.pdf'))]; assert o==['ALFA sayfa 1','GAMMA sayfa 2','ALFA sayfa 2','GAMMA sayfa 1','ALFA sayfa 3'], o
@test('Arama ve metin katmanı')
def _():
    reset(); add('A.pdf','B.pdf'); pg.fill('#search','beta sayfa 2'); pg.press('#search','Enter'); wait('ui.cur==4'); pg.wait_for_selector('.textLayer .match'); pg.fill('#search','')
    pg.evaluate("ui.query=''")
@test('Form doldurma + form/yer imi kaybı uyarısı + özgün koruma')
def _():
    reset(); add('form.pdf'); menu('Belge','Form doldur / düzleştir…'); dlg({'f0':'Şule Ğ','f1':True}); pg.wait_for_timeout(1500)
    p=export('form.pdf'); r=pypdf.PdfReader(p); f=r.get_fields(); assert f['ad']['/V']=='Şule Ğ' and r.outline, (f, r.outline)
    add('A.pdf'); menu('Dosya','PDF dışa aktar…'); note=pg.inner_text('dialog[open] .note'); dlg(ok='İptal'); assert 'Form alanları' in note and 'Yer imleri' in note, note
    reset(); add('form.pdf'); menu('Belge','Form doldur / düzleştir…'); dlg({'f0':'Düz','flatten':True}); pg.wait_for_timeout(1500); p=export('flat.pdf'); assert 'Düz' in ptxt(p) and not pypdf.PdfReader(p).get_fields()
@test('Ek dosya ekleme/çıkarma ve yer imi yazma')
def _():
    reset(); add('A.pdf'); menu('Belge','Ek dosyalar…')
    with pg.expect_file_chooser() as fc: dlg()
    fc.value.set_files({'name':'not.txt','mimeType':'text/plain','buffer':b'merhaba ek'}); wait('Store.attach.length==1')
    menu('Belge','Yer imleri…'); dlg({'o':'Giriş | 1\nSon | 3'}); pg.wait_for_timeout(200); p=export('att.pdf'); r=pypdf.PdfReader(p); assert [x.title for x in r.outline]==['Giriş','Son'] and r.attachments['not.txt'][0]==b'merhaba ek'
    reset(); add('../out/att.pdf'); menu('Belge','Ek dosyalar…'); d=pg.locator('dialog[open]'); q=dl(lambda: d.locator('li button').first.click(),'ek.txt'); dlg(ok='Kapat'); assert open(q,'rb').read()==b'merhaba ek'
@test('Şifreli PDF: yanlış/doğru parola; AES-256 çıktı')
def _():
    reset()
    with pg.expect_file_chooser() as fc: pg.click('#bar button[aria-label="Aç / ekle…"]')
    fc.value.set_files('fx/enc.pdf'); dlg({'pw':'yanlis'}); pg.locator('dialog[open] .note:has-text("kabul edilmedi")').wait_for(); dlg({'pw':'sifre123'}); wait('Store.pages.length==3')
    p=export('dec.pdf'); assert not pypdf.PdfReader(p).is_encrypted and 'ALFA' in texts(p)[0]
    p=export('newenc.pdf',{'pw':'Gizli-42','pw2':'Gizli-42'}); s=subprocess.run(['qpdf','--password=Gizli-42','--show-encryption',p],capture_output=True,text=True).stdout
    assert 'R = 6' in s and 'AESv3' in s, s; assert 'ALFA sayfa 2' in texts(p,'Gizli-42')[1]; assert subprocess.run(['qpdf','--password=x','--check',p],capture_output=True).returncode==2
@test('Hatalı PDF ve sahte dosya güvenli hata verir')
def _():
    reset()
    for f in ['fake.pdf','bad.pdf']:
        with pg.expect_file_chooser() as fc: pg.click('#bar button[aria-label="Aç / ekle…"]')
        fc.value.set_files('fx/'+f); pg.wait_for_timeout(2500)
        for d in pg.query_selector_all('dialog[open]'): pg.locator('dialog[open] .btns button:text-is("İptal")').click()
        pg.wait_for_timeout(500)
    assert pg.evaluate('Store.pages.length')==0; add('A.pdf'); return 'uygulama çalışmaya devam ediyor'
@test('Güvenli redaksiyon: metin/bayt/nesne geri alınamıyor')
def _():
    reset(); add('A.pdf'); pg.wait_for_selector('#holder'); pg.wait_for_timeout(800); pg.click('#bar button[aria-label="Redaksiyon"]'); bb=pg.locator('#holder').bounding_box()
    pg.mouse.move(bb['x']+5,bb['y']+bb['height']*0.04); pg.mouse.down(); pg.mouse.move(bb['x']+bb['width']-5,bb['y']+bb['height']*0.17,steps=5); pg.mouse.up(); pg.wait_for_timeout(500)
    menu('Dosya','PDF dışa aktar…'); dlg(); pg.locator('.toast.err:has-text("Redaksiyon")').wait_for()
    menu('Dönüştür','Güvenli redaksiyonlu PDF…'); p=dl(lambda: dlg(),'redact.pdf'); check(p)
    raw=subprocess.run(['qpdf','--qdf','--object-streams=disable',p,'-'],capture_output=True).stdout
    assert ptxt(p).strip()=='' and b'ALFA' not in raw and b'/BaseFont' not in raw
    subprocess.run(['pdftoppm','-r','50','-f','1','-l','1','-png',p,'out/red'],check=True)
    from PIL import Image
    im=Image.open('out/red-1.png').convert('L'); assert im.getpixel((im.width//2,int(im.height*0.1)))<20
    subprocess.run(['tesseract','out/red-1.png','out/redocr'],capture_output=True); assert 'ALFA sayfa 1' not in open('out/redocr.txt').read()
@test('Proje dışa/içe aktarma')
def _():
    reset(); add('A.pdf'); menu('Sayfalar','Sağa döndür'); pg.wait_for_timeout(200)
    menu('Dosya','Projeyi dışa aktar (.psproj)'); p=dl(lambda: dlg(),'w.psproj'); reset(); add('../out/w.psproj') if False else None
    with pg.expect_file_chooser() as fc: menu('Dosya','Proje içe aktar…')
    fc.value.set_files(p); wait('Store.pages.length==3'); assert pg.evaluate('Store.pages[0].rot')==90
@test('150 sayfalık belge: açma, küçük resim tembel yükleme, export')
def _():
    reset(); import time; t=time.time(); add('big.pdf'); a=time.time()-t; pg.wait_for_timeout(1500); drawn=pg.locator('.thumb canvas').count(); t=time.time(); p=export('big.pdf'); e=time.time()-t
    assert len(pypdf.PdfReader(p).pages)==150 and drawn<80, drawn; return f'açma {a:.1f}s, export {e:.1f}s, çizilen küçük resim {drawn}'
def ocr(files, langs='tur+eng', **kw):
    reset(); add(*files); menu('OCR','OCR çalıştır…'); dlg({'langs':langs,'scope':'all',**kw}); wait('!ui.status && !document.querySelector("dialog[open] progress")', timeout=180000)
    for d in pg.query_selector_all('dialog[open]'): raise AssertionError(d.inner_text())
@test('OCR Türkçe+İngilizce, aranabilir PDF, TXT/TSV/hOCR')
def _():
    ocr(['scan.pdf']); t=pg.evaluate('[...Ocr.values()][0].text'); 
    for w in ['Taranmış','Öğrenciler','ağaçların','İzmir','şehirlerdir','quick brown']: assert w in t, t
    pg.wait_for_timeout(800); pg.screenshot(path='s_ocr.png')
    menu('OCR','Aranabilir PDF dışa aktar…'); p=dl(lambda: dlg(),'searchable.pdf'); check(p); x=ptxt(p)
    for w in ['Öğrenciler','ağaçların','İzmir','quick']: assert w in x, x
    j=subprocess.run(['pdftotext','-bbox',p,'-'],capture_output=True,text=True).stdout
    import re; m=re.search(r'xMin="([\d.]+)" yMin="([\d.]+)"[^>]*>Öğrenciler',j); W=float(re.search(r'page width="([\d.]+)"',j).group(1)); fx=float(m.group(1))/W; assert abs(fx-150/1654)<0.01, fx
    subprocess.run(['pdftoppm','-r','50','-png',p,'out/s1'],check=True); subprocess.run(['pdftoppm','-r','50','-png','fx/scan.pdf','out/s0'],check=True)
    from PIL import Image, ImageChops
    d=ImageChops.difference(Image.open('out/s0-1.png').convert('L'),Image.open('out/s1-1.png').convert('L')).getextrema(); assert d[1]<8, d
    for k,mk in [('TSV dışa aktar','text'),('hOCR dışa aktar','ocr_page'),('OCR metni (TXT)','Öğrenciler')]:
        q=dl(lambda: menu('OCR',k),'o_'+k[:3]); assert mk in open(q,encoding='utf8').read()
    return 'görünüm değişmedi, sözcük konumu uyumlu'
@test('OCR: döndürülmüş tarama ve aranabilir katman')
def _():
    reset(); add('side.png'); menu('Sayfalar','Sağa döndür'); pg.wait_for_timeout(300); menu('OCR','OCR çalıştır…'); dlg({'langs':'tur','scope':'all'}); wait('Ocr.size==1 && !ui.status', timeout=180000)
    menu('OCR','Aranabilir PDF dışa aktar…'); p=dl(lambda: dlg(),'side.pdf'); assert 'Öğrenciler' in ptxt(p), ptxt(p)
@test('OCR: metin katmanlı sayfa atlanır')
def _():
    ocr(['A.pdf']); assert pg.evaluate('Ocr.size')==0
@test('OCR iptali ve ardından yeniden çalıştırma')
def _():
    reset(); add('scan.pdf'); menu('OCR','OCR çalıştır…'); dlg({'scope':'all','dpi':'300'}); pg.wait_for_timeout(700); pg.locator('dialog[open] button:text-is("İptal")').click(); wait('!document.querySelector("dialog[open] progress")'); pg.wait_for_timeout(500); assert pg.evaluate('Ocr.size')==0
    menu('OCR','OCR çalıştır…'); dlg({'scope':'all','dpi':'200'}); wait('Ocr.size==1', timeout=180000)
@test('Yazdırma önizlemesi')
def _():
    reset(); add('A.pdf'); menu('Dosya','Yazdırma önizlemesi…'); pg.locator('dialog[open] .pgrid img').nth(2).wait_for(); dlg(ok='Kapat')
@test('İmza çizimi')
def _():
    reset(); add('A.pdf'); pg.click('#bar button[aria-label="İmza"]'); bb=pg.locator('.sigpad').bounding_box(); pg.mouse.move(bb['x']+20,bb['y']+40); pg.mouse.down(); pg.mouse.move(bb['x']+200,bb['y']+90,steps=5); pg.mouse.up(); dlg(); wait('Store.pages[0].overlays.length==1'); check(export('sig.pdf'))
copy='out/kopya klasörü/uygulama.html'
@test('Tam çevrimdışı HTML oluştur: kullanıcı verisi yok, temiz profilde çalışır')
def _():
    os.makedirs('out/kopya klasörü',exist_ok=True); 
    with pg.expect_download() as i: menu('Modüller','Tam çevrimdışı HTML oluştur')
    i.value.save_as(copy); s=open(copy,encoding='utf8').read(); assert 'A.pdf' not in s and s.count('<div id="app"></div>')==1 and 'class="thumb' not in s.split('<script')[0]
    c2=b.new_context(offline=True); q=c2.new_page(); errs=[]; q.on('pageerror',lambda e:errs.append(str(e))); q.goto('file://'+os.path.abspath(copy).replace(' ','%20')); q.wait_for_selector('body[data-ready]'); st=q.inner_text('#status'); v=q.evaluate('Assets.verify().then(a=>a.every(x=>x.ok))'); c2.close(); assert 'Çevrimdışı hazır' in st and v and not errs, (st,v,errs); return f'{len(s.encode())} B'
@test('Yardım, modül yöneticisi, tema, dil, dar ekran')
def _():
    reset(); menu('Yardım','Yardım, sürüm, lisanslar…'); assert 'Lisans' in pg.inner_text('dialog[open]'); dlg(ok='Kapat'); menu('Modüller','Modül yöneticisi…'); dlg(ok='Bütünlüğü doğrula'); pg.locator('dialog[open] td:has-text("✓")').first.wait_for(); dlg(ok='Kapat')
    menu('Görünüm','Tema: koyu'); add('A.pdf'); pg.wait_for_timeout(800); pg.screenshot(path='s_dark.png'); menu('Görünüm','English'); assert pg.locator('#menu button:text-is("File")').count()==1; menu('View','Türkçe'); menu('Görünüm','Tema: sistem')
    pg.set_viewport_size({'width':800,'height':700}); pg.wait_for_timeout(600); pg.screenshot(path='s_narrow.png'); pg.set_viewport_size({'width':1400,'height':850})
rec('Ağ: dış istek sayısı 0', not [r for r in req if not r.startswith(('blob:','data:','file:'))], [r for r in req if not r.startswith(('blob:','data:','file:'))][:3])
bad=[l for l in logs if 'PAGEERR' in l or 'Content Security' in l]; rec('Yakalanmamış hata / CSP ihlali yok', not bad, bad[:5])
json.dump({'ver':b.version,'r':R},open('results.json','w'),ensure_ascii=False,indent=1)
print(sum(x[1] for x in R),'/',len(R)); b.close(); pw.stop()
