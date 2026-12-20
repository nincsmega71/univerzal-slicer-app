#!/usr/bin/env bash
# Univerzal Slicer – emulátoros füstteszt
# Használat: APK=... PKG=... bash teszt/futtatas.sh
set -u
APK=${APK:-build/Univerzal_Slicer_3.7.0.apk}
PKG=${PKG:-hu.forma.univerzalslicer}
ACT=${ACT:-$PKG/hu.forma.slicer3d.MainActivity}
OUT=${OUT:-eredmeny}
mkdir -p "$OUT"
EREDMENY="$OUT/OSSZEFOGLALO.txt"
: > "$EREDMENY"

kep() { sleep "${2:-1}"; adb exec-out screencap -p > "$OUT/$1.png"; echo "Kép: $1"; }
jel() { echo "$1" | tee -a "$EREDMENY"; }

adb logcat -c

echo "== Telepítés ($APK)"
adb install -r "$APK" | tee "$OUT/telepites.txt"
grep -q Success "$OUT/telepites.txt" && jel "✅ Telepítés sikeres" || jel "❌ Telepítés sikertelen"
adb shell dumpsys webviewupdate | grep -i 'current webview package' | tee "$OUT/webview.txt"

echo "== 1. Indítás"
adb shell am start -W -n "$ACT" | tee "$OUT/inditas.txt"
jel "Indítás: $(grep TotalTime "$OUT/inditas.txt")"
kep 01_inditas 20

echo "== Tesztfájlok a Letöltések mappába"
for f in kocka teglatest; do adb push "teszt/$f.stl" "/sdcard/Download/$f.stl"; done
adb shell content call --uri content://media --method scan_volume --arg external_primary >/dev/null 2>&1
sleep 5
uri_of() {
  local id
  id=$(adb shell content query --uri content://media/external/file --projection _id --where "_display_name=\'$1\'" | grep -o '_id=[0-9]*' | head -1 | cut -d= -f2)
  echo "content://media/external/file/$id"
}
U1=$(uri_of kocka.stl); U2=$(uri_of teglatest.stl)
echo "kocka: $U1  teglatest: $U2" | tee "$OUT/mediastore.txt"

echo "== 2. VIEW model/stl (kocka, 20×20×20)"
adb shell am start -W -a android.intent.action.VIEW -d "$U1" -t model/stl --grant-read-uri-permission -n "$ACT" | tee "$OUT/view1.txt"
kep 02_view_kocka 15

echo "== 3. VIEW application/octet-stream (téglatest, 10×20×30) a már futó appba"
adb shell am start -W -a android.intent.action.VIEW -d "$U2" -t application/octet-stream --grant-read-uri-permission -n "$ACT" | tee "$OUT/view2.txt"
kep 03a_view_teglatest_octet_8s 8
kep 03b_view_teglatest_octet_15s 7

echo "== 4. Intent-szűrők (javítás 3.1)"
N1=$(adb shell cmd package query-activities -a android.intent.action.VIEW -d "$U1" -t model/stl | grep -c "$PKG")
N2=$(adb shell cmd package query-activities -a android.intent.action.VIEW -d "$U1" -t application/octet-stream | grep -c "$PKG")
echo "model/stl: $N1   application/octet-stream: $N2" > "$OUT/intent_szurok.txt"
[ "$N2" -gt 0 ] && jel "✅ 3.1: octet-stream fájlnál is megjelenik a 'Megnyitás ezzel' listában" || jel "❌ 3.1: octet-stream fájlnál nem jelenik meg"

echo "== 5. Példányszám két megnyitás után (javítás 3.2)"
adb shell dumpsys activity activities | grep -E "ActivityRecord\{.*$PKG/" | sort -u | tee "$OUT/peldanyok.txt"
DB=$(grep -oE "ActivityRecord\{[0-9a-f]+" "$OUT/peldanyok.txt" | sort -u | wc -l)
[ "$DB" -eq 1 ] && jel "✅ 3.2: 1 példány fut (singleTask)" || jel "❌ 3.2: $DB példány fut"

echo "== 6. Újraindítás után nem tölti be újra a régi fájlt"
adb shell am force-stop "$PKG"
adb shell am start -W -n "$ACT" >/dev/null
kep 04_ujrainditas 20

echo "== 7. Szeletelő: ElegooSlicer-projektek automatikus szeletelése"
vizsgalo_teszt() {  # G-code vizsgáló: Konzol A (ElegooSlicer) G-code megnyitása, automatikus módosítás és újraelemzés
  adb push "teszt/referencia/konzol_a/ECC2_0.4_Konzol_A_Spectrum_PETG_0.08_2h23m.gcode" "/sdcard/Download/konzol_vizsgalo.gcode" >/dev/null
  adb shell content call --uri content://media --method scan_volume --arg external_primary >/dev/null 2>&1
  sleep 4
  local U; U=$(uri_of "konzol_vizsgalo.gcode")
  adb logcat -c
  adb shell am force-stop "$PKG"
  adb shell am start -W -n "$PKG/hu.forma.slicer3d.GcodeVizsgaloActivity" -a android.intent.action.VIEW -d "$U" -t text/x-gcode --grant-read-uri-permission --ez autoteszt true > "$OUT/vizsgalo_inditas.txt"
  local t=0 sor=""
  while [ $t -lt 120 ]; do
    sor=$(adb logcat -d | grep -m1 -oE 'VIZSGALO_(EREDMENY|HIBA).*')
    [ -n "$sor" ] && break
    sleep 3; t=$((t+3))
  done
  echo "$sor" > "$OUT/vizsgalo.txt"
  kep "08_vizsgalo_betoltve" 1
  local WH; WH=$(adb shell wm size | grep -oE '[0-9]+x[0-9]+' | tail -1); local SW=${WH%x*} SH=${WH#*x}
  adb shell input swipe $((SW/2)) $((SH*8/10)) $((SW/2)) $((SH*2/10)) 400; kep "09_vizsgalo_retegek" 2
  adb shell input swipe $((SW/2)) $((SH*8/10)) $((SW/2)) $((SH*2/10)) 400; kep "10_vizsgalo_szalak" 2
  if echo "$sor" | grep -q EREDMENY; then jel "✅ G-code vizsgáló – Konzol A: $(echo "$sor" | sed 's/^VIZSGALO_EREDMENY //' | cut -c1-400)"
  else jel "❌ G-code vizsgáló: ${sor:-nincs eredmény 120 s alatt}"; fi
}

szeletel_teszt() {  # $1 = fájl a teszt/referencia alatt, $2 = rövid név, $3 = határidő (s), $4 = Elegoo idő (s), $5 = Elegoo anyag (g)
  local f="$1" nev="$2" hatar="$3"
  adb push "teszt/referencia/$f" "/sdcard/Download/$nev.3mf" >/dev/null
  adb shell content call --uri content://media --method scan_volume --arg external_primary >/dev/null 2>&1
  sleep 4
  local U; U=$(uri_of "$nev.3mf")
  adb logcat -c
  adb shell am force-stop "$PKG"
  adb shell am start -W -n "$PKG/hu.forma.slicer3d.SzeletelesActivity" -a android.intent.action.VIEW -d "$U" -t model/3mf --grant-read-uri-permission --ez autoteszt true > "$OUT/szelet_${nev}_inditas.txt"
  kep "05_szeletelo_${nev}_betoltve" 12
  local t=0 sor=""
  while [ $t -lt "$hatar" ]; do
    sor=$(adb logcat -d | grep -m1 -oE 'SZELETELES_(EREDMENY|HIBA).*')
    [ -n "$sor" ] && break
    sleep 5; t=$((t+5))
  done
  echo "$sor" > "$OUT/szelet_${nev}.txt"
  kep "06_szeletelo_${nev}_eredmeny" 2
  local WH; WH=$(adb shell wm size | grep -oE '[0-9]+x[0-9]+' | tail -1); local SW=${WH%x*} SH=${WH#*x}
  adb shell input swipe $((SW/2)) $((SH*8/10)) $((SW/2)) $((SH*3/10)) 400; kep "07_szeletelo_${nev}_retegek" 2
  # BED_MESH ellenőrzés: csak véges számok
  if echo "$sor" | grep -q 'null\|NaN'; then jel "❌ Szeletelő – $nev: hibás érték az eredményben (null/NaN)"; fi
  if echo "$sor" | grep -q EREDMENY; then
    python3 - "$sor" "$4" "$5" "$nev" "$t" >> "$EREDMENY" <<'PY'
import sys, json, re
s, ref_t, ref_g, nev, varakozas = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), sys.argv[4], sys.argv[5]
m = re.search(r'\{.*\}', s)
try:
    d = json.loads(m.group(0))
except Exception:
    d = json.loads(m.group(0).rsplit('"fejlec"', 1)[0].rstrip(', ') + '}')
h = lambda x: f"{int(x//3600)} ó {int(x%3600//60)} p"
if ref_t <= 0:  # nincs ElegooSlicer-referencia: CANVAS-rekesz ellenőrzés
    sz = d.get('szerszamok', [])
    ok = sz == ['T0', 'T1', 'T2', 'T3'] or sorted(sz) == ['T0', 'T1', 'T2', 'T3']
    print(f"{'✅' if ok else '❌'} Szeletelő – {nev}: {d['retegek']} réteg, {h(d['ido_s'])}, {d['anyag_g']} g, {d['szinvaltas']} színváltás, "
          f"szerszámok {', '.join(sz)}, indulás: {d.get('indulas')}, szeletelés {d['szelet_ms']/1000:.1f} s")
    sys.exit(0)
print(f"✅ Szeletelő – {nev}: {d['retegek']} réteg, {h(d['ido_s'])} (Elegoo {h(ref_t)}, {100*(d['ido_s']/ref_t-1):+.0f}%), "
      f"{d['anyag_g']} g (Elegoo {ref_g} g, {100*(d['anyag_g']/ref_g-1):+.1f}%), szeletelés {d['szelet_ms']/1000:.1f} s, összesen {d['ossz_s']} s, szintezés {d.get('szintezes')}")
PY
  else
    jel "❌ Szeletelő – $nev: ${sor:-nincs eredmény ${hatar} s alatt}"
  fi
  adb logcat -d | grep -iE "chromium|CONSOLE|Uncaught|SZELETELES" > "$OUT/szelet_${nev}_logcat.txt" || true
  if [ "$nev" = "konzol_a" ]; then
    if adb logcat -d | grep -q "CC2_HID {"; then jel "✅ CC2-küldés: a natív híd (Kotlin, CC2-Távvezérlő kliens) betöltődik"; else jel "❌ CC2-küldés: a natív híd nem válaszol ($(adb logcat -d | grep -m1 -o 'CC2_HID_HIBA.*'))"; fi
  fi
}
szeletel_teszt konzol_a/Konzol_A.3mf konzol_a 300 8587 23.88
szeletel_teszt ajtoszam/ajtoszam_08_13.3mf ajtoszam 600 26236 130.19
szeletel_teszt negyszin/negyszin_kockak.3mf negyszin 400 0 0
vizsgalo_teszt

echo "== Memória, log"
adb shell dumpsys meminfo "$PKG" | head -40 > "$OUT/memoria.txt"
adb logcat -d > "$OUT/logcat_teljes.txt"
grep -E "AndroidRuntime: FATAL|FATAL EXCEPTION|Process: $PKG" "$OUT/logcat_teljes.txt" > "$OUT/osszeomlasok.txt" || true
grep -iE "chromium.*CONSOLE|Uncaught" "$OUT/logcat_teljes.txt" > "$OUT/js_konzol.txt" || true
[ -s "$OUT/osszeomlasok.txt" ] && jel "❌ Összeomlás a logban (osszeomlasok.txt)" || jel "✅ Nincs összeomlás"
[ -s "$OUT/js_konzol.txt" ] && jel "⚠️ JS-konzol üzenetek: $(wc -l < "$OUT/js_konzol.txt") sor (js_konzol.txt)" || jel "✅ Nincs JS-hiba"
echo; cat "$EREDMENY"
