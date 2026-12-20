// G-code vizsgáló egységtesztjei a referencia (ElegooSlicer) G-code-okon – a 3.10.0 szigorú átnézése alapján
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { elemez, modosit, utvonalak, kepCsere, idoMp } from '../src/gcode_elemzo.js'
const REF = new URL('../../teszt/referencia/', import.meta.url)
const olvas = f => fs.readFileSync(new URL(f, REF), 'utf8')
const AJTO = 'ajtoszam/' + fs.readdirSync(new URL('ajtoszam/', REF)).find(f => f.endsWith('.gcode'))
const KONZOL = 'konzol_a/ECC2_0.4_Konzol_A_Spectrum_PETG_0.08_2h23m.gcode'
const ABS = 'konzol_a/ECC2_0.4_Konzol_A_Elegoo_ABS_0.08_perem.gcode'

export async function futtat(teszt) {
  const aj = elemez(olvas(AJTO)), ko = elemez(olvas(KONZOL)), abs = elemez(olvas(ABS))
  // egyszínű, a 2. rekeszből (T1) induló fájl – mint Tamás BB és borda G-code-ja
  const t1 = elemez(modosit(ko, { rekesz: { 0: 1 } }).szoveg)
  const sor = (s, re) => s.sorok.filter(x => re.test(x))
  const cfg = (s, k) => s.sorok.find(x => x.startsWith(`; ${k} = `))?.slice(k.length + 5)
  const nyomtKezd = s => s.sorok.indexOf(';LAYER:1'), zaroKezd = s => s.sorok.findIndex(x => x.startsWith(';===== CC2_END_GCODE'))

  teszt('Vizsgáló: elemzés (ajtószám, Konzol A, T1-ről induló változat)', () => {
    assert.equal(aj.szalak.length, 2); assert.equal(aj.valtasok.length, 67); assert.equal(aj.retegek.length, 123)
    assert.deepEqual(aj.szalak.map(s => s.szin), ['#000000', '#FFFFFF'])
    assert.equal(ko.szalak.length, 1); assert.equal(ko.szalak[0].tipus, 'PETG'); assert.equal(ko.retegek.length, 180)
    assert.equal(t1.kezdoSzerszam, 1); assert.deepEqual(t1.szalak.map(s => s.t), [1]); assert.equal(t1.sorok.find(s => s.startsWith('; filament: ')), '; filament: 2')
  })
  teszt('Átnézés 1. teszt: módosítás nélkül bájtra azonos (3 fájl)', () => {
    for (const e of [aj, ko, t1]) { const r = modosit(e, {}); assert.equal(r.valtozasok.length, 0); assert.equal(r.szoveg, e.sorok.join('\n')) }
  })
  teszt('Átnézés 2. teszt: fúvóka +5 a T1-es fájlon – A1-ben Q=R=S, S ≤ R mindenhol, az előmelegítés fix', () => {
    const r = elemez(modosit(t1, { fuvoka: { 1: 5 } }).szoveg)
    assert.match(r.sorok.find(s => s.startsWith('M6211 A1')), / Q250 R250 S250$/)
    for (const s of sor(r, /^M6211 (?!A1)/)) { const R = +/ R(\d+)/.exec(s)[1], S = +/ S(\d+)/.exec(s)[1]; assert.ok(S <= R, s) }
    assert.deepEqual(sor(r, /^M104 S140\b/).length, sor(t1, /^M104 S140\b/).length, 'a 140 °C-os előmelegítés nem változik')
    assert.equal(cfg(r, 'nozzle_temperature_range_high'), cfg(t1, 'nozzle_temperature_range_high'))
    assert.throws(() => modosit(t1, { fuvoka: { 1: -20 } }), /tartományán kívül/)   // PETG 230–260: 240−20 = 220
  })
  teszt('Átnézés 3. teszt: sebesség – >100% elutasítva; 80%-nál az indító és a záró blokk bájtra azonos', () => {
    assert.throws(() => modosit(ko, { sebesseg: 120 }), /Sebesség csak/)
    const r = elemez(modosit(ko, { sebesseg: 80, hutes: 80 }).szoveg)
    const k0 = nyomtKezd(ko), k1 = nyomtKezd(r)
    const m73 = s => /^M73 P/.test(s)   // a haladásjelzés (hátralévő idő) jogosan változik
    assert.deepEqual(r.sorok.slice(0, k1).filter(s => !s.startsWith('; Univerzal Slicer') && !m73(s)), ko.sorok.slice(0, k0).filter(s => !m73(s)), 'indító blokk')
    assert.deepEqual(r.sorok.slice(zaroKezd(r), r.sorok.indexOf('; EXECUTABLE_BLOCK_END')), ko.sorok.slice(zaroKezd(ko), ko.sorok.indexOf('; EXECUTABLE_BLOCK_END')), 'záró blokk')
    assert.ok(idoMp(r.ido) > idoMp(ko.ido), 'lassítás után hosszabb idő')
  })
  teszt('Átnézés 4. teszt: rétegközi váltás csak sehol nem használt rekeszre', () => {
    assert.throws(() => modosit(t1, { retegValtas: [{ reteg: 30, hova: 2, szin: '#FF3700' }, { reteg: 80, hova: 1, szin: '#1E6FD9' }] }), /már használja/)
    assert.throws(() => modosit(ko, { retegValtas: [{ reteg: 30, hova: 2, szin: '#FF3700' }, { reteg: 80, hova: 2, szin: '#1E6FD9' }] }), /ugyanarra a rekeszre/)
    assert.throws(() => modosit(aj, { retegValtas: [{ reteg: 60, hova: 0, szin: '#FF3700' }] }), /már használja/)
    const r = elemez(modosit(t1, { retegValtas: [{ reteg: 30, hova: 2, szin: '#FF3700' }, { reteg: 80, hova: 3, szin: '#1E6FD9' }] }).szoveg)
    assert.deepEqual(r.szalak.map(s => s.t), [1, 2, 3]); assert.equal(r.valtasok.length, 2)
  })
  teszt('Átnézés 5. teszt: színváltás után az idő ≥ az ElegooSlicer ideje; az utolsó M73 = P100 R0', () => {
    const r = elemez(modosit(ko, { retegValtas: [{ reteg: 90, hova: 1, szin: '#FF3700' }] }).szoveg)
    assert.ok(idoMp(r.ido) >= idoMp(ko.ido) + 60, `${r.ido} ≥ ${ko.ido}`)
    assert.equal(sor(r, /^M73 P\d+ R\d+/).at(-1), 'M73 P100 R0')
    const ra = elemez(modosit(aj, { retegValtas: [{ reteg: 60, hova: 2, szin: '#FF3700' }] }).szoveg)
    assert.ok(idoMp(ra.ido) >= idoMp(aj.ido), `${ra.ido} ≥ ${aj.ido}`)
  })
  teszt('Átnézés 5. pont: a beszúrt blokk az ElegooSlicer szálváltását követi', () => {
    const r = elemez(modosit(ko, { retegValtas: [{ reteg: 90, hova: 1, szin: '#FF3700' }] }).szoveg)
    const i = r.sorok.findIndex(s => s.includes('színváltás a 90. rétegnél')), blokk = r.sorok.slice(i, i + 20)
    assert.ok(blokk.includes('G1 E-1.2 F1800'), 'retract_length_toolchange (2) − retraction_length (0,8)')
    const z89 = ko.retegek.find(x => x.n === 89).z
    assert.ok(blokk.includes(`G1 Z${+(z89 + 3).toPrecision(6)} F1200`), 'Z = az előző réteg + 3: ' + z89)
    const m6211 = blokk.find(s => s.startsWith('M6211 T1')); assert.match(m6211, / M249 N249 /)   // floor(10 / 2,405 · 60)
    assert.ok(blokk.includes('; Filament gcode'), 'a szál filament_start_gcode-ja')
    const veg = r.sorok.indexOf(';==========', i), utana = r.sorok.slice(veg, veg + 8)
    assert.ok(utana.some(s => s === 'G1 E2 F1800'), 'a réteg visszatöltése 0,8 + 1,2 = 2 mm: ' + utana.join(' | '))
    // PLA (ajtószám): a kibontott filament start gcode átvétele a fájlból
    const ra = modosit(aj, { retegValtas: [{ reteg: 60, hova: 2, szin: '#FF3700' }] }).sorok
    const ia = ra.findIndex(s => s.includes('színváltás a 60. rétegnél'))
    assert.ok(ra.slice(ia, ia + 20).includes('M106 P3 S150'), 'PLA: M106 P3 az asztalhőfok szerint')
  })
  teszt('Átnézés 6. teszt: asztal – a CC2 határa 110 °C (Elegoo ABS: 90 °C)', () => {
    assert.throws(() => modosit(abs, { asztal: 25 }), /110/)          // 90 + 25 = 115
    const r = elemez(modosit(abs, { asztal: 15 }).szoveg); assert.equal(Math.max(...r.asztalHo), 105)
  })
  teszt('Átnézés 7. teszt: rekeszcsere – a statisztika pontosan permutálódik (nem újraszámolódik)', () => {
    const r = elemez(modosit(aj, { rekesz: { 0: 1, 1: 0 } }).szoveg)
    for (const k of ['filament used [mm]', 'filament used [g]']) assert.deepEqual(r.stat[k].split(', '), aj.stat[k].split(', ').reverse(), k)
    assert.equal(r.stat['total filament used [g]'], aj.stat['total filament used [g]'])
    assert.equal(cfg(r, 'flush_volumes_matrix'), '0,187,900,0')
    assert.deepEqual(r.valtasok.map(v => v.L), aj.valtasok.map(v => v.L))
  })
  teszt('Átnézés 9. pont: a modosit() maga is ellenőriz', () => {
    for (const [m, re] of [
      [{ fuvoka: { 0: 200 } }, /tartományán/], [{ asztal: 60 }, /110/], [{ sebesseg: 1000 }, /Sebesség/], [{ sebesseg: 0 }, /Sebesség/],
      [{ hutes: 0 }, /Hűtés/], [{ rekesz: { 0: 4 } }, /Rekesz/], [{ retegValtas: [{ reteg: 1, hova: 1 }] }, /rétegnél/],
      [{ retegValtas: [{ reteg: 50, hova: 1 }, { reteg: 50, hova: 2 }] }, /legfeljebb egy/], [{ szin: { 0: 'piros' } }, /Hibás szín/],
    ]) assert.throws(() => modosit(ko, m), re, JSON.stringify(m))
  })
  teszt('Átnézés 10. pont: egyszínű fájlba színváltás → „total filament change” sor bekerül', () => {
    const r = elemez(modosit(ko, { retegValtas: [{ reteg: 90, hova: 1, szin: '#FF3700' }] }).szoveg)
    assert.equal(r.stat['total filament change'], '1')
    const g = r.stat['filament used [g]'].split(',').map(Number); assert.ok(g[0] > 5 && g[1] > 5)
  })
  teszt('Vizsgáló: szín átírása – öblítés újraszámolva, konfig frissítve', () => {
    const r = elemez(modosit(aj, { szin: { 1: '#1E6FD9' } }).szoveg)
    assert.equal(cfg(r, 'filament_colour'), '#000000;#1E6FD9'); assert.equal(cfg(r, 'extruder_colour'), '#000000;#1E6FD9')
    assert.notEqual(cfg(r, 'flush_volumes_matrix'), cfg(aj, 'flush_volumes_matrix')); assert.ok(r.valtasok.every(v => v.L > 0))
  })
  teszt('Vizsgáló: útvonalak és képcsere', () => {
    const u = utvonalak(ko.sorok); assert.equal(u.retegek.length, 180); assert.ok(u.retegek[10].length > 600)
    const k = kepCsere(ko.sorok, [{ w: 144, h: 144, b64: 'QUJD' }]); assert.equal(elemez(k.join('\n')).kepek[0].b64, 'QUJD')
  })
  return 0
}
