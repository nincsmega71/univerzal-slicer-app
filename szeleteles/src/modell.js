// Univerzal Slicer – modellek beolvasása a szeletelőhöz: STL (bináris/ASCII), 3MF (Orca/Elegoo/Bambu projekt is)
// Kimenet: egyesített bináris STL nyomtatókoordinátákban + lapokénti szál (festes) + befoglaló téglalap
import { unzipSync, strFromU8 } from 'fflate'

// a kiválasztott nyomtató asztala (gép-profilból; alapból a CC2: 256 × 256 × 256)
let A = { x0: 0, y0: 0, szel: 256, mely: 256, mag: 256 }
export function asztalBeallit(a) { if (a && a.szel > 0 && a.mely > 0) A = { x0: a.x0 || 0, y0: a.y0 || 0, szel: a.szel, mely: a.mely, mag: a.mag || 256 } }
const elfer = (t, z) => t[0] >= A.x0 - 1e-6 && t[1] >= A.y0 - 1e-6 && t[2] <= A.x0 + A.szel + 1e-6 && t[3] <= A.y0 + A.mely + 1e-6 && z <= A.mag + 1e-6

function stlHaromszogek(buf) {
  const u8 = new Uint8Array(buf)
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  if (u8.byteLength >= 84) {
    const n = dv.getUint32(80, true)
    if (84 + n * 50 === u8.byteLength) {
      const t = new Float32Array(n * 9)
      for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) t[i * 9 + k] = dv.getFloat32(84 + i * 50 + 12 + k * 4, true)
      return t
    }
  }
  // ASCII
  const s = new TextDecoder().decode(u8)
  const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g
  const v = []; let m
  while ((m = re.exec(s))) v.push(+m[1], +m[2], +m[3])
  if (!v.length) throw new Error('Nem olvasható STL')
  return Float32Array.from(v.slice(0, Math.floor(v.length / 9) * 9))
}

function matrix(t) {
  const v = (t || '1 0 0 0 1 0 0 0 1 0 0 0').trim().split(/\s+/).map(Number)
  return v.length === 12 ? v : [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
}
function alkalmaz(m, x, y, z) { return [x * m[0] + y * m[3] + z * m[6] + m[9], x * m[1] + y * m[4] + z * m[7] + m[10], x * m[2] + y * m[5] + z * m[8] + m[11]] }
function szoroz(a, b) {
  const r = new Array(12).fill(0)
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]
  const t = alkalmaz(b, a[9], a[10], a[11]); r[9] = t[0]; r[10] = t[1]; r[11] = t[2]
  return r
}

function zipFajl(zip, utvonal) {
  utvonal = utvonal.replace(/^\//, '')
  if (zip[utvonal]) return zip[utvonal]
  const kis = utvonal.toLowerCase()
  for (const k in zip) if (k.toLowerCase() === kis) return zip[k]
  // ékezetes név eltérő kódolással (pl. Tartó.STL → Tart#U00f3 / cp437)
  const alap = s => s.replace(/[^A-Za-z0-9_.\/]/g, '')
  for (const k in zip) if (alap(k) === alap(utvonal)) return zip[k]
  throw new Error('Hiányzó rész a 3MF-ben: ' + utvonal)
}

const NS = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02'
const NSP = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06'

// ---------------------------------------------------------------- bájtszintű 3MF-hálóolvasó
// Az ElegooSlicer/Bambu projektek hálófájlja több száz MB-os XML is lehet (pl. 1,8 M festett háromszög):
// DOM-fával ez telefonon elfogyasztaná a memóriát, ezért a <vertex>/<triangle> elemeket közvetlenül a bájtokból
// olvassuk; a DOMParser csak a hálók nélküli (kicsi) szerkezetet kapja.
const B = s => Uint8Array.from(s, c => c.charCodeAt(0))
const MESH = B('<mesh'), MESHV = B('</mesh>'), OBJ = B('<object'), OBJV = B('</object>'), VTX = B('<vertex'), TRI = B('<triangle')
function keres(u8, minta, tol, ig = u8.length) {
  const e = minta[0], n = minta.length
  for (let i = u8.indexOf(e, tol); i !== -1 && i + n <= ig; i = u8.indexOf(e, i + 1)) {
    let j = 1; while (j < n && u8[i + j] === minta[j]) j++
    // nyitó tagnál a név után határoló kell (<triangle ≠ <triangles, <mesh ≠ <mesh_stat)
    const h = u8[i + n]
    if (j === n && (minta[1] === 0x2f || h === 0x20 || h === 0x09 || h === 0x0a || h === 0x0d || h === 0x2f || h === 0x3e)) return i
  }
  return -1
}
// egy tag attribútumai (név → érték); csak ASCII-tartalmú attribútumokhoz (számok, festéskód, id)
function attrok(u8, i) {
  const ki = {}
  let k = i
  while (k < u8.length && u8[k] !== 0x20 && u8[k] !== 0x3e && u8[k] !== 0x2f) k++ // tagnév vége
  for (;;) {
    while (k < u8.length && (u8[k] === 0x20 || u8[k] === 0x09 || u8[k] === 0x0a || u8[k] === 0x0d)) k++
    if (k >= u8.length || u8[k] === 0x3e || u8[k] === 0x2f) return [ki, k]
    const n0 = k; while (u8[k] !== 0x3d && u8[k] !== 0x3e) k++
    if (u8[k] !== 0x3d) return [ki, k]
    const nev = String.fromCharCode.apply(null, u8.subarray(n0, k)).trim()
    k++; while (u8[k] === 0x20) k++
    const q = u8[k]; const v0 = ++k; while (k < u8.length && u8[k] !== q) k++
    ki[nev] = String.fromCharCode.apply(null, u8.subarray(v0, k)); k++
  }
}
function nott(a, kell) { if (kell <= a.length) return a; const b = new a.constructor(Math.max(kell, a.length * 2)); b.set(a); return b }
/** A fájl összes hálós objektuma: id → {vs: Float64Array, ts: Uint32Array, fest: (string|undefined)[] | null} */
function haloKiolvas(u8) {
  const ki = {}
  let p = 0
  for (;;) {
    const o = keres(u8, OBJ, p); if (o < 0) break
    const [oa, ov] = attrok(u8, o)
    const vege = keres(u8, OBJV, ov); const ig = vege < 0 ? u8.length : vege
    p = ig + 1
    const m0 = keres(u8, MESH, ov, ig); if (m0 < 0) continue
    let vs = new Float64Array(3 * 4096), ts = new Uint32Array(3 * 4096), fest = null, nv = 0, nt = 0
    for (let i = keres(u8, VTX, m0, ig); i >= 0; i = keres(u8, VTX, i + 7, ig)) {
      const [a] = attrok(u8, i); vs = nott(vs, nv * 3 + 3)
      vs[nv * 3] = +a.x; vs[nv * 3 + 1] = +a.y; vs[nv * 3 + 2] = +a.z; nv++
    }
    for (let i = keres(u8, TRI, m0, ig); i >= 0; i = keres(u8, TRI, i + 9, ig)) {
      const [a] = attrok(u8, i); ts = nott(ts, nt * 3 + 3)
      ts[nt * 3] = +a.v1; ts[nt * 3 + 1] = +a.v2; ts[nt * 3 + 2] = +a.v3
      // Orca/Bambu: paint_color, PrusaSlicer: slic3rpe:mmu_segmentation – ugyanaz a TriangleSelector-kódolás
      const f = a.paint_color ?? a['slic3rpe:mmu_segmentation']
      if (f) { if (!fest) fest = []; fest[nt] = f }
      nt++
    }
    ki[oa.id] = { vs: vs.subarray(0, nv * 3), ts: ts.subarray(0, nt * 3), fest }
  }
  return ki
}
/** A modellfájl szövege a hálók tartalma nélkül (a szerkezethez: objektumok, komponensek, build). */
function szerkezetSzoveg(u8) {
  const dek = new TextDecoder(), reszek = []
  let p = 0
  for (;;) {
    const a = keres(u8, MESH, p); if (a < 0) break
    const b = keres(u8, MESHV, a); if (b < 0) break
    reszek.push(dek.decode(u8.subarray(p, a)), '<mesh/>'); p = b + MESHV.length
  }
  reszek.push(dek.decode(u8.subarray(p)))
  return reszek.join('')
}

// ---------------------------------------------------------------- festés (TriangleSelector-kód)
// A karakterlánc hexa-félbájtjai visszafelé olvasva adják a bitfolyamot. Csomópont: alsó 2 bit = osztott oldalak
// száma (0 = levél); osztásnál a felső 2 bit a különleges oldal, utána (oldalak+1) gyerek. Levél: felső 2 bit = szál
// (0 = festetlen, 1, 2); 3-as jelölésnél a következő félbájtok (15-ös folytatással) + 3 adják a szálat.
function festesBejar(kod, level) {
  const nb = []
  for (let i = kod.length - 1; i >= 0; i--) { const v = parseInt(kod[i], 16); if (Number.isNaN(v)) throw new Error('hibás festéskód'); nb.push(v) }
  let p = 0
  const ki = []
  const cs = () => {
    if (p >= nb.length) throw new Error('csonka festéskód')
    const x = nb[p++], oldal = x & 3
    if (oldal) { ki.push(x); for (let c = 0; c <= oldal; c++) cs(); return }
    let sz = x >> 2
    if (sz === 3) { let t; do { t = nb[p++]; if (t === undefined) throw new Error('csonka festéskód'); sz += t } while (t === 15) }
    const uj = level(sz)
    if (uj < 3) ki.push(uj << 2)
    else { ki.push(12); let r = uj - 3; while (r >= 15) { ki.push(15); r -= 15 } ki.push(r) }
  }
  cs()
  return ki.reverse().map(v => v.toString(16).toUpperCase()).join('')
}
/** A festéskódban előforduló szálak (0 = festetlen rész). */
export function festesSzalak(kod) { const s = new Set(); festesBejar(kod, sz => { s.add(sz); return sz }); return s }
/** Szál-átírás: minden levél szálát f(sz) szerint cseréli (0 = festetlen → az alkatrész szála). */
export function festesAtir(kod, f) { return festesBejar(kod, f) }

function harommf(buf) {
  const zip = unzipSync(new Uint8Array(buf), { filter: f => !/\.(png|jpe?g|webp|gcode|bbl|stp|step)$/i.test(f.name) })
  const xml = s => new DOMParser().parseFromString(strFromU8(s), 'application/xml')
  const foBajt = zipFajl(zip, '3D/3dmodel.model')
  const fo = new DOMParser().parseFromString(szerkezetSzoveg(foBajt), 'application/xml')
  const fohalo = haloKiolvas(foBajt)
  const haloCache = {}
  const objektumok = {}
  for (const o of fo.getElementsByTagNameNS(NS, 'object')) objektumok[o.getAttribute('id')] = o

  // alkatrészenkénti szál (Metadata/model_settings.config) – objektum-id és part-id szerint párosítva
  // (az ElegooSlicer a build-itemeket és a config objektumait eltérő sorrendben menti); tartalék: sorszám szerint
  const szal = [], nevek = [], objBeall = {}
  let projektBeall = null
  try {
    const ms = xml(zipFajl(zip, 'Metadata/model_settings.config'))
    for (const ob of ms.querySelectorAll('config > object')) {
      const meta = (el, k) => [...el.children].find(c => c.tagName === 'metadata' && c.getAttribute('key') === k)?.getAttribute('value')
      const oe = +(meta(ob, 'extruder') ?? 1)
      const on = meta(ob, 'name')
      const pk = [...ob.querySelectorAll(':scope > part')]
      const pnev = p => pk.length > 1 ? `${on ?? 'Objektum'} – ${meta(p, 'name') ?? ''}` : (on ?? meta(p, 'name'))
      szal.push(pk.map(p => +(meta(p, 'extruder') ?? oe)))
      nevek.push(pk.map(pnev))
      const reszek = {}
      pk.forEach((p, i) => { reszek[p.getAttribute('id')] = { nev: pnev(p), ex: +(meta(p, 'extruder') ?? oe), sorszam: i } })
      objBeall[ob.getAttribute('id')] = { nev: on, ex: oe, reszek }
    }
  } catch { /* sima 3MF */ }
  try { projektBeall = JSON.parse(strFromU8(zipFajl(zip, 'Metadata/project_settings.config'))) } catch { }

  const darabok = [], reszInfo = []
  const build = fo.getElementsByTagNameNS(NS, 'build')[0]
  const itemek = build ? [...build.getElementsByTagNameNS(NS, 'item')] : []
  let vanPozicio = itemek.length > 0
  itemek.forEach((item, oi) => {
    const im = matrix(item.getAttribute('transform'))
    const obj = objektumok[item.getAttribute('objectid')]
    const komp = obj ? [...obj.getElementsByTagNameNS(NS, 'component')] : []
    const reszek = komp.length ? komp : [null]
    reszek.forEach((c, ci) => {
      let halo, m = im
      if (c) {
        m = szoroz(matrix(c.getAttribute('transform')), im)
        const ut = c.getAttributeNS(NSP, 'path') || c.getAttribute('p:path')
        const h = ut ? (haloCache[ut] ??= haloKiolvas(zipFajl(zip, ut))) : fohalo
        halo = h[c.getAttribute('objectid')]
      } else halo = fohalo[item.getAttribute('objectid')]
      if (!halo) return
      const ob = objBeall[item.getAttribute('objectid')]
      const pr = ob ? (c ? ob.reszek[c.getAttribute('objectid')] ?? Object.values(ob.reszek).find(r => r.sorszam === ci) : Object.values(ob.reszek)[0]) : null
      const eredeti = ob ? (pr?.ex ?? ob.ex ?? 1) : (szal[oi]?.[ci] ?? 1)
      const ex = Math.min(4, Math.max(1, eredeti))
      const { vs, ts } = halo
      const nev = (ob ? (pr?.nev ?? ob.nev) : nevek[oi]?.[ci]) || obj?.getAttribute('name') || `Objektum ${oi + 1}${komp.length > 1 ? '.' + (ci + 1) : ''}`
      reszInfo.push({ nev, db: ts.length / 3, szal: ex, eredeti, festett: !!halo.fest })
      darabok.push({ vs, ts, m, ex, fest: halo.fest })
    })
  })
  const n = darabok.reduce((s, d) => s + d.ts.length / 3, 0)
  const tri = new Float32Array(n * 9), festes = new Int8Array(n), kodok = []
  let t = 0, vanFestes = false
  for (const { vs, ts, m, ex, fest } of darabok) {
    for (let i = 0; i < ts.length; i += 3, t++) {
      for (let k = 0; k < 3; k++) { const j = ts[i + k] * 3; const q = alkalmaz(m, vs[j], vs[j + 1], vs[j + 2]); tri.set(q, t * 9 + k * 3) }
      festes[t] = ex
      const f = fest?.[i / 3]
      if (f) { kodok[t] = f; vanFestes = true }
    }
  }
  return { tri, festes, festKod: vanFestes ? kodok : null, reszek: reszInfo, projektBeall, vanPozicio }
}

/** fájlok → { stl, festes:Int8Array (lapokénti CANVAS-rekesz 1–4), reszek:[{nev,kezd,db,szal}], teglalap, zMax, haromszog, szalak, projektBeall } */
export function modellOsszeallit(fajlok) {
  const reszek = []
  let projektBeall = null, festes = [], kodok = [], kozepre = false, tobbExtruder = false, vanFestes = false
  const reszLista = []; let kezd = 0
  for (const f of fajlok) {
    const nev = f.nev.toLowerCase()
    if (nev.endsWith('.3mf')) {
      const r = harommf(f.adat)
      reszek.push(r.tri); festes.push(r.festes); kodok.push(r.festKod)
      if (r.festKod) vanFestes = true
      for (const rr of r.reszek) { reszLista.push({ ...rr, kezd }); kezd += rr.db; if (rr.eredeti > 4) tobbExtruder = true }
      projektBeall ??= r.projektBeall
      if (!r.vanPozicio) kozepre = true
    } else if (nev.endsWith('.stl')) {
      const t = stlHaromszogek(f.adat)
      reszek.push(t); festes.push(new Int8Array(t.length / 9).fill(1)); kodok.push(null); kozepre = true
      reszLista.push({ nev: f.nev.replace(/\.stl$/i, ''), kezd, db: t.length / 9, szal: 1 }); kezd += t.length / 9
    } else throw new Error('A szeletelő STL és 3MF fájlt fogad: ' + f.nev)
  }
  const ossz = reszek.reduce((s, r) => s + r.length, 0)
  const tri = new Float32Array(ossz); let p = 0
  for (const r of reszek) { tri.set(r, p); p += r.length }
  let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]
  for (let i = 0; i < tri.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], tri[i + k]); mx[k] = Math.max(mx[k], tri[i + k]) }
  // STL-nél (vagy pozíció nélküli 3MF-nél): a tálca közepére, Z=0-ra
  // 3MF saját pozícióval: ha a választott gép asztalán nem fér el (más géphez készült), a közepére tesszük
  if (!kozepre && !elfer([mn[0], mn[1], mx[0], mx[1]], mx[2] - mn[2])) kozepre = true
  const dx = kozepre ? A.x0 + A.szel / 2 - (mn[0] + mx[0]) / 2 : 0
  const dy = kozepre ? A.y0 + A.mely / 2 - (mn[1] + mx[1]) / 2 : 0
  const dz = -mn[2]
  const n = tri.length / 9
  const buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf)
  new Uint8Array(buf).set(new TextEncoder().encode('Univerzal Slicer'), 0)
  dv.setUint32(80, n, true)
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
    const o = 84 + i * 50 + 12 + k * 12
    dv.setFloat32(o, tri[i * 9 + k * 3] + dx, true); dv.setFloat32(o + 4, tri[i * 9 + k * 3 + 1] + dy, true); dv.setFloat32(o + 8, tri[i * 9 + k * 3 + 2] + dz, true)
  }
  const f8 = new Int8Array(n); p = 0; for (const f of festes) { f8.set(f, p); p += f.length }
  // festett háromszögek: kód + a festésben előforduló projekt-szálak (1–4; az 5.+ a 4. rekeszre)
  let festKod = null, festSzalak = []
  if (vanFestes) {
    festKod = new Array(n); p = 0
    const fsz = new Set(), egyedi = new Map()
    festes.forEach((f, fi) => {
      const k = kodok[fi]
      if (k) for (const i in k) {
        festKod[p + +i] = k[i]
        if (!egyedi.has(k[i])) { let s; try { s = festesSzalak(k[i]) } catch { s = new Set() } egyedi.set(k[i], s); for (const v of s) if (v > 0) fsz.add(Math.min(4, v)) }
      }
      p += f.length
    })
    festSzalak = [...fsz].sort((a, b) => a - b)
    // előnézeti szín (a festés első nem üres levele) és hogy az alkatrész saját szála megmarad-e valahol
    var festElo = new Int8Array(n)
    for (const r of reszLista) {
      r.alap = false
      for (let i = r.kezd; i < r.kezd + r.db; i++) {
        const k = festKod[i]
        if (!k) { r.alap = true; continue }
        const sz = egyedi.get(k)
        if (sz.has(0) || !sz.size) r.alap = true
        for (const v of sz) if (v > 0) { festElo[i] = Math.min(4, v); break }
      }
    }
  }
  return {
    stl: buf, festes: f8, festKod, festSzalak, festElo: vanFestes ? festElo : null, reszek: reszLista, tobbExtruder, haromszog: n,
    teglalap: [mn[0] + dx, mn[1] + dy, mx[0] + dx, mx[1] + dy], zMax: mx[2] + dz,
    projektBeall,
    asztalon: elfer([mn[0] + dx, mn[1] + dy, mx[0] + dx, mx[1] + dy], mx[2] + dz),
  }
}

/**
 * Elhelyezés a tálcán: forgatás az X, Y, Z tengely körül (fokban, ebben a sorrendben, a modell középpontja körül),
 * majd a modell alja Z=0-ra, a befoglaló téglalap közepe (x, y)-ra kerül. A háromszögek sorrendje (és így a
 * festés) változatlan marad.
 * @param {ArrayBuffer} alap  a betöltéskori bináris STL
 * @param {{rx:number, ry:number, rz:number, x:number, y:number}} h
 */
export function elrendez(alap, h) {
  const be = new DataView(alap), n = be.getUint32(80, true)
  const r = d => d * Math.PI / 180
  const [cx, sx] = [Math.cos(r(h.rx || 0)), Math.sin(r(h.rx || 0))]
  const [cy, sy] = [Math.cos(r(h.ry || 0)), Math.sin(r(h.ry || 0))]
  const [cz, sz] = [Math.cos(r(h.rz || 0)), Math.sin(r(h.rz || 0))]
  // forgatási mátrix: Rz · Ry · Rx
  const M = [
    cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
    sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
    -sy, cy * sx, cy * cx,
  ]
  // a forgatás középpontja: az eredeti befoglaló doboz közepe
  let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
    const o = 84 + i * 50 + 12 + k * 12
    for (let a = 0; a < 3; a++) { const v = be.getFloat32(o + a * 4, true); if (v < mn[a]) mn[a] = v; if (v > mx[a]) mx[a] = v }
  }
  const kp = [0, 1, 2].map(a => (mn[a] + mx[a]) / 2)
  const pont = new Float32Array(n * 9)
  const umn = [1e9, 1e9, 1e9], umx = [-1e9, -1e9, -1e9]
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
    const o = 84 + i * 50 + 12 + k * 12
    const x = be.getFloat32(o, true) - kp[0], y = be.getFloat32(o + 4, true) - kp[1], z = be.getFloat32(o + 8, true) - kp[2]
    const p = [M[0] * x + M[1] * y + M[2] * z, M[3] * x + M[4] * y + M[5] * z, M[6] * x + M[7] * y + M[8] * z]
    for (let a = 0; a < 3; a++) { pont[i * 9 + k * 3 + a] = p[a]; if (p[a] < umn[a]) umn[a] = p[a]; if (p[a] > umx[a]) umx[a] = p[a] }
  }
  const dx = h.x - (umn[0] + umx[0]) / 2, dy = h.y - (umn[1] + umx[1]) / 2, dz = -umn[2]
  const buf = new ArrayBuffer(84 + n * 50), ki = new DataView(buf)
  new Uint8Array(buf).set(new Uint8Array(alap, 0, 80))
  ki.setUint32(80, n, true)
  for (let i = 0; i < n; i++) {
    // normálvektor újraszámolása (a motor a csúcsokból dolgozik, de legyen helyes)
    const p = pont.subarray(i * 9, i * 9 + 9)
    const ux = p[3] - p[0], uy = p[4] - p[1], uz = p[5] - p[2], vx = p[6] - p[0], vy = p[7] - p[1], vz = p[8] - p[2]
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1
    ki.setFloat32(84 + i * 50, nx / l, true); ki.setFloat32(84 + i * 50 + 4, ny / l, true); ki.setFloat32(84 + i * 50 + 8, nz / l, true)
    for (let k = 0; k < 3; k++) {
      const o = 84 + i * 50 + 12 + k * 12
      ki.setFloat32(o, p[k * 3] + dx, true); ki.setFloat32(o + 4, p[k * 3 + 1] + dy, true); ki.setFloat32(o + 8, p[k * 3 + 2] + dz, true)
    }
  }
  const teglalap = [umn[0] + dx, umn[1] + dy, umx[0] + dx, umx[1] + dy], zMax = umx[2] - umn[2]
  return {
    stl: buf, teglalap, zMax,
    meret: [umx[0] - umn[0], umx[1] - umn[1], zMax],
    asztalon: elfer(teglalap, zMax),
  }
}
