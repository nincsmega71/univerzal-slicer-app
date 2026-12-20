# Motorpróba: three-slicer 0.5.0 vs. ElegooSlicer 1.5.3.5 (2026-12-18)

**Kérdés:** alkalmas-e a `three-slicer` (OrcaSlicer-alapú WASM szeletelő) a 3D Slicer app szeletelő motorjának a CC2-höz?
**Válasz: igen, feltételekkel.** A nyomtató szempontjából fontos részeket (hőfokok, sebességkorlátok, CANVAS színváltás, indító/záró G-code) pontosan az ElegooSlicer szerint írja. Az időbecslés, az előnézeti kép, a többszínű optimalizálás és néhány részlet még saját munkát igényel.

## Módszer
- Bemenet: a `teszt/referencia/` 3MF-jei, STL-be alakítva a tálcán elfoglalt helyükön (`eszkozok/3mf2stl.py`). A két szín alkatrészenként, a motor festés-funkciójával van átadva.
- Beállítások: az ElegooSlicer G-code-ok `CONFIG_BLOCK`-ja (`eszkozok/config2json.py`) vagy a 3MF `project_settings.config`. Mindkettő változtatás nélkül működik.
- Futtatás: Node 22, egyszálú WASM, 2 magos felhős gép (`szelet.mjs`).
- A motor kimenetei: `motor_kimenetek.zip`.

## Eredmények

| Eset | Rétegek | Szál (motor / Elegoo) | Eltérés | Szeletelési idő |
|---|---|---|---|---|
| Konzol A, Spectrum PETG, perem | 180 / 180 | 8005 / 7920 mm | +1,1% | 7,7 s |
| Konzol A, Elegoo TPU 95A, perem | 180 / 180 | 7685 / 7610 mm | +1,0% | 7,6 s |
| Konzol A, Elegoo ABS, perem | 180 / 180 | 7845 / 7765 mm | +1,0% | 7,6 s |
| Ajtószám 08–13, 2 szín (CANVAS) | 123+1 / 126 | (öblítés nélkül) | – | 74 s |

### Pontosan egyezik ✅
- Asztal- és fúvókahőfok (első réteg is), `M190 … A`, `M109`
- `SET_PRESSURE_ADVANCE` értéke és megléte anyagonként
- Ventilátor maximuma (`M106 S255` / ABS `S204`)
- Térfogatáram-korlát: a TPU-nál ugyanaz az `F6398` sebességplafon jelenik meg
- Gyorsulások (`SET_VELOCITY_LIMIT ACCEL=10000/5000/2500/2000/500`)
- **CC2 indító és záró G-code** a profilból kibontva, `BED_MESH_CALIBRATE` számolt határokkal
- `;LAYER:n`, `M73 L n`, `SET_PRINT_STATS_INFO TOTAL_LAYER/CURRENT_LAYER` (a nyomtató kijelzője és a CC2 állapotkijelző ezekből dolgozik)
- **CANVAS színváltás:** `M6211 T1 L374.177 M523 N523 Q210 R240 S210` és `M6211 T0 L77.7456 …`, karakterre azonos az Elegoo-éval
- Perem (`; skirt/brim`), fatámasz (valódi, portolt TreeSupport), vasalás egyszínű esetben

### Eltér, javítani kell ⚠️
1. **Időbecslés:** a motor kb. 45–50%-kal többet becsül (PETG: 218 perc vs. 144 perc), főleg az utazások miatt (több utazómozgás: 579 ezer vs. 495 ezer sor). A tényleges nyomtatási időt a nyomtató számolja; a becslést az appban a G-code-ból újra kell számolni.
2. **Előnézeti kép és hátralévő idő:** a `;_GP_THUMBNAILS_PLACEHOLDER` és a `;_GP_FIRST_LINE_M73_PLACEHOLDER` helyőrzők üresen maradnak. Utófeldolgozással kell kitölteni (144×144 PNG, `M73 P… R…`). Ezt a nézegető úgyis meg tudja rajzolni.
3. **`;TYPE:` megjelölések hiányoznak** (az Elegoo ezekkel jelöli a falat, a kitöltést, a támaszt…). A nyomtatónak nem kellenek, de az előnézet színezéséhez igen; a motor saját megjegyzéseiből (`; support`, `; skirt/brim`…) pótolható.
4. **Többszínű nyomtatásnál:**
   - **100 színváltás az Elegoo 67-jével szemben**, mert a motor nem optimalizálja a sorrendet. Ez kb. 7 m-rel (≈22 g) több öblítési hulladékot jelent.
   - Vasalás és áthidalás-felismerés nem készül.
   - A motor téves figyelmeztetést ír („nincs öblítési hely”), pedig a CC2 a csúszdába öblít az `M6211`-gyel.
   - A szál-statisztikából hiányzik az öblítés.
5. **Szintezési terület:** a Konzol A-nál a motor a támaszon álló „Tartó” alá nem terjeszti ki (`mesh_max` X = 111,0 vs. 135,6). Kis eltérés, de pontosítani kell.
6. A gépprofil (Elegoo CC2) nincs a motor katalógusában, a szálprofilok (30 db @ECC2) igen. A gépprofilt az ElegooSlicer forrásából kell hozzáadni.

## Következtetés
A motor alkalmas az egyszínű nyomtatásra a CC2-n: az alap már most nyomtatható G-code-ot ad. Az első app-változathoz az 1–3. és az 5. pont javítása kell. A többszínű nyomtatás működik és helyes parancsokat ad, de pazarlóbb, mint az ElegooSlicer; ez külön fejlesztési lépés.
Sebesség: egy közepes modell 8 s, egy sűrű kétszínű lemez 74 s egy szálon. Telefonon ennek 1–3-szorosa várható; ezt a próbaváltozatban mérjük meg.
