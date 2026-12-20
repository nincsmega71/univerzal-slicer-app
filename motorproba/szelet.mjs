// Motorpróba: 3MF projektbeállítások + STL → three-slicer → G-code
// Használat: node szelet.mjs <projekt_settings.json> <model.stl> <ki.gcode> [kulcs=érték ...]
import fs from 'node:fs'
import { createSlicer } from 'three-slicer'
import * as S from 'three-slicer/settings'

const [, , cfgPath, stlPath, outPath, ...over] = process.argv
const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
for (const kv of over) { const i = kv.indexOf('='); raw[kv.slice(0, i)] = kv.slice(i + 1) }

const norm = S.normalizeProjectSettings(raw)
const settings = norm.settings ?? norm
const params = S.deriveKernelParams(settings)
const ignored = S.ignoredKernelSettings(settings)
const partial = S.partialSupport(settings)
const c = S.bedCenter(params)

// STL eltolása a tálca közepéhez (a kernel tálcaközéppontos keretben szeletel)
const buf = fs.readFileSync(stlPath)
const n = buf.readUInt32LE(80)
const stl = Buffer.from(buf)
for (let t = 0; t < n; t++) {
  const o = 84 + t * 50 + 12
  for (let v = 0; v < 3; v++) {
    stl.writeFloatLE(stl.readFloatLE(o + v * 12) - c.x, o + v * 12)
    stl.writeFloatLE(stl.readFloatLE(o + v * 12 + 4) - c.y, o + v * 12 + 4)
  }
}

const slicer = await createSlicer()
// alkatrészenkénti szál → teljes lapok befestése (Orca TriangleSelector: 1.szál="4", 2.szál="8", 3.="0C")
if (fs.existsSync(stlPath + '.ext.json')) {
  const ext = JSON.parse(fs.readFileSync(stlPath + '.ext.json', 'utf8'))
  const M = slicer.module
  M.selector_prepare(new Uint8Array(stl))
  const idx = [], hex = []
  ext.forEach((e, i) => { if (e > 1) { idx.push(i); hex.push(e === 2 ? "8" : (e - 3).toString(16).toUpperCase() + "C") } })
  const applied = M.selector_import_paint(Int32Array.from(idx), hex.join('\n'))
  console.error('festett lapok:', idx.length, 'alkalmazva:', applied)
  params.extruder_count = Math.max(...ext)
}
const t0 = Date.now()
const r = slicer.slice(stl, params)
const ms = Date.now() - t0
if (r.error) { console.error('HIBA:', r.error); process.exit(1) }
fs.writeFileSync(outPath, r.gcode)
slicer.dispose()
console.log(JSON.stringify({
  ido_ms: ms, figyelmeztetesek: r.warnings, stats: r.stats, bedCenter: c,
  nem_hasznalt_kulcsok_szama: ignored.length, reszleges: partial, kimarad_extruder: params.extruder_count,
  params_mintak: Object.fromEntries(Object.entries(params).filter(([k]) => /layer|brim|support|infill|wall|temp|speed|retract|fan|ironing|gcode_flavor/.test(k)).slice(0, 80)),
}, null, 1))
fs.writeFileSync(outPath + '.ignored.txt', ignored.join('\n'))
