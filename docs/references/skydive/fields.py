from pathlib import Path
import struct, re, subprocess
exe=Path.home()/'.codex/skydive/Skydive.app/Contents/MacOS/Skydive'
b=exe.read_bytes()
def num(p,fmt='i'):return struct.unpack_from('<'+fmt,b,p)[0]
def rel(p):return p+num(p) if num(p) else 0
def cstr(p):return b[p:b.index(b'\0',p)].decode('utf8','replace') if p else ''
def name(p,depth=0):
    if p<1 or p>=len(b)-16 or depth>8:return ''
    kind=num(p)&31
    if kind not in (0,16,17,18):return ''
    return '.'.join(filter(None,[name(rel(p+4),depth+1),cstr(rel(p+8))]))
def typ(p):
    if not p:return ''
    if b[p]==1:return name(rel(p+1))
    return {'Si':'Int','Sb':'Bool','SS':'String','Sd':'Double','Sf':'Float','s6UInt32V':'UInt32','s6UInt64V':'UInt64'}.get(cstr(p),'')
load=subprocess.check_output(['otool','-l',exe],text=True)
m=re.search(r'sectname __swift5_fieldmd\s+segname __TEXT\s+addr \S+\s+size (\S+)\s+offset (\d+)',load)
p=int(m[2]); end=p+int(m[1],16)
while p<end:
    r=num(p+10,'H'); n=num(p+12,'I')
    assert 12<=r<=64 and n<5000
    title=typ(rel(p))
    if title.startswith(('Skydive.','DesktopCapture.','SkydiveTransceiver.','ComputerUseCore.','AccessibilitySupport.','DesktopControl.')):
        fields=[]
        for i in range(n):
            f=p+16+i*r; field=cstr(rel(f+8))
            if field:fields.append(field)
        if fields:print(title,' '.join(fields))
    p+=16+r*n
