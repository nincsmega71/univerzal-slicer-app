# 3MF (Orca/Elegoo) -> egy bináris STL, nyomtatókoordinátákban (build item + component transzformok alkalmazva)
import sys, zipfile, struct, re
import xml.etree.ElementTree as ET

NS = {"m": "http://schemas.microsoft.com/3dmanufacturing/core/2015/02",
      "p": "http://schemas.microsoft.com/3dmanufacturing/production/2015/06"}
P = "{http://schemas.microsoft.com/3dmanufacturing/production/2015/06}path"

def mat(t):
    v = [float(x) for x in (t or "1 0 0 0 1 0 0 0 1 0 0 0").split()]
    # 3MF: m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32 (sorvektoros)
    return v

def apply(m, p):
    x, y, z = p
    return (x*m[0] + y*m[3] + z*m[6] + m[9],
            x*m[1] + y*m[4] + z*m[7] + m[10],
            x*m[2] + y*m[5] + z*m[8] + m[11])

def mul(a, b):  # először a, aztán b
    r = [0]*12
    for i in range(3):
        for j in range(3):
            r[i*3+j] = sum(a[i*3+k]*b[k*3+j] for k in range(3))
    t = apply(b, (a[9], a[10], a[11]))
    r[9:12] = t
    return r

z = zipfile.ZipFile(sys.argv[1])
names = {n.encode("cp437", "ignore").decode("utf-8", "ignore") if False else n: n for n in z.namelist()}
def openpath(path):
    path = path.lstrip("/")
    for n in z.namelist():
        if n == path or n.lower() == path.lower():
            return z.read(n)
    # ékezetes név eltérő kódolással
    base = re.sub(r"[^A-Za-z0-9_.]", "", path)
    for n in z.namelist():
        if re.sub(r"[^A-Za-z0-9_.]", "", n) == base:
            return z.read(n)
    raise KeyError(path)

def meshes(xmlbytes):
    root = ET.fromstring(xmlbytes)
    out = {}
    for obj in root.iter("{%s}object" % NS["m"]):
        mesh = obj.find("m:mesh", NS)
        if mesh is None:
            continue
        vs = [(float(v.get("x")), float(v.get("y")), float(v.get("z"))) for v in mesh.find("m:vertices", NS)]
        ts = [(int(t.get("v1")), int(t.get("v2")), int(t.get("v3"))) for t in mesh.find("m:triangles", NS)]
        out[obj.get("id")] = (vs, ts)
    return out

main = ET.fromstring(openpath("3D/3dmodel.model"))
# alkatrészenkénti szál (Metadata/model_settings.config), sorrend szerint párosítva
ext_by_obj = []
try:
    ms_root = ET.fromstring(openpath("Metadata/model_settings.config"))
    for ob in ms_root.findall("object"):
        oe = next((m.get("value") for m in ob.findall("metadata") if m.get("key") == "extruder"), "1")
        parts = []
        for pt in ob.findall("part"):
            pe = next((m.get("value") for m in pt.findall("metadata") if m.get("key") == "extruder"), oe)
            parts.append(int(pe))
        ext_by_obj.append(parts)
except KeyError:
    pass
facet_ext = []
objs = {o.get("id"): o for o in main.iter("{%s}object" % NS["m"])}
tris = []
items = list(main.find("m:build", NS))
for oi, item in enumerate(items):
    im = mat(item.get("transform"))
    o = objs[item.get("objectid")]
    for ci, c in enumerate(o.iter("{%s}component" % NS["m"])):
        try:
            ex = ext_by_obj[oi][ci]
        except IndexError:
            ex = 1
        cm = mul(mat(c.get("transform")), im)
        ms = meshes(openpath(c.get(P)))
        vs, ts = ms[c.get("objectid")]
        for a, b, cc in ts:
            tris.append((apply(cm, vs[a]), apply(cm, vs[b]), apply(cm, vs[cc])))
            facet_ext.append(ex)

with open(sys.argv[2], "wb") as f:
    f.write(b"3mf2stl".ljust(80, b" "))
    f.write(struct.pack("<I", len(tris)))
    for t in tris:
        f.write(struct.pack("<3f", 0, 0, 0))
        for p in t:
            f.write(struct.pack("<3f", *p))
        f.write(b"\0\0")
xs = [p[0] for t in tris for p in t]; ys = [p[1] for t in tris for p in t]; zs = [p[2] for t in tris for p in t]
print(len(tris), "háromszög; X", round(min(xs), 2), round(max(xs), 2), "Y", round(min(ys), 2), round(max(ys), 2), "Z", round(min(zs), 2), round(max(zs), 2))

import json
json.dump(facet_ext, open(sys.argv[2] + ".ext.json", "w"))
from collections import Counter
print("lapok szálanként:", dict(Counter(facet_ext)))
