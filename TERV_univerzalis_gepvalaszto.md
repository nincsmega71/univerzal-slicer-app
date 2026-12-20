# 3D Slicer – univerzális gépválasztó: megvalósítási terv

*Átadó anyag a 3D Slicer (repó: **nincsmega71/elegoo-slicer-app-hu**) beszélgetéséhez. Készült: 2026-12-20, a CC2 Távvezérlő beszélgetésében.*

> **Új beszélgetésben:** töltsd fel ezt a fájlt ezzel a mondattal: „Ez a terv a 3D Slicer univerzálissá tételéhez. Nézd át a repó mostani kódját, és ehhez igazítva kezdjük az 1. lépéssel.”
> A terv a repó kódjának ismerete nélkül készült. A fájl- és osztályneveket a meglévő kódhoz kell igazítani.

---

## 1. A cél egy mondatban

A felhasználó **legördülő listából kiválasztja a gépet**, majd **tálcánként a géphez illő filamentet** és a nyomtatási beállítást. A program **leszeleteli a modellt**, és a géphez való **G-kódot vagy .gcode.3mf fájlt** készít. Ha a géphez van meghajtó, el is küldi, ha nincs, elmenti a fájlt.

**Hatókör:** csak az **OrcaSlicer-családba** tartozó gépek. Az ő szeletelőik ugyanazt a profil- és fájlformátumot használják:

| Gyártó | Szeletelő |
|---|---|
| Elegoo | ElegooSlicer |
| Bambu Lab | Bambu Studio (az Orca elődje) |
| Creality | Creality Print 6 |
| Anycubic | Anycubic Slicer Next |
| Flashforge | Orca-Flashforge |
| Snapmaker | Snapmaker Orca |
| QIDI | QIDI Studio |
| Sovol, Voron és a Klipper-gépek | OrcaSlicer |

---

## 2. Felépítés: mi közös és mi gépenkénti

```
┌──────────────────────────────────────────────────────────┐
│  KÖZÖS (egyszer kell megírni)                            │
│   • Profilbetöltő + öröklődés-feloldás                   │
│   • Szeletelőmotor (a meglévő)                           │
│   • Makró-feldolgozó (start/end/színváltó G-kód)         │
│   • Kimenet-író: .gcode és .gcode.3mf                    │
│   • G-kód-elemző oldal                                   │
├──────────────────────────────────────────────────────────┤
│  GÉPENKÉNTI ADAT (csak fájl, nem kód)                    │
│   • gép-, filament-, folyamatprofilok (JSON)             │
├──────────────────────────────────────────────────────────┤
│  GÉPENKÉNTI KÓD (meghajtó = „futár”)                     │
│   • Elegoo CC2: MQTT + HTTP  → átadás a CC2 Távvezérlőnek│
│   • Klipper (Moonraker), OctoPrint, Bambu … később       │
│   • Mindig van: „Mentés fájlba / Megosztás”              │
└──────────────────────────────────────────────────────────┘
```

**Fő szabály:** a szeletelő kódjában **ne legyen „CC2” vagy egyéb gépnév beírva**. Minden gépfüggő szám és szöveg a betöltött profilból jöjjön.

---

## 3. A profilok (adatfájlok)

### 3.1 Honnan
- Az OrcaSlicer forrásában: `resources/profiles/<Gyártó>.json` (index) és a `resources/profiles/<Gyártó>/machine|filament|process/*.json` fájlok.
- Az ElegooSlicer telepítési mappájában ugyanez megtalálható. A CC2-höz **ezt** érdemes alapul venni, mert ez a gyári.
- Az appba **assetként** kerülnek: `assets/profiles/<Gyártó>/...`. Első körben elég 2–4 gép: **CC2** (kötelező), CC1, Neptune 4, Creality K1.

### 3.2 Három fajta profil
| Fajta (`type`) | Fontos mezők |
|---|---|
| **machine** (gép) | `printable_area` (asztal alakja pontokként), `printable_height`, `nozzle_diameter`, `machine_max_speed_*`, `machine_max_acceleration_*`, `retraction_*`, **`machine_start_gcode`**, **`machine_end_gcode`**, `change_filament_gcode`, `layer_change_gcode`, `before_layer_change_gcode`, `gcode_flavor`, `thumbnails`, `bed_exclude_area` |
| **filament** | `nozzle_temperature`, `nozzle_temperature_initial_layer`, `hot_plate_temp` (és a többi tálcatípus), `fan_*`, `filament_flow_ratio`, `filament_max_volumetric_speed`, `filament_type`, **`compatible_printers`**, `compatible_printers_condition` |
| **process** (folyamat) | `layer_height`, `wall_loops`, `sparse_infill_density`, `*_speed`, `enable_support`, `support_type`, `brim_*`, `compatible_printers` |

### 3.3 Öröklődés (`inherits`)
Egy profil gyakran csak néhány értéket ír felül, a többit a szülőjétől kapja:
```json
{ "type": "filament", "name": "Elegoo PLA @ECC2", "inherits": "Elegoo PLA @base",
  "from": "system", "instantiation": "true",
  "nozzle_temperature": ["210"], "compatible_printers": ["Elegoo Centauri Carbon 2 0.4 nozzle"] }
```

**Feloldó algoritmus:**
1. Név szerint indexeld az összes profilt (`name` → fájl).
2. `feloldott(név)` = `feloldott(szülő)` mezőnként felülírva a gyerek mezőivel. Rekurzívan, gyorsítótárral, körkörös hivatkozás ellen védve.
3. A listában **csak `instantiation: "true"`** profilok jelenjenek meg. A többi csak alap, amit mások örökölnek.

**Értékformátum:** sok érték **szöveges tömb**, extruderenként vagy filamentenként (`["210"]`, `["0.4"]`). Egy helyen legyen egy segéd, ami számmá alakít, és a tálca sorszámával indexel.

### 3.4 Szűrés a legördülő listákhoz
- **Gép:** a `machine` profilok, gyártó szerint csoportosítva.
- **Filament:** azok, amelyek `compatible_printers` listájában szerepel a kiválasztott gép neve. Ha a lista üres, és a `compatible_printers_condition` is üres, a filament mindenhez jó. Első körben a feltételes kifejezés nyugodtan „igaz”-nak vehető.
- **Folyamat:** ugyanígy, `compatible_printers` szerint.
- A **saját filamentek** (a 88 gyártós adatbázis, hex színkód) a géphez illő **alap filamentprofil** alapján jönnek létre: például „Generic PLA @gép”, a hőfokokat a saját adat írja felül.

---

## 4. A felület

1. **Gép ▾** – legördülő lista gyártó szerint (például „Elegoo › Centauri Carbon 2 (0,4)”). Az app megjegyzi az utolsót.
2. **Tálcák** – annyi sor, ahány tálcája van a gépnek:
   - CC2 Canvas-szal: 4;
   - egyszínű gép: 1;
   - Bambu AMS: 4 (bővíthető).
   Ezt a gépprofilból vagy egy kis saját kiegészítő fájlból tudja, lásd a 4.1. pontot. Minden sorban: **Filament ▾** (csak a géphez illők), **szín** (hex is) és a modell színeinek hozzárendelése.
3. **Nyomtatási beállítás ▾** – a gép folyamatprofiljai (például „0,20 mm Standard”), alatta gyors kapcsolók: támasz (fa / normál / ki, „csak a tálcáról”), brim, kitöltés %, falak száma.
4. **Szeletelés** gomb → előnézet és összesítő (idő, gramm színenként).
5. **Küldés** (ha van meghajtó) / **Mentés** / **Megosztás**.

### 4.1 Kiegészítő gépadatok (amit a profil nem mond meg egyértelműen)
Legyen egy kis saját fájl: `assets/gepek_extra.json`, gépnév szerint:
```json
{ "Elegoo Centauri Carbon 2 0.4 nozzle": {
    "talcak": 4, "kimenet": "gcode.3mf", "meghajto": "elegoo_cc2",
    "elonezet": ["300x300"] } }
```

---

## 5. Makró-feldolgozó (a legtrükkösebb rész)

A gépprofil start-, end- és színváltó G-kódja **sablon**, ezt kell kitölteni. Példa:
```
M140 S[bed_temperature_initial_layer_single]
M104 S{nozzle_temperature_initial_layer[initial_extruder]}
{if curr_bed_type=="Textured PEI Plate"}G29.1 Z{-0.02}{endif}
```

**Amit tudnia kell (OrcaSlicer/PrusaSlicer makrónyelv):**
- `[valtozo]` és `{valtozo}` → érték behelyettesítése. Tömbelem: `valtozo[0]`, `valtozo[initial_extruder]`.
- Kifejezések: `+ - * /`, összehasonlítás (`== != < > <= >=`), `and or not`, zárójelek, szöveg idézőjelben.
- Feltétel: `{if …}…{elsif …}…{else}…{endif}`.
- Függvények, amelyek előfordulnak: `min()`, `max()`, `int()`, `round()`. A ritka függvények első körben hiba helyett üres értéket adhatnak, **figyelmeztetéssel a naplóban**.
- Ismeretlen változó: **ne álljon meg**, hanem írja ki a naplóba („ismeretlen változó: xyz”). Így gyorsan kiderül, mit kell még pótolni.

**Változók, amiket a szeletelőnek biztosítania kell (minimum):**
- **Hőfokok:**
  - `bed_temperature_initial_layer_single`, `bed_temperature`, `bed_temperature_initial_layer`;
  - `nozzle_temperature`, `nozzle_temperature_initial_layer`;
  - `chamber_temperature`;
  - `curr_bed_type`.
- **Extruderek, filamentek:**
  - `initial_extruder`, `initial_tool`;
  - `current_extruder`, `next_extruder`, `previous_extruder`;
  - `filament_type`, `filament_extruder_id`;
  - `is_extruder_used[]`.
- **Rétegek:** `layer_num`, `layer_z`, `max_layer_z`, `total_layer_count`.
- **Asztal és befoglaló méretek:**
  - `first_layer_print_min`, `first_layer_print_max`, `first_layer_print_size`;
  - `print_bed_min`, `print_bed_max`;
  - `bed_width` (az Orca számolja).
- **Egyéb:** `outer_wall_volumetric_speed`, `travel_speed`, `retraction_length`, `z_hop`.

Ez a lista a CC2 start-G-kódján kezdődjön: amit az használ, az legyen meg először.

---

## 6. Kimenet

- **.gcode:** fejléc (a beállítások összefoglalója kommentben, előnézeti kép base64-ben a `thumbnails` méretével), utána a start-G-kód, a rétegek és az end-G-kód.
- **.gcode.3mf** (Elegoo, Bambu, Creality): ZIP, benne:
  - `Metadata/plate_1.gcode` (+ `.md5`);
  - `Metadata/plate_1.png`;
  - `Metadata/plate_1.json`;
  - `Metadata/slice_info.config`;
  - `Metadata/project_settings.config`;
  - `[Content_Types].xml` és `_rels`.

  A CC2-höz ez már megvan; ezt kell általánosítani.
- A **színhozzárendelés** (melyik T-szám melyik tálca) a fájlba és a küldésbe is bekerül.

---

## 7. Meghajtók (küldés)

Közös felület (Kotlin):
```kotlin
interface NyomtatoMeghajto {
    val nev: String
    suspend fun kapcsolodik(cel: GepCim): Boolean
    suspend fun feltolt(fajl: File, halad: (Int) -> Unit)
    suspend fun indit(fajlnev: String, beallitas: InditasBeallitas)  // tálca-hozzárendelés, szintezés…
    suspend fun allapot(): GepAllapot?                               // opcionális
}
```

| Sorrend | Meghajtó | Megjegyzés |
|---|---|---|
| 1 | **Elegoo CC2** | **Korábbi döntés:** a fájlt a **CC2 Távvezérlő appnak adja át** (Intent / megosztás, „Feltöltés a nyomtatóra”), hogy ne legyen még egy MQTT kliens (a CC2 legfeljebb 4-et enged). Közvetlen kapcsolat csak tartalékként, ha a CC2 app nincs telepítve. A protokoll részletei a `CC2_Tavvezerlo_es_Ora_app_osszefoglalo.md`-ben vannak. |
| 2 | **Klipper / Moonraker** | `POST http://<ip>:7125/server/files/upload`, a fájl indítása: `print=true` vagy `printer/print/start`. Sok gépet lefed. |
| 3 | **OctoPrint** | `POST /api/files/local` (X-Api-Key fejléc), `print=true`. |
| 4 | **Bambu** | FTPS (990) + MQTT TLS (8883), hozzáférési kóddal. A legbonyolultabb, a végére. |
| mindig | **Mentés / Megosztás** | Ha nincs meghajtó: pendrive, SD-kártya vagy a gyártó saját appja. |

**Tesztelés gép nélkül:** a Klipperhez és az OctoPrinthez létezik **virtuális nyomtató**, ami PC-n vagy Raspberry Pi-n fut. Ezekkel a 2. és a 3. meghajtó kipróbálható. Valódi gép csak a CC2 van.

---

## 8. Munka sorrendje és ellenőrzés

| # | Lépés | Kész, ha… |
|---|---|---|
| 1 | Profilbetöltő + öröklődés, gépválasztó **csak CC2-vel**; a szeletelő a profilból veszi a számokat | a CC2-re készült G-kód **ugyanaz, mint a mostani** (összehasonlító teszt: fejléc, hőfokok, rétegszám, start-kód) |
| 2 | Makró-feldolgozó | a CC2 start- és end-kódja **az ElegooSlicer kimenetével egyezik** ugyanarra a modellre és beállításra; a naplóban nincs „ismeretlen változó” |
| 3 | Második gép (Elegoo CC1 vagy Neptune 4) | a G-kód eleje és vége egyezik az ElegooSlicer kimenetével; az asztalméret és a fúvóka helyes |
| 4 | Tálcánkénti filamentlista (géphez illő + saját adatbázis, hex szín) | csak a gépnek való filamentek látszanak; a 4 Canvas-szín helyesen kerül a fájlba |
| 5 | Kimenet-író általánosítása (.gcode / .gcode.3mf a gép szerint) | a CC2 elfogadja és elindítja; a másik gép fájlját az ElegooSlicer vagy a gép kijelzője is megnyitja |
| 6 | Meghajtók: CC2 átadás → Moonraker → OctoPrint → (Bambu) | a virtuális nyomtatón a feltöltés és az indítás sikerül |

**Összehasonlító teszt módszere:** ugyanazt a modellt ugyanazzal a beállítással leszeleteljük az ElegooSlicerrel és az appal is. A két G-kódot az app saját **G-kód-elemző oldalán** (vagy egy diff-fel) összevetjük: fejléc-beállítások, start- és end-blokk, réteghatárok, hőfok-parancsok, T-váltások. Tamás saját ElegooSlicer G-kód- és 3MF-mintái a referenciák.

---

## 9. Licenc

Az OrcaSlicer kódja és profiljai **AGPL-3.0** licencűek. **Saját használatra** ez nem jelent kötelezettséget. Ha az app nyilvánosan letölthető lesz, akkor a forrását is nyilvánossá kell tenni (a repó nyilvános tartása ezt teljesíti).

---

## 10. Nyitott kérdések, amiket Tamásnak kell eldöntenie

- Melyik **2–3 gép** kerüljön be a CC2 mellé elsőként?
- A **tálcatípus** (sima / texturált PEI, „curr_bed_type”) is legyen választható a felületen? Ez hat az asztalhőfokra és a start-kódra.
- A gépprofilokat az app **a telepítéssel hozza** (assetként), vagy később **letölthetők** legyenek? Ez az app méretét befolyásolja.
