// Gépcsomagok építése az OrcaSlicer profiljaiból (resources/profiles), a beépített népszerű gépekhez.
// Használat: node eszkozok/gepcsomag.mjs <OrcaSlicer/resources/profiles mappa>
// Kimenet: szeleteles/gepek/<azonosító>.json (gep / folyamatok / szalak / alap) + szeleteles/gepek/index.json
// A CC2 a gyári ElegooSlicer-profilokból (szeleteles/cc2_profilok.json) jön, nem innen.
import fs from 'node:fs'
import path from 'node:path'
import { profilIndex, feloldott, peldany, illik, asztalMeret } from '../szeleteles/src/profil.js'

const FORRAS = process.argv[2]
if (!FORRAS) { console.error('Használat: node eszkozok/gepcsomag.mjs <OrcaSlicer/resources/profiles>'); process.exit(1) }
const KI = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../szeleteles/gepek')
fs.mkdirSync(KI, { recursive: true })

// beépített gépek: [gyártó mappa, gépprofil neve, megjelenő név]
export const GEPEK = [
  ['Elegoo', 'Elegoo Centauri Carbon 0.4 nozzle', 'Centauri Carbon'],
  ['Elegoo', 'Elegoo Neptune 4 0.4 nozzle', 'Neptune 4'],
  ['Elegoo', 'Elegoo Neptune 4 Pro 0.4 nozzle', 'Neptune 4 Pro'],
  ['BBL', 'Bambu Lab A1 0.4 nozzle', 'A1'],
  ['BBL', 'Bambu Lab A1 mini 0.4 nozzle', 'A1 mini'],
  ['BBL', 'Bambu Lab P1S 0.4 nozzle', 'P1S'],
  ['BBL', 'Bambu Lab X1 Carbon 0.4 nozzle', 'X1 Carbon'],
  ['Creality', 'Creality K1C 0.4 nozzle', 'K1C'],
  ['Creality', 'Creality K1 Max (0.4 nozzle)', 'K1 Max'],
  ['Creality', 'Creality K2 Plus 0.4 nozzle', 'K2 Plus'],
  ['Creality', 'Creality Ender-3 V3 SE 0.4 nozzle', 'Ender-3 V3 SE'],
  ['Creality', 'Creality Ender-3 V3 KE 0.4 nozzle', 'Ender-3 V3 KE'],
  ['Prusa', 'Prusa MK4S 0.4 nozzle', 'MK4S'],
  ['Prusa', 'Prusa CORE One 0.4 nozzle', 'CORE One'],
  ['Prusa', 'Prusa MINI 0.4 nozzle', 'MINI'],
  ['Anycubic', 'Anycubic Kobra 3 0.4 nozzle', 'Kobra 3'],
  ['Anycubic', 'Anycubic Kobra S1 0.4 nozzle', 'Kobra S1'],
  ['Sovol', 'Sovol SV06 0.4 nozzle', 'SV06'],
  ['Sovol', 'Sovol SV08 0.4 nozzle', 'SV08'],
  ['Qidi', 'Qidi Q1 Pro 0.4 nozzle', 'Q1 Pro'],
  ['Qidi', 'Qidi X-Plus 3 0.4 nozzle', 'X-Plus 3'],
  ['Flashforge', 'Flashforge Adventurer 5M 0.4 Nozzle', 'Adventurer 5M'],
  ['Flashforge', 'Flashforge AD5X 0.4 nozzle', 'AD5X'],
  ['Snapmaker', 'Snapmaker U1 (0.4 nozzle)', 'U1'],
  ['Voron', 'Voron 2.4 300 0.4 nozzle', 'Voron 2.4 300'],
  ['Custom', 'MyKlipper 0.4 nozzle', 'Egyedi gép – Klipper'],
  ['Custom', 'MyMarlin 0.4 nozzle', 'Egyedi gép – Marlin'],
]
// több szálas egységgel szerelhető gépek (AMS, CFS, IFS, ACE): ennyi tálca választható
const TALCAK = { 'Bambu Lab A1 0.4 nozzle': 4, 'Bambu Lab A1 mini 0.4 nozzle': 4, 'Bambu Lab P1S 0.4 nozzle': 4, 'Bambu Lab X1 Carbon 0.4 nozzle': 4, 'Creality K2 Plus 0.4 nozzle': 4, 'Flashforge AD5X 0.4 nozzle': 4, 'Anycubic Kobra 3 0.4 nozzle': 4, 'Anycubic Kobra S1 0.4 nozzle': 4, 'Snapmaker U1 (0.4 nozzle)': 4 }
// hálózati küldés: a gép gyári, nyílt felülete (null: zárt protokoll – mentés / megosztás, vagy kézzel választott OctoPrint/Moonraker)
const KULDES = {
  'Elegoo Neptune 4 0.4 nozzle': 'moonraker', 'Elegoo Neptune 4 Pro 0.4 nozzle': 'moonraker', 'Snapmaker U1 (0.4 nozzle)': 'moonraker',
  'Sovol SV08 0.4 nozzle': 'moonraker', 'Qidi Q1 Pro 0.4 nozzle': 'moonraker', 'Qidi X-Plus 3 0.4 nozzle': 'moonraker',
  'Voron 2.4 300 0.4 nozzle': 'moonraker', 'MyKlipper 0.4 nozzle': 'moonraker',
  'Prusa MK4S 0.4 nozzle': 'prusalink', 'Prusa CORE One 0.4 nozzle': 'prusalink', 'Prusa MINI 0.4 nozzle': 'prusalink',
  'MyMarlin 0.4 nozzle': 'octoprint',
}
// szerszámváltós gépek (minden szálnak saját fúvókája van): nincs öblítés színváltáskor
const SZERSZAMVALTO = { 'Snapmaker U1 (0.4 nozzle)': true }
const GYARTO_NEV = { BBL: 'Bambu Lab', Qidi: 'QIDI', Custom: 'Egyedi' }

const jsonok = dir => {
  const ki = []
  if (!fs.existsSync(dir)) return ki
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) ki.push(...jsonok(p))
    else if (e.name.endsWith('.json')) { try { ki.push(JSON.parse(fs.readFileSync(p, 'utf8'))) } catch { /* hibás fájl */ } }
  }
  return ki
}
const cc2 = JSON.parse(fs.readFileSync(path.resolve(KI, '../cc2_profilok.json'), 'utf8'))
const lib = jsonok(path.join(FORRAS, 'OrcaFilamentLibrary'))
const azon = n => n.toLowerCase().replace(/\(|\)/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
const index = [{ azon: 'elegoo_centauri_carbon_2_0_4_nozzle', gyarto: 'Elegoo', nev: 'Centauri Carbon 2', profil: 'Elegoo Centauri Carbon 2 0.4 nozzle', fuvoka: 0.4, talcak: 4, kimenet: 'gcode', meghajto: 'elegoo_cc2', asztal: [256, 256, 256], beepitett: true, forras: 'ElegooSlicer (gyári)' }]
const gyartoCache = new Map()
for (const [mappa, gepNev, rovid] of GEPEK) {
  if (!gyartoCache.has(mappa)) {
    const sajat = [...jsonok(path.join(FORRAS, mappa, 'machine')), ...jsonok(path.join(FORRAS, mappa, 'process')), ...jsonok(path.join(FORRAS, mappa, 'filament'))]
    gyartoCache.set(mappa, { idx: profilIndex([...lib, ...sajat]), sajat })
  }
  const { idx, sajat } = gyartoCache.get(mappa)
  const gy = new Map()
  const gep = feloldott(idx, gepNev, gy)
  if (!gep) { console.error('NINCS GÉP:', gepNev); continue }
  const folyamatok = {}, szalak = {}
  for (const p of sajat) {
    if (!peldany(p)) continue
    if (p.type === 'process') { const f = feloldott(idx, p.name, gy); if (illik(f, gep) && (f.compatible_printers?.length || f.compatible_printers_condition)) folyamatok[p.name] = f }
    if (p.type === 'filament') { const f = feloldott(idx, p.name, gy); if ((f.compatible_printers?.length || f.compatible_printers_condition) && illik(f, gep)) szalak[p.name] = f }
  }
  // ha a gyártónál nincs a géphez kötött szál: az Orca általános könyvtár alap szálai
  if (!Object.keys(szalak).length) {
    for (const n of ['Generic PLA @System', 'Generic PLA+ @System', 'Generic PETG @System', 'Generic ABS @System', 'Generic ASA @System', 'Generic TPU @System', 'Generic PLA-CF @System', 'Generic PETG-CF @System', 'Generic PA @System', 'Generic PC @System']) {
      const f = idx.get(n) ? feloldott(idx, n, gy) : null
      if (f) szalak[n] = f
    }
  }
  for (const coll of [szalak, folyamatok]) for (const k of Object.keys(coll)) { coll[k] = { ...coll[k] }; delete coll[k].compatible_printers; delete coll[k].compatible_printers_condition }
  const a = asztalMeret(gep.printable_area)
  const id = azon(gepNev)
  const csomag = { gep, folyamatok, szalak, sajat: [], alap: cc2.alap, forras: `OrcaSlicer ${mappa} profilok` }
  fs.writeFileSync(path.join(KI, id + '.json'), JSON.stringify(csomag))
  const fuvoka = parseFloat([].concat(gep.nozzle_diameter)[0]) || 0.4
  index.push({ azon: id, gyarto: GYARTO_NEV[mappa] || mappa, nev: rovid, profil: gepNev, fuvoka, talcak: TALCAK[gepNev] || 1, szerszamvalto: !!SZERSZAMVALTO[gepNev], kuldes: KULDES[gepNev] || null, kimenet: 'gcode', meghajto: null, egyedi: mappa === 'Custom', asztal: [a?.szel ?? 0, a?.mely ?? 0, +[].concat(gep.printable_height)[0] || 0], beepitett: true, forras: 'OrcaSlicer' })
  console.log(id.padEnd(40), 'folyamat', String(Object.keys(folyamatok).length).padStart(3), 'szál', String(Object.keys(szalak).length).padStart(3), (fs.statSync(path.join(KI, id + '.json')).size / 1024).toFixed(0) + ' KB', a && `${a.szel}×${a.mely}`)
}
fs.writeFileSync(path.join(KI, 'index.json'), JSON.stringify({ forras: 'OrcaSlicer resources/profiles (AGPL-3.0) + ElegooSlicer (CC2)', gepek: index }, null, 1))
console.log('gép:', index.length)
