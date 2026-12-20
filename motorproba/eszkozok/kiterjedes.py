import sys,re
def ext(path):
    x0=y0=1e9;x1=y1=-1e9;e=0;n=0;layer=-1;first=None
    X=Y=None
    pat=re.compile(r'^G[123] ')
    for ln in open(path,errors='ignore'):
        if ln.startswith(';LAYER:'): layer=int(ln[7:].strip() or -1)
        if not pat.match(ln): continue
        m=dict(re.findall(r'([XYEZ])(-?[\d.]+)',ln.split(';')[0]))
        if 'X' in m: X=float(m['X'])
        if 'Y' in m: Y=float(m['Y'])
        if 'E' in m and float(m['E'])>0 and X is not None and layer>=0:
            x0=min(x0,X);x1=max(x1,X);y0=min(y0,Y);y1=max(y1,Y);e+=float(m['E'])
            if layer<=1:
                first=(min(first[0],X) if first else X, min(first[1],Y) if first else Y, max(first[2],X) if first else X, max(first[3],Y) if first else Y)
    return x0,y0,x1,y1,e,first
for p in sys.argv[1:]:
    r=ext(p); print(p[-45:], 'X %.1f..%.1f Y %.1f..%.1f  E=%.0f mm'%(r[0],r[2],r[1],r[3],r[4]), ' 1. réteg:', tuple(round(v,1) for v in r[5]))
