# 3D Slicer 3.9.0 – második átnézés

*Átadó anyag a szeletelős beszélgetésnek. Átnézve: 2026-12-18, commit `56e08bf` („3.9.0: közvetlen küldés a CC2-re …”).*

> **Használat:** töltsd fel ezt a fájlt a szeletelős beszélgetésbe, és írd mellé: „Ez a 3.9.0 átnézése, ezeket kell még javítani.”

---

## Az előző átnézés javításai – ellenőrizve ✅

| Pont | Eredmény |
|---|---|
| 1. 3MF id szerinti párosítás | ✅ Jó. Az egységteszt lefut: az ajtószámok sorrendje 08…13, a `kevert_sorrend.3mf` (eltérő sorrend, eltérő színek) is helyes. |
| 2. CONFIG_BLOCK | ✅ Jó. Mindkét referencián soronként azonos az ElegooSlicerével (az egységteszt lefut). A fejléc szerkezete (két `HEADER_BLOCK_END`, `; filament: 1,2`) megegyezik a referenciáéval. |
| Szálankénti statisztika és gramm | ✅ Jó. |
| T-átírás és ellenőrzés | ✅ Jó. |
| Asztalhőfok-figyelmeztetés | ✅ A figyelmeztetés a G-kód tényleges `M140` értékét írja ki. |

`npm ci && node teszt/egyseg.mjs`: mind a 6 teszt zöld.

---

## Új észrevételek (a közvetlen CC2-küldéshez)

### 1. A nyomtató nem hozzárendelhető tálcát csendben kihagy – javítani kell
**Hol:** `Cc2Kuldo.kuldes()`, a `slotMap` feldolgozása.

Ha egy használt rekeszhez a kiválasztott tálca a frissítés után már nem található (`talcak.firstOrNull` → `null`), a `mapNotNull` az elemet **csendben kihagyja**, és a nyomtatás így is elindul. Ilyenkor a nyomtató a saját alap-hozzárendelését használja, ami rossz színt vagy anyagot adhat.

**Javítás:** indítás előtt ellenőrizze, hogy **minden használt rekesz** (minden `t`) kapott-e tálcát. Ha nem, ne indítson, hanem írja ki, melyik rekeszhez nincs tálca. Csak feltöltésnél ez nem gond.

### 2. Kapcsolat-ütközés: a CC2 legfeljebb 4 MQTT-klienst enged – ÚJ MEGOLDÁS (Tamás döntése: 1. + 3. út)
**Hol most:** `Cc2Kuldo` / `MainActivity.cc2()`. A kliens csak az Activity megszűnésekor (`leallit()`) bomlik, és magától újra is kapcsolódik.

```
 Távvezérlő (telefon, háttérfigyelés + óra) ─ 1
 Asztali kijelző ─────────────────────────── 2     CC2: max. 4 hely
 ElegooSlicer (PC, ha nyitva) ────────────── 3
 3D Slicer (most nyitva tartja) ──────────── 4  →  az 5. kiszorul („too many clients”)
```

**Fő út (1.): átadás a CC2-Távvezérlőnek – plusz kapcsolat nélkül.**
A Távvezérlő **3.2-es verziója** (v1.0.28, versionCode 23) már tartalmazza a fogadó oldalt (`nincsmega71/CC2-Tavvezerlo`, README „Átadás más appból”). A Távvezérlő feltölti a fájlt a saját, már meglévő kapcsolatával, majd megnyitja a **Nyomtatás indítása** képernyőt (szín → tálca, szintezés, timelapse).

A 3D Slicer „Küldés a CC2-re” gombja így hívja:

```java
Intent i = new Intent("hu.tamas.cc2tavvezerlo.action.NYOMTATAS")
    .setPackage("hu.tamas.cc2tavvezerlo")
    .putExtra(Intent.EXTRA_STREAM, uri)                               // a MegosztasProvider content:// URI-ja
    .putExtra("hu.tamas.cc2tavvezerlo.extra.NEV", nev)                // pl. ECC2_0.4_kocka_PLA_0.2_0h25m.gcode
    .putExtra("hu.tamas.cc2tavvezerlo.extra.INDITAS", true)           // false = „Csak feltöltés”
    .putExtra("hu.tamas.cc2tavvezerlo.extra.REKESZ_SZERINT", true)    // T0–T3 = 1–4. rekesz → n. szín → n. tálca
    .putExtra("hu.tamas.cc2tavvezerlo.extra.FORRAS", "3D Slicer")
    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
i.setClipData(ClipData.newRawUri("", uri));                           // az olvasási jog átadásához
```

Fontos részletek:
- **Data mező nélkül** kell küldeni (a fájl az `EXTRA_STREAM`-ben van). A Távvezérlő intent-szűrője nem tartalmaz `<data>` elemet, ezért `setData`/`setDataAndType` esetén nem illeszkedne.
- Hogy telepítve van-e a fogadó oldal: `getPackageManager().queryIntentActivities(i, 0)` nem üres (Android 11+ alatt ehhez a manifestbe `<queries><package android:name="hu.tamas.cc2tavvezerlo"/></queries>` kell).
- A `REKESZ_SZERINT` miatt a Távvezérlő alapból az n. színhez az 1. CANVAS n. tálcáját javasolja (ha nem üres), a felhasználó ott még átállíthatja.
- Ha a Távvezérlő épp nem futott, magától elindul; a kapcsolódásra legfeljebb 15 s-ot vár, és utána lekéri a fájl színeit.
- A 3D Slicer CC2-lapja ilyenkor **nem kapcsolódik** a nyomtatóhoz. A tálcalista és a slotMap a Távvezérlő indítás képernyőjére kerül, ezért a 3D Slicer saját tálcaválasztóját ebben az útban ki kell hagyni.

**Tartalék (3.): ha a Távvezérlő nincs telepítve – rövid kapcsolat.**
Maradhat a mostani saját kliens, de:
- csak a CC2-lap megnyitásakor kapcsolódjon, és bontsa a kapcsolatot a lap bezárásakor, valamint sikeres feltöltés vagy indítás után (pár másodperc múlva);
- ne kapcsolódjon újra magától a háttérben;
- a **„Csak feltöltés”** ne nyisson MQTT-kapcsolatot egyáltalán: a HTTP-feltöltéshez (`PUT /upload`, `X-Token` = hozzáférési kód) nem kell;
- „too many clients” hibánál értelmes magyar üzenet: „A nyomtatóhoz már 4 program kapcsolódik (pl. Távvezérlő, kijelző, ElegooSlicer). Zárj be egyet, és próbáld újra.”

**Felület:** a „Küldés a CC2-re” gomb automatikusan az 1. utat használja, ha a Távvezérlő telepítve van. Ha nincs, a 3. utat, és ezt egy sor jelzi is (pl. „A CC2-Távvezérlő nincs telepítve – közvetlen kapcsolat”).

### 3. Kétszer van meg ugyanaz a CC2-kliens kód (karbantartás) – az 1. úttal kisebb a jelentősége
A `cc2/` mappa (`Cc2Client.kt`, `MqttLite.kt`, `Feltolto.kt`, `Json.kt`, `Szovegek.kt`, kb. 1500 sor) a CC2-Távvezérlő `mag/` mappájának másolata. Ez most rendben van, de **ha a Távvezérlőben javítunk valamit** (például ilyen volt a `tool_head` javítás a v1.0.27-ben), azt itt is meg kell csinálni.

**Javaslat:** a fájlok fejlécébe egy megjegyzés: „Másolat: nincsmega71/CC2-Tavvezerlo app/…/mag/, verzió v1.0.27”. Így később látszik, melyik állapotból jött. Mivel a fő út ezentúl a Távvezérlőn megy át, a másolat csak a tartalék úthoz kell. Ha bonyolult, a tartalékból elég a „Csak feltöltés” is (az csak a `Feltolto` HTTP-részét igényli).

### 4. A `Feltolto` letöltő része nem működne ebben az appban (most nincs használva)
Az app manifestje `usesCleartextTraffic="false"`. A feltöltés nyers `Socket`-tel megy, ezért működik. A másolt **letöltő** függvény (`GET http://<ip>/download`) viszont `HttpURLConnection`-t használ, és ezt az Android titkosítatlan HTTP-nél letiltja. Jelenleg semmi nem hívja. Vagy törölni kell, vagy ha később kell, a nyomtató IP-jére `network_security_config` kivételt adni.

---

## Ami még hátra van

- **Valódi próbanyomtatás még mindig nem volt.** Javasolt sorrend:
  1. 20 mm-es kocka, egyszínű, támasz nélkül, „Csak feltöltés”, majd indítás a Távvezérlőből, a gép mellett;
  2. ugyanez a 3D Slicer „Küldés a CC2-re” gombjával (a Távvezérlő 3.2-n keresztül), majd a Távvezérlő bezárásával a tartalék út is;
  3. kétszínű próba: ellenőrizni, hogy a Távvezérlő és a nyomtató kijelzője is mutatja-e a két színt (`color_map`), és jó tálcából húz-e.
- A többszínű nyomtatás lassúsága (színváltási sorrend optimalizálása) külön fejlesztési lépés marad.

---

## Megoldás – 3D Slicer 3.9.1

| Pont | Állapot | Megoldás |
|---|---|---|
| 1. Hiányzó tálca csendben kimarad | ✅ | A felület és a `Cc2Kuldo` is ellenőrzi: minden használt `t`-hez kell létező, nem üres tálca, különben nem indít, és megnevezi a rekeszt. Dupla kiosztás is tiltja az indítást. |
| 2. Fő út: átadás a Távvezérlőnek | ✅ | `NYOMTATAS` intent data nélkül, `EXTRA_STREAM` + ClipData + olvasási jog, `NEV`, `INDITAS`, `REKESZ_SZERINT=true`, `FORRAS="3D Slicer"`; `<queries>` a manifestben; telepítettség: `queryIntentActivities`. Ilyenkor nincs saját kapcsolat és tálcaválasztó. |
| 2. Tartalék: rövid kapcsolat | ✅ | Kapcsolódás a lap megnyitásakor; bontás bezáráskor, `onStop`-ban és sikeres küldés után 3 s-mal; sikertelen kapcsolódás után nincs háttér-újrapróbálás. „Csak feltöltés” MQTT nélkül. Magyar „4 program” üzenet. |
| 3. Kétszeres kliens-kód | ✅ jelölve | Fejléc minden másolt fájlban: forrásútvonal, v1.0.27 (27f6554), a 3.2-ben (ac526ce) változatlan – ellenőrizve diffel. |
| 4. Letöltő rész | ✅ törölve | A `Letolto` kikerült a `Feltolto.kt` másolatából. |
