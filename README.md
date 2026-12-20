# Univerzal Slicer (korábban Modellnéző 3D Pro)

Offline 3D-modell-nézegető Androidra: STL, OBJ, 3MF, PLY, OFF, AMF, GLB/glTF, STEP, IGES, BREP, FBX, DAE, 3DS, VTK. Mérés, metszet, konvertálás, mentés.
**3.7.0-tól:** szeletelő az Elegoo Centauri Carbon 2-höz (próbaváltozat, lásd `VALTOZASOK.md`).

**Letöltés:** a repó **Releases** oldalán → `3D_Slicer_3.7.0.apk`.

| Mappa / fájl | Tartalom |
|---|---|
| `app/` | Az Android-projekt (Gradle). Java-héj + a webes nézegető (`app/src/main/assets`) |
| `szeleteles/` | A szeletelő képernyő forrása (esbuild → `app/src/main/assets/szeletel/`) |
| `motorproba/` | A three-slicer motor összevetése az ElegooSlicerrel |
| `teszt/referencia/` | ElegooSlicer referencia G-code-ok, 3MF-ek és saját profilok |
| `VALTOZASOK.md` | Mi változott a 3.5.1-hez képest |
| `ATNEZES.md` | Az eredeti 3.5.1 átnézése és emulátoros tesztje |
| `apk/eredeti/` | Az eredeti Modellnéző 3D Pro 3.5.1 APK |
| `teszt/` | Emulátoros füstteszt és tesztmodellek |
| `eszkozok/assets_javitas.py` | A webes rész javításai (dokumentáció) |
| `.github/workflows/emulator-teszt.yml` | Build → teszt Android 14 emulátoron → kiadás |

## Build és teszt

Minden pushra, ami az `app/` vagy `teszt/` mappát érinti, a GitHub Actions:
1. lebuildeli és aláírja az APK-t,
2. Android 14 emulátoron telepíti, megnyit vele két STL-t (az egyiket `application/octet-stream` típussal a már futó appba), ellenőrzi az intent-szűrőt és a példányszámot,
3. a képeket és logokat a **`teszt-eredmeny`** ágra teszi (`OSSZEFOGLALO.txt`),
4. ha minden sikeres, kiadja a **Releases** oldalra.

Kézzel is indítható: **Actions → Build és emulátoros teszt → Run workflow**.

## Aláírás

Ha be vannak állítva a `KEYSTORE_BASE64` és `KEYSTORE_PASSWORD` repó-titkok (Settings → Secrets and variables → Actions), mindig ugyanazzal a kulccsal ír alá, így a frissítések a meglévő app fölé települnek. Ha nincsenek beállítva, minden buildhez ideiglenes kulcs készül, és frissítés előtt az előző verziót törölni kell.
