# ElegooSlicer referenciák

Viszonyítási alapok a 3D Slicer szeletelő funkciójához. Ugyanezeket a 3MF-eket kell majd az appal is leszeletelni, és a G-code-okat összevetni.

| Mappa | Mit fed le |
|---|---|
| `ajtoszam/` | 2 szín (CANVAS), PLA, vasalás, 6 tárgy × 3 alkatrész |
| `konzol_a/` | PETG / TPU / ABS, fatámasz + támaszfelület, perem, 100% kitöltés, 3 tárgy, ékezetes fájlnév a 3MF-ben |
| `sajat_profilok/` | Tamás saját (felhasználói) szál- és folyamatprofiljai az ElegooSlicerből |

---

## 1. Ajtószámok 08–13 (`ajtoszam/`)

| Fájl | Tartalom |
|---|---|
| `ajtoszam/ajtoszam_08_13.3mf` | ElegooSlicer projekt: 6 ajtószámtábla, mindegyik 3 alkatrészből, 2 szín |
| `ECC2_0.4_ajtoszam_08_13_Elegoo_PLA_0.08_7h17m.gcode` | ElegooSlicer 1.5.3.5 kimenete (2026-11-29) |
| `elonezet_144.png` | A G-code-ba ágyazott előnézeti kép |

## Fő adatok
- Gép: Elegoo Centauri Carbon 2, 0,4 mm-es fúvóka; tárgyasztal: Textured PEI
- Folyamat: „0.20mm Standard @Elegoo CC2 0.4 nozzle – Másolat”, **0,08 mm-es réteg** (első réteg 0,2 mm), 123 réteg, max. Z 9,96 mm
- 2 fal, 15% rectilinear kitöltés, 5 felső / 3 alsó réteg, vasalás (topmost), fatámasz (auto), auto brim, klasszikus falgenerátor
- Szálak: 1 = Elegoo PLA fekete (#000000), 2 = Elegoo PLA fehér (#FFFFFF), 210 °C / 55 °C
- Eredmény: **7 h 17 m 16 s**, 45,75 g + 84,45 g = 130,19 g, **67 színváltás**

## Amit a G-code-ból megtudtunk (ezt kell a telefonos szeletelőnek pontosan utánoznia)
1. **Szerkezet:** `HEADER_BLOCK` → `THUMBNAIL_BLOCK` (144×144 PNG, base64, `; thumbnail begin 144x144 <hossz>`) → `EXECUTABLE_BLOCK` → statisztika → `CONFIG_BLOCK` (643 sor beállítás).
2. **Adaptív asztalszintezés:** a `BED_MESH_CALIBRATE mesh_min=… mesh_max=…` határait a szeletelő a tárgyak befoglaló téglalapjából számolja (itt 10,35.15 → 237.2,236.4, 12×11 pont).
3. **CANVAS színváltás:** törlőtorony nélkül (`enable_prime_tower = 0`), az `M6211` parancs a csúszdába öblít.
   Az öblítési hossz: `L = öblítési térfogat ÷ (π · 0,875²)`. Ellenőrizve:
   - fekete → fehér: 900 mm³ → `L374.177` (34×)
   - fehér → fekete: 187 mm³ → `L77.7456` (33×)
4. **Rétegváltás:** `M73 L{n}`, `;LAYER:{n}`, `SET_PRINT_STATS_INFO TOTAL_LAYER=… CURRENT_LAYER=…`. Ebből dolgozik a nyomtató kijelzője és a CC2 állapotkijelző.
5. **Hátralévő idő:** `M73 P… R…` sorok (százalék és perc).

---

## 2. Konzol A (`konzol_a/`)

| Fájl | Tartalom |
|---|---|
| `Konzol_A.3mf` | 3 tárgy: Alap, Kar, Tartó (STL-ből) |
| `ECC2_0.4_Konzol_A_Spectrum_PETG_0.08_2h23m.gcode` | ElegooSlicer 1.5.3.5 kimenete (2026-12-17) |
| `ECC2_0.4_Konzol_A_Spectrum_PETG_0.08_perem_2h24m.gcode` | Ugyanez **„Outer brim only” peremmel** (2026-12-18, Claude szeletelte újra az ElegooSlicerben) |
| `elonezet_144.png` | Beágyazott előnézeti kép |

### Fő adatok
- Ugyanaz a gép és folyamatprofil-másolat, **0,08 mm-es réteg**, 180 réteg, max. Z 14,52 mm
- Szál: **Spectrum PETG @System**, 240 °C (első réteg 245 °C), asztal 70 °C (első réteg 75 °C), ventilátor 30–60%, max. 10 mm³/s, PA 0,02
- **100% kitöltés** (alignedrectilinear) → a G-code-ban „Internal solid infill”-ként jelenik meg
- **Fatámasz (tree auto)**, 30°-os küszöb, nem csak az asztalról, 2 támaszfelület-réteg, 0,2 mm Z-távolság → 242 `Support` és 24 `Support interface` szakasz
- Vasalás: `top`, varrat: `random`
- Eredmény: **2 h 23 m 7 s**, 23,88 g, 1 db `M6211` (csak az indító betöltés)

### Megfigyelések
- **Perem (brim) nincs a G-code-ban.** A `brim_type = auto_brim` (5 mm) beállítás mellett az ElegooSlicer úgy döntött, hogy ezekhez a tárgyakhoz nem kell perem: nincs `;TYPE:Brim` szakasz. Az „auto” perem döntési logikáját is utánozni kell.
- Az adaptív szintezés itt kisebb területen fut: `mesh_min=21.08,144.83 mesh_max=135.60,225.46`, **7×5 pont**, vagyis a pontszám is a tárgyak méretétől függ.
- A 3MF-ben a `Tartó.STL_18.model` fájlnév ékezetes, és a ZIP helyi és központi fejlécében eltérően van kódolva. A 3MF-beolvasónak ezt el kell tűrnie.
- Az anyagköltség a G-code-ban 219,91 (a profilban megadott pénznemben).

### Peremes változat (`…_perem_2h24m.gcode`)
Egyetlen eltérés a beállításokban: `brim_type = outer_only` (5 mm, 0,1 mm rés).
- 2 `;TYPE:Brim` szakasz (két tárgy körül), 0,5 mm vonalszélesség, F6300 (105 mm/s), összesen 0,32 g és 45 s
- Idő: 2 h 23 m 54 s (+47 s), anyag: 24,19 g (+0,31 g)
- **A perem a szintezési területet is megnöveli:** `mesh_min=16.40,140.16 mesh_max=135.60,230.13`, **7×6 pont** (perem nélkül 7×5). A befoglaló téglalapba tehát a perem is beleszámít.

### Anyagváltozatok (2026-12-18, mind „Outer brim only” peremmel)
Ugyanaz a Konzol A, ugyanaz a folyamatprofil, csak a szál más:

| | Spectrum PETG (saját) | Elegoo TPU 95A @ECC2 | Elegoo ABS @ECC2 |
|---|---|---|---|
| G-code | `…_PETG_0.08_perem_2h24m` | `…_Elegoo_TPU95A_0.08_perem` | `…_Elegoo_ABS_0.08_perem` |
| Idő | 2 h 23 m 54 s | **2 h 48 m 37 s** | 2 h 19 m 0 s |
| Anyag | 24,19 g | 21,23 g | 19,61 g |
| Fúvóka (első réteg) | 240 (245) °C | 225 (225) °C | 270 (270) °C |
| Asztal (első réteg) | 70 (75) °C | 35 (35) °C | 90 (90) °C |
| Max. térfogatáram | 10 mm³/s | **3,2 mm³/s** | 18 mm³/s |
| Ventilátor min–max | 30–60% | 100–100% | 10–40% |
| Ventilátor ki az első … rétegben | 3 | 1 | 3 |
| Nyomóelőtolás | ki (0,02) | **0,1** (`SET_PRESSURE_ADVANCE`) | 0,04 (`SET_PRESSURE_ADVANCE`) |
| Folyási arány | 1,00 | 0,96 | 0,98 |
| Rétegidő-lassítás | 8 s / min. 10 mm/s | 8 s / min. 10 mm/s | 3 s / min. 20 mm/s |
| Üvegesedési hőm. | 70 °C | 30 °C | 100 °C |

Megfigyelések:
- A TPU azért lassabb, mert a 3,2 mm³/s-os térfogatáram-korlát a motorban minden sebességet levág. Ez az OrcaSlicer motor általános logikája, anyagonként nincs külön kód.
- Kamrafűtés-parancs (`M141`/`M191`) egyik anyagnál sincs (`activate_chamber_temp_control = 0`). Az elszívó ventilátor nyomtatás közben 70%.
- Nyomóelőtolás-parancs csak akkor kerül a G-code-ba, ha a profilban `enable_pressure_advance = 1`.

## Saját profilok (`sajat_profilok/`)
Az ElegooSlicer „Beállításcsomag exportálása” funkciójával kimentve (2026-12-18). Ezek csak az eltéréseket tartalmazzák a szülőprofilhoz (`inherits`) képest:
- `Spectrum PETG @System.json` → szülő: `Generic PETG @System` (OrcaFilamentLibrary). 240/245 °C, 70/75 °C, ventilátor 30–60%, Z-emelés 0,6 mm, ár 9210/kg
- `Elegoo PLA @ECC2 - Másolat.json` → szülő: `Elegoo PLA @ECC2`. Ventilátor ki az első 3 rétegben, textúrált lemez első rétege 65 °C
- `0.20mm Standard @Elegoo CC2 0.4 nozzle - Másolat.json` → szülő: `0.20mm Standard @Elegoo CC2 0.4 nozzle`. 0,08 mm-es réteg, 100% alignedrectilinear kitöltés, koncentrikus felső felület és vasalás, random varrat, egy fal az első rétegen, pontos külső fal, első réteg 30 mm/s, támasz be
