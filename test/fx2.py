import os
os.chdir(os.path.dirname(os.path.abspath(__file__))); os.makedirs('fx',exist_ok=True)
import subprocess
def pdf(name, content):
    objs=[b'<</Type/Catalog/Pages 2 0 R>>', b'<</Type/Pages/Kids[3 0 R]/Count 1>>', b'<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Resources<<>>>>', b'<</Length %d>>stream\n'%len(content)+content+b'\nendstream']
    out=b'%PDF-1.7\n'; off=[]
    for i,o in enumerate(objs): off.append(len(out)); out+=b'%d 0 obj\n'%(i+1)+o+b'\nendobj\n'
    x=len(out); out+=b'xref\n0 5\n0000000000 65535 f \n'+b''.join(b'%010d 00000 n \n'%o for o in off)+b'trailer\n<</Size 5/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF\n'%x
    open(name,'wb').write(out)
pdf('fx/ctm.pdf', b'0.5 0 0 0.5 100 100 cm 0 0 50 50 re f')
pdf('fx/signed.pdf', b'% /ByteRange [0 1 2 3]\n0 0 50 50 re f')
q=lambda *a: subprocess.run(['qpdf',*a],check=True)
q('--encrypt','','patron','256','--print=none','--modify=none','--','fx/A.pdf','fx/owner.pdf')
q('--allow-weak-crypto','--encrypt','u128','o128','128','--use-aes=y','--','fx/A.pdf','fx/aes128.pdf')
q('--allow-weak-crypto','--encrypt','urc4','orc4','128','--use-aes=n','--','fx/A.pdf','fx/rc4.pdf')
