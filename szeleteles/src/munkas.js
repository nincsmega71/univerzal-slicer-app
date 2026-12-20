// Univerzal Slicer – szeletelő háttérszál (Web Worker)
// Üzenet be: { cmd:'szelet', stl:ArrayBuffer, beall:{…}, meta:{szin, modellTeglalap, verzio, festes?:Int8Array} }
// Üzenet ki:  {tipus:'betoltve'} | {tipus:'halado', kesz, ossz} | {tipus:'kesz', gcode, ido, anyagG, anyagMm, retegek, szeletIdoMs, figyelmeztetesek}
//             | {tipus:'hiba', uzenet}
import { createSlicer } from 'three-slicer'
import * as S from 'three-slicer/settings'
import { veglegesit, hegesztes } from './utofeldolgozas.js'

let motor = null
async function betolt() {
  if (!motor) motor = await createSlicer()
  return motor
}

self.onmessage = async (ev) => {
  const d = ev.data
  try {
    if (d.cmd === 'elo') { await betolt(); self.postMessage({ tipus: 'betoltve' }); return }
    if (d.cmd !== 'szelet') return
    const m = await betolt()
    const norm = S.normalizeProjectSettings(d.beall)
    const beall = norm.settings ?? norm
    const params = S.deriveKernelParams(beall)
    // A motor a kitöltés–fal átfedésnél nem vonja le a kitöltő vonal félszélességét: a tömör (és felső) kitöltés vonalvége
    // 0,145 mm-re van a belső fal középvonalától, az ElegooSlicernél 0,41–0,42 mm (valós nyomtatáson: kitüremkedő, bolyhos
    // perem). Mérve: 1 százalékpont ≈ 0,004 mm. A 3.11.5-ös −60 (0,38 mm) a valós nyomtatáson rést hagyott a fal mellett,
    // mert az összekötő cikcakk még hiányzott; most −45 (15% → −30%, vonalvég ≈ 0,32 mm) + nyomtatott összekötők.
    params.infill_wall_overlap = (Number.isFinite(+params.infill_wall_overlap) ? +params.infill_wall_overlap : 15) - 45
    const c = S.bedCenter(params)

    // a modell a tálcaközéppontos keretbe kerül
    let stl = new Uint8Array(d.stl.slice(0))
    const dv = new DataView(stl.buffer)
    const n = dv.getUint32(80, true)
    for (let t = 0; t < n; t++) {
      const o = 84 + t * 50 + 12
      for (let v = 0; v < 3; v++) {
        dv.setFloat32(o + v * 12, dv.getFloat32(o + v * 12, true) - c.x, true)
        dv.setFloat32(o + v * 12 + 4, dv.getFloat32(o + v * 12 + 4, true) - c.y, true)
      }
    }

    // többszínű / nem az 1. rekesz: alkatrészenkénti szál → lapok befestése
    // Orca TriangleSelector (3MF-ben is így): 2. szál = "8", 3. = "0C", 4. = "1C" (a karakterlánc visszafelé olvasandó)
    // a lapkódokat (festett 3MF részletes festése is) a fő szál állítja össze: {idx: Int32Array, hex: 'kód\nkód…'}
    if (d.meta?.festes) {
      const f = d.meta.festes
      let fk = d.meta.festesKod
      // A motor többszínű ága saját, egyszerű metszetláncolót használ (1 µm-es végpont-kulcsokkal): a nagyon sűrű
      // hálón (festett 3MF, ~2 millió háromszög) a mikronos szakaszoknál elrontja a láncot, és egy húr levág egy
      // darabot a rétegből (a „dog” fején az 1. rétegből egy háromszög hiányzott, feljebb átlós rések). A csúcsokat
      // 0,05 mm-es rácsra egyesítjük, az elfajult háromszögeket (és festésüket) elhagyjuk – mérve ez megszünteti.
      const h = hegesztes(stl, 0.05)
      if (h) {
        stl = h.stl
        if (fk?.idx?.length) {
          const sorok = fk.hex.split('\n'), idx = [], hex = []
          for (let k = 0; k < fk.idx.length; k++) { const u = h.uj[fk.idx[k]]; if (u >= 0) { idx.push(u); hex.push(sorok[k]) } }
          fk = { idx: Int32Array.from(idx), hex: hex.join('\n') }
        }
      }
      if (fk?.idx?.length) {
        m.module.selector_prepare(stl)
        m.module.selector_import_paint(fk.idx, fk.hex)
      }
      params.extruder_count = d.meta.terkep?.length ?? f.reduce((m, v) => v > m ? v : m, 1)
    }

    const t0 = performance.now()
    let utolso = 0
    const r = m.slice(stl, params, {
      onProgress(kesz, ossz) {
        const most = performance.now()
        if (most - utolso > 150 || kesz === ossz) { utolso = most; self.postMessage({ tipus: 'halado', kesz, ossz }) }
      },
    })
    if (r.error) throw new Error(r.error)
    const szeletIdoMs = performance.now() - t0
    // motor-szálindex → CANVAS-rekesz (T0–T3): ha nem 1…n a sorrend, átírjuk a T-parancsokat és az M6211 T-paramétereit
    let gcode = r.gcode
    const terkep = d.meta?.terkep
    if (terkep && terkep.some((rk, i) => rk !== i + 1)) {
      gcode = gcode.split('\n').map(s => {
        if (/^T\d\s*$/.test(s)) return 'T' + (terkep[+s[1]] - 1)
        // minden szerszám-paraméter: M6211 (CANVAS), és ha egy későbbi motor írná: M104/M109 T<n>
        if (/^M(6211|104|109) /.test(s)) return s.replace(/ T(\d)\b/, (_, t) => ' T' + (terkep[+t] - 1))
        return s
      }).join('\n')
    }
    self.postMessage({ tipus: 'utofeldolgozas' })
    // ellenőrzés: a kész G-code-ban csak használt rekesz T-száma szerepelhet
    const figy = [...(r.warnings ?? [])]
    if (terkep) {
      const jo = new Set(terkep.map(rk => rk - 1)), rossz = new Set()
      for (const m of gcode.matchAll(/^(?:T(\d)\s*$|M(?:6211|104|109) [^\n]*? T(\d)\b)/gm)) { if (/^M10[49] S0\b/.test(m[0])) continue; const t = +(m[1] ?? m[2]); if (!jo.has(t)) rossz.add(t) }  // a fej kikapcsolása (M104 S0 Tn, pl. Snapmaker U1) nem hiba
      if (rossz.size) figy.push(`FIGYELEM: nem használt rekesz a G-code-ban: ${[...rossz].map(t => 'T' + t).join(', ')} – ne nyomtasd ki, jelezd hibaként!`)
    }
    const v = await veglegesit(gcode, { beall, stats: r.stats, stl: new Uint8Array(d.stl), modellTeglalap: d.meta?.modellTeglalap, szin: d.meta?.szin, verzio: d.meta?.verzio, festes: d.meta?.festes, szinek: d.meta?.szinek, configBeall: d.meta?.configBeall, terkep, torony: d.meta?.torony })
    const bajt = new TextEncoder().encode(v.gcode)
    self.postMessage({
      tipus: 'kesz', gcode: bajt.buffer, ido: v.ido, anyagG: v.anyagG, anyagMm: v.anyagMm, obliteseMm: v.obliteseMm, szinvaltas: v.szinvaltas, retegek: v.retegek,
      szeletIdoMs, figyelmeztetesek: figy, szalG: v.szalG, hasznalt: v.hasznalt, asztalHo: +(/^M140 S(\d+)/m.exec(gcode)?.[1] ?? 0), szintezes: v.szintezes ? { a: v.szintezes.a, b: v.szintezes.b, db: v.szintezes.db } : null,
    }, [bajt.buffer])
  } catch (e) {
    self.postMessage({ tipus: 'hiba', uzenet: String(e?.message ?? e) })
  }
}

