# Szeletelő képernyő (3D Slicer 3.7.0)

- `src/fo.js` – a képernyő (modell beolvasása, beállítások, rétegelőnézet, mentés/megosztás)
- `src/munkas.js` – háttérszál: three-slicer WASM-motor + utófeldolgozás
- `src/utofeldolgozas.js` – időbecslés (±3,5% az ElegooSlicerhez képest), `M73 P/R`, fejléc, 144×144 PNG előnézet, adaptív szintezés
- `src/modell.js` – STL / 3MF (ElegooSlicer-projekt is: pozíció, alkatrészenkénti szál, projektbeállítások)
- `cc2_profilok.json` – az ElegooSlicer 1.5.3.5 CC2 0.4 profiljai feloldva (gép, 6 folyamat, 37 szál + Tamás saját profiljai)

## Összeállítás
```
npm ci
npm run build      # → app/src/main/assets/szeletel/ és szeletel.html
```

## Profilok frissítése
```
python3 ../eszkozok/cc2_profilok.py <ElegooSlicer profiles mappa> ../teszt/referencia/sajat_profilok cc2_profilok.json
python3 ../eszkozok/cc2_alapertekek.py cc2_profilok.json cc2_profilok.json <referencia CONFIG_BLOCK JSON-ok…>
```
A profilok forrása: az ElegooSlicer telepített rendszerprofiljai (`%APPDATA%\ElegooSlicer\system`), kiegészítve a GitHub v1.5.3.5 kiadással.
Az Orca alapértékek a referencia G-code-ok `CONFIG_BLOCK`-jából jönnek (`eszkozok/config2json.py`).

Licenc: a `three-slicer` motor AGPL-3.0, ezért ez a rész is AGPL-3.0.
