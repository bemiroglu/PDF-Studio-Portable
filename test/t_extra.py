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


def openpw(f,pwv):
    reset()
    with pg.expect_file_chooser() as fc: pg.click('#bar button[aria-label="Aç / ekle…"]')
    fc.value.set_files('fx/'+f); dlg({'pw':pwv}); pg.wait_for_timeout(2000)
    return pg.evaluate('Store.pages.length')
@test('Kısıtlı PDF: yanlış sahip parolası reddedilir, doğrusu açar')
def _():
    n=openpw('owner.pdf','yanlis'); assert n==0, 'yanlış parola kabul edildi'; dlg({'pw':'patron'}); wait('Store.pages.length==3'); assert 'ALFA' in texts(export('own.pdf'))[0]
@test('AES-128 ve RC4-128 şifreli PDF açma')
def _():
    for f,p in [('aes128.pdf','u128'),('rc4.pdf','urc4')]:
        assert openpw(f,p)==3, f; assert 'ALFA sayfa 1' in texts(export('d_'+f))[0], f
@test('Dijital imza izi: dışa aktarım öncesi uyarı')
def _():
    reset(); add('signed.pdf'); menu('Dosya','PDF dışa aktar…'); n=pg.inner_text('dialog[open] .note'); dlg(ok='İptal'); assert 'imza' in n, n
@test('Dönüşüm matrisi bırakan içerikte öğe konumu')
def _():
    reset(); add('ctm.pdf'); pg.evaluate("mutate(()=>{const p=Store.pages[0];p.overlays.push({id:'z',t:'rect',cx:500,cy:700,w:60,h:60,r:0,a:0,color:'#000000',fill:true,lw:1,op:1})})"); p=export('ctm.pdf')
    subprocess.run(['pdftoppm','-r','72','-png',p,'out/ctm'],check=True)
    from PIL import Image
    im=Image.open('out/ctm-1.png').convert('L'); assert im.getpixel((500,100))<20, 'öğe yanlış yerde'
@test('Döndürülmüş sayfada metin katmanı hizası')
def _():
    reset(); add('Brot.pdf'); pg.locator('.thumb').nth(1).click(); pg.fill('#search','BETA sayfa 2'); pg.press('#search','Enter'); pg.wait_for_selector('.textLayer .match'); pg.wait_for_timeout(500)
    a=pg.locator('.textLayer .match').bounding_box(); h_=pg.locator('#holder').bounding_box(); pg.screenshot(path='s_rot.png'); pg.fill('#search',''); pg.evaluate("ui.query=''")
    fx=(a['x']+a['width']/2-h_['x'])/h_['width']; fy=(a['y']+a['height']/2-h_['y'])/h_['height']
    assert abs(fx-(595-72)/595)<0.05 and 0.05<fy<0.3 and a['height']>a['width'], (fx,fy,a)
    return f'{fx:.2f},{fy:.2f}'

from PIL import Image
@test('Redaksiyon: döndürülmüş + kırpılmış sayfada doğru alan kapanır')
def _():
    reset(); add('Brot.pdf'); pg.locator('.thumb').nth(1).click(); menu('Sayfalar','Kenarlardan kırp…'); dlg({'l':5,'t':5,'r':5,'b':5}); pg.fill('#search','BETA sayfa 2'); pg.press('#search','Enter'); pg.wait_for_selector('.textLayer .match'); pg.wait_for_timeout(600)
    boxes=[s.bounding_box() for s in pg.locator('.textLayer span').all() if s.inner_text().strip()]; h_=pg.locator('#holder').bounding_box()
    x0=min(a['x'] for a in boxes)-6; y0=min(a['y'] for a in boxes)-6; x1=max(a['x']+a['width'] for a in boxes)+6; y1=max(a['y']+a['height'] for a in boxes)+6
    pg.fill('#search',''); pg.evaluate("ui.query=''"); pg.click('#bar button[aria-label="Redaksiyon"]'); pg.wait_for_timeout(500); pg.mouse.move(x0,y0); pg.mouse.down(); pg.mouse.move(x1,y1,steps=5); pg.mouse.up(); pg.wait_for_timeout(500)
    menu('Dönüştür','Güvenli redaksiyonlu PDF…'); p=dl(lambda: dlg(),'red2.pdf')
    subprocess.run(['pdftoppm','-r','72','-f','2','-l','2','-png',p,'out/red2'],check=True); im=Image.open('out/red2-2.png').convert('L'); W,H=im.size
    fx=((x0+x1)/2-h_['x'])/h_['width']; fy0=(y0-h_['y'])/h_['height']; fy1=(y1-h_['y'])/h_['height']
    px=[im.getpixel((int(fx*W),int((fy0+(fy1-fy0)*k)*H))) for k in (0.05,0.5,0.95)]; assert max(px)<20, px
    subprocess.run(['tesseract','out/red2-2.png','out/r2','-l','eng','--psm','12'],capture_output=True); o=open('out/r2.txt').read(); assert 'BETA' not in o and ptxt(p).strip()=='', o
print(sum(x[1] for x in R),'/',len(R)); b.close(); pw.stop()
