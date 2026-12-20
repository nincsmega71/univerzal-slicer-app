# ElegooSlicer G-code CONFIG_BLOCK -> JSON beállítás-térkép (a 3MF project_settings formátumához igazítva)
import sys, json
out = {}; inblk = False
for ln in open(sys.argv[1], encoding="utf-8", errors="replace"):
    if ln.startswith("; CONFIG_BLOCK_START"): inblk = True; continue
    if ln.startswith("; CONFIG_BLOCK_END"): break
    if inblk and ln.startswith("; ") and " = " in ln:
        k, v = ln[2:].rstrip("\n").split(" = ", 1)
        v = v.replace("\\n", "\n")
        if v.startswith('"') and v.endswith('"') and v.count('"') == 2: v = v[1:-1]
        out[k] = v
ref = json.load(open(sys.argv[3])) if len(sys.argv) > 3 else {}
# vektoros mezők: ahol a 3MF listát tárol, ott vesszővel bontjuk
for k, v in list(out.items()):
    if isinstance(ref.get(k), list) and "\n" not in v:
        out[k] = v.split(",") if k not in ("printable_area",) else v.split(",")
json.dump(out, open(sys.argv[2], "w"), ensure_ascii=False, indent=0)
print(len(out), "kulcs")
