# CC2 0.4 profilok előállítása az ElegooSlicer forrásából (öröklési lánc feloldása)
# Használat: python3 cc2_profilok.py <ElegooSlicer/resources/profiles> <sajat_profilok mappa> <kimenet.json>
import json, os, sys, glob

prof_root, user_dir, out_path = sys.argv[1:4]
GEP = "Elegoo Centauri Carbon 2 0.4 nozzle"

VENDOROK = ("Elegoo", "OrcaFilamentLibrary")
vidx = {v: {} for v in VENDOROK}
for vendor in VENDOROK:
    for p in glob.glob(os.path.join(prof_root, vendor, "**", "*.json"), recursive=True):
        try:
            d = json.load(open(p, encoding="utf-8"))
        except Exception:
            continue
        if isinstance(d, dict) and "name" in d and "type" in d:
            d["_vendor"] = vendor
            vidx[vendor].setdefault((d["type"], d["name"]), d)
# globális index: az Elegoo saját profiljai elsőbbséget kapnak
idx = dict(vidx["OrcaFilamentLibrary"]); idx.update(vidx["Elegoo"])
users = []
for p in glob.glob(os.path.join(user_dir, "*.json")):
    d = json.load(open(p, encoding="utf-8"))
    d.setdefault("type", "process" if "print_settings_id" in d else "filament")
    d["_vendor"] = "user"
    users.append(d)
    idx[(d["type"], d["name"])] = d

def lookup(typ, name, vendor):
    # az öröklés először a saját gyártókönyvtáron belül keres
    if vendor in vidx and (typ, name) in vidx[vendor]:
        return vidx[vendor][(typ, name)]
    return idx.get((typ, name))

def resolve(typ, name, seen=(), vendor=None):
    d = lookup(typ, name, vendor)
    if d is None:
        raise KeyError(f"{typ}: {name}")
    base = {}
    if d.get("inherits"):
        base = resolve(typ, d["inherits"], seen + (name,), d["_vendor"] if d["_vendor"] != "user" else None)
    out = dict(base)
    for k, v in d.items():
        if k in ("inherits", "instantiation", "from", "setting_id", "type", "is_custom_defined", "version", "description", "_vendor"):
            continue
        out[k] = v
    return out

def compatible(d):
    cp = d.get("compatible_printers")
    return (not cp) or GEP in cp

gep = resolve("machine", GEP)
gep["printer_settings_id"] = GEP
gep["thumbnails"] = ["144x144/PNG"]
folyamatok = {}
for (t, n), d in idx.items():
    if t == "process" and d.get("instantiation", "true") != "false" and ("@Elegoo CC2 0.4 nozzle" in n or d.get("from") == "User" or d in users):
        r = resolve(t, n)
        if compatible(r) or n.endswith("@Elegoo CC2 0.4 nozzle") or "CC2 0.4" in n:
            r["print_settings_id"] = n
            r["enable_prime_tower"] = "0"   # a CC2 a csúszdába öblít (M6211), törlőtorony nélkül
            folyamatok[n] = r
szalak = {}
for (t, n), d in idx.items():
    if t != "filament" or d.get("instantiation", "true") == "false":
        continue
    if n.endswith("@ECC2") or d in users:
        r = resolve(t, n)
        r["filament_settings_id"] = [n]
        szalak[n] = r
# a saját profilok elöl
sajat = [u["name"] for u in users]
json.dump({"gep": gep, "folyamatok": folyamatok, "szalak": szalak, "sajat": sajat},
          open(out_path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("gép:", len(gep), "kulcs | folyamatok:", sorted(folyamatok), "| szálak:", len(szalak), "| saját:", sajat)
