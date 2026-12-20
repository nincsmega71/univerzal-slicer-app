# Modellnéző 3D Pro 3.5.1 – mélyreható átnézés

Átnézett fájl: `apk/Modellnezo_3D_Pro_3.5.1.apk` (22 MB tömörítve, 48 MB kicsomagolva)
Dátum: 2026-12-17
Módszer: a manifest, az aláírás, a teljes `classes.dex` visszafejtése (androguard), valamint a webes rész (`main.js`, `cad.js`, `index.html`, CSP, licencek) átnézése. Futtatni a GitHub Actions emulátoros teszt tudja, lásd lent.

**Összkép:** gondos, biztonságos felépítésű app. Rosszindulatú kódot nem találtam. A hibák főleg használhatósági jellegűek.

---

## 1. Felépítés

```
┌──────────────────────── Android-héj (classes.dex, ~23 KB) ────────────────────────┐
│ MainActivity                                                                      │
│  ├─ WebView  →  https://appassets.androidplatform.net/index.html                  │
│  │     shouldInterceptRequest:                                                    │
│  │       /local/<UUID>  → a megnyitott fájl (content:// URI), egyszer olvasható   │
│  │       /*.js /*.wasm /*.css /*.html → assets/                                   │
│  ├─ JS-híd „FormaAndroid”: choose, startSave, appendSave, finishSave, savePortable│
│  └─ unavailable(): hibaképernyő, ha a WebView leáll (Offline HTML mentése)        │
└───────────────────────────────────────────────────────────────────────────────────┘
┌──────────────────────── Webes rész (assets/) ─────────────────────────────────────┐
│ main.js (1,5 MB)   Three.js r169, three-mesh-bvh, Manifold, pdf-lib, fflate, Lucide │
│ cad.js + occt-import-js.wasm (7,6 MB)   STEP/IGES/BREP beolvasás workerben        │
│ convert.js + convert.wasm (21 MB)       occt-wasm 5.28 – konvertálás              │
│ draco/, manifold.wasm                   Draco-dekóder, mesh-műveletek             │
│ portable.html (15,6 MB)                 az egész nézegető egy fájlban             │
└───────────────────────────────────────────────────────────────────────────────────┘
```

- Csomag: `hu.forma.modellnezo.mobile`, verzió 3.5.1 (351)
- minSdk 26, targetSdk 34, compileSdk 35, OpenGL ES 3.0 szükséges
- Aláírás: „Modellnezo 3D Pro / Personal build”, RSA 3072, v1 + v2 séma, 2026-12-17 12:13
- Megnyitható formátumok: STL, OBJ, 3MF, PLY, OFF, AMF, GLB/glTF, STEP/STP, IGES/IGS, BREP, FBX, DAE, 3DS, VTK; több STL együtt is
- Funkciók: mérés (CSV-mentés), metszet, befoglaló méretek, konvertálás, PNG/PDF/ZIP/3MF mentése

## 2. Ami jól sikerült

- **Nincs egyetlen engedély sem**, internet sincs. A WebView-ban a hálózat le van tiltva (`setBlockNetworkLoads`), a CSP szigorú (`default-src 'self'`).
- `setAllowFileAccess(false)`, `setAllowContentAccess(false)`, `usesCleartextTraffic=false`, `allowBackup=false`.
- A belső fájlkiszolgáló kiszűri a `..`-t, csak a `/[a-zA-Z0-9._/-]+` mintájú útvonalakat engedi, a `file://` URI-t pedig elutasítja (`valid()`).
- `shouldOverrideUrlLoading` mindig `true`, így semmilyen navigáció nem lehetséges.
- A fájllista base64-kódolt JSON-ként jut át a JS-be, így nincs kódbefecskendezési lehetőség.
- A JS-híd csak mentést tud, a cél mindig felhasználó által választott SAF-hely. 100 MiB-os korlát van, a kiterjesztést ellenőrzi, és szükség esetén átnevezi a fájlt (`checkedSaveTarget`).
- Kezeli, ha a WebView összeomlik (`onRenderProcessGone`), a vissza gomb a webes menükön belül lép vissza (`window.handleBack`), a beállítások `localStorage`-ben maradnak meg.

## 3. Hibák és javaslatok (fontossági sorrendben)

### 3.1 „Megnyitás ezzel” sok fájlnál nem jelenik meg — FONTOS
A VIEW intent-szűrőben nincs `application/octet-stream`, csak a SEND-ben. A fájlkezelők és a Letöltések mappa az STL, STEP és OBJ fájlokat gyakran ilyen típusúnak jelölik, így megosztással működik, közvetlen megnyitással nem.
**Javítás:** a VIEW szűrőbe is `<data android:mimeType="application/octet-stream"/>`. A kiterjesztést a JS (`Pu` lista) úgyis ellenőrzi.

### 3.2 Minden megnyitás új példányt indít — FONTOS
Nincs `launchMode` és `onNewIntent`. Ha a fájlkezelőből egymás után több modellt nyitsz meg, mindegyik saját WebView-t és WASM-modulokat tölt be, ami nagy modelleknél memóriahiányhoz vezet.
**Javítás:** `android:launchMode="singleTask"`, és:
```java
@Override protected void onNewIntent(Intent i) {
    super.onNewIntent(i); setIntent(i);
    if (ready) receive(i);
}
```

### 3.3 Betöltés közben érkező fájl csendben elveszik
A `z3()` a `pA` (foglalt) jelzőnél üzenet nélkül kilép. A natív `sources` táblában a hivatkozás ott marad.
**Javítás:** `if (pA) return so("Még tart az előző betöltés…")`.

### 3.4 Minden fájl csak egyszer olvasható be
`resource()` az első letöltéskor törli az URI-t (`sources.remove`). Ez szándékos, de bármilyen újraolvasás a „Nem olvasható a fájl” hibát adja.

### 3.5 A 100 MiB-os összkorlát kijátszható
Ha a szolgáltató nem adja meg a `_size` értéket (−1), a JS 0-nak veszi, a natív oldal pedig csak fájlonként korlátoz, így akár 40 × 100 MB is bemehet. Ilyenkor üzenet helyett a WebView omlik össze.
**Javítás:** a `MainActivity$1` számlálója legyen közös az egy kérésben érkező fájlokra.

### 3.6 Az Android fájlválasztó mindig mindent mutat
A JS `accept` szűrője (például csak képek a logóhoz) nem jut el az Androidig, mert a `choose()` mindig `*/*`.
**Javítás:** `choose(String mimes)` és `EXTRA_MIME_TYPES`.

### 3.7 Felesleges méret
A `portable.html` (15,6 MB, tömörítve kb. 11 MB) lényegében az összes asset még egyszer, egy fájlba csomagolva. Ezt mentéskor is össze lehetne állítani. A `.wasm` fájlokat érdemes tömörítetlenül tárolni (`noCompress`), mert gyorsabb az indulás.

### 3.8 Háttérben leállított renderelő
Ha a rendszer memóriahiány miatt állítja le a renderelőt (`detail.didCrash() == false`), most hibaképernyő jön. Ilyenkor elég lenne egy `recreate()`.

### 3.9 Apróságok
- Az ikonnév („Modellnéző 3D Pro 3.5.1”) a kezdőképernyőn le lesz vágva. Javaslat: „Modellnéző 3D”.
- Az ikon nem adaptív vektor (`ic_forma.xml`), ezért a One UI keretbe teszi.
- Debug D8 build, nem kicsinyített. Telepítéshez ez nem gond.
- targetSdk 34: oldalról telepítve rendben van, a Play Áruházhoz 35 kellene.

## 4. Emulátoros teszt eredménye (2026-12-17)

Android 14 (API 34, google_apis, x86_64), WebView 113, szoftveres GPU. Képek és logok: a `teszt-eredmeny` ágon.

| Teszt | Eredmény |
|---|---|
| Telepítés | ✅ Sikeres |
| Hidegindítás | ✅ 5,7 s; a beépített „Csapágyház” minta megjelenik (12 test, 49 876 háromszög) |
| STL megnyitása VIEW intenttel (`model/stl`) | ✅ A `kocka.stl` betölt, méretek helyesek: 20,00 × 20,00 × 20,00 mm, 12 háromszög |
| Megjelenik-e a „Megnyitás ezzel” listában, ha a fájl `application/octet-stream`? | ❌ **Nem** (0 találat; `model/stl`-re 9). **A 3.1-es pont igazolva.** |
| SEND intent adb-ről | ⚠️ Nem értékelhető: az `am start` az `EXTRA_STREAM`-et nem teszi át ClipData-ba, így nincs olvasási engedély. Valódi megosztásnál az Android ezt megoldja. Telefonon kell kipróbálni. |
| Két egymás utáni megnyitás | 1 példány. ⚠️ Nem cáfolja a 3.2-t: az adb az app saját taskjába indít. Fájlkezelőből (idegen task) kell kipróbálni. |
| Összeomlás, JS-hiba | ✅ Nincs (a logban lévő `AndroidRuntime` sorok az adb-eszközöktől származnak) |

## 5. Amit nem lehetett ellenőrizni

- A SEND-megosztást és a fájlkezelőből indított többszöri megnyitást valódi telefonon (lásd a 4. pontot).
- Hogy a mentett `portable.html` elindul-e a telefon Chrome-jában (a CSP és a WASM-workerek miatt). Ezt valódi telefonon kell kipróbálni.
