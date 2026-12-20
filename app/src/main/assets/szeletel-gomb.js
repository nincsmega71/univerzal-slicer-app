// Univerzal Slicer – „Szeletelés” gomb a nézegető fejlécében, és a „Nyomtató” menüpont a Műhely → Fájl és beállítások alatt.
// A nézegetőben utoljára megnyitott fájlokat megjegyzi, és átadja a szeletelőnek.
(function () {
  var utolso = ''
  function becsomagol() {
    var eredeti = window.receiveFiles
    if (typeof eredeti !== 'function' || eredeti.__szeletel) return typeof eredeti === 'function'
    var uj = function (b64) { utolso = b64; return eredeti.apply(this, arguments) }
    uj.__szeletel = true
    window.receiveFiles = uj
    return true
  }
  if (!becsomagol()) { var n = 0, t = setInterval(function () { if (becsomagol() || ++n > 100) clearInterval(t) }, 100) }
  function inditas() {
    var g = document.getElementById('szeletelGomb')
    if (!g) return
    if (!window.FormaAndroid || !window.FormaAndroid.openSlicer) { g.hidden = true; return }
    g.addEventListener('click', function () { window.FormaAndroid.openSlicer(utolso) })
    // 3.10: G-code vizsgáló (külön lap)
    var v = document.getElementById('vizsgaloGomb')
    if (v) { if (!window.FormaAndroid.openVizsgalo) v.hidden = true; else v.addEventListener('click', function () { window.FormaAndroid.openVizsgalo('') }) }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', inditas); else inditas()

  // ---- Műhely → Fájl és beállítások → Nyomtató (a Nyomtató lap külön ablakban nyílik)
  function nyomtatoCimke() {
    try { var v = localStorage.getItem('szelet.gepCimke'); return v ? JSON.parse(v) : 'Elegoo Centauri Carbon 2 (0,4)' } catch (e) { return '' }
  }
  function menuBeszur() {
    if (!window.FormaAndroid || !window.FormaAndroid.openNyomtato) return
    var fejek = document.querySelectorAll('h3')
    for (var i = 0; i < fejek.length; i++) {
      var h = fejek[i]
      if (h.textContent.trim() !== 'Fájl és beállítások') continue
      var minta = h.nextElementSibling
      if (!minta || minta.id === 'nyomtatoMenu' || minta.tagName !== 'BUTTON') continue
      var b = minta.cloneNode(true)
      b.id = 'nyomtatoMenu'; b.removeAttribute('data-act'); b.classList.remove('on')
      var cim = b.querySelector('span'); if (cim) cim.textContent = 'Nyomtató'
      var al = b.querySelector('small'); if (!al) { al = document.createElement('small'); if (cim) cim.after(al) }
      al.textContent = nyomtatoCimke()
      h.after(b)
    }
  }
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('#nyomtatoMenu')
    if (!b) return
    e.preventDefault(); e.stopPropagation()
    window.FormaAndroid.openNyomtato()
  }, true)
  new MutationObserver(menuBeszur).observe(document.documentElement, { childList: true, subtree: true })
  // visszatéréskor frissül a gép neve
  document.addEventListener('visibilitychange', function () { var m = document.getElementById('nyomtatoMenu'); if (m && !document.hidden) { var al = m.querySelector('small'); if (al) al.textContent = nyomtatoCimke() } })
})()

// ---- Műhely → Használat és formátumok: az app használati útmutatója a gyors segítség elé
;(function () {
  var F = [
    ['Az app részei', '<p>Az Univerzal Slicer három lapból áll. A <b>Nézegető</b> (ez a lap) 3D-fájlokat nyit meg, mér, fest és konvertál. A <b>Szeletelő</b> (fejléc → Szeletelés) a modellből nyomtatható G-kódot készít. A <b>G-kód vizsgáló</b> (fejléc → Vizsgáló) egy kész G-kódot mutat meg rétegenként, és a színeit, anyagait módosítja.</p><p>Megnyitható: STL, 3MF, OBJ, PLY, GLB/glTF, STEP, G-kód. Fájlt a Megnyitás gombbal vagy más appból „Megosztás → Univerzal Slicer” útján adhatsz hozzá.</p>'],
    ['1. Nyomtató kiválasztása', '<p><b>Műhely → Fájl és beállítások → Nyomtató.</b> Először a gyártót, aztán a gépet válaszd. Beépítve megtalálod a legnépszerűbb gépeket (Elegoo, Bambu Lab, Creality, Prusa, Anycubic, Sovol, Snapmaker, QIDI, Flashforge, Voron). A lista alján az <b>Egyedi gép</b> (Klipper vagy Marlin) áll.</p><p>A <b>Tálcatípus</b> minden gépnél választható. Ez szabja meg az első réteg és a tálca hőfokát a szál profilja szerint.</p><p><b>Egyedi gépnél</b> megadhatod az asztal méretét (X, Y, Z), a fúvókát, valamint a saját start és end G-kódodat. Ezeket az app gépenként megjegyzi.</p><p><b>Más gépek letöltése:</b> internetről bármelyik OrcaSlicer gépprofil letölthető. A letöltött gép a beépítettek mellé kerül, és a gép sorában törölhető.</p><p>A kiválasztott gép neve a menüpont alatt látszik. A szeletelő mindig ezzel dolgozik.</p>'],
    ['2. Modell betöltése és elhelyezése', '<p>Nyisd meg a modellt a Nézegetőben, majd koppints a <b>Szeletelés</b> gombra: a modell átkerül a szeletelőbe. Ott a Megnyitás gombbal közvetlenül is betölthetsz STL-t vagy 3MF-et.</p><p>Az asztalrajzon ujjal húzhatod a modellt. A forgatás X, Y, Z tengely körül működik, a <b>Középre</b> gomb az asztal közepére teszi. Ha a modell nem fér el a választott gép asztalán, figyelmeztetést kapsz.</p>'],
    ['3. Szál és nyomtatási beállítás', '<p><b>Folyamat:</b> a rétegmagasság és a minőség (pl. 0,20 mm Standard). A falak száma, a kitöltés, a támasz, a perem és a varrat a részletes beállításokban módosítható.</p><p><b>Szál:</b> minden tálcához (rekeszhez) külön választhatsz anyagot. A filamentválasztóban gyártó, termék és gyári szín szerint keresel (SpoolmanDB). A színt <b>hex kóddal</b> (pl. #FF0000) is beírhatod.</p><p>A beállításokat az app gépenként megjegyzi.</p>'],
    ['4. Több szín – tálcák / CANVAS', '<p>Ha a gép több szálat kezel (pl. CC2 CANVAS, Bambu AMS, AD5X, Snapmaker U1), legfeljebb 4 tálca jelenik meg. A Snapmaker U1 négy külön fejjel dolgozik, ezért ott nincs öblítés: a színváltás csak fejcsere. Egytálcás gépen csak egy szín használható.</p><p>Festett 3MF-nél a modell színei automatikusan a legközelebbi tálcaszínhez rendelődnek, de kézzel átállíthatod őket. Több testből álló modellnél testenként adhatsz meg tálcát.</p><p>A színváltáskor szükséges öblítést az app a színekből becsüli. Egy kis <b>törlőtorony</b> segíti a tiszta színváltást.</p>'],
    ['5. Szeletelés és ellenőrzés', '<p>Koppints a <b>Szeletelés</b> gombra. Utána látod a nyomtatási időt, az anyag mennyiségét és tömegét, valamint a színváltások számát.</p><p>A rétegelőnézetben a csúszkával rétegenként átnézheted az utakat. Az első réteg, a perem és a falak illeszkedése itt jól ellenőrizhető.</p>'],
    ['6. Küldés a nyomtatóra', '<p>Az app a telefon Wi-Fi-jén, a helyi hálózaton küldi a G-kódot – felhő és más app nélkül. A telefon és a nyomtató legyen ugyanazon a hálózaton (távolról Tailscale-lel).</p><p><b>Elegoo Centauri Carbon 2:</b> „Küldés a CC2-re” – IP-cím (és ha kéri, hozzáférési kód); a nyomtatón kapcsold be a LAN Only módot. Kapcsolódás után a tálcákat is kiválaszthatod, és elindíthatod a nyomtatást.</p><p><b>Klipper-gépek</b> (Snapmaker U1, Voron, SV08, Neptune 4, QIDI, egyedi Klipper): „Küldés a nyomtatóra” – elég az IP-cím (Moonraker), API-kulcs csak ha a gép kéri.</p><p><b>Prusa</b> (MK4S, CORE One, MINI): PrusaLink – IP-cím, és API-kulcs vagy felhasználó (maker) + jelszó; a fájl a pendrive-ra kerül.</p><p><b>OctoPrint</b>: IP-cím és API-kulcs.</p><p>A „Próba” gombbal ellenőrizheted a kapcsolatot. Zárt gyári rendszerű gépeknél (Bambu, Anycubic, Creality, Flashforge) a Mentés vagy a Megosztás marad.</p><p>A G-kód vizsgálóból a „Feltöltés a CC2-re” a szeletelőben megadott IP-címre tölt fel; a nyomtatást a gép kijelzőjén indítod.</p>'],
    ['7. G-kód vizsgáló', '<p>Megnyit bármilyen G-kódot, és megmutatja a rétegeket, az időt, az anyagot és a használt szálakat. A színek és az anyagok legördülő listából átírhatók, a módosított fájl új néven menthető.</p>'],
    ['Tippek', '<p>Ha a perem nem válik le jól, vagy az első réteg nem tapad, először a tálcatípust és a szál hőfokait ellenőrizd. Ha egy letöltött gép furcsán viselkedik, a start G-kódját nézd meg a gép saját slicerében is.</p><p>Új verziót a régi törlése nélkül, frissítésként telepíthetsz: a beállítások megmaradnak.</p>']
  ]
  function utmutato() {
    var fejek = document.querySelectorAll('.sheetTop h2')
    for (var i = 0; i < fejek.length; i++) {
      if (fejek[i].textContent.trim() !== 'Gyors segítség') continue
      var top = fejek[i].closest('.sheetTop')
      if (!top || (top.nextElementSibling && top.nextElementSibling.id === 'utmutato')) continue
      var d = document.createElement('div'); d.id = 'utmutato'
      var h = '<h3>Használati útmutató</h3><p style="opacity:.75">Koppints egy fejezetre a kinyitáshoz.</p>'
      for (var j = 0; j < F.length; j++) h += '<details style="margin:6px 0;border:1px solid rgba(127,127,127,.3);border-radius:10px;padding:8px 12px"><summary style="cursor:pointer;font-weight:600">' + F[j][0] + '</summary>' + F[j][1] + '</details>'
      d.innerHTML = h + '<h3 style="margin-top:18px">Nézegető – gyors segítség</h3>'
      top.after(d)
    }
  }
  new MutationObserver(utmutato).observe(document.documentElement, { childList: true, subtree: true })
})()
