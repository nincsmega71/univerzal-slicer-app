// Univerzal Slicer 3.7.0 – „Szeletelés” gomb a nézegető fejlécében.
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
})()
