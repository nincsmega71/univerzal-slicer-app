// Egységtesztek (node): npm test
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { DOMParser } from 'linkedom'
globalThis.DOMParser = class { parseFromString(s) { return new DOMParser().parseFromString(s, 'text/xml') } }
const { modellOsszeallit } = await import('../src/modell.js')
const REF = new URL('../../teszt/referencia/', import.meta.url)
const olvas = f => { const a = fs.readFileSync(new URL(f, REF)); return modellOsszeallit([{ nev: f, adat: a.buffer.slice(a.byteOffset, a.byteOffset + a.length) }]) }
let hiba = 0
const teszt = (nev, f) => { try { f(); console.log('✅', nev) } catch (e) { hiba++; console.log('❌', nev, '\n  ', e.message) } }

teszt('3MF: ajtószámok sorrendje és szála id szerint (08…13)', () => {
  const m = olvas('ajtoszam/ajtoszam_08_13.3mf')
  const targyak = [...new Set(m.reszek.map(r => r.nev.split(' – ')[0]))]
  assert.deepEqual(targyak, ['ajtoszam_08', 'ajtoszam_09', 'ajtoszam_10', 'ajtoszam_11', 'ajtoszam_12', 'ajtoszam_13'])
  for (const r of m.reszek) assert.equal(r.szal, r.nev.endsWith('_2') ? 2 : 1, r.nev)
})
teszt('3MF: eltérő sorrend a configban, eltérő színű tárgyak', () => {
  const m = olvas('negyszin/kevert_sorrend.3mf')
  assert.deepEqual(m.reszek.map(r => `${r.nev}:${r.szal}`), ['A_piros:1', 'B_zold:2', 'C_kek:3', 'D_feher:4'])
  // a lapok festése is a résznek megfelelő
  for (const r of m.reszek) for (let i = r.kezd; i < r.kezd + r.db; i++) assert.equal(m.festes[i], r.szal)
})
teszt('3MF: négyszínű kockák', () => {
  assert.deepEqual(olvas('negyszin/negyszin_kockak.3mf').reszek.map(r => r.szal), [1, 2, 3, 4])
})
teszt('3MF: Konzol A (egy szín, ékezetes részek)', () => {
  const m = olvas('konzol_a/Konzol_A.3mf')
  assert.equal(m.reszek.length, 3); assert.ok(m.reszek.every(r => r.szal === 1))
})


const { festesSzalak, festesAtir } = await import('../src/modell.js')
teszt('Festéskód (TriangleSelector): olvasás és szál-átírás oda-vissza', () => {
  const eset = { '4': [1], '8': [2], '0C': [3], '1C': [4], '84883': [2, 1], '40C443': [1, 3], '8848493': [1, 2] }
  for (const [k, v] of Object.entries(eset)) {
    assert.deepEqual([...festesSzalak(k)].filter(x => x).sort(), v.sort(), k)
    assert.equal(festesAtir(k, s => s), k, 'azonos átírás: ' + k)
  }
  // 1 → 3, 2 → 1: a levelek cseréje, a felosztás változatlan
  assert.equal(festesAtir('4', s => 3), '0C'); assert.equal(festesAtir('0C', s => 2), '8')
  assert.deepEqual([...festesSzalak(festesAtir('84883', s => s === 2 ? 4 : s))].sort(), [1, 4])
  assert.throws(() => festesSzalak('C'), /csonka/)
})
{
  const { zipSync, strToU8 } = await import('fflate')
  const v = '<vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/><vertex x="0" y="0" z="10"/>'
  const t = '<triangle v1="0" v2="2" v3="1" paint_color="8"/><triangle v1="0" v2="1" v3="3"/><triangle v1="1" v2="2" v3="3" paint_color="1C"/><triangle v1="0" v2="3" v3="2" paint_color="84883"/>'
  const model = `<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><object id="1" type="model"><mesh><vertices>${v}</vertices><triangles>${t}</triangles></mesh></object></resources><build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 100 100 0"/></build></model>`
  const zip = zipSync({ '3D/3dmodel.model': strToU8(model) })
  teszt('3MF: festett háromszögek (paint_color) – szálak, előnézet, alapszín', () => {
    const m = modellOsszeallit([{ nev: 'f.3mf', adat: zip.buffer }])
    assert.equal(m.haromszog, 4)
    assert.deepEqual(m.festSzalak, [1, 2, 4])
    assert.deepEqual([...m.festElo], [2, 0, 4, 2])
    assert.equal(m.festKod[1], undefined); assert.equal(m.festKod[3], '84883')
    assert.equal(m.reszek[0].festett, true); assert.equal(m.reszek[0].alap, true)
    assert.deepEqual(m.teglalap, [100, 100, 110, 110])
  })
}

teszt('Nézegető: a Műhely menü és a névjegy verziója az apptól jön (nincs beégetett szám)', () => {
  const A = new URL('../../app/src/main/assets/', import.meta.url)
  const main = fs.readFileSync(new URL('main.js', A), 'utf8'), port = fs.readFileSync(new URL('portable.html', A), 'utf8')
  for (const [n, s] of [['main.js', main], ['portable.html', port]]) {
    assert.ok(s.includes('window._AV='), n + ': _AV hiányzik')
    assert.ok(/M\\u0171hely \\xB7 "\+_AV\(\)/.test(s), n + ': Műhely-fejléc')
    assert.ok(!/M\\u0171hely \\xB7 \d/.test(s), n + ': beégetett verzió a Műhelyben')
  }
  assert.ok(port.includes('<title>Univerzal Slicer __VERZIO__</title>'))
})
{
  const { belsoPeremSzures } = await import('../src/utofeldolgozas.js')
  // 40×40×4 mm-es lap 10×10-es átmenő négyzetes lyukkal (négy hasábból), középpont 128,128
  const hasabok = [[108, 108, 148, 123], [108, 133, 148, 148], [108, 123, 123, 133], [133, 123, 148, 133]]
  const tri = []
  for (const [x0, y0, x1, y1] of hasabok) {
    const v = [[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0], [x0, y0, 4], [x1, y0, 4], [x1, y1, 4], [x0, y1, 4]]
    for (const [a, b, c] of [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]]) tri.push(v[a], v[b], v[c])
  }
  const n = tri.length / 3, stl = new Uint8Array(84 + n * 50), dv = new DataView(stl.buffer)
  dv.setUint32(80, n, true)
  tri.forEach((p, k) => { const t = Math.floor(k / 3), j = k % 3; p.forEach((c, q) => dv.setFloat32(84 + t * 50 + 12 + j * 12 + q * 4, c, true)) })
  const hurok = (x0, y0, x1, y1) => [`G0 X${x0} Y${y0}`, `G1 X${x1} Y${y0} E0.5`, `G1 X${x1} Y${y1} E0.5`, `G1 X${x0} Y${y1} E0.5`, `G1 X${x0} Y${y0} E0.5`]
  const kor = (cx, cy, r) => { const s = [`G0 X${cx + r} Y${cy}`]; for (let i = 1; i <= 12; i++) s.push(`G1 X${(cx + r * Math.cos(i * Math.PI / 6)).toFixed(3)} Y${(cy + r * Math.sin(i * Math.PI / 6)).toFixed(3)} E0.1`); return s }
  teszt('Belső perem: a lyukba húzott peremhurok kimarad, a külső perem és a falak maradnak', () => {
    const sorok = [';LAYER:0', ';LAYER:1', '; skirt/brim', ...hurok(106, 106, 150, 150), ...kor(128, 128, 3), ...kor(128, 128, 1.5),
      '; fal', ...hurok(108.2, 108.2, 147.8, 147.8), ...hurok(123.2, 123.2, 132.8, 132.8), ';LAYER:2', ...kor(128, 128, 3)]
    const n = belsoPeremSzures(sorok, stl, 0.1)
    assert.equal(n, 2)
    assert.equal(sorok.filter(s => s.startsWith('G1')).length, 4 + 4 + 4 + 12)  // külső perem, 2 fal, a 2. réteg köre
    assert.ok(sorok.includes('G1 X150 Y106 E0.5') && sorok.includes('G1 X132.8 Y123.2 E0.5'))
  })
}
teszt('Beállítás: falátlépés-kerülés kikapcsolva (különben a motor visszahúzás nélkül utazik)', () => {
  const fo = fs.readFileSync(new URL('../src/fo.js', import.meta.url), 'utf8')
  assert.ok(/b\.reduce_crossing_wall = '0'/.test(fo))
})
{
  const { vonalOsszekotes, metszetKeszito } = await import('../src/utofeldolgozas.js')
  const egy = (x0, y0, x1, y1) => ['G1 E-0.8000 F1800', 'G1 Z2.400 F30000', `G0 X${x0} Y${y0}`, 'G1 Z2.000', 'G1 E0.8000 F1800', 'G1 F12000', `G1 X${x1} Y${y1} E1.00000`]
  teszt('Vonalösszekötés: 4 egyirányú vonal → cikcakk, 1 visszahúzás; anyagban nyomtatott összekötő', () => {
    const sorok = [';LAYER:10', ...egy(0, 0, 30, 0), ...egy(0, 0.5, 30, 0.5), ...egy(0, 1, 30, 1), ...egy(0, 1.5, 30, 1.5), ';LAYER:11']
    const eOssz = t => t.filter(s => /^G1 X.* E/.test(s)).reduce((a, s) => a + +/E([\d.]+)/.exec(s)[1], 0)
    const e0 = eOssz(sorok), n = vonalOsszekotes(sorok, 0.8)   // metszet nélkül: az összekötő utazás, nem nyomtat
    assert.equal(n, 3)
    assert.equal(sorok.filter(s => s.startsWith('G1 E-')).length, 1)
    assert.ok(Math.abs(eOssz(sorok) - e0) < 1e-9)
    // modellel (30×2 mm-es lap): az összekötők anyagban vannak → nyomtatottak, anyag/mm = a vonalé
    const lap = (() => { const v = [[-1,-1,0],[31,-1,0],[31,3,0],[-1,3,0],[-1,-1,4],[31,-1,4],[31,3,4],[-1,3,4]], f = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]]
      const b = new Uint8Array(84 + 12 * 50), d = new DataView(b.buffer); d.setUint32(80, 12, true)
      f.forEach((h, t) => h.forEach((k, j) => v[k].forEach((c, q) => d.setFloat32(84 + t * 50 + 12 + j * 12 + q * 4, c, true)))); return b })()
    const s2 = [';LAYER:10', ...egy(0, 0, 30, 0), ...egy(0, 0.5, 30, 0.5), ...egy(0, 1, 30, 1), ';LAYER:11']
    vonalOsszekotes(s2, 0.8, metszetKeszito(lap), 0.2)
    assert.ok(Math.abs(eOssz(s2) - (3 + 2 * 0.5 / 30)) < 1e-4)
    assert.ok(sorok.includes('G1 X0.000 Y0.500 E1.00000'))   // a 2. vonal megfordítva
  })
  teszt('Vonalösszekötés: távoli vonal előtt marad a visszahúzás és a Z-emelés', () => {
    const sorok = [';LAYER:10', ...egy(0, 0, 30, 0), ...egy(100, 50, 130, 50), ';LAYER:11']
    assert.equal(vonalOsszekotes(sorok, 0.8), 0)
    assert.equal(sorok.filter(s => s.startsWith('G1 E-')).length, 2)
    assert.ok(sorok.includes('G1 Z2.400 F30000'))
  })
}
teszt('Nézegető: induláskor üres tálca, nincs beépített mintamodell a menüben', () => {
  const A = new URL('../../app/src/main/assets/', import.meta.url)
  for (const n of ['main.js', 'portable.html']) {
    const s = fs.readFileSync(new URL(n, A), 'utf8')
    assert.ok(s.includes('cu(uresTalca3d()),bi.reset(E.model)'), n + ': nem üres tálcával indul')
    assert.ok(!s.includes('cu(Za(qy()))'), n + ': a mintamodell még betöltődik')
    assert.ok(!s.includes('Mintamodell bet'), n + ': a menüben még ott a mintamodell')
  }
})
{
  const { uresSzinvaltasTorles, palyaEgyszerusites } = await import('../src/utofeldolgozas.js')
  const valt = (t, L) => ['; filament end gcode ', ';==========CC2_CHANGE_FILAMENT_GCODE==========', 'M106 S0', 'G1 Z3.6 F1200', `M6211 T${t} L${L} M523 N523 Q210 R240 S210`, `T${t}`, 'M104 S210', 'G1 E0.8000 F1800', 'G1 E-0.8000']
  const beall = { flush_volumes_matrix: '0,900,515,452,187,0,369,167,197,693,0,465,167,450,307,0'.split(','), flush_multiplier: ['1'], filament_diameter: ['1.75', '1.75', '1.75', '1.75'], nozzle_temperature: ['210', '210', '210', '210'] }
  teszt('Üres színváltás: kimarad, a következő öblítése a valódi előző szálhoz igazodik', () => {
    const sorok = ['T1', ';LAYER:3', 'G1 X1 Y1 E0.5', ...valt(0, 77.7456), 'G1 E-0.8', ...valt(3, 187.92), 'G1 X2 Y2 E0.5', ';LAYER:4']
    assert.equal(uresSzinvaltasTorles(sorok, beall, [1, 2, 3, 4]), 1)
    const m = sorok.filter(s => s.startsWith('M6211'))
    assert.equal(m.length, 1)
    assert.ok(/^M6211 T3 L69\.4/.test(m[0]), m[0])   // T1→T3: 167 mm³ / 2,405 mm² ≈ 69,4 mm
    assert.ok(sorok.includes('G1 X2 Y2 E0.5') && sorok.includes('G1 X1 Y1 E0.5'))
  })
  teszt('Üres színváltás: nyomtatással vagy rétegváltással elválasztott váltás marad', () => {
    const sorok = ['T1', ';LAYER:3', ...valt(0, 77.7456), 'G1 X1 Y1 E0.5', ...valt(3, 187.92), ';LAYER:4', 'G1 X2 Y2 E0.5']
    assert.equal(uresSzinvaltasTorles(sorok, beall, [1, 2, 3, 4]), 0)
    assert.equal(sorok.filter(s => s.startsWith('M6211')).length, 2)
  })
  teszt('Pályaegyszerűsítés: egyenesbe eső apró szakaszok összevonva, E összeg és sarkok megmaradnak', () => {
    const sorok = ['G0 X0 Y0']
    for (let i = 1; i <= 10; i++) sorok.push(`G1 X${(i * 0.1).toFixed(3)} Y${(i % 2 ? 0.003 : 0).toFixed(3)} E0.00300`)  // 1 mm, ±3 µm cikcakk
    sorok.push('G1 X1.000 Y1.000 E0.03000', 'G1 E-0.8', 'G0 X5 Y5', 'G1 X6.000 Y5.000 E0.03000')
    const e = t => t.reduce((a, s) => { const m = / E([\d.]+)$/.exec(s); return m && s.startsWith('G1 X') ? a + +m[1] : a }, 0)
    const e0 = e(sorok), n = palyaEgyszerusites(sorok, 0.0125)
    assert.equal(n, 9)
    assert.ok(Math.abs(e(sorok) - e0) < 1e-9)
    assert.ok(sorok.includes('G1 X1.000 Y0.000 E0.03000') && sorok.includes('G1 X1.000 Y1.000 E0.03000'))  // a sarok megmarad
  })
}
const { elrendez } = await import('../src/modell.js')
teszt('Elhelyezés: forgatás X/Y/Z körül és mozgatás (10×20×30 mm-es téglatest)', () => {
  // téglatest 12 háromszögből, bináris STL-ben
  const v = [[0,0,0],[10,0,0],[10,20,0],[0,20,0],[0,0,30],[10,0,30],[10,20,30],[0,20,30]].map(p => [p[0] + 50, p[1] + 60, p[2] + 5])
  const f = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]]
  const buf = new ArrayBuffer(84 + 12 * 50), dv = new DataView(buf); dv.setUint32(80, 12, true)
  f.forEach((t, i) => t.forEach((k, j) => v[k].forEach((c, a) => dv.setFloat32(84 + i * 50 + 12 + j * 12 + a * 4, c, true))))
  const meret = h => elrendez(buf, { rx: 0, ry: 0, rz: 0, x: 128, y: 128, ...h }).meret.map(x => +x.toFixed(3))
  assert.deepEqual(meret({}), [10, 20, 30])
  assert.deepEqual(meret({ rx: 90 }), [10, 30, 20])
  assert.deepEqual(meret({ ry: 90 }), [30, 20, 10])
  assert.deepEqual(meret({ rz: 90 }), [20, 10, 30])
  assert.deepEqual(meret({ rz: 45 }).map(x => Math.round(x)), [21, 21, 30])
  const r = elrendez(buf, { rx: 90, ry: 0, rz: 0, x: 40, y: 200 })
  assert.deepEqual(r.teglalap.map(x => +x.toFixed(3)), [35, 185, 45, 215])
  const zMin = Math.min(...Array.from({ length: 36 }, (_, i) => new DataView(r.stl).getFloat32(84 + Math.floor(i / 3) * 50 + 12 + (i % 3) * 12 + 8, true)))
  assert.ok(Math.abs(zMin) < 1e-4, 'az alja Z=0-n: ' + zMin)
  assert.equal(r.asztalon, true)
  assert.equal(elrendez(buf, { rx: 0, ry: 0, rz: 0, x: 3, y: 128 }).asztalon, false)
})

const U = await import('../src/utofeldolgozas.js')
teszt('Hegesztés: mikronos csúcsok egyesítése, elfajult háromszög és festése kiesik', () => {
  const tri = [[0, 0, 0, 10, 0, 0, 0, 10, 0], [0, 0, 0, 0.001, 0, 0, 0, 0.0004, 0], [10, 0, 0, 10, 10, 0, 0, 10, 0]]
  const b = new Uint8Array(84 + tri.length * 50), dv = new DataView(b.buffer); dv.setUint32(80, tri.length, true)
  tri.forEach((t, i) => t.forEach((v, k) => dv.setFloat32(84 + i * 50 + 12 + k * 4, v, true)))
  const h = U.hegesztes(b, 0.05)
  assert.equal(new DataView(h.stl.buffer).getUint32(80, true), 2)
  assert.deepEqual(Array.from(h.uj), [0, -1, 1])
})
teszt('Perem pótlása: a többszínű ág peremet nem rajzol → külső hurkok az 1. rétegbe, állapot visszaáll', () => {
  const sq = (x0, y0, a) => [`G1 X${x0 + a} Y${y0} E${(a * 0.03).toFixed(5)}`, `G1 X${x0 + a} Y${y0 + a} E${(a * 0.03).toFixed(5)}`, `G1 X${x0} Y${y0 + a} E${(a * 0.03).toFixed(5)}`, `G1 X${x0} Y${y0} E${(a * 0.03).toFixed(5)}`]
  const sorok = ['G1 E-0.8000 F1800', ';LAYER:1', 'T0', 'G1 Z0.200', 'G0 X100 Y100', 'G1 E0.8000 F1800', 'G1 F3000', ...sq(100, 100, 20), ';LAYER:2']
  const n = U.peremPotlas(sorok, { brim_type: 'outer_only', brim_width: '2', brim_object_gap: '0.1', initial_layer_line_width: '0.5' })
  assert.equal(n, 4)
  const a = sorok.indexOf('; skirt/brim'), v = sorok.indexOf('; perem vége')
  assert.ok(a > sorok.indexOf('G1 F3000') && v < sorok.indexOf('G1 X120 Y100 E0.60000'))
  assert.deepEqual(sorok.slice(v - 5, v), ['G1 Z0.600 F30000', 'G0 X100.000 Y100.000', 'G1 Z0.200', 'G1 E0.8000 F1800', 'G1 F3000'])
  const xs = sorok.slice(a, v).map(s => /^G1 X([\d.]+) Y[\d.]+ E/.exec(s)).filter(Boolean).map(m => +m[1])
  assert.ok(Math.min(...xs) < 98.5 && Math.min(...xs) > 97.5, 'legkülső hurok ~1,85 mm-re: ' + Math.min(...xs))
  // 0,5 mm-es peremvonal anyaga (Orca-képlet), nem a réteg 0,42-es pályáié
  const e = sorok.slice(a, v).map(s => /^G1 X([\d.]+) Y([\d.]+) E([\d.]+)/.exec(s)).filter(Boolean)
  let E = 0, D = 0; for (let i = 1; i < e.length; i++) { const dd = Math.hypot(e[i][1] - e[i - 1][1], e[i][2] - e[i - 1][2]); if (dd < 2) { E += +e[i][3]; D += dd } }
  assert.ok(Math.abs(E / D - 0.0380) < 0.0015, 'perem E/mm: ' + (E / D))
  // van már perem → nem nyúl hozzá; nincs perem beállítva → semmi
  assert.equal(U.peremPotlas(sorok, { brim_type: 'outer_only', brim_width: '2' }), 0)
  assert.equal(U.peremPotlas([';LAYER:1', ...sq(0, 0, 5)], { brim_type: 'no_brim', brim_width: '5' }), 0)
})
teszt('Fúvókatörlés: visszahúzás nyomtatás után → 90% + 1,2 mm visszafelé a pályán, nyomtatás előtt nem', () => {
  const sorok = ['G1 F3000', 'G1 X10 Y0 E0.3', 'G1 X10 Y10 E0.3', 'G1 E-0.8000 F1800', 'G1 Z0.6 F30000', 'G0 X50 Y50', 'G1 E0.8000 F1800', 'G1 X60 Y50 E0.3', 'G1 E-0.8000', 'G1 X70 Y50 E0.3']
  const n = U.fuvokaTorles(sorok, { wipe: '1', wipe_distance: '1.2' })
  assert.equal(n, 1)
  const a = sorok.indexOf(';WIPE_START'), b = sorok.indexOf(';WIPE_END')
  assert.equal(sorok[a - 1], 'G1 E-0.7200 F1800')
  assert.deepEqual(sorok.slice(a + 2, b), ['G1 X10.000 Y8.800 E-0.08000'])
  assert.equal(sorok[b + 1], 'G1 F3000')
  assert.ok(sorok.includes('G1 E-0.8000'), 'a nyomtatás előtti visszahúzás érintetlen')
  assert.equal(U.fuvokaTorles(['G1 X1 Y0 E1', 'G1 X2 Y0 E1', 'G1 E-0.8 F1800', 'G0 X9 Y9'], { wipe: '0' }), 0)
})
teszt('Falsorrend: a többszínű ág külső-belső sorrendje belső-külsőre cserélve, előkészítő mozgásokkal együtt', () => {
  const hurok = (r, F) => ['G1 E-0.8000 F1800', 'G1 Z0.6 F30000', `G0 X${r} Y0`, 'G1 Z0.2', 'G1 E0.8000 F1800', `G1 F${F}`, `G1 X0 Y${r} E0.1`, `G1 X-${r} Y0 E0.1`, `G1 X${r} Y0 E0.2`]
  const sorok = [';LAYER:5', 'T1', ...hurok(10, 9600), ...hurok(9, 12000), 'G1 E-0.8000 F1800', 'G0 X1 Y1', 'G1 E0.8000 F1800', 'G1 X2 Y2 E0.05', ';LAYER:6']
  const be = { wall_sequence: 'inner wall/outer wall', outer_wall_speed: '160', inner_wall_speed: '200' }
  assert.equal(U.falSorrend(sorok, be), 1)
  const fx = sorok.filter(s => /^G1 F(9600|12000)$/.test(s))
  assert.deepEqual(fx, ['G1 F12000', 'G1 F9600', 'G1 F12000'])
  assert.equal(sorok.filter(s => s.startsWith('G1 E-')).length, 3)
  assert.equal(U.falSorrend(sorok, be), 0, 'második futásra nincs mit cserélni')
})
teszt('Saját törlőtorony: minden színcsere után a toronyra, csere nélküli rétegen is, a modelltől távol', () => {
  const resz = (x, lay) => [`;LAYER:${lay}`, 'G1 E-0.8000 F1800', 'G1 Z0.600 F30000', `G0 X${x} Y100`, `G1 Z${(0.2 * lay).toFixed(3)}`, 'G1 E0.8000 F1800', 'G1 F6000', `G1 X${x + 10} Y100 E0.3`, `G1 X${x + 10} Y110 E0.3`]
  const csere = t => ['G1 E-0.8000 F1800', '; filament end gcode', `M6211 T${t} L50 M523 N523 Q210 R240 S210`, `T${t}`, 'G1 E0.8000 F1800', 'G1 E-0.8000']
  const sorok = [...resz(100, 1), ...csere(1), ...resz(120, 1).slice(1), ...resz(100, 2), ...resz(100, 3), ...csere(0), ...resz(110, 3).slice(1), ...resz(100, 4)]
  const t = U.toronyBeszuras(sorok, { line_width: '0.42', layer_height: '0.2', initial_layer_print_height: '0.2' })
  assert.equal(t.retegig, 3)
  assert.equal(t.db, 3, 'L1 csere + L2 csere nélkül + L3 csere')
  assert.ok(t.x > 200 && t.y > 200, 'hátsó-jobb sarok: ' + t.x + ',' + t.y)
  // a torony blokk a csere után, az első mozgás előtt; visszahúzott állapotban kezd és végez
  const i = sorok.indexOf('T1'), j = sorok.indexOf('; torony', i)
  assert.ok(j > i && sorok[j + 2].startsWith('G1 Z0.600'))
  const v = sorok.indexOf('; torony vége', j)
  assert.equal(sorok[v - 2], 'G1 E-0.8000 F1800')
  assert.equal(sorok.filter(s => s === '; torony').length, 3)
})
teszt('Falanyag (többszínű): zárt falhurkok anyaga ×w/(w−h(1−π/4)), kitöltés és 1. réteg érintetlen', () => {
  const sorok = [';LAYER:2', 'G1 F9600', 'G0 X0 Y0', 'G1 X10 Y0 E0.29800', 'G1 X10 Y10 E0.29800', 'G1 X0 Y0 E0.42144', 'G1 E-0.8 F1800', 'G0 X1 Y1', 'G1 F15000', 'G1 X9 Y1 E0.23840', 'G1 X9 Y2 E0.02980']
  const n = U.falAnyag(sorok, { outer_wall_speed: '160', inner_wall_speed: '200', line_width: '0.42', layer_height: '0.2' })
  assert.equal(n, 1)
  assert.equal(sorok[3], 'G1 X10 Y0 E0.33192')
  assert.equal(sorok[9], 'G1 X9 Y1 E0.23840', 'kitöltés nem változik')
})
const PR = await import('../src/profil.js')
teszt('Profilok: öröklődés-feloldás, feltétel, asztalméret', () => {
  const idx = PR.profilIndex([
    { name: 'alap', type: 'machine', nozzle_diameter: ['0.4'], printable_area: ['0x0', '220x0', '220x220', '0x220'], printer_notes: 'x' },
    { name: 'kozep', inherits: 'alap', printer_notes: 'PRINTER_MODEL_MK4S HF_NOZZLE', instantiation: 'false' },
    { name: 'gep', inherits: 'kozep', printable_area: ['0x-4', '250x-4', '250x210', '0x210'], instantiation: 'true' },
  ])
  const g = PR.feloldott(idx, 'gep')
  assert.equal(g.nozzle_diameter[0], '0.4'); assert.equal(g.printer_notes, 'PRINTER_MODEL_MK4S HF_NOZZLE'); assert.ok(!('inherits' in g))
  assert.ok(PR.illik({ compatible_printers_condition: 'printer_notes=~/.*MK4S.*/ and nozzle_diameter[0]==0.4 and printer_notes=~/.*HF_NOZZLE.*/' }, g))
  assert.ok(!PR.illik({ compatible_printers_condition: 'printer_notes=~/.*MK4S.*/ and nozzle_diameter[0]==0.6' }, g))
  assert.ok(!PR.illik({ compatible_printers_condition: 'printer_notes!~/.*HF_NOZZLE.*/' }, g))
  assert.ok(PR.illik({ compatible_printers: ['gep'] }, g)); assert.ok(!PR.illik({ compatible_printers: ['más'] }, g))
  assert.deepEqual(PR.asztalMeret(g.printable_area), { x0: 0, y0: -4, x1: 250, y1: 210, szel: 250, mely: 214 })
  assert.throws(() => PR.feloldott(PR.profilIndex([{ name: 'a', inherits: 'b' }, { name: 'b', inherits: 'a' }]), 'a'))
})
teszt('Beépített gépcsomagok: index és csomagok épek (CC2 + OrcaSlicer gépek)', () => {
  const ix = JSON.parse(fs.readFileSync(new URL('../gepek/index.json', import.meta.url)))
  assert.ok(ix.gepek.length >= 25)
  assert.equal(ix.gepek[0].azon, 'elegoo_centauri_carbon_2_0_4_nozzle')
  for (const g of ix.gepek.slice(1)) {
    const P = JSON.parse(fs.readFileSync(new URL(`../gepek/${g.azon}.json`, import.meta.url)))
    assert.ok(P.gep.machine_start_gcode !== undefined, g.azon)
    assert.ok(Object.keys(P.folyamatok).length > 0 && Object.keys(P.szalak).length > 0, g.azon)
    assert.ok(PR.asztalMeret(P.gep.printable_area)?.szel > 100, g.azon)
  }
})
const vizsgalo = await import('./egyseg_vizsgalo.mjs')
await vizsgalo.futtat(teszt)
const extra = await import('./egyseg_gcode.mjs').catch(e => (e.code === 'ERR_MODULE_NOT_FOUND' ? null : Promise.reject(e)))
if (extra) await extra.futtat(teszt)
if (hiba) { console.log(`\n${hiba} hibás teszt`); process.exit(1) }
