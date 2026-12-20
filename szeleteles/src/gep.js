// A kiválasztott nyomtató (gép) adatai – közös a Nyomtató lappal, a szeletelővel és a vizsgálóval.
// Beépített gépek: szeletel/gepek/index.json (+ CC2: szeletel/cc2_profilok.json); letöltöttek: /sajatgepek/.
import { asztalMeret } from './profil.js'

export const CC2_AZON = 'elegoo_centauri_carbon_2_0_4_nozzle'
export const TALCA_TIPUSOK = [
  ['Textured PEI Plate', 'Texturált PEI'],
  ['High Temp Plate', 'Sima PEI / magas hőfokú'],
  ['Cool Plate', 'Hideg tálca (Cool Plate)'],
  ['Textured Cool Plate', 'Texturált hideg tálca'],
  ['Engineering Plate', 'Mérnöki tálca'],
  ['Supertack Plate', 'Supertack'],
]
const KULCS = 'szelet.'
export const tar = {
  get(k, d) { try { const v = localStorage.getItem(KULCS + k); return v === null ? d : JSON.parse(v) } catch { return d } },
  set(k, v) { try { localStorage.setItem(KULCS + k, JSON.stringify(v)) } catch { } },
}

let indexGyors = null
/** Az összes választható gép: beépítettek + letöltöttek. */
export async function gepLista() {
  if (indexGyors) return indexGyors
  let be = []
  try { be = (await (await fetch('szeletel/gepek/index.json')).json()).gepek || [] } catch { }
  let le = []
  try { const r = await fetch('sajatgepek/index.json'); if (r.ok) le = (await r.json()).gepek || [] } catch { }
  for (const g of le) g.letoltott = true
  indexGyors = [...be, ...le.filter(g => !be.some(b => b.azon === g.azon))]
  return indexGyors
}
export function listaUrit() { indexGyors = null }

/** A kiválasztott gép bejegyzése (alapból a CC2). */
export async function aktivGep() {
  const lista = await gepLista()
  const azon = tar.get('gep', CC2_AZON)
  return lista.find(g => g.azon === azon) || lista.find(g => g.azon === CC2_AZON) || lista[0]
}
export const isCC2 = g => g?.meghajto === 'elegoo_cc2'

/** Egyedi gép felülírásai (asztal, fúvóka, start/end G-kód). */
export const egyediAdat = azon => tar.get('egyedi.' + azon, null)

/** A gép profilcsomagja ({gep, folyamatok, szalak, alap, sajat}), az egyedi felülírásokkal. */
export async function gepCsomag(g) {
  const url = isCC2(g) ? 'szeletel/cc2_profilok.json' : g.letoltott ? `sajatgepek/${g.azon}.json` : `szeletel/gepek/${g.azon}.json`
  const P = await (await fetch(url)).json()
  P.sajat = P.sajat || []
  const e = g.egyedi ? egyediAdat(g.azon) : null
  if (e) {
    const x = +e.x || 250, y = +e.y || 250, z = +e.z || 250
    P.gep.printable_area = ['0x0', `${x}x0`, `${x}x${y}`, `0x${y}`]
    P.gep.printable_height = String(z)
    if (+e.fuvoka) P.gep.nozzle_diameter = [String(+e.fuvoka)]
    if (typeof e.start === 'string') P.gep.machine_start_gcode = e.start
    if (typeof e.end === 'string') P.gep.machine_end_gcode = e.end
  }
  return P
}

/** Asztalméret a gépprofilból: {x0,y0,szel,mely,mag}. */
export function gepAsztal(gepProfil) {
  const a = asztalMeret(gepProfil?.printable_area) || { x0: 0, y0: 0, szel: 256, mely: 256 }
  return { ...a, mag: parseFloat([].concat(gepProfil?.printable_height ?? 256)[0]) || 256 }
}

/** Választott tálcatípus (a gép alapja, ha még nincs). */
export function talcaTipus(gepProfil) {
  const v = tar.get('talcaTipus', null)
  if (v && TALCA_TIPUSOK.some(t => t[0] === v)) return v
  const d = [].concat(gepProfil?.default_bed_type ?? [])[0]
  const szam = { 1: 'Cool Plate', 2: 'Engineering Plate', 3: 'High Temp Plate', 4: 'Textured PEI Plate', 5: 'Textured Cool Plate', 6: 'Supertack Plate' }
  return TALCA_TIPUSOK.some(t => t[0] === d) ? d : szam[d] || 'Textured PEI Plate'
}

/** Megjelenő gépnév: „Elegoo Centauri Carbon 2 (0,4)”. */
export const gepCimke = g => g ? `${g.egyedi || String(g.nev).startsWith(g.gyarto) ? '' : g.gyarto + ' '}${g.nev}${g.egyedi ? '' : ` (${String(g.fuvoka).replace('.', ',')} mm)`}` : ''
