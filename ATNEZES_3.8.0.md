# 3D Slicer 3.8.0 – átnézés: hibák és javaslatok

*Átadó anyag a szeletelős beszélgetésnek. Átnézve: 2026-12-18, repó `nincsmega71/elegoo-slicer-app-hu`, commit `b048416` („Tálcakép: sötét szál láthatóvá tétele; rekeszgombok kerete”).*

> **Használat:** töltsd fel ezt a fájlt a szeletelős beszélgetésbe, és írd mellé: „Ezeket a hibákat kell javítani a 3D Slicerben.”

---

## Összkép

Jó alap. A nyomtató szempontjából fontos részek megegyeznek az ElegooSlicer kimenetével:
- hőfokok, gyorsulások, pressure advance;
- a CC2 indító és záró G-kódja;
- a CANVAS színváltás (`M6211`);
- a rétegjelölők (`;LAYER:`, `M73`, `SET_PRINT_STATS_INFO`).

A Távvezérlővel is együttműködik: a **Küldés…** gomb `application/octet-stream` típussal oszt meg, és ezt a CC2-Távvezérlő „Feltöltés a nyomtatóra” megosztási szűrője elfogadja.

Az alábbi két hibát érdemes kijavítani az első valódi próbanyomtatás előtt.

---

## 1. HIBA (fontos): a 3MF-projekt részei sorszám szerint kapják a szálat, nem azonosító szerint

**Hol:** `szeleteles/src/modell.js`, `harommf()`.

**Mi a gond:** a `Metadata/model_settings.config` objektumait a kód beolvasási sorrendben a `szal[]` és `nevek[]` tömbbe teszi. Ezután a `3D/3dmodel.model` `<build><item>` elemeihez **sorszám (`oi`) szerint** párosítja őket. Az ElegooSlicer viszont a két fájlban **más sorrendben** menti az objektumokat.

**Bizonyíték** (`teszt/referencia/ajtoszam/ajtoszam_08_13.3mf`):

| `<item objectid>` sorrend (build) | 4 | 8 | 12 | 16 | 20 | 24 |
|---|---|---|---|---|---|---|
| Valódi tárgy | 08 | 09 | 10 | 11 | 12 | 13 |
| `model_settings.config` sorrend (object id) | 16 | 20 | 24 | 8 | 4 | 12 |
| Amit most az app hozzárendel | 11 | 12 | 13 | 09 | 08 | 10 |

- A **nevek már most rosszul jelennek meg** a részlistában.
- A színeket itt csak azért nem rontja el, mert mind a hat tábla ugyanúgy van festve (a 2. rész a 2. szál). Ha egy projektben a tárgyak eltérő színűek, **rossz rész kapja a rossz szálat vagy rekeszt**.
- A teszt azért nem fogta meg, mert a `teszt/referencia/negyszin/negyszin_kockak.3mf` fájlban a két sorrend véletlenül egyezik (1, 2, 3, 4).

**Javítás:** a `model_settings.config` adatait **objektum-`id` szerint** kell tárolni, a részeket pedig a **part `id`** szerint. A part `id` a komponens `objectid`-jével egyezik:

```js
// model_settings.config beolvasása id szerint
const objBeall = {}   // objektum id → { nev, extruder, reszek: { partId → {nev, extruder} } }
for (const ob of ms.querySelectorAll('config > object')) {
  const meta = (el, k) => [...el.children].find(c => c.tagName === 'metadata' && c.getAttribute('key') === k)?.getAttribute('value')
  const oe = +(meta(ob, 'extruder') ?? 1)
  const reszek = {}
  for (const p of ob.querySelectorAll(':scope > part'))
    reszek[p.getAttribute('id')] = { nev: meta(p, 'name'), extruder: +(meta(p, 'extruder') ?? oe) }
  objBeall[ob.getAttribute('id')] = { nev: meta(ob, 'name'), extruder: oe, reszek }
}

// a build itemeknél:
const ob = objBeall[item.getAttribute('objectid')]
// komponensnél:
const pb = c ? ob?.reszek[c.getAttribute('objectid')] : null
const ex = Math.min(4, Math.max(1, pb?.extruder ?? ob?.extruder ?? 1))
```

Tartalék: ha nincs találat `id` szerint, akkor lehet visszaesni a mostani sorszámos párosításra.

**Új teszt:** az `ajtoszam_08_13.3mf` részlistájában a nevek sorrendje legyen 08, 09, 10, 11, 12, 13. Kell egy olyan 3MF is, amelyben a tárgyak **eltérő színűek**, és a két fájlban más a sorrendjük. Ilyen például egy ElegooSlicerben összerakott projekt, ahol utólag változtak a színek.

---

## 2. HIBA (valószínű, a nyomtatón ellenőrizendő): hiányzik a `CONFIG_BLOCK` / `filament_colour` a G-kódból

**Hol:** `szeleteles/src/utofeldolgozas.js`, `veglegesit()`. A motor kimenetében egyáltalán nincs beállításblokk.

**Mi a gond:**
- Az ElegooSlicer G-kódja a végén `; CONFIG_BLOCK_START … ; CONFIG_BLOCK_END` blokkot tartalmaz, benne például `; filament_colour = #000000;#FFFFFF` és `filament_type`.
- A CC2-Távvezérlő a nyomtatás indításakor a nyomtató **1046-os** válaszának **`color_map`** mezőjéből veszi a fájl színeit (`Cc2Client.fajlBol`). A szín → CANVAS-tálca hozzárendelés (`slot_map`) is ebből készül.
- Nagyon valószínű, hogy a nyomtató ezt a G-kód beállításblokkjából olvassa ki. Ha ez hiányzik, a Távvezérlő ezt írja: „A fájl nem ad meg színeket – a nyomtató az aktív tálcát használja”. Többszínű fájlnál ez rossz. A nyomtató saját kijelzőjén is hiányozhat a színhozzárendelés.

**Javítás:** a `veglegesit()` a statisztika után tegyen a fájl végére egy rövid, ElegooSlicer-formájú blokkot. **Csak a ténylegesen használt szálakkal**, a T0–T3 = 1–4. rekesz kiosztásnak megfelelően:

```
; CONFIG_BLOCK_START
; filament_colour = #000000;#FFFFFF
; filament_colour_type = 1;1
; filament_type = PLA;PLA
; filament_settings_id = "Elegoo PLA @ECC2";"Elegoo PLA @ECC2"
; filament_vendor = Elegoo;Elegoo
; filament_diameter = 1.75,1.75
; filament_density = 1.24,1.24
; nozzle_temperature = 210,210
; nozzle_diameter = 0.4
; printer_model = Elegoo Centauri Carbon 2
; printer_settings_id = Elegoo Centauri Carbon 2 0.4 nozzle
; print_settings_id = 0.20mm Standard @Elegoo CC2 0.4 nozzle
; layer_height = 0.2
; CONFIG_BLOCK_END
```

Tisztázandó kérdés a valódi referencia (`teszt/referencia/ajtoszam/…7h17m.gcode`) alapján:
- **mekkora a lista**, ha nem az 1. rekesz van használva (például csak a 3.): 4 elemű lista az üres helyeken alapértékkel, vagy tömör lista;
- melyik kulcsok kellenek ténylegesen a nyomtatónak.

Biztonságos választás: a referencia `CONFIG_BLOCK`-jának **mind a 643 sorát** átvenni a feloldott profilokból (`cc2_profilok.json`), a használt szálak értékeivel. Ugyanígy készül az ElegooSlicer kimenete is.

**Statisztika pótlása** (az ElegooSlicer ezt is szálanként írja):

```
; filament used [mm] = 15095.09, 27863.92
; filament used [cm3] = 36.31, 67.02
; filament used [g] = 45.75, 84.45
; total filament used [g] = 130.19
; total filament change = 67
```

Most egyetlen összesített érték van, és a grammot az **első szál sűrűségével** számolja (lásd 3. pont).

**Ellenőrzés a gépen:**
1. Tölts fel egy telefonon szeletelt kétszínű fájlt.
2. A Távvezérlőben a fájl részleteinél jelenjen meg a két szín.
3. Az indításkor működjön a szín → tálca választás.
4. Futtass diagnosztikát az 1046-tal, és nézd meg, mit ad vissza a `color_map`.

---

## 3. Kisebb javaslatok

1. **Anyag grammban, több szálnál:** a `veglegesit()` a `filament_density` értékét csak az első szálból veszi (`v('filament_density')`). PLA és PETG keverésénél így pontatlan. Szálanként kellene számolni, a motor `stats`-ából (ha szálanként adja) vagy a `T` váltások közti extrudálás összegéből.
2. **Asztalhőfok vegyes anyagnál:** a motor az első használt szál asztalhőfokát veszi. PLA (60 °C) és PETG (70–75 °C) keverésekor érdemes figyelmeztetni, vagy a legmagasabb szükséges értéket használni, ahogy az ElegooSlicer is a „first filament” szabályt követi. Ezt a referenciával kell összevetni.
3. **Hosszabb nyomtatási idő:** az időbecslés pontos, de maga a G-kód lassabb, mint az Elegoo-é: a Konzol A egyszínű nyomtatásnál +41% (főleg a fatámasz miatt), a kétszínű ajtószám +119%. Javaslatok:
   - az eredményképernyőn külön figyelmeztetés fatámasznál is, ne csak többszínűnél;
   - megvizsgálni, hogy a „normál” támasz (`support_type = normal(auto)`) gyorsabb-e a motorban;
   - többszínűnél a színváltási sorrend optimalizálása (100 helyett 67 váltás) külön fejlesztési lépés.
4. **A T-átírás (`munkas.js`):** most csak a `T<n>` sorokat és az `M6211 … T<n>` paramétert írja át. A motor jelenlegi kimenetében más T-hivatkozás nincs (ellenőrizve: a `ki_ajtoszam.gcode`-ban csak egy megjegyzés van). Ha egy későbbi motorverzió `M104 T1 S…` vagy `M109 T1` alakot írna, azt is át kell írni. Érdemes egy ellenőrzést tenni a végére: a kész G-kódban ne maradjon olyan `T` szám, ami nem használt rekesz.
5. **Valódi próbanyomtatás még nem volt.** Javasolt sorrend:
   1. egy 20 mm-es kocka, egyszínű, támasz nélkül, a gép mellett figyelve;
   2. a Konzol A PETG-ből;
   3. a négyszínű tesztkockák, a 2. HIBA javítása után.

---

## 4. Ami rendben van (nem kell hozzányúlni)

- `M6211` színváltás, öblítési hossz (`L = térfogat ÷ (π · 0,875²)`), indító betöltés `A1`-gyel.
- Adaptív szintezés: a terület és a pontszám az ElegooSlicerrel gyakorlatilag azonos.
- Előnézeti kép (144×144), `M73 P/R`, rétegjelölők: a CC2 kijelzője, az asztali kijelző és a Távvezérlő is ezekből dolgozik.
- Utazósebesség egyszínű nyomtatásnál: 500 mm/s (F30000), ahogy kell.
- A megosztás típusa illeszkedik a CC2-Távvezérlő megosztási szűrőjéhez.

---

## Megoldás – 3D Slicer 3.9.0

| Pont | Állapot | Mit csinál most az app |
|---|---|---|
| 1. HIBA – 3MF párosítás | ✅ javítva | `model_settings.config` objektum-`id` és part-`id` szerint (tartalék: sorszám). Egységteszt: ajtószám 08…13 sorrend, és új `teszt/referencia/negyszin/kevert_sorrend.3mf` (eltérő sorrend + eltérő színek). |
| 2. HIBA – CONFIG_BLOCK | ✅ javítva | A teljes blokk az ElegooSlicer kulcskészletével és sorrendjével; mindkét referencián (ajtószám, Konzol A) **soronként azonos** (egységteszt). Rekesz szerint indexelt listák (T0–T3 = 1–4. rekesz, a legnagyobb használt rekeszig), `; filament: <használt>` sor, mint az Elegoo-nál. |
| 2. – statisztika | ✅ | `filament used [mm/cm3/g]`, `filament cost` szálanként, `total filament change`, első réteg ideje; ElegooSlicer-blokkszerkezet (HEADER → THUMBNAIL → EXECUTABLE → statisztika → CONFIG). |
| 3.1 gramm szálanként | ✅ | T-váltások közti E-összeg + öblítés az új szálnak, szálanként saját sűrűséggel. |
| 3.2 asztalhőfok | ✅ figyelmeztetés | A motor a legmagasabb szükséges hőfokot állítja be (pl. PLA+PETG → 70 °C); az eredményképernyő ezt kiírja. |
| 3.3 fatámasz | ✅ figyelmeztetés | Külön figyelmeztetés fatámasznál. A színváltási sorrend optimalizálása külön fejlesztési lépés marad. |
| 3.4 T-átírás | ✅ | `M104/M109 T<n>` is átíródik; a végén ellenőrzés: nem használt rekesz T-száma nem maradhat a G-code-ban. |
| 2. – ellenőrzés a gépen | beépítve | **Küldés a CC2-re** után az app kiírja, milyen színeket olvasott ki a nyomtató a fájlból (1046 → `color_map`), és jelzi, ha nem egyezik. |
