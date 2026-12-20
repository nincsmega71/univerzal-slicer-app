// Univerzal Slicer – Nyomtató lap (Műhely → Fájl és beállítások → Nyomtató):
// gép kiválasztása (beépített / letöltött / egyedi), tálcatípus, egyedi gép adatai, OrcaSlicer-profil letöltése.
const KULDES_NEV = { moonraker: 'Klipper (Moonraker)', prusalink: 'PrusaLink', octoprint: 'OctoPrint' }
import { tar, gepLista, listaUrit, aktivGep, gepCsomag, gepAsztal, talcaTipus, TALCA_TIPUSOK, gepCimke, CC2_AZON } from './gep.js'
import { profilIndex, feloldott, peldany, illik, asztalMeret } from './profil.js'

const $ = s => document.querySelector(s)
const F = window.FormaAndroid
function uzen(t, ms = 4000) { const u = $('#uzenet'); u.textContent = t; u.hidden = false; clearTimeout(uzen.t); uzen.t = setTimeout(() => { u.hidden = true }, ms) }
const opt = (sel, v, t, csoport) => { const o = document.createElement('option'); o.value = v; o.textContent = t; (csoport || sel).appendChild(o); return o }

let lista = []
async function gyartokRajz() {
  lista = await gepLista()
  const akt = await aktivGep()
  const gy = [...new Set(lista.map(g => g.gyarto))]
  $('#gyarto').innerHTML = ''
  for (const n of gy.filter(n => n !== 'Egyedi')) opt($('#gyarto'), n, n)
  if (gy.includes('Egyedi')) opt($('#gyarto'), 'Egyedi', 'Egyedi gép')
  $('#gyarto').value = akt.gyarto
  gepekRajz(akt.azon)
}
function gepekRajz(azon) {
  const sel = $('#gep'); sel.innerHTML = ''
  for (const g of lista.filter(g => g.gyarto === $('#gyarto').value)) opt(sel, g.azon, g.nev + (g.egyedi ? '' : ` · ${String(g.fuvoka).replace('.', ',')} mm`) + (g.letoltott ? ' (letöltött)' : ''))
  if (azon && [...sel.options].some(o => o.value === azon)) sel.value = azon
  valasztas()
}
async function valasztas() {
  const g = lista.find(x => x.azon === $('#gep').value); if (!g) return
  tar.set('gep', g.azon); tar.set('gepCimke', gepCimke(g))
  $('#fejAl').textContent = gepCimke(g)
  let P = null
  try { P = await gepCsomag(g) } catch (e) { uzen('A gép profilja nem tölthető be: ' + e.message, 8000); return }
  const a = gepAsztal(P.gep)
  const adat = [
    ['Asztal', `${a.szel} × ${a.mely} × ${a.mag} mm`],
    ['Fúvóka', `${[].concat(P.gep.nozzle_diameter)[0]} mm`],
    ['Firmware', String(P.gep.gcode_flavor || '–')],
    ['Tálcák (szálak)', String(g.talcak || 1)],
    ['Nyomtatási beállítások', String(Object.keys(P.folyamatok).length)],
    ['Szálprofilok', String(Object.keys(P.szalak).length)],
    ['Küldés', g.meghajto === 'elegoo_cc2' ? 'Wi-Fi, közvetlenül (MQTT + HTTP)' : g.kuldes ? `Wi-Fi: ${KULDES_NEV[g.kuldes]} · mentés / megosztás` : 'mentés fájlba / megosztás'],
    ['Forrás', g.forras || ''],
  ]
  $('#gepAdat').innerHTML = adat.map(([k, v]) => `<dt>${k}</dt><dd>${v.replace(/</g, '&lt;')}</dd>`).join('')
  // tálcatípus
  const tt = $('#talcaTipus'); tt.innerHTML = ''
  for (const [v, t] of TALCA_TIPUSOK) opt(tt, v, t)
  tt.value = talcaTipus(P.gep)
  // egyedi gép
  $('#egyediLap').hidden = !g.egyedi
  if (g.egyedi) {
    const e = tar.get('egyedi.' + g.azon, null) || {}
    const alap = await (await fetch(`szeletel/gepek/${g.azon}.json`)).json()
    const aa = asztalMeret(alap.gep.printable_area)
    $('#egX').value = e.x ?? aa?.szel ?? 250; $('#egY').value = e.y ?? aa?.mely ?? 250; $('#egZ').value = e.z ?? parseFloat([].concat(alap.gep.printable_height)[0]) ?? 250
    $('#egFuvoka').value = String(e.fuvoka ?? parseFloat([].concat(alap.gep.nozzle_diameter)[0]) ?? 0.4)
    $('#egStart').value = e.start ?? alap.gep.machine_start_gcode ?? ''
    $('#egEnd').value = e.end ?? alap.gep.machine_end_gcode ?? ''
  }
}
function egyediMent() {
  const azon = $('#gep').value
  tar.set('egyedi.' + azon, { x: +$('#egX').value, y: +$('#egY').value, z: +$('#egZ').value, fuvoka: +$('#egFuvoka').value, start: $('#egStart').value, end: $('#egEnd').value })
  valasztas()
}

// ------------------------------------------------------------------ letöltés az OrcaSlicer profiljaiból
const ORCA = 'https://raw.githubusercontent.com/SoftFever/OrcaSlicer/main/resources/profiles/'
const ORCA_GYARTOK = ['Afinia', 'Anker', 'Anycubic', 'Artillery', 'BBL', 'BIQU', 'Comgrow', 'Creality', 'Cubicon', 'Dremel', 'Elegoo', 'Eryone', 'FLSun', 'Flashforge', 'FlyingBear', 'Geeetech', 'InfiMech', 'Kingroon', 'LONGER', 'Lulzbot', 'Mellow', 'Phrozen', 'Prusa', 'Qidi', 'Raise3D', 'Ratrig', 'Snapmaker', 'Sovol', 'Tronxy', 'TwoTrees', 'UltiMaker', 'Volumic', 'Voron', 'Voxelab', 'Vzbot', 'Wanhao']
const enc = p => p.split('/').map(encodeURIComponent).join('/')
let letoltesVar = null
window.letoltesKesz = (ok, hibak) => { const v = letoltesVar; letoltesVar = null; v?.({ ok, hibak: JSON.parse(hibak || '[]') }) }
/** Fájlok letöltése (a Java héj tölti le, mi a /letoltes/<i>.json címről olvassuk). */
async function letolt(urlek) {
  if (!F?.letoltes) throw new Error('A letöltés csak az Android appban működik.')
  const kesz = new Promise(r => { letoltesVar = r })
  F.letoltes(JSON.stringify(urlek))
  const { hibak } = await kesz
  const ki = []
  for (let i = 0; i < urlek.length; i++) {
    if (hibak.includes(i)) { ki.push(null); continue }
    try { ki.push(await (await fetch(`letoltes/${i}.json`, { cache: 'no-store' })).json()) } catch { ki.push(null) }
  }
  return ki
}
let gyartoIndex = null, gyartoNev = ''
async function lGyartoValaszt() {
  const gy = $('#lGyarto').value; $('#lGep').innerHTML = ''; $('#lGep').disabled = true; $('#letolt').disabled = true
  if (!gy) return
  $('#letoltAllapot').textContent = `${gy}: géplista letöltése…`
  try {
    ;[gyartoIndex] = await letolt([ORCA + enc(gy + '.json')]); gyartoNev = gy
    if (!gyartoIndex) throw new Error('nem érhető el')
    const gepek = (gyartoIndex.machine_list || []).map(m => m.name).filter(n => /nozzle/i.test(n)).sort()
    for (const n of gepek) opt($('#lGep'), n, n)
    $('#lGep').disabled = !gepek.length; $('#letolt').disabled = !gepek.length
    $('#letoltAllapot').textContent = `${gepek.length} gép.`
  } catch (e) { $('#letoltAllapot').textContent = 'Hiba: ' + e.message }
}
async function gepLetolt() {
  const gepNev = $('#lGep').value; if (!gepNev || !gyartoIndex) return
  $('#letolt').disabled = true
  const allapot = t => { $('#letoltAllapot').textContent = t }
  try {
    const ut = l => ORCA + enc(gyartoNev + '/' + l.sub_path)
    const mind = [...(gyartoIndex.machine_list || []), ...(gyartoIndex.process_list || [])]
    const hol = new Map(mind.map(l => [l.name, l]))
    // gépprofil öröklési lánca
    const gepek = []
    for (let n = gepNev, k = 0; n && k < 12; k++) {
      const l = hol.get(n); if (!l) break
      allapot(`Gépprofil: ${n}…`)
      const [p] = await letolt([ut(l)]); if (!p) throw new Error('nem tölthető le: ' + n)
      gepek.push(p); n = p.inherits
    }
    // nyomtatási beállítások (mind; a feloldás után szűrünk)
    const proc = gyartoIndex.process_list || []
    allapot(`Nyomtatási beállítások letöltése (${proc.length})…`)
    const procJson = (await letolt(proc.map(ut))).filter(Boolean)
    const idx = profilIndex([...gepek, ...procJson])
    const gy = new Map()
    const gep = feloldott(idx, gepNev, gy)
    const folyamatok = {}
    for (const p of procJson) {
      if (!peldany(p)) continue
      const f = feloldott(idx, p.name, gy)
      if ((f.compatible_printers?.length || f.compatible_printers_condition) && illik(f, gep)) { const c = { ...f }; delete c.compatible_printers; delete c.compatible_printers_condition; folyamatok[p.name] = c }
    }
    if (!Object.keys(folyamatok).length) throw new Error('nincs a géphez illő nyomtatási beállítás')
    // szálprofilok: az általános (Generic) profilok a beépített egyedi gépből
    const alapCsomag = await (await fetch('szeletel/gepek/mymarlin_0_4_nozzle.json')).json()
    const azon = 'l_' + gepNev.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
    const csomag = { gep, folyamatok, szalak: alapCsomag.szalak, sajat: [], alap: alapCsomag.alap, forras: `OrcaSlicer ${gyartoNev} (letöltve ${new Date().toISOString().slice(0, 10)})` }
    F.gepMent(azon, JSON.stringify(csomag))
    const a = asztalMeret(gep.printable_area)
    let le = []
    try { const r = await fetch('sajatgepek/index.json', { cache: 'no-store' }); if (r.ok) le = (await r.json()).gepek || [] } catch { }
    le = le.filter(g => g.azon !== azon)
    le.push({ azon, gyarto: gyartoNev === 'BBL' ? 'Bambu Lab' : gyartoNev, nev: gepNev.replace(/ \(?\d+(\.\d+)? ?nozzle\)?$/i, '').replace(/^(Bambu Lab|BBL|Qidi|QIDI|Creality|Elegoo|Prusa|Anycubic|Sovol|Flashforge|Voron) /, ''), profil: gepNev, fuvoka: parseFloat([].concat(gep.nozzle_diameter)[0]) || 0.4, talcak: 1, kuldes: String([].concat(gep.gcode_flavor)[0]) === 'klipper' ? 'moonraker' : null, kimenet: 'gcode', meghajto: null, asztal: [a?.szel ?? 0, a?.mely ?? 0, parseFloat([].concat(gep.printable_height)[0]) || 0], forras: csomag.forras })
    F.gepIndexMent(JSON.stringify({ gepek: le }))
    listaUrit()
    allapot(`Kész: ${gepNev} – ${Object.keys(folyamatok).length} nyomtatási beállítás.`)
    tar.set('gep', azon)
    await gyartokRajz(); letoltottRajz()
  } catch (e) { allapot('Hiba: ' + e.message) } finally { $('#letolt').disabled = false }
}
async function letoltottRajz() {
  const el = $('#letoltottLista'); el.innerHTML = ''
  const le = (await gepLista()).filter(g => g.letoltott)
  for (const g of le) {
    const sor = document.createElement('div'); sor.className = 'sor'
    const b = document.createElement('b'); b.className = 'nyujt'; b.textContent = gepCimke(g); sor.appendChild(b)
    const t = document.createElement('button'); t.className = 'masodik kicsiGomb'; t.textContent = 'Törlés'
    t.addEventListener('click', async () => {
      F?.gepTorol?.(g.azon)
      const maradek = le.filter(x => x.azon !== g.azon)
      F?.gepIndexMent?.(JSON.stringify({ gepek: maradek }))
      if (tar.get('gep', '') === g.azon) tar.set('gep', CC2_AZON)
      listaUrit(); await gyartokRajz(); letoltottRajz()
    })
    sor.appendChild(t); el.appendChild(sor)
  }
}

addEventListener('DOMContentLoaded', async () => {
  $('#vissza').addEventListener('click', () => F?.closeSlicer ? F.closeSlicer() : history.back())
  $('#gyarto').addEventListener('change', () => gepekRajz())
  $('#gep').addEventListener('change', valasztas)
  $('#talcaTipus').addEventListener('change', () => { tar.set('talcaTipus', $('#talcaTipus').value); uzen('Tálcatípus: ' + $('#talcaTipus').selectedOptions[0].textContent) })
  for (const id of ['#egX', '#egY', '#egZ', '#egFuvoka', '#egStart', '#egEnd']) $(id).addEventListener('change', egyediMent)
  for (const g of ORCA_GYARTOK) opt($('#lGyarto'), g, g === 'BBL' ? 'Bambu Lab (BBL)' : g)
  $('#lGyarto').addEventListener('change', lGyartoValaszt)
  $('#letolt').addEventListener('click', gepLetolt)
  if (!F?.letoltes) $('#letoltInfo').textContent += ' A letöltés csak az Android appban működik.'
  await gyartokRajz(); letoltottRajz()
})
