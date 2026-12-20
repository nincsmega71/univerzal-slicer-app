// G-code utófeldolgozás egységtesztjei: CONFIG_BLOCK az ElegooSlicer referencia-kimenetével soronként
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { unzipSync, strFromU8 } from 'fflate'
import { configBlokk } from '../src/utofeldolgozas.js'
const REF = new URL('../../teszt/referencia/', import.meta.url)

function refBlokk(gcode) {
  const s = fs.readFileSync(new URL(gcode, REF), 'utf8')
  return s.slice(s.indexOf('; CONFIG_BLOCK_START'), s.indexOf('; CONFIG_BLOCK_END') + 18).replace(/\r/g, '').split('\n')
}
const projekt = f => JSON.parse(strFromU8(unzipSync(fs.readFileSync(new URL(f, REF)))['Metadata/project_settings.config']))

export async function futtat(teszt) {
  let hiba = 0
  const t = (n, f) => { const e = hiba; teszt(n, () => { try { f() } catch (x) { hiba++; throw x } }) ; return e }
  for (const [nev, mf, gc] of [
    ['ajtószám (2 szín, PLA)', 'ajtoszam/ajtoszam_08_13.3mf', 'ajtoszam/' + fs.readdirSync(new URL('ajtoszam/', REF)).find(f => f.endsWith('.gcode'))],
    ['Konzol A (PETG, támasz)', 'konzol_a/Konzol_A.3mf', 'konzol_a/ECC2_0.4_Konzol_A_Spectrum_PETG_0.08_2h23m.gcode'],
  ]) {
    t(`CONFIG_BLOCK soronként egyezik az ElegooSlicerével: ${nev}`, () => {
      const pb = { ...projekt(mf), enable_prime_tower: '0' }  // az app mindig kikapcsolja (mint a referencia)
      const ki = configBlokk(pb).split('\n'), ref = refBlokk(gc)
      const elso = ki.findIndex((s, i) => s !== ref[i])
      assert.equal(elso, -1, `eltérés a(z) ${elso + 1}. sorban:\n   várt: ${ref[elso]?.slice(0, 120)}\n   kapott: ${ki[elso]?.slice(0, 120)}`)
      assert.equal(ki.length, ref.length)
    })
  }
  return hiba
}

