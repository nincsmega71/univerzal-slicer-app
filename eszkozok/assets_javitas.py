# A Modellnéző 3D Pro 3.5.1 webes részének javítása és átnevezése 3D Slicerre.
# Egyszer futott le a fejlesztéskor; a javított fájlok már a repóban vannak
# (app/src/main/assets). Csak dokumentációs céllal van itt.
import sys, pathlib

UJ_VERZIO = "3.6.0"
A = pathlib.Path(sys.argv[1])

def csere(szoveg, regi, uj, db=None, nev=""):
    n = szoveg.count(regi)
    if db is not None and n != db:
        raise SystemExit(f"{nev}: '{regi[:50]}' {n}x található, {db}x várt")
    return szoveg.replace(regi, uj)

def js_javitas(s, nev):
    # 1) Saját 3MF felismerése: a régi és az új név is elfogadott legyen
    s = csere(s,
        'Modellnéző 3D Pro 3\\.[2345](?:\\.\\d+)?<\\/metadata>',
        '(?:Modellnéző 3D Pro 3\\.[2345]|3D Slicer 3\\.[6-9])(?:\\.\\d+)?<\\/metadata>', 1, nev)
    # 2) Átnevezés
    s = csere(s, 'Modelln\\xE9z\\u0151 3D Pro 3.5.1</metadata>', '3D Slicer ' + UJ_VERZIO + '</metadata>', 1, nev)
    s = csere(s, 'Ho("Modelln\\xE9z\\u0151 3D Pro")', 'Ho("3D Slicer")', 1, nev)
    # 3) Javítás 3.3: betöltés közben érkező fájlnál üzenet a csendes eldobás helyett
    s = csere(s, 'if(pA||!r.length)return;',
        'if(pA)return so("M\\xE9g tart az el\\u0151z\\u0151 bet\\xF6lt\\xE9s, pr\\xF3b\\xE1ld \\xFAjra.",4e3),void 0;if(!r.length)return;', 1, nev)
    return s

for nev in ["main.js", "portable.html"]:
    p = A / nev
    s = js_javitas(p.read_text(encoding="utf-8"), nev)
    s = s.replace("Modellnéző 3D Pro · 3.5.1", "3D Slicer · " + UJ_VERZIO)
    s = s.replace("Modellnéző 3D Pro 3.5.1", "3D Slicer " + UJ_VERZIO)
    s = s.replace("Modellnéző <b>3D</b>", "3D <b>Slicer</b>")
    s = s.replace("3.5.1", UJ_VERZIO)
    p.write_text(s, encoding="utf-8")

p = A / "index.html"
s = p.read_text(encoding="utf-8")
s = csere(s, "Modellnéző 3D Pro 3.5.1", "3D Slicer " + UJ_VERZIO, 1, "index.html")
s = csere(s, "Modellnéző <b>3D</b>", "3D <b>Slicer</b>", 1, "index.html")
p.write_text(s, encoding="utf-8")

p = A / "licenses.txt"
s = p.read_text(encoding="utf-8")
s = csere(s, "Modellnéző 3D Pro · 3.5.1", "3D Slicer · " + UJ_VERZIO + " (korábban Modellnéző 3D Pro)", 1, "licenses.txt")
p.write_text(s, encoding="utf-8")
print("Kész")
