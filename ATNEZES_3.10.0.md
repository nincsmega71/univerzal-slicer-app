# 3D Slicer 3.10.0 – G-kód vizsgáló: szigorú átnézés

*Átadó anyag a szeletelős beszélgetésnek. Átnézve: 2026-12-18, commit `708ee0e` („3.10.0: G-code vizsgáló külön lapon …”).*

> **Használat:** töltsd fel ezt a fájlt a szeletelős beszélgetésbe, és írd mellé: „Ez a G-kód vizsgáló szigorú átnézése, ezeket kell javítani.”

## Hogyan készült

A `gcode_elemzo.js` függvényeit (`elemez`, `modosit`) node-ban futtattam Tamás **három valódi ElegooSlicer G-kódján**. A módosítás előtti és utáni fájlt **soronként** összevetettem, a számokat utánaszámoltam.

| Fájl | Tartalom |
|---|---|
| `ECC2_0.4_ajtoszam_08_13_Elegoo_PLA__0.08_7h17m.gcode` | PLA, 2 szín, 6 tárgy, 67 színváltás |
| `ECC2_0.4_BB.gcode` | Spectrum PETG, egyszínű, a **2. rekeszből** (T1), támasszal, 4 ó 52 p |
| `ECC2_0.4_borda_tarcsa_1_Spectrum_PETG__0.08_1h58m.gcode` | Spectrum PETG, egyszínű, T1, támasszal |

A BB és a borda fájlt Tamás ide tölti fel, nincsenek a repóban. **Javaslom, hogy kerüljenek be a `teszt/referencia/` mappába**, és rájuk is legyen egységteszt, mert a meglévő tesztek egyike sem T1-ről induló, egyszínű fájl.

Az egységtesztek (`node teszt/egyseg.mjs`) mind zöldek.

---

## Ami pontos ✅ (ellenőrizve)

- **Módosítás nélkül** mindhárom fájl bájtra azonos marad.
- **Fúvókahőfok** (±10, ±20): csak az `M104`, `M109`, `M6211` sorok és a két config-sor változik, a többi bájtra azonos. A szálváltó `M6211` sorban a Q (régi hőfok) és az S (új hőfok) helyes, az `M104 S0` (kikapcsolás) érintetlen.
- **Asztal** (+15): csak az `M140`/`M190` és a `*_plate_temp*` config-sorok változnak, az értékek pontosak.
- **Hűtés** (50%, 150%): csak a tárgyhűtő `M106 S…` sorai változnak. A `M106 P2` érintetlen, az értékek pontosan arányosak (legfeljebb 255).
- **Rekeszcsere:**
  - BB: T1 → 1. vagy 4. rekesz: minden `T1` és `M6211 … T1` átíródik, a fejléc `; filament:` sora helyes.
  - Ajtószám: T0↔T1 csere: mind a 69 `M6211` és mind a 69 `T` sor átíródik. Az öblítési mátrix helyesen permutálódik (`0,900,187,0` → `0,187,900,0`), és **mind a 67 öblítési L-érték változatlan marad**, ahogy kell.
- **Színváltás rétegnél (alapműködés):**
  - a blokk a réteg elejére kerül, a T-csere csak a réteg utáni részt érinti;
  - a réteg előtti öblítések nem változnak;
  - a beszúrt `M6211` paraméterei megfelelnek az ElegooSlicer `change_filament_gcode` sablonjának: `Q` = régi hőfok, `R` = range_high, `S` = új hőfok, `M`/`N` = előtolás, `L` = mátrix × szorzó ÷ keresztmetszet, mind ellenőrizve;
  - a 3 szálas mátrix és a szálankénti gramm kiszámolódik.

---

## HIBÁK – súlyosság szerint

### 1. MAGAS – A sebesség >100% túllépi a szál max. térfogatáramát (alulextrudálás)

**Hol:** `modosit()` 6. lépés. Minden `F` értéket a %-kal szoroz, és csak 30000-nél vág.

Az ElegooSlicer a gyors szakaszokat már **pontosan a szál max. térfogatáramára** (Spectrum PETG: 10 mm³/s) korlátozta. Mért adatok az extrudáló mozgásokra (`E × keresztmetszet ÷ idő`):

| Fájl | Sebesség | Túllépő mozgások | Túllépő úthossz | Csúcs | Új idő |
|---|---|---|---|---|---|
| BB | 100% | 0 | 0 m | 10,0 mm³/s | 4 ó 52 p |
| BB | 120% | **6 795** | **41 m** | 12,0 | 4 ó 42 p |
| BB | 150% | **108 684** | **782 m** | **15,0** | 4 ó 30 p |
| borda | 150% | **38 434** | **218 m** | 15,0 | 1 ó 42 p |

A 150% tehát csak **kb. 7–8%** időt nyer (gyorsuláskorlátos a gép), a nyomtatás nagy részén viszont 50%-kal több anyagot kérne, mint amennyit a fej meg tud olvasztani. Emellett a `slow_down_for_layer_cooling` által lassított kis rétegeket is felgyorsítja, ami PETG-nél hűtési hibát okoz.

**Javítás** (bármelyik):
- (a) mozgásonként korlátozni: ha az új `F`-fel a térfogatáram > `filament_max_volumetric_speed[t]`, akkor `F = maxV ÷ (E·A/d) · 60`. Mivel a `G1 F…` külön sorban áll, ehhez követni kell a hatályos F-et, és az extrudáló sorba saját F-et kell írni;
- (b) egyszerűbb: >100%-nál a felület mutassa, mennyi mozgás lépné túl a határt („a 150%-ból valójában ~108% lesz”), és alkalmazza az (a)-t;
- (c) legegyszerűbb: a felület csak ≤100%-ot kínáljon, a gyorsítást pedig hagyja a nyomtató saját sebességmódjára (a Távvezérlőben 50/100/150/200%).

### 2. MAGAS – Rétegközi színváltásnál olyan rekeszt is felkínál, amit korábban egy másik szín használt

**Hol:** `vizsgalo.js` `retegSzerszamok()` → `uvRekeszek()`, és a `modosit()` is engedi. Csak azt nézi, hogy a rekeszt **a réteg után** használja-e valami, azt nem, hogy **előtte**.

**Reprodukálva** (borda): 30. réteg → T2 piros, majd 80. réteg → **T1** kék. Mindkettő elfogadva, és az eredmény: `T1 = #1E6FD9 (kék)`. A T1 viszont az 1–29. réteget az **eredeti** (#808040) orsóval nyomtatta. Egy rekeszben egy orsó van, ezért:
- a fájl azt állítja, hogy a T1 kék, holott az orsó az eredeti szín;
- a Távvezérlő és a nyomtató szín szerinti tálcahozzárendelése a kéket keresi, így **az 1–29. réteg rossz tálcából, rossz színnel vagy anyaggal nyomtatódhat**.

Kétszínű fájlban ugyanez történik, ha az egyik szín a tárgy teteje előtt elfogy (például az ajtószámok számjegyei).

**Javítás:** csak olyan rekeszt kínáljon, amit a fájl **sehol** nem használ, se a réteg előtt, se utána, és az előzőleg felvett rétegközi váltások se. Ugyanezt a `modosit()` is ellenőrizze, és dobjon hibát.

### 3. MAGAS – Fúvókahőfok: az `M6211` R paramétere nem követi a változást, S túllépheti R-t

**Hol:** `modosit()` 3. lépés.

Az ElegooSlicer indító sablonja: `M6211 A1 L200 T[..] Q[nozzle_temperature_initial_layer] R[nozzle_temperature_initial_layer] S[nozzle_temperature_initial_layer]`, tehát az **A1 sorban Q = R = S**. Az app csak Q-t és S-t tolja el:

```
eredeti:  M6211 A1 L200 T1 Q245 R245 S245
+10 °C:   M6211 A1 L200 T1 Q255 R245 S255     ← R maradt 245
```

A szálváltó sorban `R = nozzle_temperature_range_high`. +20 °C-nál PETG-re:

```
M6211 T1 L0 M249 N249 Q260 R260 S265          ← S > R (range_high)
```

Nem tudjuk, hogy a CC2 firmware ilyenkor mit csinál: levágja R-re, hibát ad, vagy elfogadja. **Ezt nem szabad találgatni.**

**Javítás:**
- az `A1` sorban az R-t is ugyanúgy kell tolni, mint a Q-t és az S-t (`R = S`);
- a fúvókaeltolás olyan legyen, hogy az eredmény a szál `nozzle_temperature_range_low … range_high` tartományán belül maradjon. A felület csak ilyen értékeket kínáljon (PETG-nél most −20 is választható: 220 °C < 230 range_low);
- a config `nozzle_temperature_range_*` sorait ne kelljen módosítani.

### 4. MAGAS – A becsült idő félrevezető: színváltás hozzáadása után **csökken**

**Hol:** `modosit()` 11. lépés. Sebesség- vagy színváltás-módosításnál a teljes időt az app saját becslője számolja újra, és ezzel **felülírja** az ElegooSlicer pontos idejét. A saját becslő eltérése a módosítatlan fájlokon: borda −3,2%, BB +1,1%, ajtószám −3,1%.

Eredmény:

| Fájl | ElegooSlicer | +1 színváltás után kiírt idő |
|---|---|---|
| borda | 1 ó 58 p 8 mp | **1 ó 56 p 15 mp** (rövidebb lett!) |
| ajtószám | 7 ó 17 p 16 mp | **7 ó 5 p 27 mp** |

**Javítás (különbség-módszer):** `új idő = ElegooSlicer ideje + (app becslése a módosított fájlra − app becslése az eredetire)`. Az `M73 P/R` sorokat is ehhez kell skálázni. Így a meglévő, pontos érték marad az alap, és csak a változás jön hozzá.

Apróság: a borda 80%-nál az utolsó `M73` `P99 R0` lett (az eredetiben `P100 R0`). Az utolsó sornak mindig P100-nak kell lennie.

### 5. KÖZEPES – A beszúrt színváltó blokk eltér az ElegooSlicer valódi szálváltásától

Összevetés egy valódi ajtószámos váltással (ElegooSlicer), a beszúrt blokkal szemben:

| | ElegooSlicer | 3D Slicer vizsgáló |
|---|---|---|
| Visszahúzás a váltás előtt | **2,0 mm** (`retract_length_toolchange = 2`: `G1 E-1.928` + wipe `-0.072`) | 0,8 mm (a réteg végi normál visszahúzás) |
| Visszatöltés utána | `G1 E2` | a réteg eleji `G1 E.8` |
| `filament_start_gcode` (PLA-nál `M106 P3 S…` az asztalhőfok szerint) | benne van | **hiányzik** |
| Z-emelés | `max_layer_z + 3` (pl. 2,36 → 5,36) | az **eddigi legnagyobb Z** + 3, ami egy korábbi váltás emelését is tartalmazza. Ajtószámnál a 40. rétegnél (~3,3 mm) `Z9.24`, vagyis ~6 mm emelés |
| `M`/`N` előtolás | `M523 N523` (lefelé kerekít) | `M524 N524` (kerekít) |

A nettó extrudálás mindkét esetben nulla, de **az `M6211` vágása közben más a szál helyzete**. Ez valódi próbanyomtatás nélkül nem dönthető el.

**Javítás:** a blokk pontosan az Elegoo-sablont kövesse:
- a beszúrás előtt `G1 E-{retract_length_toolchange − retraction_length} F1800`, utána ugyanennyi vissza (`G1 E+…`), mielőtt a réteg saját `G1 E.8`-a jön;
- a `filament_start_gcode` kiértékelése (legalább az `M106 P3` ág az asztalhőfok alapján) vagy átvétele a fájlban lévő legutóbbi váltásból;
- Z = **a réteg** Z-je (a `;Z:` vagy a réteg első extrudáló mozgásának Z-je) + 3, legfeljebb `printable_height + 0,5`;
- `M`/`N`: `Math.floor`.

**Első próbanyomtatásként** egy egyszínű kis tárgyat javaslok egy beszúrt színváltással, és a gép mellett végig kell figyelni.

### 6. KÖZEPES – A módosítás az indító és a záró blokkot is érinti

A sebesség, a hűtés és a fúvóka is olyan sorokat ír át, amelyek nem a nyomtatáshoz tartoznak:
- **Sebesség:** az indító blokkban 4 sor változik. Köztük van a tisztítóvonal `G1 X87 E20 F1200` → `F1800`. Ez PETG-nél kb. 24 helyett **~36 mm³/s**. Ugyanígy változik `G1 X127 Y-1.2 F20000` → `F30000` és `G1 F6000/F20000`.
- **Hűtés:** az indító blokk `M106 S200` sora (a tisztítóvonal hűtése) is skálázódik.
- **Fúvóka:** az indító `M104 S140` előmelegítés is eltolódik (+20 → 160 °C). Az Elegoo-sablonban ez fix érték: ezen a hőfokon szintez a gép, és a PETG 160 °C-on már szivároghat.

**Javítás:** a sebesség- és hűtésmódosítás csak a `;LAYER:1` és a `;===== CC2_END_GCODE` közötti sorokra hasson. A fúvókamódosítás ne nyúljon a fix `M104 S140` előmelegítéshez (csak a szál hőfokából származó értékekhez).

### 7. KÖZEPES – Asztal: a felső határ 120 °C, a CC2-é 110 °C

**Hol:** `modosit()` 4. lépés: `Math.min(120, …)`. A felület ±15-öt kínál, így ABS-nél (100 °C) **115 °C** is választható. A CC2-Távvezérlő is 110 °C-ban korlátoz.

**Javítás:** 110-es határ, és a felület csak ≤110-et kínáljon.

### 8. KÖZEPES – A Távvezérlőnek mindig „rekesz szerint” megy a fájl, ElegooSlicer-fájlnál is

**Hol:** `MainActivity.finishTavvezerlo()`: `REKESZ_SZERINT = true` minden esetben.

Az **ElegooSlicer** fájljaiban a T-szám a projekt szálsorszáma, nem a CANVAS-tálca. Az ElegooSlicer a tálcát indításkor rendeli hozzá (`slot_map`). Egy változatlan vagy csak hőfokban módosított ElegooSlicer-fájlnál tehát a Távvezérlő színtől függetlenül az n. tálcát javasolja.

**Javítás:** `REKESZ_SZERINT = true` csak akkor, ha a fájl a 3D Slicer saját szeletelőjéből jött, vagy ha a felhasználó a vizsgálóban rekeszt rendelt hozzá. Egyébként `false`, és akkor a Távvezérlő szín szerint javasol.

### 9. KÖZEPES – A `modosit()` maga nem ellenőriz semmit (csak a felület)

A függvény minden alábbit **elfogadott**:
- fúvóka +200 / −300 (a G-kódba 320 / 0 kerül, a configba +200);
- asztal +60;
- sebesség 1000%, −50% (negatív F-ek helyett 60-ra vág);
- sebesség 0% és hűtés 0% (csendben figyelmen kívül hagyja);
- 5. rekesz (T4);
- színváltás a 0. rétegnél;
- két színváltás ugyanazon a rétegen;
- hibás színnév (`'piros'` → szürke).

A felület ezeket ma nem engedi, de a fájlok pontossága ezen múlik, ezért a függvény is ellenőrizze a bemenetet:
- fúvóka a szál tartományában;
- asztal 0–110;
- sebesség és hűtés 50–150 (vagy a választott lista);
- rekesz 0–3;
- réteg 2…utolsó;
- egy rétegen legfeljebb egy váltás;
- a szín `#RRGGBB`.

Hibás bemenetnél dobjon hibát, ne vágjon csendben.

### 10. ALACSONY – Apróságok

- **Gramm rekeszcsere után:** a statisztikát újraszámolja, ahelyett hogy átrendezné. BB: 50,81 → 50,35 g, ajtószám: 130,19 → 129,73 g. Ha csak permutáció történt (rekeszcsere, színcsere), az ElegooSlicer értékeit kell átrendezni, nem újraszámolni.
- **`; total filament change`:** egyszínű fájlnál nincs ilyen sor, ezért színváltás beszúrása után sem kerül bele. Hiányzó sor esetén a statisztikablokkba be kell szúrni.
- **Fájlnév:** sebességmódosítás után is a régi időt viseli (`…_1h58m_mod.gcode`). Az időrészt érdemes frissíteni vagy elhagyni.
- **`megosztas` mappa:** a `finishTavvezerlo()` küldés előtt törli az előző fájlt. Ha a Távvezérlő még olvassa az előzőt (gyors egymás utáni küldésnél), az elveszhet. Elég a 10 percnél régebbi fájlokat törölni.

---

## Javasolt új egységtesztek

1. BB és borda: módosítás nélkül bájtra azonos (már működik, de be kell tenni a tesztbe).
2. Fúvóka +10 a BB-n: az `A1` sor `Q255 R255 S255`; minden `S ≤ R` a szálváltó sorokban.
3. Sebesség 120%: egyetlen extrudáló mozgás se lépje túl a `filament_max_volumetric_speed`-et; az indító és a záró blokk bájtra azonos.
4. Színváltás a 30. rétegnél T2-re, majd egy második a 80. rétegnél: a T1 **ne** legyen választható (hibát dob).
5. Színváltás után a kiírt idő ≥ az ElegooSlicer ideje.
6. Asztal +15 ABS-en (Konzol A ABS): hibát dob, vagy legfeljebb 110.
7. Rekeszcsere: a `filament used [g]` értékei pontosan permutálódnak.

---

## Összegzés

Az alap jó: a módosítatlan fájl bájtra azonos, a hőfok-, asztal-, hűtés- és rekeszmódosítás csak az érintett sorokat írja át, pontos értékekkel. A rekeszcsere az öblítést is hibátlanul kezeli.

**Nyomtatás előtt javítandó:** 1–4. pont (térfogatáram, rossz rekesz felkínálása, `M6211` R paraméter, időbecslés). **A rétegközi színváltást** az 5. pont javításáig és egy felügyelt próbanyomtatásig csak kísérleti funkcióként szabad használni.

---

## Megoldás – 3D Slicer 3.10.1

| Pont | Állapot | Megoldás |
|---|---|---|
| 1. Sebesség > térfogatáram | ✅ (c) út | A vizsgáló csak **lassítani** enged (50–100%); a `modosit()` a >100%-ot elutasítja. Gyorsítani a nyomtató saját sebességmódjával lehet. |
| 2. Foglalt rekesz rétegközi váltáshoz | ✅ | Csak a fájlban **sehol** nem használt és még ki nem választott rekesz kínálható; a `modosit()` is hibát dob. |
| 3. `M6211` R / tartomány | ✅ | Az `A1` sorban Q = R = S együtt tolódik; a fúvóka-eltolás csak a szál `range_low…range_high` tartományán belül választható (normál és első rétegi hőfokra is), a `modosit()` is ellenőrzi. |
| 4. Idő | ✅ | Különbség-módszer: új idő = ElegooSlicer ideje + (saját becslés módosítva − saját becslés eredeti); az `M73` erre skálázva; az utolsó mindig `P100 R0`. |
| 5. Váltóblokk | ✅ (kísérleti jelöléssel) | Extra visszahúzás `retract_length_toolchange − retraction_length` (`G1 E-1.2`), a réteg visszatöltése ugyanennyivel nő (`G1 E.8` → `G1 E2`, mint az Elegoo-nál); a kibontott `filament_start_gcode` a fájlból (PLA: `M106 P3 S150`); Z = előző réteg + 3 (≤ printable_height + 0,5); `M`/`N` lefelé kerekítve. |
| 6. Indító/záró blokk | ✅ | Sebesség és hűtés csak `;LAYER:1` … `;===== CC2_END_GCODE` között; a fúvóka csak a szál saját hőfokaival egyező értékeket tolja (a 140 °C-os előmelegítés marad). Teszt: az indító és záró blokk bájtra azonos (a haladásjelző `M73` kivételével). |
| 7. Asztal 110 °C | ✅ | Felület és `modosit()` is. (Megjegyzés: Tamás Elegoo ABS profilja 90 °C-os, így ott +15 → 105 °C megengedett.) |
| 8. `REKESZ_SZERINT` | ✅ | `finishTavvezerloOpcio(név, indítás, rekeszSzerint)`: csak a 3D Slicer saját fájljánál vagy vizsgálóbeli rekesz-/rétegváltásnál `true`. |
| 9. Bemenet-ellenőrzés | ✅ | Fúvóka-tartomány, asztal 0–110, sebesség 50–100, hűtés 50–150, rekesz 0–3, réteg 2…utolsó, rétegenként egy váltás, `#RRGGBB` – hibás bemenetnél hiba. |
| 10. Apróságok | ✅ | Rekeszcserénél a statisztika permutálódik (nem újraszámolódik); a `total filament change` sor beszúrva, ha hiányzott; a fájlnév időrésze frissül; a `megosztas` mappából csak a 10 percnél régebbi fájlok törlődnek. |

Új egységtesztek (19 db, mind zöld): a javasolt 7 teszt, a T1-ről induló egyszínű esetet a Konzol A 2. rekeszre helyezésével modellezve (a BB és a borda fájl nem érkezett meg ebbe a beszélgetésbe – ha feltöltöd, bekerülnek a `teszt/referencia/` alá).
