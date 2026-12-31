import os
os.chdir(os.path.dirname(os.path.abspath(__file__))); os.makedirs('fx',exist_ok=True)
import subprocess
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from PIL import Image, ImageDraw, ImageFont
import pypdf
F='../node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf'; pdfmetrics.registerFont(TTFont('D',F))
def mk(name,n,size=(595,842),label=None):
    c=canvas.Canvas(name,pagesize=size)
    for i in range(n):
        c.setFont('D',20); c.drawString(60,size[1]-80,f'{label or name} sayfa {i+1}'); c.drawString(60,size[1]-120,'Türkçe: çğıİöşü ÇĞÖŞÜ'); c.showPage()
    c.save()
mk('fx/A.pdf',3,label='ALFA'); mk('fx/B.pdf',2,(842,595),'BETA'); mk('fx/C.pdf',2,label='GAMMA'); mk('fx/big.pdf',150,label='BUYUK')
r=pypdf.PdfReader('fx/B.pdf'); w=pypdf.PdfWriter()
w.add_page(r.pages[0]); w.add_page(r.pages[1]); w.pages[1].rotate(90); w.write('fx/Brot.pdf')
r=pypdf.PdfReader('fx/A.pdf'); w=pypdf.PdfWriter(); w.add_page(r.pages[0]); w.pages[0].cropbox=pypdf.generic.RectangleObject([30,500,450,800]); w.write('fx/crop.pdf')
im=Image.new('RGB',(1654,2339),'white'); d=ImageDraw.Draw(im); f=ImageFont.truetype(F,48)
for i,t in enumerate(['Taranmış belge örneği','Öğrenciler ağaçların altında şiir okudu.','Istanbul ve İzmir güzel şehirlerdir.','The quick brown fox jumps over the lazy dog.']): d.text((150,200+i*110),t,font=f,fill='black')
im.save('fx/scan.png'); im.convert('RGB').save('fx/scan.pdf',resolution=200); im.rotate(90,expand=True).save('fx/side.png')
Image.new('RGB',(400,300),(30,120,200)).save('fx/photo.jpg')
subprocess.run(['qpdf','--encrypt','sifre123','sahip456','256','--','fx/A.pdf','fx/enc.pdf'],check=True)
open('fx/bad.pdf','wb').write(b'%PDF-1.7\nbu bozuk bir dosya'+b'\0'*100)
open('fx/fake.pdf','wb').write(b'not a pdf at all')
# form
c=canvas.Canvas('fx/form.pdf'); c.setFont('D',14); c.drawString(60,780,'Form'); c.acroForm.textfield(name='ad',x=60,y=700,width=250,height=22); c.acroForm.checkbox(name='onay',x=60,y=660); c.bookmarkPage('p1'); c.addOutlineEntry('Bir','p1'); c.save()
