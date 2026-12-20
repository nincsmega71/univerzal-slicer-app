import ClipperLib from 'clipper-lib'
import { asztalMeret } from './profil.js'
import SABLON from './config_sablon.json' with { type: 'json' }
// Univerzal Slicer – G-code utófeldolgozó a CC2-höz
// A three-slicer kimenetét az ElegooSlicer formátumára hozza:
//   • nyomtatási idő becslése (mozgástervező-szimuláció), M73 P/R hátralévő-idő sorok
//   • HEADER_BLOCK + 144×144 PNG előnézeti kép (THUMBNAIL_BLOCK)
//   • adaptív asztalszintezés (BED_MESH_CALIBRATE) helyes területe és pontszáma
// Böngészőben (worker) és Node-ban is fut.

const ELSO_SOR = ';_GP_FIRST_LINE_M73_PLACEHOLDER'
const UTOLSO_SOR = ';_GP_LAST_LINE_M73_PLACEHOLDER'
const KEP_HELY = ';_GP_THUMBNAILS_PLACEHOLDER'

// ------------------------------------------------------------------ időbecslés

/**
 * Mozgástervező-szimuláció (Marlin/Orca-szerű): trapéz sebességprofil, jerk-alapú
 * saroksebesség, előre/hátra lefutó tervezés. A visszaadott `sorIdo[i]` az i. sor
 * végéig eltelt becsült idő (s).
 */
export function idoBecsles(gcode, opt = {}) {
  const jerk = opt.jerk ?? 9            // mm/s (machine_max_jerk_x/y)
  const maxV = opt.maxV ?? 500          // mm/s (machine_max_speed_x/y)
  const maxVz = opt.maxVz ?? 20
  const maxVe = opt.maxVe ?? 30
  const gyorsZ = opt.accelZ ?? 500
  const gyorsE = opt.accelE ?? 5000
  const szincsere = opt.szinCsereIdo ?? 105  // s / M6211 (ElegooSlicer: „Filamentcserék 1m45s”)
  const sorok = typeof gcode === 'string' ? gcode.split('\n') : gcode
  const n = sorok.length
  const sorIdo = new Float64Array(n)

  // mozgások gyűjtése
  let x = 0, y = 0, z = 0, f = 3000 / 60, acc = opt.accel ?? 10000
  const mv = []  // {sor, len, ux, uy, v, a, extra}
  let fix = 0    // nem mozgás jellegű idő (várakozás, színcsere)
  const fixSor = []
  for (let i = 0; i < n; i++) {
    const s = sorok[i]
    const c0 = s.charCodeAt(0)
    if (c0 === 71 /*G*/) {
      const g = s[1] === '0' || s[1] === '1' ? (s[2] === ' ' || s.length === 2 ? +s[1] : -1) : -1
      if (g === 0 || g === 1 || ((s[1] === '2' || s[1] === '3') && s[2] === ' ')) {
        let nx = x, ny = y, nz = z, e = 0, vanXY = false
        const kod = s.indexOf(';') >= 0 ? s.slice(0, s.indexOf(';')) : s
        const r = kod.split(' ')
        for (let k = 1; k < r.length; k++) {
          const t = r[k]; if (!t) continue
          const v = parseFloat(t.slice(1))
          switch (t[0]) {
            case 'X': nx = v; vanXY = true; break
            case 'Y': ny = v; vanXY = true; break
            case 'Z': nz = v; break
            case 'E': e = v; break
            case 'F': f = v / 60; break
          }
        }
        const dx = nx - x, dy = ny - y, dz = nz - z
        let len = Math.hypot(dx, dy)
        if (len > 1e-6) {
          mv.push({ sor: i, len, ux: dx / len, uy: dy / len, v: Math.min(f, maxV), a: acc })
        } else if (Math.abs(dz) > 1e-6) {
          const v = Math.min(f, maxVz), t = Math.abs(dz) / v + v / gyorsZ
          fixSor.push([i, t])
        } else if (Math.abs(e) > 1e-9) {
          const v = Math.min(f, maxVe), t = Math.abs(e) / v + v / gyorsE
          fixSor.push([i, t])
        }
        x = nx; y = ny; z = nz
      } else if (s.startsWith('G4 ')) {
        const m = /[PS](\d+\.?\d*)/.exec(s)
        if (m) fixSor.push([i, s.includes('P') ? +m[1] / 1000 : +m[1]])
      }
    } else if (c0 === 83 /*S*/ && s.startsWith('SET_VELOCITY_LIMIT')) {
      const m = /ACCEL=(\d+\.?\d*)/.exec(s); if (m) acc = +m[1]
    } else if (c0 === 77 /*M*/) {
      if (s.startsWith('M204 ')) { const m = /S(\d+\.?\d*)/.exec(s); if (m) acc = +m[1] }
      else if (s.startsWith('M6211 ') && !/ L0\b/.test(s) && !/ A1 /.test(s)) fixSor.push([i, szincsere])
    }
  }

  // tervezés: belépő sebességek (jerk-alapú sarok), előre/hátra menet
  const m = mv.length
  const vki = new Float64Array(m + 1)  // vki[k] = sebesség a k. mozgás elején
  const vjmax = new Float64Array(m + 1)
  vjmax[0] = 0; vjmax[m] = 0
  for (let k = 1; k < m; k++) {
    const a = mv[k - 1], b = mv[k]
    // sebességvektorok különbsége a csatlakozásnál, a jerk-határig skálázva
    let v = Math.min(a.v, b.v)
    const dvx = b.ux * v - a.ux * v, dvy = b.uy * v - a.uy * v
    const dv = Math.hypot(dvx, dvy)
    if (dv > jerk) v *= jerk / dv
    vjmax[k] = v
  }
  // visszafelé: annyi, hogy a következő belépőre még lassítani tudjon
  vki[m] = 0
  for (let k = m - 1; k >= 0; k--) {
    const b = mv[k]
    vki[k] = Math.min(vjmax[k], Math.sqrt(vki[k + 1] * vki[k + 1] + 2 * b.a * b.len))
  }
  // előre: gyorsítási korlát
  vki[0] = 0
  for (let k = 0; k < m; k++) {
    const b = mv[k]
    vki[k + 1] = Math.min(vki[k + 1], Math.sqrt(vki[k] * vki[k] + 2 * b.a * b.len))
  }
  // idő mozgásonként (trapéz / háromszög)
  const ido = new Float64Array(m)
  for (let k = 0; k < m; k++) {
    const { len, a } = mv[k]
    const v0 = vki[k], v1 = vki[k + 1]
    let vc = mv[k].v
    const sAcc = (vc * vc - v0 * v0) / (2 * a)
    const sDec = (vc * vc - v1 * v1) / (2 * a)
    if (sAcc + sDec > len) {
      vc = Math.sqrt(Math.max(0, (2 * a * len + v0 * v0 + v1 * v1) / 2))
      ido[k] = (vc - v0) / a + (vc - v1) / a
    } else {
      ido[k] = (vc - v0) / a + (vc - v1) / a + (len - sAcc - sDec) / vc
    }
  }
  // összesítés soronként
  let t = 0, mi = 0, fi = 0
  for (let i = 0; i < n; i++) {
    while (mi < m && mv[mi].sor === i) { t += ido[mi]; mi++ }
    while (fi < fixSor.length && fixSor[fi][0] === i) { t += fixSor[fi][1]; fi++ }
    sorIdo[i] = t
  }
  return { ossz: t, sorIdo, sorok }
}

// ------------------------------------------------------------------ szintezési terület

/** Az első réteg extrudált pontjainak befoglaló téglalapja (a motor `;LAYER:1` jelölése után, a 2. rétegig). */
export function elsoRetegTeglalap(sorok) {
  let i = sorok.indexOf(';LAYER:1')
  if (i < 0) return null
  let x = null, y = null, bb = [1e9, 1e9, -1e9, -1e9]
  for (i++; i < sorok.length; i++) {
    const s = sorok[i]
    if (s.startsWith(';LAYER:')) break
    if (s[0] !== 'G') continue
    const mx = /X(-?\d+\.?\d*)/.exec(s), my = /Y(-?\d+\.?\d*)/.exec(s), me = /E(-?\d+\.?\d*)/.exec(s)
    const nx = mx ? +mx[1] : x, ny = my ? +my[1] : y
    if (me && +me[1] > 0 && x !== null && (mx || my)) {
      for (const [a, b] of [[x, y], [nx, ny]]) {
        bb[0] = Math.min(bb[0], a); bb[1] = Math.min(bb[1], b); bb[2] = Math.max(bb[2], a); bb[3] = Math.max(bb[3], b)
      }
    }
    x = nx; y = ny
  }
  return bb[0] < 1e8 ? bb : null
}

/** OrcaSlicer adaptív szintezés: (tárgyak ∪ első réteg) ± 2 mm, a bed_mesh_min/max közé szorítva; pont = ceil(méret/távolság)+1, min. 3 */
export function szintezesSor(tt, beall) {
  // a beállítás lehet "10,10", "10x10", ["10,10"] vagy ["10","10"] alakú
  const p = (v, i) => {
    const r = (Array.isArray(v) ? v.join(',') : String(v)).split(/[x,]/).map(Number)
    const x = r[i] ?? r[0]
    if (!Number.isFinite(x)) throw new Error('Hibás szintezési beállítás: ' + JSON.stringify(v))
    return x
  }
  const min = [p(beall.bed_mesh_min ?? '10,10', 0), p(beall.bed_mesh_min ?? '10,10', 1)]
  const max = [p(beall.bed_mesh_max ?? '243,245', 0), p(beall.bed_mesh_max ?? '243,245', 1)]
  const tav = [p(beall.bed_mesh_probe_distance ?? '22,22', 0), p(beall.bed_mesh_probe_distance ?? '22,22', 1)]
  const r = 2 + (+(beall.adaptive_bed_mesh_margin ?? 0) || 0)
  const a = [Math.max(min[0], tt[0] - r), Math.max(min[1], tt[1] - r)]
  const b = [Math.min(max[0], tt[2] + r), Math.min(max[1], tt[3] + r)]
  const db = [0, 1].map(i => Math.max(3, Math.ceil((b[i] - a[i]) / Math.max(1, tav[i])) + 1))
  if (![...a, ...b, ...db].every(Number.isFinite)) throw new Error('Hibás szintezési terület')
  const k = v => String(+v.toFixed(4))
  return { a, b, db, sor: (regi) => regi
    .replace(/mesh_min=[^ ]+/, `mesh_min=${k(a[0])},${k(a[1])}`)
    .replace(/mesh_max=[^ ]+/, `mesh_max=${k(b[0])},${k(b[1])}`)
    .replace(/PROBE_COUNT=[^ ]+/, `PROBE_COUNT=${db[0]},${db[1]}`) }
}

// ------------------------------------------------------------------ előnézeti kép (PNG, tiszta JS)

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } return t })()
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
function adler32(b) { let a = 1, c = 0; for (let i = 0; i < b.length; i++) { a = (a + b[i]) % 65521; c = (c + a) % 65521 } return ((c << 16) | a) >>> 0 }

async function zlibTomorit(adat) {
  if (typeof CompressionStream === 'undefined') return null
  const cs = new CompressionStream('deflate')
  const out = new Response(new Blob([adat]).stream().pipeThrough(cs)).arrayBuffer()
  return new Uint8Array(await out)
}

/** PNG kódolás; ha van CompressionStream, valódi deflate-tel, különben tömörítetlen (stored) blokkokkal. */
export async function pngKodol(rgba, w, h) {
  const nyers = new Uint8Array((w * 4 + 1) * h)
  for (let yy = 0; yy < h; yy++) { nyers[yy * (w * 4 + 1)] = 0; nyers.set(rgba.subarray(yy * w * 4, (yy + 1) * w * 4), yy * (w * 4 + 1) + 1) }
  let z = await zlibTomorit(nyers)
  if (!z) {
  const blokkok = []; for (let o = 0; o < nyers.length; o += 65535) blokkok.push(nyers.subarray(o, Math.min(nyers.length, o + 65535)))
  let zl = 2 + blokkok.reduce((s, b) => s + 5 + b.length, 0) + 4
  z = new Uint8Array(zl); let p = 0
  z[p++] = 0x78; z[p++] = 0x01
  blokkok.forEach((b, i) => { z[p++] = i === blokkok.length - 1 ? 1 : 0; z[p++] = b.length & 255; z[p++] = b.length >> 8; z[p++] = ~b.length & 255; z[p++] = (~b.length >> 8) & 255; z.set(b, p); p += b.length })
  const ad = adler32(nyers); z[p++] = ad >>> 24; z[p++] = (ad >>> 16) & 255; z[p++] = (ad >>> 8) & 255; z[p++] = ad & 255
  }
  const chunk = (tip, adat) => {
    const o = new Uint8Array(12 + adat.length), dv = new DataView(o.buffer)
    dv.setUint32(0, adat.length); for (let i = 0; i < 4; i++) o[4 + i] = tip.charCodeAt(i)
    o.set(adat, 8); dv.setUint32(8 + adat.length, crc32(o.subarray(4, 8 + adat.length))); return o
  }
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer)
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 6
  const reszek = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))]
  const out = new Uint8Array(reszek.reduce((s, r) => s + r.length, 0)); let q = 0; for (const r of reszek) { out.set(r, q); q += r.length }
  return out
}

/** Bináris STL → 144×144 izometrikus, árnyalt kép (RGBA). A szál színével. */
export async function elonezetKep(stl, szin = '#D0D0D0', w = 144, h = 144, festes = null, szinek = null) {
  const dv = new DataView(stl.buffer ?? stl, stl.byteOffset ?? 0)
  const nT = dv.getUint32(80, true)
  const c = parseInt(String(szin).replace('#', '').slice(0, 6) || 'D0D0D0', 16)
  const sr = (c >> 16) & 255, sg = (c >> 8) & 255, sb = c & 255
  const pal = (szinek || []).map(x => { const n = parseInt(String(x).replace('#', '').slice(0, 6), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255] })
  // izometrikus vetítés: forgatás Z körül 45°, majd billentés ~35°
  const ca = Math.cos(Math.PI / 4), sa = Math.sin(Math.PI / 4), cb = Math.cos(0.6155), sbb = Math.sin(0.6155)
  const proj = (X, Y, Z) => { const x1 = X * ca - Y * sa, y1 = X * sa + Y * ca; return [x1, y1 * sbb + Z * cb, y1 * cb - Z * sbb] }
  const tri = new Float32Array(nT * 9)
  let mn = [1e9, 1e9], mx = [-1e9, -1e9]
  for (let t = 0; t < nT; t++) {
    const o = 84 + t * 50 + 12
    for (let v = 0; v < 3; v++) {
      const p = proj(dv.getFloat32(o + v * 12, true), dv.getFloat32(o + v * 12 + 4, true), dv.getFloat32(o + v * 12 + 8, true))
      tri.set(p, t * 9 + v * 3)
      mn[0] = Math.min(mn[0], p[0]); mn[1] = Math.min(mn[1], p[1]); mx[0] = Math.max(mx[0], p[0]); mx[1] = Math.max(mx[1], p[1])
    }
  }
  const sc = 0.9 * Math.min(w / (mx[0] - mn[0] || 1), h / (mx[1] - mn[1] || 1))
  const ox = (w - (mx[0] - mn[0]) * sc) / 2, oy = (h - (mx[1] - mn[1]) * sc) / 2
  const rgba = new Uint8Array(w * h * 4), zb = new Float32Array(w * h).fill(1e9)
  const L = [-0.3, 0.8, -0.5]; const Ln = Math.hypot(...L)
  for (let t = 0; t < nT; t++) {
    const P = [0, 1, 2].map(v => [(tri[t * 9 + v * 3] - mn[0]) * sc + ox, h - ((tri[t * 9 + v * 3 + 1] - mn[1]) * sc + oy), tri[t * 9 + v * 3 + 2]])
    const ux = P[1][0] - P[0][0], uy = P[1][1] - P[0][1], vx = P[2][0] - P[0][0], vy = P[2][1] - P[0][1]
    const ar = ux * vy - uy * vx; if (Math.abs(ar) < 1e-9) continue
    // fény a 3D normálisból
    const a3 = [tri[t*9+3]-tri[t*9], tri[t*9+4]-tri[t*9+1], tri[t*9+5]-tri[t*9+2]], b3 = [tri[t*9+6]-tri[t*9], tri[t*9+7]-tri[t*9+1], tri[t*9+8]-tri[t*9+2]]
    const nx = a3[1]*b3[2]-a3[2]*b3[1], ny = a3[2]*b3[0]-a3[0]*b3[2], nz = a3[0]*b3[1]-a3[1]*b3[0], nn = Math.hypot(nx, ny, nz) || 1
    const sz = festes && pal[festes[t] - 1] ? pal[festes[t] - 1] : [sr, sg, sb]
    const fe = 0.35 + 0.65 * Math.abs((nx * L[0] + ny * L[1] + nz * L[2]) / nn / Ln)
    const x0 = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0]))), x1 = Math.min(w - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0])))
    const y0 = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1]))), y1 = Math.min(h - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1])))
    for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
      const qx = px + 0.5 - P[0][0], qy = py + 0.5 - P[0][1]
      const b1 = (qx * vy - qy * vx) / ar, b2 = (ux * qy - uy * qx) / ar, b0 = 1 - b1 - b2
      if (b0 < 0 || b1 < 0 || b2 < 0) continue
      const zz = b0 * P[0][2] + b1 * P[1][2] + b2 * P[2][2], k = py * w + px
      if (zz >= zb[k]) continue
      zb[k] = zz
      rgba[k * 4] = Math.min(255, sz[0] * fe); rgba[k * 4 + 1] = Math.min(255, sz[1] * fe); rgba[k * 4 + 2] = Math.min(255, sz[2] * fe); rgba[k * 4 + 3] = 255
    }
  }
  return await pngKodol(rgba, w, h)
}

function base64(b) {
  if (typeof Buffer !== 'undefined') return Buffer.from(b).toString('base64')
  let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s)
}

/**
 * Anyag szálanként egy kész G-code sorain (T0 = 1. szál): a T-váltások közti relatív E-összeg (opcionálisan a
 * motor összesítőjéhez skálázva) + az öblítés (M6211 T<k> L<mm> → az új szálé). cfg: beállítás-térkép (listák).
 */
export function anyagSzamol(sorok, cfg, motorMm) {
  const lista = k => { const x = cfg[k]; return Array.isArray(x) ? x : [x] }
  const nSzal = Math.max(1, lista('filament_colour').length)
  const extrMm = new Array(nSzal).fill(0), oblMm = new Array(nSzal).fill(0)
  let obliteseMm = 0, akt = 0, relativ = true
  for (const s of sorok) {
    const c = s.charCodeAt(0)
    if (c === 71 /* G */) {
      if ((s[1] === '1' || s[1] === '0' || s[1] === '2' || s[1] === '3') && s[2] === ' ') {
        const i = s.indexOf(' E'); if (i > 0 && relativ) { const e = parseFloat(s.slice(i + 2)); if (e && akt < nSzal) extrMm[akt] += e }
      }
    } else if (c === 84 /* T */ && /^T\d\s*$/.test(s)) akt = +s[1]
    else if (c === 77 /* M */) {
      if (s.startsWith('M6211 ')) {
        const t = / T(\d)\b/.exec(s)
        if (/ A1 /.test(s)) { if (t) akt = +t[1] }
        else { const l = / L(\d+\.?\d*)/.exec(s); if (l) { obliteseMm += +l[1]; if (t && +t[1] < nSzal) oblMm[+t[1]] += +l[1] } }
      } else if (s.startsWith('M82')) relativ = false
      else if (s.startsWith('M83')) relativ = true
    }
  }
  const eOssz = extrMm.reduce((a, b) => a + b, 0)
  const k = motorMm > 0 && eOssz > 0 ? motorMm / eOssz : 1
  const szalMm = extrMm.map((e, i) => Math.max(0, e * k) + oblMm[i])
  const szamLista = k => lista(k).map(x => +x)
  const atmero = szamLista('filament_diameter'), suruseg = szamLista('filament_density'), ar = szamLista('filament_cost')
  const terf = szalMm.map((mm, i) => mm * Math.PI * ((atmero[i] || 1.75) / 2) ** 2 / 1000)  // cm³
  const gramm = terf.map((v, i) => v * (suruseg[i] || 1.24))
  const anyagMm = szalMm.reduce((a, b) => a + b, 0), anyagG = gramm.reduce((a, b) => a + b, 0)
  const hasznalt = szalMm.map((mm, i) => mm > 0.01 ? i + 1 : 0).filter(Boolean)
  let szinvaltas = sorok.filter(s => s.startsWith('M6211 ') && !/ A1 /.test(s) && !/ L0\b/.test(s)).length
  if (!szinvaltas && !sorok.some(s => s.startsWith('M6211 '))) {
    // más gépek: a valódi szerszámváltások (T0–T3 sor, ha az előzőtől eltér) – a gyári indító T nem számít
    let akt = -1; for (const s of sorok) if (s[0] === 'T' && /^T\d\s*$/.test(s)) { const t = +s[1]; if (akt >= 0 && t !== akt) szinvaltas++; akt = t }
  }
  return { nSzal, szalMm, terf, gramm, ar, anyagMm, anyagG, hasznalt, szinvaltas, obliteseMm }
}

// ------------------------------------------------------------------ összeállítás

export const perc = s => Math.round(s / 60)
export function idoSzoveg(s) {
  s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60
  return (h ? `${h}h ` : '') + (h || m ? `${m}m ` : '') + `${ss}s`
}

/**
 * @param {string} gcode    a motor kimenete
 * @param {object} o        { beall (beállítás-térkép), stats (motor), stl (Uint8Array), modellTeglalap [x0,y0,x1,y1], szin, verzio }
 * @returns {{gcode:string, ido:number, anyagG:number, anyagMm:number, retegek:number, szintezes:object}}
 */

// ---------------------------------------------------------------- belső perem kiszűrése
// A motor a perem típusát (brim_type) nem ismeri: minden kontúr mentén – a lyukakban is – peremet húz. Az ElegooSlicer
// „auto” / „csak külső” peremnél a lyukakba nem tesz peremet, mert az a furatot hártyával zárja be. Az első rétegben a
// modell (z = első réteg fele) metszete alapján megkeressük a zárt lyukba eső, zárt peremhurkokat, és kihagyjuk őket.
/** STL-metszet z magasságban: [x1,y1,x2,y2,…] szakaszok */
export function metszet(stl, z) {
  const dv = new DataView(stl.buffer, stl.byteOffset, stl.byteLength)
  const n = dv.getUint32(80, true), sz = []
  const v = new Float64Array(9)
  for (let t = 0; t < n; t++) {
    const o = 84 + t * 50 + 12
    for (let k = 0; k < 9; k++) v[k] = dv.getFloat32(o + k * 4, true)
    const pt = []
    for (let a = 0; a < 3; a++) {
      const b = (a + 1) % 3, za = v[a * 3 + 2], zb = v[b * 3 + 2]
      if ((za <= z) !== (zb <= z)) {
        const q = (z - za) / (zb - za)
        pt.push(v[a * 3] + q * (v[b * 3] - v[a * 3]), v[a * 3 + 1] + q * (v[b * 3 + 1] - v[a * 3 + 1]))
      }
    }
    if (pt.length === 4) sz.push(pt[0], pt[1], pt[2], pt[3])
  }
  return sz
}
/** Rétegmetszetek gyorsítótárral: a háromszögek z-tartománya szerint csak az érintetteket vágja. */
export function metszetKeszito(stl) {
  const dv = new DataView(stl.buffer, stl.byteOffset, stl.byteLength), n = dv.getUint32(80, true)
  const zmin = new Float32Array(n), zmax = new Float32Array(n)
  for (let t = 0; t < n; t++) {
    const o = 84 + t * 50 + 12, a = dv.getFloat32(o + 8, true), b = dv.getFloat32(o + 20, true), c = dv.getFloat32(o + 32, true)
    zmin[t] = Math.min(a, b, c); zmax[t] = Math.max(a, b, c)
  }
  const cache = new Map()
  return z => {
    if (cache.has(z)) return cache.get(z)
    const sz = [], v = new Float64Array(9)
    for (let t = 0; t < n; t++) {
      if (zmin[t] > z || zmax[t] < z) continue
      const o = 84 + t * 50 + 12
      for (let k = 0; k < 9; k++) v[k] = dv.getFloat32(o + k * 4, true)
      const pt = []
      for (let a = 0; a < 3; a++) {
        const b = (a + 1) % 3, za = v[a * 3 + 2], zb = v[b * 3 + 2]
        if ((za <= z) !== (zb <= z)) { const q = (z - za) / (zb - za); pt.push(v[a * 3] + q * (v[b * 3] - v[a * 3]), v[a * 3 + 1] + q * (v[b * 3 + 1] - v[a * 3 + 1])) }
      }
      if (pt.length === 4) sz.push(pt[0], pt[1], pt[2], pt[3])
    }
    cache.set(z, sz)
    return sz
  }
}
/** anyagban van-e a pont (páratlan metszés egy sugár mentén) */
export function anyagban(sz, x, y) {
  let db = 0
  for (let i = 0; i < sz.length; i += 4) {
    const y1 = sz[i + 1], y2 = sz[i + 3]
    if ((y1 > y) === (y2 > y)) continue
    const xm = sz[i] + (y - y1) / (y2 - y1) * (sz[i + 2] - sz[i])
    if (xm > x) db++
  }
  return db % 2 === 1
}
const IRANYOK = Array.from({ length: 12 }, (_, i) => [Math.cos(i * Math.PI / 6 + 0.1234), Math.sin(i * Math.PI / 6 + 0.1234)])
/** zárt lyukban van-e a pont: az anyagon kívül (páros metszés), de minden irányban anyag veszi körül */
export function lyukban(sz, x, y, kr = null) {
  if (kr && (x <= kr[0] || x >= kr[2] || y <= kr[1] || y >= kr[3])) return false  // a metszet keretén kívül
  for (let d = 0; d < IRANYOK.length; d++) {
    const [dx, dy] = IRANYOK[d]
    let db = 0
    for (let i = 0; i < sz.length; i += 4) {
      const ax = sz[i] - x, ay = sz[i + 1] - y, bx = sz[i + 2] - x, by = sz[i + 3] - y
      // a sugár (t·d, t>0) és az a–b szakasz metszése
      const ex = bx - ax, ey = by - ay, den = dx * ey - dy * ex
      if (Math.abs(den) < 1e-12) continue
      const t = (ax * ey - ay * ex) / den, u = (ax * dy - ay * dx) / den
      if (t > 0 && u >= 0 && u < 1) db++
    }
    if (db === 0 || db % 2 === 1) return false  // kifelé szabad út, vagy anyagban van
  }
  return true
}
export function belsoPeremSzures(sorok, stl, zKozep) {
  const r1 = sorok.indexOf(';LAYER:1'); if (r1 < 0) return 0
  let r2 = sorok.findIndex((s, i) => i > r1 && s.startsWith(';LAYER:')); if (r2 < 0) r2 = sorok.length
  const pm = sorok.findIndex((s, i) => i > r1 && i < r2 && s.startsWith('; skirt/brim')); if (pm < 0) return 0
  const sz = metszet(stl, zKozep); if (!sz.length) return 0
  const kr = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i < sz.length; i += 2) { kr[0] = Math.min(kr[0], sz[i]); kr[1] = Math.min(kr[1], sz[i + 1]); kr[2] = Math.max(kr[2], sz[i]); kr[3] = Math.max(kr[3], sz[i + 1]) }
  // pályák: egymást követő kiadagoló XY-mozgások
  const utak = []
  let x = NaN, y = NaN, ut = null
  for (let i = pm; i < r2; i++) {
    const s = sorok[i]
    if (!/^G[01] /.test(s)) continue
    const mx = /X(-?[\d.]+)/.exec(s), my = /Y(-?[\d.]+)/.exec(s), me = / E(-?[\d.]+)/.exec(s)
    const nx = mx ? +mx[1] : x, ny = my ? +my[1] : y
    if ((mx || my) && me && +me[1] > 0) {
      if (!ut) { ut = { kezd: [x, y], pont: [], sorok: [] }; utak.push(ut) }
      ut.pont.push([nx, ny]); ut.sorok.push(i)
    } else if (mx || my || (me && +me[1] < 0)) ut = null
    x = nx; y = ny
  }
  let torolt = 0
  for (const u of utak) {
    const vege = u.pont[u.pont.length - 1]
    if (u.pont.length < 6 || Math.hypot(vege[0] - u.kezd[0], vege[1] - u.kezd[1]) > 0.05) continue  // csak zárt hurok
    const lep = Math.max(1, Math.floor(u.pont.length / 8))
    let mind = true
    for (let k = 0; k < u.pont.length && mind; k += lep) mind = lyukban(sz, u.pont[k][0], u.pont[k][1], kr)
    if (!mind) continue
    for (const i of u.sorok) sorok[i] = null
    torolt++
  }
  if (torolt) for (let i = sorok.length - 1; i >= 0; i--) if (sorok[i] === null) sorok.splice(i, 1)
  return torolt
}

// ---------------------------------------------------------------- vonalak összekötése (cikcakk)
// A motor a tömör (és a 100%-os) kitöltés vonalait egyenként húzza: vonal → visszahúzás → Z-emelés → vissza a kiinduló
// oldalra → következő vonal. Egy 39×34 mm-es tömör rétegben ez ~250 visszahúzás és ~6 m üres út (szálhúzás, karcok,
// +40% idő). Az ElegooSlicer a szomszédos vonalakat cikcakkban köti össze. Itt minden olyan vonalat, amelynek a vége
// közelebb esik az előző vonal végéhez, megfordítunk; ha a köztes út rövidebb a visszahúzási küszöbnél, a visszahúzás és
// a Z-emelés elmarad (mint az ElegooSlicernél). A vonalak sorrendje és anyagmennyisége nem változik.
const RE_VH = /^G1 E-([\d.]+) F(\d+)$/, RE_ZF = /^G1 Z([\d.]+) F\d+$/, RE_UT = /^G0 X(-?[\d.]+) Y(-?[\d.]+)$/,
  RE_Z = /^G1 Z([\d.]+)$/, RE_VI = /^G1 E([\d.]+) F\d+$/, RE_F = /^G1 F\d+$/, RE_P = /^G1 X(-?[\d.]+) Y(-?[\d.]+) E([\d.]+)$/
export function vonalOsszekotes(sorok, kuszob = 0.8, metszetZ = null, retegVastag = 0.2) {
  // egy „vonalegység”: VH, ZF, UT, Z, VI, [F], P+ (visszahúzás, Z-emelés, utazás, leengedés, visszatolás, nyomtatás)
  const egyseg = i => {
    const vh = RE_VH.exec(sorok[i] ?? ''); if (!vh) return null
    const zf = RE_ZF.exec(sorok[i + 1] ?? ''), ut = RE_UT.exec(sorok[i + 2] ?? ''), z = RE_Z.exec(sorok[i + 3] ?? ''), vi = RE_VI.exec(sorok[i + 4] ?? '')
    if (!zf || !ut || !z || !vi || vi[1] !== vh[1]) return null
    let k = i + 5
    const f = RE_F.test(sorok[k] ?? '') ? sorok[k++] : null
    const pontok = []
    while (k < sorok.length) { const p = RE_P.exec(sorok[k]); if (!p) break; pontok.push(p); k++ }
    if (!pontok.length) return null
    const xy = [[+ut[1], +ut[2]], ...pontok.map(p => [+p[1], +p[2]])]
    return { i, k, sor: sorok.slice(i, i + 5), z: z[1], f, xy, e: pontok.map(p => p[3]) }
  }
  const pontSorok = (u, fordit) => {
    const ki = []
    if (!fordit) for (let j = 1; j < u.xy.length; j++) ki.push(`G1 X${u.xy[j][0].toFixed(3)} Y${u.xy[j][1].toFixed(3)} E${u.e[j - 1]}`)
    else for (let j = u.xy.length - 1; j >= 1; j--) ki.push(`G1 X${u.xy[j - 1][0].toFixed(3)} Y${u.xy[j - 1][1].toFixed(3)} E${u.e[j - 1]}`)
    return ki
  }
  let osszekotott = 0
  const ki = []
  let i = 0
  while (i < sorok.length) {
    // egymást közvetlenül követő egységek futama (azonos rétegmagasságon)
    const futam = []
    let j = i
    for (;;) { const u = egyseg(j); if (!u || (futam.length && u.z !== futam[0].z)) break; futam.push(u); j = u.k }
    if (futam.length < 2) { ki.push(sorok[i]); i++; continue }
    // legközelebbi szomszéd sorrend (a vonal mindkét végéről indulhat). Az első és az utolsó egység a helyén és eredeti
    // irányában marad: a futam után következő mozgások (pl. a motor visszahúzás nélküli rövid ugrásai) az eredeti
    // végpontra számítanak.
    // kötött-e az utolsó: ha a futam után az első mozgás nem visszahúzással induló (abszolút) utazás, akkor igen
    let kotott = true
    for (let q = j; q < sorok.length; q++) {
      const t = sorok[q]
      if (t.startsWith(';LAYER:')) { kotott = false; break }
      if (/^G[0-3] /.test(t)) { kotott = !RE_VH.test(t); break }
    }
    const utolso = kotott ? futam.length - 1 : -1
    const maradt = new Set(futam.keys()); maradt.delete(0); if (kotott) maradt.delete(utolso)
    let poz = futam[0].xy[futam[0].xy.length - 1], leg0 = kotott ? true : null
    ki.push(...futam[0].sor, ...(futam[0].f ? [futam[0].f] : []), ...pontSorok(futam[0], false))
    while (maradt.size || leg0 !== null) {
      let leg = -1, legD = Infinity, legF = false
      if (!maradt.size) { leg = utolso; legF = false; const a = futam[leg].xy[0]; legD = Math.hypot(a[0] - poz[0], a[1] - poz[1]); leg0 = null }
      else for (const m of maradt) {
        const u = futam[m], a = u.xy[0], b = u.xy[u.xy.length - 1]
        const da = Math.hypot(a[0] - poz[0], a[1] - poz[1]), db = Math.hypot(b[0] - poz[0], b[1] - poz[1])
        if (da < legD) { legD = da; leg = m; legF = false }
        if (db < legD) { legD = db; leg = m; legF = true }
      }
      if (leg !== utolso) maradt.delete(leg)
      const u = futam[leg], kezd = legF ? u.xy[u.xy.length - 1] : u.xy[0]
      if (legD < kuszob) {
        // nyomtatott összekötő a fal mentén (mint az ElegooSlicer cikcakkja): kitölti a 45°-os vonalvégek közti
        // háromszögeket; anyag/mm a következő vonal első szakaszáé
        const a = u.xy[legF ? u.xy.length - 1 : 0], b = u.xy[legF ? u.xy.length - 2 : 1]
        const sz = Math.hypot(b[0] - a[0], b[1] - a[1]), eMm = sz > 0.05 ? +u.e[legF ? u.e.length - 1 : 0] / sz : 0
        if (u.f) ki.push(u.f)
        // csak ha a szakasz anyagban halad (a modell rétegközépi metszete szerint) – egy lyuk szélén nem nyomtatunk át
        let bent = false
        if (metszetZ) {
          const sz = metszetZ(+u.z - retegVastag / 2)
          bent = [0.25, 0.5, 0.75].every(t => anyagban(sz, poz[0] + (kezd[0] - poz[0]) * t, poz[1] + (kezd[1] - poz[1]) * t))
        }
        if (bent && eMm > 0 && eMm < 0.2 && legD > 0.001) ki.push(`G1 X${kezd[0].toFixed(3)} Y${kezd[1].toFixed(3)} E${(legD * eMm).toFixed(5)}`)
        else ki.push(`G1 X${kezd[0].toFixed(3)} Y${kezd[1].toFixed(3)} F30000`, ...(u.f ? [u.f] : []))
        osszekotott++
        ki.push(...pontSorok(u, legF))
        poz = legF ? u.xy[0] : u.xy[u.xy.length - 1]
        continue
      } else {
        ki.push(u.sor[0], u.sor[1], `G0 X${kezd[0].toFixed(3)} Y${kezd[1].toFixed(3)}`, u.sor[3], u.sor[4])
      }
      if (u.f) ki.push(u.f)
      ki.push(...pontSorok(u, legF))
      poz = legF ? u.xy[0] : u.xy[u.xy.length - 1]
    }
    i = j
  }
  sorok.length = 0
  for (const s of ki) sorok.push(s)
  return osszekotott
}

// ---------------------------------------------------------------- üres színváltások törlése
// A motor rétegenként a szálak sorrendjében vált – akkor is, ha egy szállal abban a rétegben semmit sem nyomtat: ilyenkor
// a CANVAS-csere teljes öblítéssel lefut, majd azonnal jön a következő váltás (a „dog” 4 színű modellen 305-ből 83, ≈19 g
// öblítés). Az üres váltást kihagyjuk, és a következő váltás öblítését (L) és régi hőfokát (Q) a ténylegesen előtte
// használt szálhoz igazítjuk. terkep: tömör szálindex → CANVAS-rekesz (1–4), a beállítások listái tömör sorrendűek.
export function uresSzinvaltasTorles(sorok, beall, terkep) {
  const lista = k => { const x = beall[k]; return Array.isArray(x) ? x.map(Number) : String(x ?? '').split(',').map(Number) }
  const mx = lista('flush_volumes_matrix'), n = Math.round(Math.sqrt(mx.length))
  if (!terkep || terkep.length < 2 || n !== terkep.length) return 0
  const szorzo = +(Array.isArray(beall.flush_multiplier) ? beall.flush_multiplier[0] : beall.flush_multiplier) || 1
  const atmero = lista('filament_diameter'), ho = lista('nozzle_temperature')
  const tomor = t => terkep.indexOf(t + 1)  // fizikai T → tömör index
  const RE_M = /^M6211 T(\d) L([\d.]+)( .*)?$/
  // blokkok: kezdete a „; filament end gcode” sor, M6211 sora
  const blokk = []
  for (let i = 0; i < sorok.length; i++) {
    const m = RE_M.exec(sorok[i]); if (!m || / A1 /.test(sorok[i])) continue
    let k = i; while (k > 0 && i - k < 12 && !sorok[k].startsWith('; filament end gcode')) k--
    if (!sorok[k].startsWith('; filament end gcode')) continue
    blokk.push({ kezd: k, m6211: i, t: +m[1] })
  }
  if (blokk.length < 2) return 0
  const torol = new Set()
  let torolt = 0, elozoT = null
  // a nyomtatás előtti aktív szál: az első T-sor (kezdő betöltés) – a blokkok előtt
  for (let i = 0; i < (blokk[0]?.kezd ?? 0); i++) { const t = /^T(\d)\s*$/.exec(sorok[i]); if (t) elozoT = +t[1] }
  for (let b = 0; b < blokk.length; b++) {
    const B = blokk[b], kov = blokk[b + 1]
    if (kov) {
      let ures = true
      for (let i = B.m6211 + 1; i < kov.kezd; i++) {
        const s = sorok[i]
        if (s.startsWith(';LAYER:') || (/^G1 X/.test(s) && / E[\d.]+/.test(s) && !/ E-/.test(s))) { ures = false; break }
      }
      if (ures && elozoT !== null) {
        for (let i = B.kezd; i < kov.kezd; i++) torol.add(i)
        torolt++
        continue  // elozoT marad: a következő váltás innen indul
      }
    }
    // élő blokk: L és Q a ténylegesen előző szálhoz
    if (elozoT !== null && elozoT !== B.t) {
      const a = tomor(elozoT), c = tomor(B.t)
      if (a >= 0 && c >= 0) {
        const d = atmero[c] || atmero[0] || 1.75, ter = Math.PI * d * d / 4
        const L = mx[a * n + c] * szorzo / ter
        sorok[B.m6211] = sorok[B.m6211].replace(/ L[\d.]+/, ' L' + (+L.toFixed(4))).replace(/ Q\d+/, ' Q' + (ho[a] || ho[0]))
      }
    }
    elozoT = B.t
  }
  if (torol.size) { let j = 0; for (let i = 0; i < sorok.length; i++) if (!torol.has(i)) sorok[j++] = sorok[i]; sorok.length = j }
  return torolt
}

// ---------------------------------------------------------------- pályaegyszerűsítés
// A festett (több millió háromszöges) modellek színhatárain a motor minden apró élt külön szakaszként ír ki: a „dog”
// G-code szakaszainak 89%-a 0,2 mm alatti (ElegooSlicer: 22%), a fájl 3,4× nagyobb, a nyomtató mozgástervezője lassul.
// Az egymást követő nyomtató szakaszokat összevonjuk, ha a közbülső pontok a tűrésen (0,0125 mm, mint az Orca
// felbontása) belül esnek, és az anyag/mm legfeljebb 10%-kal tér el; az anyagmennyiség (E összege) nem változik.
const RE_SZ = /^G1 X(-?[\d.]+) Y(-?[\d.]+) E([\d.]+)$/
export function palyaEgyszerusites(sorok, tures = 0.0125) {
  const ki = []
  let x = 0, y = 0, osszevont = 0
  const tav = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy
    if (l2 < 1e-12) return Math.hypot(px - ax, py - ay)
    return Math.abs((px - ax) * dy - (py - ay) * dx) / Math.sqrt(l2)
  }
  for (let i = 0; i < sorok.length; i++) {
    const m = RE_SZ.exec(sorok[i])
    if (!m) {
      const s = sorok[i]
      if (/^G[0-3] /.test(s)) { const a = /X(-?[\d.]+)/.exec(s), b = /Y(-?[\d.]+)/.exec(s); if (a) x = +a[1]; if (b) y = +b[1] }
      ki.push(s); continue
    }
    // futam
    const P = [[x, y]], Ev = []
    let j = i
    for (; j < sorok.length; j++) { const q = RE_SZ.exec(sorok[j]); if (!q) break; P.push([+q[1], +q[2]]); Ev.push(q[3]) }
    let a = 0
    while (a < P.length - 1) {
      let k = a + 1
      const hossz0 = Math.hypot(P[a + 1][0] - P[a][0], P[a + 1][1] - P[a][1])
      const epm0 = hossz0 > 1e-6 ? +Ev[a] / hossz0 : null
      while (k + 1 < P.length && k - a < 64) {
        const c = k + 1
        const hc = Math.hypot(P[c][0] - P[c - 1][0], P[c][1] - P[c - 1][1])
        if (epm0 !== null && hc > 1e-6) { const e = +Ev[c - 1] / hc; if (Math.abs(e - epm0) > 0.1 * epm0) break }
        let jo = true
        for (let q = a + 1; q < c; q++) if (tav(P[q][0], P[q][1], P[a][0], P[a][1], P[c][0], P[c][1]) > tures) { jo = false; break }
        // a közbülső pontoknak a húr két vége közé kell esniük (visszafordulás ne tűnjön el)
        if (jo) { const dx = P[c][0] - P[a][0], dy = P[c][1] - P[a][1], l2 = dx * dx + dy * dy
          for (let q = a + 1; q < c && jo; q++) { const t = ((P[q][0] - P[a][0]) * dx + (P[q][1] - P[a][1]) * dy) / (l2 || 1); if (t < -1e-6 || t > 1 + 1e-6) jo = false } }
        if (!jo) break
        k = c
      }
      let e = 0, dec = 0
      for (let q = a; q < k; q++) { e += +Ev[q]; dec = Math.max(dec, (Ev[q].split('.')[1] ?? '').length) }
      ki.push(`G1 X${P[k][0].toFixed(3)} Y${P[k][1].toFixed(3)} E${e.toFixed(Math.max(5, dec))}`)
      osszevont += k - a - 1
      a = k
    }
    x = P[P.length - 1][0]; y = P[P.length - 1][1]
    i = j - 1
  }
  sorok.length = 0
  for (const s of ki) sorok.push(s)
  return osszevont
}

/** Csúcsegyesítés rácsra (mm): új bináris STL + régi→új háromszögindex (-1 = elhagyva). null, ha nincs mit egyesíteni. */
export function hegesztes(stl, racs) {
  const dv = new DataView(stl.buffer, stl.byteOffset, stl.byteLength), n = dv.getUint32(80, true)
  const kulcs = new Map(), rep = [], vid = new Int32Array(n * 3)
  const E = 1 << 15
  for (let t = 0; t < n; t++) for (let v = 0; v < 3; v++) {
    const o = 84 + t * 50 + 12 + v * 12, x = dv.getFloat32(o, true), y = dv.getFloat32(o + 4, true), z = dv.getFloat32(o + 8, true)
    const k = ((Math.round(x / racs) + E) * 65536 + (Math.round(y / racs) + E)) * 65536 + (Math.round(z / racs) + E)
    let i = kulcs.get(k)
    if (i === undefined) { i = rep.length / 3; kulcs.set(k, i); rep.push(x, y, z) }
    vid[t * 3 + v] = i
  }
  const uj = new Int32Array(n).fill(-1)
  let m = 0
  for (let t = 0; t < n; t++) { const a = vid[t * 3], b = vid[t * 3 + 1], c = vid[t * 3 + 2]; if (a !== b && b !== c && a !== c) uj[t] = m++ }
  if (m === n && rep.length / 3 === n * 3) return null
  const ki = new Uint8Array(84 + m * 50), dk = new DataView(ki.buffer)
  ki.set(stl.subarray(0, 80)); dk.setUint32(80, m, true)
  for (let t = 0; t < n; t++) {
    const u = uj[t]; if (u < 0) continue
    const o = 84 + u * 50
    for (let k = 0; k < 12; k++) ki[o + k] = stl[84 + t * 50 + k]
    for (let v = 0; v < 3; v++) { const i = vid[t * 3 + v]; for (let c = 0; c < 3; c++) dk.setFloat32(o + 12 + v * 12 + c * 4, rep[i * 3 + c], true) }
  }
  return { stl: ki, uj }
}

// ---------------------------------------------------------------- perem pótlása (többszínű ág)
// A motor többszínű (festett 3MF) ága nem rajzol peremet. Ha a beállítás peremet kér és az 1. rétegben nincs
// „; skirt/brim”, az 1. réteg tényleges nyomtatási pályáiból (vonalszélességgel kövérítve) kiszámoljuk a lenyomatot,
// és annak KÜLSŐ körvonalai köré tesszük a perem hurkait (auto / csak külső: lyukba nem kerül). A blokk önálló:
// visszahúz, odamegy, nyomtat, visszahúz, visszaáll az eredeti pozícióra és állapotra.
export function peremPotlas(sorok, beall) {
  const v = k => { const x = beall[k]; return +(Array.isArray(x) ? x[0] : x) }
  const tipus = String((Array.isArray(beall.brim_type) ? beall.brim_type[0] : beall.brim_type) ?? 'auto_brim')
  const szel = v('brim_width')
  if (tipus === 'no_brim' || !(szel > 0)) return 0
  const r1 = sorok.indexOf(';LAYER:1'); if (r1 < 0) return 0
  let r2 = sorok.indexOf(';LAYER:2', r1); if (r2 < 0) r2 = sorok.length
  for (let i = r1; i < r2; i++) if (sorok[i].startsWith('; skirt/brim') || sorok[i] === ';TYPE:Brim') return 0
  const RE = /^G1 X(-?[\d.]+) Y(-?[\d.]+) E([\d.]+)/
  // állapot a fájl elejétől: pozíció, F, Z
  let x = 0, y = 0, F = 3000, Z = v('initial_layer_print_height') || 0.2, e1 = -1
  const vonalak = [], eMm = []
  let akt = null
  for (let i = 0; i < r2; i++) {
    const s = sorok[i]
    if (/^G[0-3] /.test(s)) {
      const m = RE.exec(s)
      const ax = /X(-?[\d.]+)/.exec(s), ay = /Y(-?[\d.]+)/.exec(s), af = /F([\d.]+)/.exec(s), az = /Z([\d.]+)/.exec(s)
      const nx = ax ? +ax[1] : x, ny = ay ? +ay[1] : y
      if (i > r1 && m && +m[3] > 0) {
        if (e1 < 0) e1 = i
        if (!akt) { akt = [[x, y]]; vonalak.push(akt) }
        akt.push([nx, ny])
        const h = Math.hypot(nx - x, ny - y); if (h > 0.5) eMm.push(+m[3] / h)
      } else akt = null
      if (af && (e1 < 0 || i < e1)) F = +af[1]
      if (az && (e1 < 0 || i < e1)) Z = +az[1]
      x = nx; y = ny
    } else akt = null
  }
  if (e1 < 0 || !vonalak.length || !eMm.length) return 0
  // a beszúrási pont előtti pozíció: az e1 sor kezdőpontja
  let px = 0, py = 0
  for (let i = 0; i < e1; i++) { const s = sorok[i]; if (/^G[0-3] /.test(s)) { const ax = /X(-?[\d.]+)/.exec(s), ay = /Y(-?[\d.]+)/.exec(s); if (ax) px = +ax[1]; if (ay) py = +ay[1] } }
  let Fe = F
  for (let i = r1; i < e1; i++) { const af = /^G1 F([\d.]+)\s*$/.exec(sorok[i]); if (af) Fe = +af[1] }
  eMm.sort((a, b) => a - b)
  const lw = v('initial_layer_line_width') || v('line_width') || 0.5
  // anyag/mm a perem saját vonalszélességére (Orca-képlet: (w − h·(1−π/4))·h / szálkeresztmetszet × áramlás).
  // A 3.12.2 a réteg pályáinak mediánját vette (0,0298 – a motor 0,42 mm-es vonala), a 0,5 mm-es hurokköz
  // mellett ez réseket hagyott (valós nyomtatáson szaggatott, egymást nem érő hurkok). ElegooSlicer: 0,0361.
  const d = v('filament_diameter') || 1.75, aram = v('filament_flow_ratio') || 1, rh = Z > 0 && Z < 1 ? Z : 0.2
  const epm = Math.max(eMm[eMm.length >> 1], (lw - rh * (1 - Math.PI / 4)) * rh / (Math.PI * d * d / 4) * aram)
  const hezag = Number.isFinite(v('brim_object_gap')) ? v('brim_object_gap') : 0.1
  const db = Math.max(1, Math.floor(szel / lw + 1e-6))
  const rm = sorok.map(s => /^G1 E-([\d.]+) F(\d+)/.exec(s)).find(Boolean)
  const um = sorok.map(s => /^G1 E([\d.]+) F(\d+)\s*$/.exec(s)).find(m => m && rm && Math.abs(+m[1] - +rm[1]) < 1e-6)
  const vh = rm ? +rm[1] : 0.8, vhF = rm ? rm[2] : '1800', viF = um ? um[2] : '1800'
  const S = 1000
  const { ClipperOffset, Paths, PolyTree, JoinType, EndType, Clipper } = ClipperLib
  const co = new ClipperOffset(2, 0.25 * S / 10)
  for (const vl of vonalak) co.AddPath(vl.map(([a, b]) => ({ X: Math.round(a * S), Y: Math.round(b * S) })), JoinType.jtRound, EndType.etOpenRound)
  const fa = new PolyTree(); co.Execute(fa, lw / 2 * S)
  const kulso = fa.Childs().map(c => c.Contour()).filter(c => c.length > 2)
  if (!kulso.length) return 0
  const hurkok = []
  for (let k = db - 1; k >= 0; k--) {  // kívülről befelé
    const o = new ClipperOffset(2, 0.25 * S / 10)
    o.AddPaths(kulso, JoinType.jtRound, EndType.etClosedPolygon)
    const ki = new Paths(); o.Execute(ki, (hezag + lw / 2 + k * lw) * S)
    for (const p of ki) if (p.length > 2 && Clipper.Orientation(p)) hurkok.push(p.map(q => [q.X / S, q.Y / S]))
  }
  if (!hurkok.length) return 0
  const f3 = n => n.toFixed(3)
  const blokk = ['; skirt/brim', ';TYPE:Brim', `G1 E-${vh.toFixed(4)} F${vhF}`]
  let cx = px, cy = py
  for (const h of hurkok) {
    // a legközelebbi ponttól indul
    let bi = 0, bd = Infinity
    for (let i = 0; i < h.length; i++) { const d = Math.hypot(h[i][0] - cx, h[i][1] - cy); if (d < bd) { bd = d; bi = i } }
    const p = [...h.slice(bi), ...h.slice(0, bi), h[bi]]
    blokk.push(`G1 Z${(Z + 0.4).toFixed(3)} F30000`, `G0 X${f3(p[0][0])} Y${f3(p[0][1])}`, `G1 Z${Z.toFixed(3)}`, `G1 E${vh.toFixed(4)} F${viF}`, `G1 F${Fe}`)
    for (let i = 1; i < p.length; i++) {
      const d = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (d < 1e-4) continue
      blokk.push(`G1 X${f3(p[i][0])} Y${f3(p[i][1])} E${(d * epm).toFixed(5)}`)
    }
    blokk.push(`G1 E-${vh.toFixed(4)} F${vhF}`)
    cx = p[p.length - 1][0]; cy = p[p.length - 1][1]
  }
  blokk.push(`G1 Z${(Z + 0.4).toFixed(3)} F30000`, `G0 X${f3(px)} Y${f3(py)}`, `G1 Z${Z.toFixed(3)}`, `G1 E${vh.toFixed(4)} F${viF}`, `G1 F${Fe}`, '; perem vége')
  sorok.splice(e1, 0, ...blokk)
  return hurkok.length
}

// ---------------------------------------------------------------- falsorrend: belső fal a külső előtt
// A motor többszínű ága szálanként előbb az összes KÜLSŐ falat nyomja, utána a belsőket (az egyszínű ág és az
// ElegooSlicer: „inner wall/outer wall”). Kifelé nyomva a külső fal nem a belsőnek támaszkodik: valós nyomtatáson
// egyenetlen, „szétválónak” látszó rétegek az oldalfalon. Szálszakaszonként a külső falhurkok blokkját (külső fal
// sebessége, zárt hurkok) és az utána jövő belső falhurkok blokkját felcseréljük; minden hurok saját előkészítő
// mozgásával (visszahúzás, emelés, odaút, visszatolás) együtt mozog, így az állapot nem változik.
export function falSorrend(sorok, beall) {
  const v = k => { const x = beall[k]; return Array.isArray(x) ? x[0] : x }
  if (!/^inner wall\/outer wall$/.test(String(v('wall_sequence') ?? 'inner wall/outer wall'))) return 0
  const kF = Math.round(+v('outer_wall_speed') * 60), bF = Math.round(+v('inner_wall_speed') * 60)
  if (!(kF > 0) || !(bF > 0) || kF === bF) return 0
  const RE_NY = /^G1 X(-?[\d.]+) Y(-?[\d.]+) E[\d.]/
  let csere = 0
  // szakaszhatárok: réteg és szálcsere
  const hatar = [0]
  for (let i = 0; i < sorok.length; i++) if (sorok[i].startsWith(';LAYER:') || /^T\d\s*$/.test(sorok[i])) hatar.push(i + 1)
  hatar.push(sorok.length)
  const uj = []
  for (let h = 0; h < hatar.length - 1; h++) {
    const a0 = hatar[h], a1 = hatar[h + 1]
    // futamok a szakaszban
    const fut = []
    let F = null, x = 0, y = 0, akt = null, vege = a0 - 1
    for (let i = a0; i < a1; i++) {
      const s = sorok[i]
      const af = /^G[0-3] .*F(\d+)/.exec(s); if (af) F = +af[1]
      const m = RE_NY.exec(s)
      if (m) {
        if (!akt) {
          // előkészítés: az előző futam vége után, a legutolsó visszahúzástól (ha nincs: az odaúttól)
          let k = i - 1, ret = -1, ut = -1
          while (k > vege) { if (/^G1 E-/.test(sorok[k])) { ret = k; break } if (/^G0 /.test(sorok[k]) && ut < 0) ut = k; k-- }
          const ele = ret >= 0 ? ret : ut >= 0 ? ut : i
          akt = { ele, x0: x, y0: y, F, zart: false, vege: i }
        }
        akt.vege = i; if (akt.F !== F) akt.F = -1
        x = +m[1]; y = +m[2]
      } else if (/^G[0-3] .*[XYZ]-?[\d.]|^G1 E-/.test(s)) {
        if (akt) { akt.zart = Math.hypot(x - akt.x0, y - akt.y0) < 0.02; fut.push(akt); vege = akt.vege; akt = null }
        const ax = /X(-?[\d.]+)/.exec(s), ay = /Y(-?[\d.]+)/.exec(s); if (ax) x = +ax[1]; if (ay) y = +ay[1]
      }
    }
    if (akt) { akt.zart = Math.hypot(x - akt.x0, y - akt.y0) < 0.02; fut.push(akt) }
    // A blokk (külső) + közvetlenül utána B blokk (belső)
    let kesz = false
    for (let f = 0; f < fut.length && !kesz; f++) {
      if (!(fut[f].F === kF && fut[f].zart)) continue
      let g = f; while (g + 1 < fut.length && fut[g + 1].F === kF && fut[g + 1].zart) g++
      let b = g; while (b + 1 < fut.length && fut[b + 1].F === bF && fut[b + 1].zart) b++
      if (b === g) break
      // a két blokk között csak megjegyzés / üres sor lehet
      const koz = sorok.slice(fut[g].vege + 1, fut[g + 1].ele)
      if (koz.some(s => s.trim() && !s.startsWith(';'))) break
      const A = sorok.slice(fut[f].ele, fut[g].vege + 1), B = sorok.slice(fut[g + 1].ele, fut[b].vege + 1)
      // a B blokk végén érvényes F-et visszaállítjuk (a következő futam erre számíthat)
      let Fb = null; for (let i = fut[g + 1].ele; i <= fut[b].vege; i++) { const af = /^G[0-3] .*F(\d+)/.exec(sorok[i]); if (af) Fb = af[1] }
      uj.push([fut[f].ele, fut[b].vege + 1, [...B, ...koz, ...A, ...(Fb ? [`G1 F${Fb}`] : [])]])
      csere++; kesz = true
    }
  }
  for (let k = uj.length - 1; k >= 0; k--) { const [a, b, s] = uj[k]; sorok.splice(a, b - a, ...s) }
  return csere
}

// ---------------------------------------------------------------- falvonalak anyaga a többszínű ágban
// A motor többszínű ága a falhurkokat vonalszélességnyi (0,42 mm) távolságra teszi, de csak 0,42 mm-es vonalnyi
// anyagot ad (0,0298 mm/mm). Az Orca/ElegooSlicer a szomszédos falakat w − h·(1−π/4) távolságra teszi (0,377 mm),
// tehát a vonalak összenyomódnak; itt viszont kb. 0,04 mm rés marad közöttük – valós nyomtatáson 3 falnál jól
// látható rések a falvonalak között. A falhurkok (külső és belső fal sebességével nyomott zárt futamok) anyagát
// w / (w − h·(1−π/4)) arányban növeljük, hogy a 0,42 mm-es közön összeérjenek (0,2 mm-es rétegnél ×1,114).
export function falAnyag(sorok, beall) {
  const v = k => { const x = beall[k]; return Array.isArray(x) ? x[0] : x }
  const kF = Math.round(+v('outer_wall_speed') * 60), bF = Math.round(+v('inner_wall_speed') * 60)
  const w = +v('line_width') > 0 ? +v('line_width') : 0.42
  if (!(kF > 0) || !(bF > 0)) return 0
  const RE = /^G1 X(-?[\d.]+) Y(-?[\d.]+) E([\d.]+)(.*)$/
  let F = null, x = 0, y = 0, h = +v('layer_height') || 0.2, akt = null, db = 0
  const lezar = () => {
    if (!akt) return
    if (Math.hypot(x - akt.x0, y - akt.y0) < 0.05 && akt.ok) {
      const k = w / (w - h * (1 - Math.PI / 4))
      for (const i of akt.sorok) { const m = RE.exec(sorok[i]); sorok[i] = `G1 X${m[1]} Y${m[2]} E${(+m[3] * k).toFixed(5)}${m[4]}` }
      db++
    }
    akt = null
  }
  let reteg1 = false, zElo = 0, z = 0
  for (let i = 0; i < sorok.length; i++) {
    const s = sorok[i]
    if (s.startsWith(';LAYER:')) { lezar(); reteg1 = s === ';LAYER:1'; continue }
    if (!/^G[0-3] /.test(s)) continue
    const af = /F(\d+)/.exec(s); if (af) F = +af[1]
    const m = RE.exec(s)
    if (m && !reteg1) {
      if (!akt) akt = { x0: x, y0: y, sorok: [], ok: true }
      akt.sorok.push(i); if (F !== kF && F !== bF) akt.ok = false
      x = +m[1]; y = +m[2]
      continue
    }
    if (/[XYZ]-?[\d.]|^G1 E-/.test(s)) lezar()
    const az = /Z(-?[\d.]+)/.exec(s)
    if (az) { const nz = +az[1]; if (nz > z + 1e-6 && nz - z < 0.5 && nz - zElo > 0) { /* réteg-z követés */ } z = nz }
    const ax = /X(-?[\d.]+)/.exec(s), ay = /Y(-?[\d.]+)/.exec(s); if (ax) x = +ax[1]; if (ay) y = +ay[1]
  }
  lezar()
  return db
}

// ---------------------------------------------------------------- saját kis törlőtorony (többszínű)
// Az ElegooSlicer minden színcsere után először a törlőtornyot nyomja: ott áll be az anyagáramlás. A motor tornya
// itt túl drága (dog: 11 ó, 207 g), torony nélkül viszont a csere utáni első nyomtatott hely (valós nyomtatáson a
// kis fehér szegmensek) csomós, szálas. Ezért: egy kicsi (oldal × oldal mm) tömör négyzet a tálca szabad részén.
// Rétegenként a hurkait a réteg színcseréi között osztjuk szét (csere után azonnal azok jönnek), csere nélküli
// rétegen az aktív szál nyomja végig – az utolsó cserés rétegig. Minden blokk visszahúzott állapotban ér véget,
// ha előtte is az volt, és utána a G-code eredeti (abszolút) odaútja folytatódik.
export function toronyBeszuras(sorok, beall, oldal = 12) {
  const v = k => { const x = beall[k]; return Array.isArray(x) ? x[0] : x }
  const lw = +v('line_width') > 0 ? +v('line_width') : 0.42
  const d = +v('filament_diameter') || 1.75, aram = +v('filament_flow_ratio') || 1
  // rétegek, színcserék, rétegmagasság, a modell kerete
  const retegKezd = [], csere = new Map(), zR = new Map()
  let reteg = -1, z = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, x = 0, y = 0
  for (let i = 0; i < sorok.length; i++) {
    const s = sorok[i]
    const lm = /^;LAYER:(\d+)\s*$/.exec(s)
    if (lm) { reteg = +lm[1]; retegKezd[reteg] = i; continue }
    if (/^T\d\s*$/.test(s) && reteg >= 1) { if (!csere.has(reteg)) csere.set(reteg, []); csere.get(reteg).push(i) }
    if (/^G[0-3] /.test(s)) {
      const az = /Z(-?[\d.]+)/.exec(s); if (az) z = +az[1]
      const ax = /X(-?[\d.]+)/.exec(s), ay = /Y(-?[\d.]+)/.exec(s)
      const nx = ax ? +ax[1] : x, ny = ay ? +ay[1] : y
      if (reteg >= 1 && (ax || ay) && / E[\d.]/.test(s)) {
        if (!zR.has(reteg)) zR.set(reteg, z)
        x0 = Math.min(x0, nx, x); y0 = Math.min(y0, ny, y); x1 = Math.max(x1, nx, x); y1 = Math.max(y1, ny, y)
      }
      x = nx; y = ny
    }
  }
  if (!csere.size || !(x1 > x0)) return null
  const utolso = Math.max(...csere.keys())
  // hely: a modelltől (perem nélkül is) legalább 8 mm-re, a tálca szélétől 15 mm-re; a hátsó-jobb saroktól kezdve
  const tav = 8, szel = 15
  const asz = asztalMeret(beall.printable_area ?? beall.bed_shape) || { x0: 0, y0: 0, x1: 256, y1: 256 }
  const jelolt = []
  const ys = [asz.y1 - szel - oldal / 2, asz.y0 + szel + oldal / 2, (asz.y0 + asz.y1) / 2], xs = [asz.x1 - szel - oldal / 2, asz.x0 + szel + oldal / 2, (asz.x0 + asz.x1) / 2]
  for (const cy of ys) for (const cx of xs) jelolt.push([cx, cy])
  const jo = ([cx, cy]) => cx + oldal / 2 + tav < x0 || cx - oldal / 2 - tav > x1 || cy + oldal / 2 + tav < y0 || cy - oldal / 2 - tav > y1
  const hely = jelolt.find(jo)
  if (!hely) return null
  const [cx, cy] = hely
  // hurkok kívülről befelé
  const hurkok = []
  for (let k = 0; ; k++) { const r = oldal / 2 - lw / 2 - k * lw; if (r < lw / 2) break; hurkok.push(r) }
  const K = hurkok.length
  const f3 = n => n.toFixed(3)
  const rm = sorok.map(s => /^G1 E-([\d.]+) F(\d+)/.exec(s)).find(Boolean)
  const R = rm ? rm[1] : '0.8000', RF = rm ? rm[2] : '1800'
  const visszahuzva = idx => {  // a beszúrási pont előtti állapot
    for (let k = idx - 1; k >= 0; k--) {
      const s = sorok[k]
      if (/^G1 E-/.test(s)) return true
      if (/^G1 E[\d.]/.test(s)) return false
      if (/^G[0-3] .*[XY]-?[\d.].* E[\d.]/.test(s)) return false
    }
    return true
  }
  const blokk = (idx, retegSz, tol, ig) => {
    const zz = zR.get(retegSz); if (zz == null) return null
    const h = retegSz === 1 ? (+v('initial_layer_print_height') || zz) : (+v('layer_height') || 0.2)
    const epm = (lw - h * (1 - Math.PI / 4)) * h / (Math.PI * d * d / 4) * aram
    const F = retegSz === 1 ? 3000 : 6000
    const vh = visszahuzva(idx)
    const b = ['; torony', ';TYPE:Prime tower']
    if (!vh) b.push(`G1 E-${R} F${RF}`)
    let elso = true
    for (let k = tol; k < ig; k++) {
      const r = hurkok[k], p = [[cx - r, cy - r], [cx + r, cy - r], [cx + r, cy + r], [cx - r, cy + r], [cx - r, cy - r]]
      if (elso) { b.push(`G1 Z${f3(zz + 0.4)} F30000`, `G0 X${f3(p[0][0])} Y${f3(p[0][1])}`, `G1 Z${f3(zz)}`, `G1 E${R} F${RF}`, `G1 F${F}`); elso = false }
      else b.push(`G1 X${f3(p[0][0])} Y${f3(p[0][1])}`)  // befelé lépés a következő hurokra (rövid, anyagban)
      for (let q = 1; q < p.length; q++) b.push(`G1 X${f3(p[q][0])} Y${f3(p[q][1])} E${(2 * r * epm).toFixed(5)}`)
    }
    b.push(`G1 E-${R} F${RF}`, `G1 Z${f3(zz + 0.4)} F30000`)
    if (!vh) b.push(`G1 E${R} F${RF}`)
    b.push('; torony vége')
    return b
  }
  // beszúrási pontok: csere után / réteg elején az első mozgás (Z-emelés vagy odaút) elé
  const elsoMozgas = from => {
    for (let k = from + 1; k < sorok.length && k < from + 80; k++) {
      const s = sorok[k]
      if (/^;LAYER:/.test(s)) return -1
      if (/^G1 Z/.test(s) || /^G0 /.test(s)) return k
      if (/^G[0-3] .*[XY]/.test(s)) return -1
    }
    return -1
  }
  const beszur = []
  for (let L = 1; L <= utolso; L++) {
    if (retegKezd[L] == null || !zR.has(L)) continue
    const cs = csere.get(L) || []
    if (cs.length) {
      cs.forEach((ti, j) => {
        const at = elsoMozgas(ti); if (at < 0) return
        const tol = Math.floor(j * K / cs.length), ig = Math.floor((j + 1) * K / cs.length)
        const b = blokk(at, L, tol, ig); if (b) beszur.push([at, b])
      })
    } else {
      const at = elsoMozgas(retegKezd[L]); if (at < 0) continue
      const b = blokk(at, L, 0, K); if (b) beszur.push([at, b])
    }
  }
  beszur.sort((a, b) => b[0] - a[0])
  for (const [at, b] of beszur) sorok.splice(at, 0, ...b)
  return { db: beszur.length, x: cx, y: cy, retegig: utolso }
}

// ---------------------------------------------------------------- hiányzó visszahúzás pótlása hosszú üresjáratnál
// (a falsorrend-csere után egy eredetileg rövid, visszahúzás nélküli odaút messzebbről indulhat)
export function utVisszahuzas(sorok, beall) {
  const v = k => { const x = beall[k]; return Array.isArray(x) ? x[0] : x }
  const min = +v('retraction_minimum_travel') > 0 ? +v('retraction_minimum_travel') : 1
  const rm = sorok.map(s => /^G1 E-([\d.]+) F(\d+)/.exec(s)).find(Boolean)
  if (!rm) return 0
  const R = rm[1], RF = rm[2]
  const ki = []
  let x = 0, y = 0, vissza = false, db = 0, lent = false
  for (const s of sorok) {
    if (/^G1 E-/.test(s)) vissza = true
    else if (/^G1 E[\d.]/.test(s)) vissza = false
    if (/^G[01] /.test(s) && /[XY]-?[\d.]/.test(s) && !/ E-?[\d.]/.test(s)) {
      const ax = /X(-?[\d.]+)/.exec(s), ay = /Y(-?[\d.]+)/.exec(s)
      const nx = ax ? +ax[1] : x, ny = ay ? +ay[1] : y
      if (!vissza && lent && Math.hypot(nx - x, ny - y) > min) { ki.push(`G1 E-${R} F${RF}`, s, `G1 E${R} F${RF}`); db++; x = nx; y = ny; continue }
      x = nx; y = ny; ki.push(s); continue
    }
    if (/^G1 /.test(s)) {
      const ax = /X(-?[\d.]+)/.exec(s), ay = /Y(-?[\d.]+)/.exec(s)
      if (ax) x = +ax[1]; if (ay) y = +ay[1]
      if ((ax || ay) && / E[\d.]/.test(s)) { vissza = false; lent = true }
    }
    if (s.startsWith(';LAYER:')) lent = true
    ki.push(s)
  }
  sorok.length = 0; for (const s of ki) sorok.push(s)
  return db
}

// ---------------------------------------------------------------- fúvókatörlés visszahúzáskor
// A motor a visszahúzás alatt nem törli a fúvókát; az ElegooSlicer (wipe = 1, wipe_distance = 1,2) a visszahúzás ~90%-a
// után a frissen nyomott vonalon visszafelé megy 1,2 mm-t, közben húzza vissza a maradékot (;WIPE_START…;WIPE_END).
// Enélkül a fúvóka hegyén maradt anyag átjáráskor szálat húz (valós nyomtatáson: hajszálak a fehér kitöltésben).
// Csak akkor törlünk, ha a visszahúzás közvetlenül nyomtatás után jön, és utána üresjárat (vagy szálcsere) következik.
export function fuvokaTorles(sorok, beall) {
  const v = k => { const x = beall[k]; return Array.isArray(x) ? x[0] : x }
  if (String(v('wipe') ?? '1') === '0') return 0
  const tav = +v('wipe_distance') > 0 ? +v('wipe_distance') : 1.2
  const RE_R = /^G1 E-([\d.]+)( F(\d+))?\s*$/
  const ki = []
  let x = 0, y = 0, F = null, ut = [], db = 0
  for (let i = 0; i < sorok.length; i++) {
    const s = sorok[i]
    const r = RE_R.exec(s)
    if (r && ut.length >= 2) {
      // a következő XY-mozgás üresjárat legyen (nem nyomtatás)
      let ok = false
      for (let k = i + 1; k < sorok.length && k < i + 60; k++) {
        const q = sorok[k]
        if (/^T\d\s*$/.test(q) || q.startsWith('M6211')) { ok = true; break }
        if (/^G[0-3] /.test(q) && /[XY]-?[\d.]/.test(q)) { ok = !/ E[\d.]/.test(q); break }
      }
      if (ok) {
        const R = +r[1], elo = +(R * 0.9).toFixed(4), maradek = R - elo
        ki.push(`G1 E-${elo.toFixed(4)}${r[2] ?? ''}`, ';WIPE_START', 'G1 F12000')
        // visszafelé az utolsó nyomtatott pályán
        let hatra = tav, px = x, py = y
        const lepes = []
        for (let k = ut.length - 2; k >= 0 && hatra > 1e-6; k--) {
          const [qx, qy] = ut[k], d = Math.hypot(qx - px, qy - py)
          if (d < 1e-6) continue
          const t = Math.min(1, hatra / d), nx = px + (qx - px) * t, ny = py + (qy - py) * t
          lepes.push([nx, ny, d * t]); hatra -= d * t; px = nx; py = ny
        }
        const ossz = lepes.reduce((a, l) => a + l[2], 0) || 1
        for (const [nx, ny, d] of lepes) ki.push(`G1 X${nx.toFixed(3)} Y${ny.toFixed(3)} E-${(maradek * d / ossz).toFixed(5)}`)
        ki.push(';WIPE_END')
        if (F) ki.push(`G1 F${F}`)
        if (lepes.length) { x = px; y = py }
        ut = []; db++
        continue
      }
    }
    ki.push(s)
    if (/^G[0-3] /.test(s)) {
      const ax = /X(-?[\d.]+)/.exec(s), ay = /Y(-?[\d.]+)/.exec(s), af = /F([\d.]+)/.exec(s)
      if (af) F = af[1]
      const nx = ax ? +ax[1] : x, ny = ay ? +ay[1] : y
      const nyomtat = /^G1 /.test(s) && / E[\d.]/.test(s) && (ax || ay)
      if (nyomtat) { if (!ut.length) ut.push([x, y]); ut.push([nx, ny]) }
      else if (ax || ay || / E-/.test(s) || /Z/.test(s)) ut = []
      x = nx; y = ny
    } else if (/^T\d\s*$/.test(s) || s.startsWith('M6211')) ut = []
  }
  sorok.length = 0
  for (const s of ki) sorok.push(s)
  return db
}

export async function veglegesit(gcode, o) {
  const beall = o.beall || {}
  const sorok = gcode.split('\n')
  const v = k => { const x = beall[k]; return +(Array.isArray(x) ? x[0] : x) }  // a gép/folyamat skalárjaihoz

  // 00) üres színváltások törlése és apró szakaszok összevonása
  let uresValtas = 0, osszevont = 0
  try { uresValtas = uresSzinvaltasTorles(sorok, beall, o.terkep) } catch (e) { uresValtas = 0 }
  try { osszevont = palyaEgyszerusites(sorok, 0.0125) } catch (e) { osszevont = 0 }

  // 0a) a tömör kitöltés vonalainak összekötése (cikcakk) – a felesleges visszahúzások és üres utak nélkül
  let osszekotott = 0
  try { osszekotott = vonalOsszekotes(sorok, v('retraction_minimum_travel') || 0.8, o.stl ? metszetKeszito(o.stl) : null, v('layer_height') || 0.2) } catch (e) { osszekotott = 0 }

  // 0) a lyukakba húzott perem kiszűrése (auto / csak külső peremnél, mint az ElegooSlicer)
  let belsoPerem = 0
  const peremTipus = String((Array.isArray(beall.brim_type) ? beall.brim_type[0] : beall.brim_type) ?? 'auto_brim')
  if (o.stl && ['auto_brim', 'outer_only', 'brim_ears'].includes(peremTipus)) {
    try { belsoPerem = belsoPeremSzures(sorok, o.stl, (v('initial_layer_print_height') || 0.2) / 2) } catch (e) { belsoPerem = 0 }
  }
  // 0b) perem pótlása, ha a motor (többszínű ága) nem rajzolt
  let peremPotolt = 0
  try { peremPotolt = peremPotlas(sorok, beall) } catch (e) { peremPotolt = 0 }
  // 0b2) belső fal a külső előtt (a többszínű ág fordítva nyomja)
  let falCsere = 0
  try { falCsere = falSorrend(sorok, beall) } catch (e) { falCsere = 0 }
  // 0b2b) a többszínű ág falhurkainak anyaga (rések a falvonalak között)
  let falAnyagDb = 0
  if (o.torony !== undefined && (o.terkep?.length ?? 1) > 1) try { falAnyagDb = falAnyag(sorok, beall) } catch (e) { falAnyagDb = 0 }
  // 0b3) saját kis törlőtorony a színcserékhez (ha be van kapcsolva)
  let torony = null
  if (o.torony) try { torony = toronyBeszuras(sorok, beall) } catch (e) { torony = null }
  if (falCsere || torony) try { utVisszahuzas(sorok, beall) } catch (e) { /* marad */ }
  // 0c) fúvókatörlés a visszahúzásoknál (mint az ElegooSlicer wipe-ja)
  let torles = 0
  try { torles = fuvokaTorles(sorok, beall) } catch (e) { torles = 0 }

  // 1) szintezés javítása
  let szintezes = null
  const bmi = sorok.findIndex(s => s.startsWith('BED_MESH_CALIBRATE'))
  const er = elsoRetegTeglalap(sorok)
  if (bmi >= 0 && (er || o.modellTeglalap)) {
    const tt = er ? [...er] : [...o.modellTeglalap]
    if (o.modellTeglalap) { tt[0] = Math.min(tt[0], o.modellTeglalap[0]); tt[1] = Math.min(tt[1], o.modellTeglalap[1]); tt[2] = Math.max(tt[2], o.modellTeglalap[2]); tt[3] = Math.max(tt[3], o.modellTeglalap[3]) }
    try {
      szintezes = szintezesSor(tt, beall)
      sorok[bmi] = szintezes.sor(sorok[bmi])
    } catch (e) { szintezes = null /* marad a motor saját (érvényes) sora */ }
  }

  // 2) idő
  const jerk = v('machine_max_jerk_x') || 9
  const becs = idoBecsles(sorok, { jerk, maxV: v('machine_max_speed_x') || 500, accel: v('default_acceleration') || 10000 })
  const T = becs.ossz

  // 3) M73 P/R sorok (ahol a százalék vagy a perc változik)
  const ki = []
  let utP = -1, utR = -1
  const m73 = (t) => { const P = Math.min(100, Math.floor(100 * t / T)), R = Math.max(0, perc(T - t)); if (P !== utP || R !== utR) { utP = P; utR = R; return `M73 P${P} R${R}` } return null }
  const retegek = sorok.filter(s => s.startsWith(';LAYER:') && s !== ';LAYER:0').length
  for (let i = 0; i < sorok.length; i++) {
    const s = sorok[i]
    if (s === ELSO_SOR) { utP = 0; utR = perc(T); ki.push(`M73 P0 R${perc(T)}`); continue }
    if (s === UTOLSO_SOR) { ki.push('M73 P100 R0'); continue }
    if (s === KEP_HELY) continue
    if (s.startsWith('; filament used:')) continue  // a motor saját (öblítés nélküli) összesítője – a miénk a fájl végén
    ki.push(s)
    if (i > 0 && (s.startsWith(';LAYER:') || (i % 200 === 0))) {
      const m = m73(becs.sorIdo[i]); if (m) ki.push(m)
    }
  }

  // 4) anyag szálanként (a T-számok itt már a CANVAS-rekeszek: T0 = 1. rekesz)
  const cfg = o.configBeall || beall
  const lista = k => { const x = cfg[k]; return Array.isArray(x) ? x : [x] }
  const { nSzal, szalMm, terf, gramm, ar, anyagMm, anyagG, hasznalt, szinvaltas, obliteseMm } = anyagSzamol(sorok, cfg, (peremPotolt || torony || falAnyagDb) ? 0 : o.stats?.filament_mm)  // pótolt perem/torony: a G-code E-összege számít
  const maxZ = (() => { let z = 0; for (const s of sorok) { if (s.startsWith('; LAYER ')) { const m = / Z(\d+\.?\d*)/.exec(s); if (m) z = Math.max(z, +m[1]) } } return z })()
  const l2 = sorok.indexOf(';LAYER:2'), elsoReteg = l2 > 0 ? becs.sorIdo[l2] : 0

  // 5) összeállítás az ElegooSlicer blokkszerkezetével: HEADER → filament → THUMBNAIL → EXECUTABLE → statisztika → CONFIG
  const f2 = x => x.toFixed(2)
  const fej = [
    '; HEADER_BLOCK_START',
    `; generated by Univerzal Slicer ${o.verzio ?? ''} (three-slicer / OrcaSlicer mini-kernel) on ${new Date().toISOString().slice(0, 10)} at ${new Date().toISOString().slice(11, 19)}`,
    `; total layer number: ${retegek}`,
    `; filament_density: ${lista('filament_density').join(',')}`,
    `; filament_diameter: ${lista('filament_diameter').join(',')}`,
    `; max_z_height: ${maxZ.toFixed(2)}`,
    '; HEADER_BLOCK_END', '',
    `; filament: ${(hasznalt.length ? hasznalt : [1]).join(',')}`,
    '; HEADER_BLOCK_END', '', '', '']
  if (o.stl) {
    try {
      const png = await elonezetKep(o.stl, o.szin, 144, 144, o.festes, o.szinek)
      const b = base64(png)
      fej.push('; THUMBNAIL_BLOCK_START', '', ';', `; thumbnail begin 144x144 ${b.length}`)
      for (let i = 0; i < b.length; i += 78) fej.push('; ' + b.slice(i, i + 78))
      fej.push('; thumbnail end', '; THUMBNAIL_BLOCK_END', '')
    } catch (e) { fej.push('; előnézeti kép hiba: ' + e.message, '') }
  }
  fej.push('; EXECUTABLE_BLOCK_START')
  const lab = ['; EXECUTABLE_BLOCK_END', '',
    `; filament used [mm] = ${szalMm.map(f2).join(', ')}`,
    `; filament used [cm3] = ${terf.map(f2).join(', ')}`,
    `; filament used [g] = ${gramm.map(f2).join(', ')}`,
    `; filament cost = ${gramm.map((g, i) => f2(g / 1000 * (ar[i] || 0))).join(', ')}`,
    `; total filament used [g] = ${f2(anyagG)}`,
    `; total filament cost = ${f2(gramm.reduce((a, g, i) => a + g / 1000 * (ar[i] || 0), 0))}`,
    ...(nSzal > 1 ? [`; total filament change = ${szinvaltas}`] : []),
    `; total layers count = ${retegek}`,
    `; estimated printing time (normal mode) = ${idoSzoveg(T)}`,
    `; estimated first layer printing time (normal mode) = ${idoSzoveg(elsoReteg)}`,
    '', configBlokk(cfg), '']
  return { gcode: fej.join('\n') + '\n' + ki.join('\n') + '\n' + lab.join('\n'), ido: T, anyagG, anyagMm, obliteseMm, szinvaltas, retegek, szintezes, szalG: gramm, hasznalt, belsoPerem, peremPotolt, falCsere, falAnyagDb, torony, torles, osszekotott, uresValtas, osszevont }
}

// ------------------------------------------------------------------ CONFIG_BLOCK (ElegooSlicer/Orca formátum)

/** Orca escape_strings_cstyle: idézőjel, ha szóköz, " , \\ vagy sortörés van benne (a ; nem számít). */
function cstyle(s) {
  s = String(s)
  if (!/[\s"\\]/.test(s)) return s
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n') + '"'
}
function ertek(v, tip) {
  if (Array.isArray(v)) return tip === 'S' ? (v.length === 1 && v[0] === '' ? '""' : v.map(cstyle).join(';')) : v.join(',')
  return String(v ?? '').replace(/\r?\n/g, '\\n')
}
const elsoErtek = v => Array.isArray(v) ? v[0] : v
/**
 * A teljes beállítás-blokk a G-code végére, pontosan az ElegooSlicer kulcskészletével és sorrendjével
 * (config_sablon.json – az ElegooSlicer 1.5.3.5 kimenetéből). A nyomtató ebből olvassa a fájl színeit
 * (filament_colour / filament_type → color_map), amire a CC2 a szín → CANVAS-tálca hozzárendelést építi.
 */
export function configBlokk(beall) {
  const b = { ...beall }
  if (Array.isArray(b.filament_colour)) b.extruder_colour = b.filament_colour  // az Elegoo is így írja
  // Orca régi (álnév) kulcsai a blokk végén
  const alnev = {
    first_layer_bed_temperature: elsoErtek(b.bed_temperature_initial_layer ?? b.textured_plate_temp_initial_layer),
    bed_shape: b.printable_area,
    first_layer_temperature: elsoErtek(b.nozzle_temperature_initial_layer),
    first_layer_height: b.initial_layer_print_height != null ? (+elsoErtek(b.initial_layer_print_height)).toFixed(3) : undefined,
  }
  // a szál saját felülírásai (filament_z_hop, filament_wipe, …): ha van nem-nil értékük, az Orca kiírja őket – ABC-sorrendben
  const sablonKulcs = new Set(SABLON.map(x => x[0]))
  const tobblet = Object.keys(b).filter(k => k.startsWith('filament_') && !sablonKulcs.has(k) &&
    (Array.isArray(b[k]) ? b[k].some(x => x !== 'nil' && x !== '') : b[k] !== 'nil' && b[k] != null))
  const fo = SABLON.filter(([k]) => !(k in alnev)), veg = SABLON.filter(([k]) => k in alnev)
  for (const k of tobblet) fo.push([k, 'V'])  // számok / felsorolások: vesszővel, idézőjel nélkül
  fo.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))  // stabil: a wipe_tower_x páros sorrendje marad
  const ki = ['; CONFIG_BLOCK_START'], latott = new Set()
  for (const [k, tip] of [...fo, ...veg]) {
    if (k in alnev) { if (alnev[k] != null) ki.push(`; ${k} = ${ertek(alnev[k], tip)}`); continue }
    if (!(k in b)) continue
    // wipe_tower_x/y: az Orca kétszer írja, először 3 tizedesre
    if (/^wipe_tower_[xy]$/.test(k) && !latott.has(k)) { latott.add(k); ki.push(`; ${k} = ${(+elsoErtek(b[k])).toFixed(3)}`); continue }
    ki.push(`; ${k} = ${ertek(b[k], tip)}`)
  }
  ki.push('; CONFIG_BLOCK_END')
  return ki.join('\n')
}
