// G-code vizsgáló: kész CC2-es G-code (ElegooSlicer / OrcaSlicer / Univerzal Slicer) elemzése és biztonságos módosítása.
// Tiszta függvények (nincs DOM) – node-ban is tesztelhető.
import { idoBecsles, anyagSzamol, idoSzoveg, perc } from './utofeldolgozas.js'
import SZAL_KULCSOK from './szal_kulcsok.json' with { type: 'json' }
import SABLON from './config_sablon.json' with { type: 'json' }
const TIPUS = new Map(SABLON)  // kulcs → 'S' (;-lista) | 'V' (,-lista)

/** A CC2-Távvezérlő Canvas-képernyőjének színei (ugyanazok a nevek). */
export const PALETTA = [
  ['#000000', 'fekete'], ['#FFFFFF', 'fehér'], ['#808080', 'szürke'], ['#C0C0C0', 'világosszürke'],
  ['#FF3700', 'piros'], ['#FF8A00', 'narancs'], ['#FFD600', 'sárga'], ['#2E9E44', 'zöld'],
  ['#1E6FD9', 'kék'], ['#0A2A66', 'sötétkék'], ['#8E44AD', 'lila'], ['#FF69B4', 'rózsaszín'],
  ['#7B4A2A', 'barna'], ['#AC5434', 'rozsdabarna'], ['#D2B48C', 'bézs'], ['#00B8D4', 'türkiz'],
]
const SZAL = new Set(SZAL_KULCSOK)
const ATMERO_TERULET = d => Math.PI * (d / 2) ** 2

/** Hexa szín normálása (#RRGGBB, nagybetű). */
export const hex = c => { const m = /#?([0-9a-f]{6})/i.exec(String(c || '')); return m ? '#' + m[1].toUpperCase() : '#808080' }
const rgb = c => { const n = parseInt(hex(c).slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] }
export function szinNev(c) {
  const h = hex(c), pont = PALETTA.find(p => p[0] === h); if (pont) return pont[1]
  const a = rgb(h); let leg = null, d = 9
  for (const [k, n] of PALETTA) { const b = rgb(k); const t = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); if (t < d) { d = t; leg = n } }
  return d < 0.25 ? `${leg}-szerű` : h
}
/** Öblítési térfogat (mm³) becslése színpárra – ugyanaz, mint a szeletelőben. */
export function oblitesBecsles(honnan, hova) {
  const a = rgb(honnan), b = rgb(hova)
  const vil = v => 0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2]
  const tav = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / Math.sqrt(3)
  if (tav < 0.02) return 107
  return Math.round(Math.min(900, 140 + 620 * Math.max(0, vil(b) - vil(a)) + 330 * tav))
}
/** Orca-szerű számformátum (6 értékes jegy, záró nullák nélkül). */
const szam6 = x => String(+(+x).toPrecision(6))

// ------------------------------------------------------------------ CONFIG_BLOCK

/** ;-lista bontása (idézőjelek és \ escape figyelembevételével) vagy ,-lista. A nyers tagokat adja vissza. */
export function listaBont(v) {
  if (v.includes('"') || v.includes(';')) {
    const ki = []; let cur = '', q = false
    for (let i = 0; i < v.length; i++) {
      const c = v[i]
      if (q && c === '\\') { cur += v.slice(i, i + 2); i++; continue }
      if (c === '"') { q = !q; cur += c } else if (c === ';' && !q) { ki.push(cur); cur = '' } else cur += c
    }
    ki.push(cur); return { tagok: ki, sep: ';' }
  }
  return { tagok: v.split(','), sep: ',' }
}
const tagErtek = t => t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1).replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\') : t

function configOlvas(sorok) {
  const kezd = sorok.lastIndexOf('; CONFIG_BLOCK_START'), veg = sorok.lastIndexOf('; CONFIG_BLOCK_END')
  const ertek = new Map(), sorIdx = new Map()
  if (kezd < 0 || veg < kezd) return { kezd: -1, veg: -1, ertek, sorIdx }
  for (let i = kezd + 1; i < veg; i++) {
    const m = /^; (\w+) = ?(.*)$/.exec(sorok[i]); if (!m) continue
    if (!ertek.has(m[1])) ertek.set(m[1], m[2])
    ;(sorIdx.get(m[1]) ?? sorIdx.set(m[1], []).get(m[1])).push(i)
  }
  return { kezd, veg, ertek, sorIdx }
}

// ------------------------------------------------------------------ elemzés

/**
 * Teljes elemzés: fejléc, kép(ek), beállítások, rétegek, szerszámok, színváltások, statisztika.
 * @param {string} szoveg  a G-code
 */
export function elemez(szoveg) {
  const sorok = szoveg.replace(/\r/g, '').split('\n')
  const cfg = configOlvas(sorok)
  const c = k => cfg.ertek.get(k)
  const lista = k => c(k) == null ? [] : listaBont(c(k)).tagok.map(tagErtek)
  const fejlec = {}
  for (let i = 0; i < Math.min(sorok.length, 60); i++) { const m = /^; ([^=:]+?)\s*[:=] (.*)$/.exec(sorok[i]); if (m && !fejlec[m[1]]) fejlec[m[1]] = m[2] }
  // képek
  const kepek = []
  for (let i = 0; i < Math.min(sorok.length, 4000); i++) {
    const m = /^; thumbnail(?:_\w+)? begin (\d+)x(\d+) (\d+)/.exec(sorok[i]); if (!m) continue
    let j = i + 1, b = ''
    for (; j < sorok.length && !/^; thumbnail(?:_\w+)? end/.test(sorok[j]); j++) b += sorok[j].replace(/^;\s?/, '')
    kepek.push({ w: +m[1], h: +m[2], kezd: i, veg: j, b64: b, png: sorok[i].includes('thumbnail begin') }); i = j
  }
  // rétegek, szerszámok, színváltások, hőfokok
  const retegek = [], valtasok = [], szerszamok = new Set(), asztalHo = []
  let akt = null, z = 0, zMax = 0, retegZ = null, ventilator = 0, kezdoSzerszam = null
  for (let i = 0; i < sorok.length; i++) {
    const s = sorok[i]
    if (s.startsWith(';LAYER:')) { const n = +s.slice(7); if (n >= 1) { retegek.push({ n, sor: i, z: null, szerszam: akt }); retegZ = retegek[retegek.length - 1] } continue }
    const c0 = s.charCodeAt(0)
    if (c0 === 71) {
      const zz = / Z(-?\d*\.?\d+)/.exec(s); if (zz) { z = +zz[1] }
      if (retegZ && retegZ.z == null && / E\d*\.?\d+/.test(s) && /[XY]/.test(s)) { retegZ.z = z; if (z > zMax) zMax = z }
    } else if (c0 === 84 && /^T\d\s*$/.test(s)) { akt = +s[1]; szerszamok.add(akt) }
    else if (c0 === 77) {
      if (s.startsWith('M6211 ')) {
        const t = / T(\d)\b/.exec(s)
        if (/ A1 /.test(s)) { if (t) { akt = +t[1]; kezdoSzerszam ??= akt; szerszamok.add(akt) } }
        else if (t && +t[1] !== akt) valtasok.push({ sor: i, honnan: akt, hova: +t[1], L: +(/ L(\d*\.?\d+)/.exec(s)?.[1] ?? 0), reteg: retegek.length })
      } else if ((s.startsWith('M140 ') || s.startsWith('M190 '))) { const v = / S(\d+)/.exec(s); if (v && +v[1] > 0) asztalHo.push(+v[1]) }
    }
  }
  if (!szerszamok.size) szerszamok.add(0)
  // statisztika a végéről
  const stat = {}
  for (let i = Math.max(0, cfg.kezd > 0 ? cfg.kezd - 40 : sorok.length - 400); i < (cfg.kezd > 0 ? cfg.kezd : sorok.length); i++) {
    const m = /^; ([^=]+?) = (.*)$/.exec(sorok[i]); if (m) stat[m[1]] = m[2]
  }
  const szinek = lista('filament_colour').map(hex)
  const szalak = [...szerszamok].sort((a, b) => a - b).map(t => ({
    t, szin: szinek[t] ?? '#808080', tipus: lista('filament_type')[t] ?? '', nev: lista('filament_settings_id')[t] ?? '',
    gyarto: lista('filament_vendor')[t] ?? '', fuvoka: +(lista('nozzle_temperature')[t] ?? 0), fuvokaElso: +(lista('nozzle_temperature_initial_layer')[t] ?? 0),
    tartomany: [+(lista('nozzle_temperature_range_low')[t] ?? 190), +(lista('nozzle_temperature_range_high')[t] ?? 260)],
    gramm: +((stat['filament used [g]'] ?? '').split(',')[t] ?? 0) || 0,
  }))
  return {
    sorok, cfg, fejlec, kepek, retegek, valtasok, szalak, kezdoSzerszam: kezdoSzerszam ?? 0, asztalHo, stat, zMax,
    generalo: (sorok.find(s => s.startsWith('; generated by')) ?? '').replace('; generated by ', ''),
    ido: stat['estimated printing time (normal mode)'] ?? '',
    vanConfig: cfg.kezd >= 0,
    lista, ertek: c,
  }
}

/** A beállítások csoportosítva, magyar címkékkel a gyakoriaknál. */
export const CIMKEK = {
  layer_height: 'Rétegmagasság', initial_layer_print_height: 'Első réteg magassága', wall_loops: 'Falak száma',
  top_shell_layers: 'Felső rétegek', bottom_shell_layers: 'Alsó rétegek', sparse_infill_density: 'Kitöltés',
  sparse_infill_pattern: 'Kitöltési minta', enable_support: 'Támasz', support_type: 'Támasz típusa',
  brim_type: 'Perem', brim_width: 'Perem szélessége', seam_position: 'Varrat helye', ironing_type: 'Vasalás',
  outer_wall_speed: 'Külső fal sebessége', inner_wall_speed: 'Belső fal sebessége', sparse_infill_speed: 'Kitöltés sebessége',
  travel_speed: 'Üresjárati sebesség', initial_layer_speed: 'Első réteg sebessége', default_acceleration: 'Gyorsulás',
  nozzle_temperature: 'Fúvóka hőfok', nozzle_temperature_initial_layer: 'Fúvóka hőfok (1. réteg)',
  textured_plate_temp: 'Asztal (texturált PEI)', textured_plate_temp_initial_layer: 'Asztal 1. réteg (texturált PEI)',
  hot_plate_temp: 'Asztal (sima PEI)', curr_bed_type: 'Tálcatípus', filament_type: 'Anyag', filament_colour: 'Szín',
  filament_settings_id: 'Filamentprofil', filament_vendor: 'Gyártó', filament_density: 'Sűrűség (g/cm³)',
  filament_max_volumetric_speed: 'Max. térfogatáram (mm³/s)', filament_flow_ratio: 'Áramlási arány',
  pressure_advance: 'Pressure advance', fan_max_speed: 'Ventilátor max. (%)', fan_min_speed: 'Ventilátor min. (%)',
  print_settings_id: 'Folyamatprofil', printer_settings_id: 'Nyomtatóprofil', nozzle_diameter: 'Fúvóka átmérő',
  retraction_length: 'Visszahúzás (mm)', z_hop: 'Z-emelés (mm)', flush_volumes_matrix: 'Öblítési mátrix (mm³)',
  flush_multiplier: 'Öblítési szorzó', enable_prime_tower: 'Törlőtorony', timelapse_type: 'Timelapse',
  line_width: 'Vonalszélesség', infill_wall_overlap: 'Kitöltés–fal átfedés', only_one_wall_top: 'Egy fal a tetején',
}
export function csoport(k) {
  if (/_gcode$/.test(k)) return 'G-code sablonok'
  if (k.startsWith('filament_') || SZAL.has(k)) return 'Szál'
  if (k.startsWith('machine_') || k.startsWith('printer_') || /^(printable|bed_|nozzle_diameter|extruder_|thumbnails|gcode_flavor|z_offset)/.test(k)) return 'Nyomtató'
  if (/support|brim|skirt|raft/.test(k)) return 'Támasz és perem'
  if (/speed|accel|jerk/.test(k)) return 'Sebességek'
  if (/infill|wall|shell|layer|seam|ironing|bridge|overhang|line_width|top_|bottom_/.test(k)) return 'Rétegek, falak, kitöltés'
  return 'Egyéb'
}

// ------------------------------------------------------------------ útvonalak (előnézet)

/** Rétegenkénti extrudált szakaszok: Float32Array [x1,y1,x2,y2,szerszám,típus]… (típus: 0 modell, 1 támasz, 2 perem, 3 vasalás). */
export function utvonalak(sorok) {
  const retegek = []; let akt = [], x = null, y = null, t = 0, tip = 0, rel = true, van = false
  const tipusOf = s => { const l = s.toLowerCase(); return /support/.test(l) ? 1 : /skirt|brim/.test(l) ? 2 : /ironing/.test(l) ? 3 : 0 }
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9
  for (const s of sorok) {
    const c0 = s.charCodeAt(0)
    if (c0 === 59) {  // ;
      if (s.startsWith(';LAYER:')) { if (van) retegek.push(Float32Array.from(akt)); akt = []; van = +s.slice(7) >= 1 }  // a ;LAYER:0 (indító tisztítóvonal) nem réteg
      else if (s.startsWith(';TYPE:')) tip = tipusOf(s.slice(6))
      else if (s.startsWith('; FEATURE:')) tip = tipusOf(s.slice(10))
      continue
    }
    if (c0 === 84 && /^T\d\s*$/.test(s)) { t = +s[1]; continue }
    if (c0 === 77) { if (s.startsWith('M6211 ') && / A1 /.test(s)) { const m = / T(\d)/.exec(s); if (m) t = +m[1] } else if (s.startsWith('M83')) rel = true; else if (s.startsWith('M82')) rel = false; continue }
    if (c0 !== 71 || !(s[1] === '1' || s[1] === '0') || s[2] !== ' ') continue
    const mx = / X(-?\d*\.?\d+)/.exec(s), my = / Y(-?\d*\.?\d+)/.exec(s), me = / E(-?\d*\.?\d+)/.exec(s)
    const nx = mx ? +mx[1] : x, ny = my ? +my[1] : y
    if (van && me && rel && +me[1] > 0 && x !== null && (mx || my)) {
      akt.push(x, y, nx, ny, t, tip)
      if (nx < minX) minX = nx; if (nx > maxX) maxX = nx; if (ny < minY) minY = ny; if (ny > maxY) maxY = ny
    }
    x = nx; y = ny
  }
  if (van) retegek.push(Float32Array.from(akt))
  return { retegek, teglalap: [minX, minY, maxX, maxY] }
}

// ------------------------------------------------------------------ módosítás

/** „1h 58m 8s”, „2d 3h 4m 5s” → másodperc */
export function idoMp(sz) {
  let t = 0; const re = /(\d+)\s*([dhms])/g; let m
  while ((m = re.exec(String(sz || '')))) t += +m[1] * { d: 86400, h: 3600, m: 60, s: 1 }[m[2]]
  return t
}
const CC2_MAX_ASZTAL = 110
export const SEBESSEG_LEHETOSEG = [50, 60, 70, 80, 90, 100]   // >100% nem: túllépné a szál max. térfogatáramát
export const HUTES_LEHETOSEG = [50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150]

/** A nyomtatási rész határai: ;LAYER:1 … a záró blokk eleje (az indító és a záró blokkot nem módosítjuk). */
function nyomtatasiResz(sorok) {
  const k = sorok.findIndex(s => /^;LAYER:([1-9]\d*)$/.test(s))
  let v = sorok.findIndex((s, i) => i > k && (s.startsWith(';===== CC2_END_GCODE') || s.startsWith('; EXECUTABLE_BLOCK_END')))
  if (v < 0) v = sorok.length
  return [k < 0 ? 0 : k, v]
}

/**
 * Biztonságos módosítások alkalmazása. Minden érték a felület legördülő listáiból jön; a függvény maga is
 * ellenőrzi a bemenetet, és hibás kérésnél hibát dob (nem vág csendben).
 * @param {object} e  elemez() eredménye
 * @param {object} m  {
 *   retegValtas: [{ reteg, hova, szin }],  // színváltás a reteg. réteg elején egy, a fájlban SEHOL nem használt rekeszre
 *   szin: { [t]: '#RRGGBB' },  fuvoka: { [t]: delta °C },  asztal: delta °C,  hutes: %,  sebesseg: % (50–100),
 *   rekesz: { [t]: ujT },                    // szál → CANVAS-rekesz (T0–T3) átrendezése
 * }
 * @returns {{ szoveg, sorok, valtozasok: string[], ujKep: boolean, szin: string[], idoMp: number|null }}
 */
export function modosit(e, m) {
  // ---------------------------------------------------------------- bemenet-ellenőrzés
  const hiba = u => { throw new Error(u) }
  const HEX = /^#[0-9A-Fa-f]{6}$/
  const egesz = (v, nev) => { if (!Number.isInteger(+v) || v === '' || v === null) hiba(`Hibás ${nev}: ${v}`); return +v }
  const fajlSzalak = new Set(e.szalak.map(s => s.t))
  const retegSzamok = e.retegek.map(r => r.n)
  for (const [t, c] of Object.entries(m.szin ?? {})) { if (!HEX.test(c)) hiba(`Hibás szín: ${c} (#RRGGBB kell)`); if (!fajlSzalak.has(+t)) hiba(`Nincs T${t} szál a fájlban`) }
  for (const [t, r] of Object.entries(m.rekesz ?? {})) { if (!fajlSzalak.has(+t)) hiba(`Nincs T${t} szál a fájlban`); const x = egesz(r, 'rekesz'); if (x < 0 || x > 3) hiba(`Rekesz csak 1–4 lehet (T0–T3), kapott: T${x}`) }
  if (m.asztal != null && m.asztal !== 0) egesz(m.asztal, 'asztalhőfok-eltolás')
  if (m.hutes != null && !HUTES_LEHETOSEG.includes(+m.hutes)) hiba(`Hűtés csak ${HUTES_LEHETOSEG[0]}–${HUTES_LEHETOSEG.at(-1)}% lehet, kapott: ${m.hutes}`)
  if (m.sebesseg != null && !SEBESSEG_LEHETOSEG.includes(+m.sebesseg)) hiba(`Sebesség csak ${SEBESSEG_LEHETOSEG[0]}–100% lehet (gyorsítani a nyomtató saját sebességmódjával lehet), kapott: ${m.sebesseg}`)
  const rv = m.retegValtas ?? []
  for (const v of rv) {
    if (!retegSzamok.includes(+v.reteg) || +v.reteg === retegSzamok[0]) hiba(`Színváltás csak a 2.…${retegSzamok.at(-1)}. rétegnél lehet, kapott: ${v.reteg}`)
    const h = egesz(v.hova, 'rekesz'); if (h < 0 || h > 3) hiba(`Rekesz csak 1–4 lehet, kapott: T${h}`)
    if (v.szin != null && !HEX.test(v.szin)) hiba(`Hibás szín: ${v.szin}`)
  }
  if (new Set(rv.map(v => +v.reteg)).size !== rv.length) hiba('Egy rétegen legfeljebb egy színváltás lehet')
  if (new Set(rv.map(v => +v.hova)).size !== rv.length) hiba('Két színváltás nem mehet ugyanarra a rekeszre (egy rekeszben egy orsó van)')

  let sorok = e.sorok.slice()
  const valtozasok = []
  const cfgLista = new Map(), cfgSep = new Map()
  for (const k of e.cfg.ertek.keys()) if (SZAL.has(k) || k === 'flush_volumes_matrix') { const b = listaBont(e.cfg.ertek.get(k)); cfgLista.set(k, b.tagok); cfgSep.set(k, TIPUS.get(k) === 'S' ? ';' : TIPUS.get(k) === 'V' ? ',' : b.sep) }
  const eredetiSzin = (cfgLista.get('filament_colour') ?? ['#808080']).map(hex)
  let n = eredetiSzin.length
  const szin = eredetiSzin.slice()
  const forras = szin.map((_, i) => i)
  const szinValtozott = new Set()
  const bovit = (uj, minta) => {
    while (n <= uj) {
      for (const [k, v] of cfgLista) if (k !== 'flush_volumes_matrix' && v.length === n) v.push(v[minta] ?? v[0])
      szin.push(szin[minta]); forras.push(minta); n++
    }
  }
  const lst = k => cfgLista.get(k) ?? []
  const num = (k, t, alap) => { const v = parseFloat(tagErtek(lst(k)[t] ?? '')); return Number.isFinite(v) ? v : alap }
  const cfgNum = (k, alap) => { const v = parseFloat(tagErtek(listaBont(e.ertek(k) ?? '').tagok[0] ?? '')); return Number.isFinite(v) ? v : alap }
  const felulir = (k, t, v) => { const l = cfgLista.get(k); if (l && t < l.length) l[t] = String(v) }
  // a fájlban bárhol használt szálak (rétegközi váltás csak ezeken kívüli rekeszre mehet)
  const fajlbanHasznalt = new Set()
  for (const s of sorok) { if (s[0] === 'T' && /^T\d\s*$/.test(s)) fajlbanHasznalt.add(+s[1]); else if (s.startsWith('M6211 ')) { const t = / T(\d)/.exec(s); if (t) fajlbanHasznalt.add(+t[1]) } }

  // fúvóka-eltolás: a szál nozzle_temperature_range_low…high tartományán belül (a szálváltó sor R-je = range_high)
  const fd = {}
  for (const [t, d] of Object.entries(m.fuvoka ?? {})) {
    const dd = egesz(d, 'fúvóka-eltolás'); if (!dd) continue
    const lo = num('nozzle_temperature_range_low', +t, 0), hi = num('nozzle_temperature_range_high', +t, 999)
    for (const k of ['nozzle_temperature', 'nozzle_temperature_initial_layer']) {
      const v = num(k, +t, NaN); if (!Number.isFinite(v)) continue
      if (v + dd < lo || v + dd > hi) hiba(`T${t} fúvóka ${v + dd} °C a szál tartományán kívül van (${lo}–${hi} °C)`)
    }
    fd[+t] = dd
  }
  // asztal: 0–110 °C (a CC2 határa)
  if (+m.asztal) {
    for (const k of cfgLista.keys()) if (/_plate_temp(_initial_layer)?$/.test(k)) for (const v of cfgLista.get(k)) if (+v > 0 && +v + +m.asztal > CC2_MAX_ASZTAL) hiba(`Asztal ${+v + +m.asztal} °C: a CC2 legfeljebb ${CC2_MAX_ASZTAL} °C-ot enged`)
    for (const s of sorok) if (/^M1[49]0 S(\d+)/.test(s)) { const v = +/S(\d+)/.exec(s)[1]; if (v > 0 && (v + +m.asztal > CC2_MAX_ASZTAL || v + +m.asztal < 0)) hiba(`Asztal ${v + +m.asztal} °C: 0–${CC2_MAX_ASZTAL} °C lehet`) }
  }

  // ---------------------------------------------------------------- 1) színváltás rétegnél (az ElegooSlicer change_filament_gcode sablonja szerint)
  const valtasok = [...rv].sort((a, b) => a.reteg - b.reteg)
  const tcVissza = Math.max(0, cfgNum('retract_length_toolchange', 2) - cfgNum('retraction_length', 0.8))
  const nyomtHatar = cfgNum('printable_height', 256)
  for (const v of valtasok) {
    const hova = +v.hova
    if (fajlbanHasznalt.has(hova)) hiba(`A ${hova + 1}. rekeszt (T${hova}) a fájl már használja – rétegközi váltás csak üres, sehol nem használt rekeszre mehet`)
    const li = sorok.indexOf(';LAYER:' + v.reteg); if (li < 0) hiba(`Nincs ${v.reteg}. réteg`)
    let be = li + 1; while (be < sorok.length && /^(SET_PRINT_STATS_INFO|M73 L)/.test(sorok[be])) be++
    let akt = e.kezdoSzerszam, vent = 0
    for (let i = 0; i < be; i++) {
      const s = sorok[i]
      if (s[0] === 'T' && /^T\d\s*$/.test(s)) akt = +s[1]
      else if (s.startsWith('M6211 A1')) { const t = / T(\d)/.exec(s); if (t) akt = +t[1] }
      else if (/^M106 S\d/.test(s)) vent = +/S(\d+)/.exec(s)[1]
    }
    // Z = az előző réteg teteje (max_layer_z) + 3, legfeljebb printable_height + 0,5
    const ri = e.retegek.findIndex(r => r.n === +v.reteg)
    const retegZ = e.retegek[ri - 1]?.z ?? e.retegek[ri]?.z ?? 0
    bovit(hova, akt)
    for (const [k, l] of cfgLista) if (k !== 'flush_volumes_matrix' && l.length === n) l[hova] = l[akt]  // ugyanaz az anyag folytatódik
    szin[hova] = hex(v.szin ?? szin[akt]); szinValtozott.add(hova); forras[hova] = akt
    for (let i = be; i < sorok.length; i++) {
      const s = sorok[i]
      if (s[0] === 'T' && /^T\d\s*$/.test(s)) { if (+s[1] === akt) sorok[i] = 'T' + hova }
      else if (/^M(6211|104|109) /.test(s)) sorok[i] = s.replace(/ T(\d)\b/, (x, t) => +t === akt ? ' T' + hova : x)
    }
    const tUj = num('nozzle_temperature', hova, 220), tRegi = num('nozzle_temperature', akt, 220)
    const fl = d => ATMERO_TERULET(num('filament_diameter', d, 1.75))
    const eSeb = d => Math.floor(num('filament_max_volumetric_speed', d, 20) / fl(d) * 60)
    // a szál kibontott filament_start_gcode-ja: a fájlban a beszúrás előtti utolsó előfordulás (ugyanaz az anyag)
    const tmpl = tagErtek(lst('filament_start_gcode')[akt] ?? '').replace(/\r/g, '')
    const elsoSor = tmpl.split('\n')[0].trim(), fsg = []
    if (tmpl && !/[{[]/.test(tmpl)) fsg.push(...tmpl.split('\n').filter((x, i, a) => x !== '' || i < a.length - 1))
    else if (elsoSor) {
      for (let i = be - 1; i >= 0; i--) if (sorok[i].trim() === elsoSor) { for (let j = i; j < be && (j === i || sorok[j] !== ''); j++) fsg.push(sorok[j]); break }
    }
    // a réteg saját visszatöltése (G1 E.8) kiegészül a szálváltás extra visszahúzásával → összesen retract_length_toolchange
    let kieg = false
    for (let i = be; i < Math.min(sorok.length, be + 60); i++) {
      const mm = /^G1 E(\d*\.?\d+)( F\d+)?\s*$/.exec(sorok[i])
      if (mm && +mm[1] > 0) { sorok[i] = `G1 E${szam6(+mm[1] + tcVissza)}${mm[2] ?? ' F1800'}`; kieg = true; break }
      if (/^G1 .*[XY].* E\d/.test(sorok[i])) break
    }
    const blokk = [
      `;========== Univerzal Slicer G-code vizsgáló: színváltás a ${v.reteg}. rétegnél (T${akt} → T${hova}) ==========`,
      ...(tcVissza > 0 ? [`G1 E-${szam6(tcVissza)} F1800`] : []),
      'M106 S0', 'M106 P2 S0',
      `G1 Z${szam6(Math.min(retegZ + 3, nyomtHatar + 0.5))} F1200`,
      `M6211 T${hova} L0 M${eSeb(akt)} N${eSeb(hova)} Q${tRegi} R${num('nozzle_temperature_range_high', hova, tUj)} S${tUj}`,
      `T${hova}`,
      'M106 P2 S0',
      `M106 S${vent}`,
      `M104 S${tUj} ; set nozzle temperature`,
      ...fsg, '', '',
      `SET_PRESSURE_ADVANCE ADVANCE=${szam6(num('pressure_advance', hova, 0.04))}; Override pressure advance value`,
      ...(tcVissza > 0 && !kieg ? [`G1 E${szam6(tcVissza)} F1800`] : []),
      ';==========',
    ]
    sorok.splice(be, 0, ...blokk)
    fajlbanHasznalt.add(hova)
    valtozasok.push(`Színváltás a ${v.reteg}. rétegnél: T${akt} → T${hova} (${szinNev(szin[hova])})`)
  }

  // ---------------------------------------------------------------- 2) színek
  for (const [t, c] of Object.entries(m.szin ?? {})) {
    const i = +t
    if (hex(c) !== szin[i]) { valtozasok.push(`T${i} színe: ${szinNev(szin[i])} → ${szinNev(c)}`); szin[i] = hex(c); szinValtozott.add(i) }
  }

  // ---------------------------------------------------------------- 3) fúvókahőfok (csak a szál hőfokából származó értékek; a fix előmelegítés marad)
  if (Object.keys(fd).length) {
    const sajat = t => new Set([num('nozzle_temperature', t, -1), num('nozzle_temperature_initial_layer', t, -1)])
    let akt = e.kezdoSzerszam
    const d = t => fd[t] ?? 0
    const ho = (v, t) => sajat(t).has(+v) ? Math.round(+v + d(t)) : +v
    for (let i = 0; i < sorok.length; i++) {
      const s = sorok[i]
      if (s[0] === 'T' && /^T\d\s*$/.test(s)) { akt = +s[1]; continue }
      if (s.startsWith('M6211 ')) {
        const t = +(/ T(\d)/.exec(s)?.[1] ?? akt), a1 = / A1 /.test(s), regi = a1 ? t : akt
        let u = s.replace(/ Q(\d+)/, (x, v) => ' Q' + ho(v, regi)).replace(/ S(\d+)/, (x, v) => ' S' + ho(v, t))
        if (a1) u = u.replace(/ R(\d+)/, (x, v) => ' R' + ho(v, t))       // az indító betöltésnél Q = R = S
        sorok[i] = u
        if (a1) akt = t
        continue
      }
      if (/^M10[49] /.test(s)) {
        const tt = / T(\d)/.exec(s), t = tt ? +tt[1] : akt
        sorok[i] = s.replace(/ S(\d+)/, (x, v) => +v > 0 ? ' S' + ho(v, t) : x)
      }
    }
    for (const [t, dd] of Object.entries(fd)) {
      for (const k of ['nozzle_temperature', 'nozzle_temperature_initial_layer']) felulir(k, +t, Math.round(num(k, +t, 0) + dd))
      valtozasok.push(`T${t} fúvóka: ${dd > 0 ? '+' : ''}${dd} °C`)
    }
  }

  // ---------------------------------------------------------------- 4) asztalhőfok
  if (+m.asztal) {
    const d = +m.asztal
    for (let i = 0; i < sorok.length; i++) if (/^M1[49]0 /.test(sorok[i])) sorok[i] = sorok[i].replace(/ S(\d+)/, (x, v) => +v > 0 ? ' S' + (+v + d) : x)
    for (const k of cfgLista.keys()) if (/_plate_temp(_initial_layer)?$/.test(k)) cfgLista.get(k).forEach((v, i, a) => { if (+v > 0) a[i] = String(+v + d) })
    valtozasok.push(`Asztal: ${d > 0 ? '+' : ''}${d} °C`)
  }

  // ---------------------------------------------------------------- 5–6) hűtés és sebesség: csak a nyomtatási részben (;LAYER:1 … záró blokk)
  const [rk, rv2] = nyomtatasiResz(sorok)
  if (m.hutes != null && +m.hutes !== 100) {
    const f = +m.hutes / 100
    for (let i = rk; i < rv2; i++) if (/^M106 S\d/.test(sorok[i])) sorok[i] = sorok[i].replace(/ S(\d+)/, (x, v) => ' S' + Math.min(255, Math.round(+v * f)))
    for (const k of ['fan_max_speed', 'fan_min_speed']) cfgLista.get(k)?.forEach((v, i, a) => { a[i] = String(Math.min(100, Math.round(+v * f))) })
    valtozasok.push(`Hűtés: ${m.hutes}%`)
  }
  const sebValt = m.sebesseg != null && +m.sebesseg !== 100
  if (sebValt) {
    // csak lassítás: a térfogatáram és a rétegidő-hűtés így biztosan nem romlik
    const f = +m.sebesseg / 100
    for (let i = rk; i < rv2; i++) {
      const s = sorok[i]
      if ((s.startsWith('G1 ') || s.startsWith('G0 ')) && / F\d/.test(s) && (/ [XY]-?\d/.test(s) || /^G[01] F\d+\.?\d*\s*$/.test(s)))
        sorok[i] = s.replace(/ F(\d*\.?\d+)/, (x, v) => ' F' + Math.max(60, Math.round(+v * f)))
    }
    valtozasok.push(`Sebesség: ${m.sebesseg}%`)
  }

  // ---------------------------------------------------------------- 7) rekeszek átrendezése (permutáció)
  const terkep = new Map(Object.entries(m.rekesz ?? {}).map(([a, b]) => [+a, +b]).filter(([a, b]) => a !== b))
  if (terkep.size) {
    const celok = [...terkep.values()]
    if (new Set(celok).size !== celok.length) hiba('Két szál ugyanarra a rekeszre van állítva')
    const hasznalt = new Set(); for (const s of sorok) if (/^T\d\s*$/.test(s)) hasznalt.add(+s[1]); hasznalt.add(e.kezdoSzerszam)
    for (const s of sorok) if (s.startsWith('M6211 A1')) { const t = / T(\d)/.exec(s); if (t) hasznalt.add(+t[1]) }
    for (const c of celok) if (hasznalt.has(c) && !terkep.has(c)) hiba(`A ${c + 1}. rekeszt már egy másik szál használja`)
    const uj = t => terkep.has(t) ? terkep.get(t) : t
    for (let i = 0; i < sorok.length; i++) {
      const s = sorok[i]
      if (s[0] === 'T' && /^T\d\s*$/.test(s)) sorok[i] = 'T' + uj(+s[1])
      else if (/^M(6211|104|109) /.test(s)) sorok[i] = s.replace(/ T(\d)\b/, (x, t) => ' T' + uj(+t))
      else if (s.startsWith(';==========') && s.includes('színváltás')) sorok[i] = s.replace(/T(\d) → T(\d)/, (x, a, b) => `T${uj(+a)} → T${uj(+b)}`)
    }
    bovit(Math.max(n - 1, ...celok), 0)
    const atrendez = l => { const r = l.slice(); for (const [a, b] of terkep) r[b] = l[a]; return r }
    for (const [k, v] of cfgLista) if (k !== 'flush_volumes_matrix' && v.length === n) cfgLista.set(k, atrendez(v))
    const sz2 = atrendez(szin), f2 = atrendez(forras), valt2 = new Set([...szinValtozott].map(uj))
    szin.splice(0, szin.length, ...sz2); forras.splice(0, forras.length, ...f2); szinValtozott.clear(); valt2.forEach(x => szinValtozott.add(x))
    for (const [a, b] of terkep) valtozasok.push(`T${a} → ${b + 1}. rekesz (T${b})`)
  }

  // ---------------------------------------------------------------- 8) öblítés
  const regiM = lst('flush_volumes_matrix').map(Number), regiN = eredetiSzin.length
  const mx = []
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (i === j) { mx.push(0); continue }
    const fi = forras[i], fj = forras[j]
    const marad = !szinValtozott.has(i) && !szinValtozott.has(j) && fi < regiN && fj < regiN && fi !== fj && regiM.length === regiN * regiN
    mx.push(marad ? regiM[fi * regiN + fj] : oblitesBecsles(szin[i], szin[j]))
  }
  if (cfgLista.has('flush_volumes_matrix') || n > 1) { cfgLista.set('flush_volumes_matrix', mx.map(String)); cfgSep.set('flush_volumes_matrix', ',') }
  const szorzo = cfgNum('flush_multiplier', 1)
  {
    let akt = e.kezdoSzerszam, ujL = 0
    for (let i = 0; i < sorok.length; i++) {
      const s = sorok[i]
      if (s[0] === 'T' && /^T\d\s*$/.test(s)) { akt = +s[1]; continue }
      if (!s.startsWith('M6211 ')) continue
      const t = +(/ T(\d)/.exec(s)?.[1] ?? akt)
      if (/ A1 /.test(s)) { akt = t; continue }
      if (t === akt) continue
      if (szinValtozott.has(t) || szinValtozott.has(akt) || / L0 /.test(s)) {
        const L = mx[akt * n + t] * szorzo / ATMERO_TERULET(num('filament_diameter', t, 1.75))
        sorok[i] = s.replace(/ L\d*\.?\d+/, ' L' + szam6(L)); ujL++
      }
    }
    if (ujL) valtozasok.push(`Öblítés újraszámolva ${ujL} színváltásnál`)
  }

  // ---------------------------------------------------------------- 9) konfiglisták visszaírása
  cfgLista.set('filament_colour', szin.slice()); if (cfgLista.has('extruder_colour')) cfgLista.set('extruder_colour', szin.slice())
  const cfgUj = configOlvas(sorok)
  for (const [k, v] of cfgLista) {
    const sep = cfgSep.get(k) ?? ','
    for (const i of cfgUj.sorIdx.get(k) ?? []) sorok[i] = `; ${k} = ${v.join(sep)}`
  }

  // ---------------------------------------------------------------- 10) fejléc
  const hasznaltT = new Set()
  for (const s of sorok) { if (/^T\d\s*$/.test(s)) hasznaltT.add(+s[1]); else if (s.startsWith('M6211 A1')) { const t = / T(\d)/.exec(s); if (t) hasznaltT.add(+t[1]) } }
  if (!hasznaltT.size) hasznaltT.add(0)
  for (let i = 0; i < Math.min(sorok.length, 80); i++) {
    if (sorok[i].startsWith('; filament: ')) sorok[i] = '; filament: ' + [...hasznaltT].sort((a, b) => a - b).map(t => t + 1).join(',')
    else if (sorok[i].startsWith('; filament_density: ')) sorok[i] = '; filament_density: ' + lst('filament_density').join(',')
    else if (sorok[i].startsWith('; filament_diameter: ')) sorok[i] = '; filament_diameter: ' + lst('filament_diameter').join(',')
  }

  // ---------------------------------------------------------------- 11) idő: különbség-módszer (az eredeti, pontos szeletelő-idő az alap)
  let ujIdo = null
  if (sebValt || valtasok.length) {
    const opt = { jerk: cfgNum('machine_max_jerk_x', 9), maxV: cfgNum('machine_max_speed_x', 500), accel: cfgNum('default_acceleration', 10000) }
    const becsEredeti = idoBecsles(e.sorok, opt).ossz, becs = idoBecsles(sorok, opt)
    const alap = idoMp(e.ido) || becsEredeti
    ujIdo = Math.max(1, alap + (becs.ossz - becsEredeti))
    const sk = ujIdo / becs.ossz   // a saját idővonal a végösszegre skálázva
    let utolso = -1
    for (let i = 0; i < sorok.length; i++) if (/^M73 P\d+ R\d+/.test(sorok[i])) utolso = i
    for (let i = 0; i < sorok.length; i++) if (/^M73 P\d+ R\d+/.test(sorok[i])) {
      if (i === utolso) { sorok[i] = 'M73 P100 R0'; continue }
      const t = becs.sorIdo[i] * sk
      sorok[i] = `M73 P${Math.min(99, Math.floor(100 * t / ujIdo))} R${Math.max(0, perc(ujIdo - t))}`
    }
    for (let i = 0; i < sorok.length; i++) if (sorok[i].startsWith('; estimated printing time (normal mode) = ')) sorok[i] = '; estimated printing time (normal mode) = ' + idoSzoveg(ujIdo)
    valtozasok.push(`Becsült idő: ${idoSzoveg(alap)} → ${idoSzoveg(ujIdo)}`)
  }

  // ---------------------------------------------------------------- 12) statisztika: permutációnál átrendezés, új szálnál/váltásnál újraszámolás
  const statSor = kulcs => { for (let i = sorok.length - 1; i >= 0 && i > sorok.length - 3000; i--) if (sorok[i].startsWith(`; ${kulcs} = `)) return i; return -1 }
  const cserel = (kulcs, ertek) => { const i = statSor(kulcs); if (i >= 0) sorok[i] = `; ${kulcs} = ${ertek}` }
  const STAT = ['filament used [mm]', 'filament used [cm3]', 'filament used [g]', 'filament cost']
  if (valtasok.length) {
    const cfgObj = {}; for (const [k, v] of cfgLista) cfgObj[k] = v.map(tagErtek)
    const a = anyagSzamol(sorok, { ...cfgObj, filament_colour: szin }, 0)
    const f2 = x => x.toFixed(2)
    cserel('filament used [mm]', a.szalMm.map(f2).join(', '))
    cserel('filament used [cm3]', a.terf.map(f2).join(', '))
    cserel('filament used [g]', a.gramm.map(f2).join(', '))
    cserel('filament cost', a.gramm.map((g, i) => f2(g / 1000 * (a.ar[i] || 0))).join(', '))
    cserel('total filament used [g]', f2(a.anyagG))
    cserel('total filament cost', f2(a.gramm.reduce((s, g, i) => s + g / 1000 * (a.ar[i] || 0), 0)))
    if (statSor('total filament change') >= 0) cserel('total filament change', a.szinvaltas)
    else { const i = Math.max(statSor('total filament cost'), statSor('total filament used [g]')); if (i >= 0) sorok.splice(i + 1, 0, `; total filament change = ${a.szinvaltas}`) }
  } else if (terkep.size) {
    for (const k of STAT) {
      const i = statSor(k); if (i < 0) continue
      const ert = sorok[i].slice(k.length + 5).split(',').map(x => x.trim())
      while (ert.length < n) ert.push('0.00')
      const r = ert.slice(); for (const [a, b] of terkep) r[b] = ert[a]; for (const [a] of terkep) if (![...terkep.values()].includes(a)) r[a] = '0.00'
      sorok[i] = `; ${k} = ${r.join(', ')}`
    }
  }

  if (valtozasok.length) {
    const hb = sorok.lastIndexOf('; HEADER_BLOCK_END', 80)
    sorok.splice(hb >= 0 ? hb + 1 : 0, 0, ...valtozasok.map(v => '; Univerzal Slicer vizsgáló: ' + v))
  }
  return { szoveg: sorok.join('\n'), sorok, valtozasok, ujKep: szinValtozott.size > 0 || terkep.size > 0 || valtasok.length > 0, szin, idoMp: ujIdo }
}

/** A G-code előnézeti képének (képeinek) cseréje: kepek = [{ w, h, b64 }]. */
export function kepCsere(sorok, kepek) {
  const ki = sorok.slice()
  for (let i = 0; i < Math.min(ki.length, 4000); i++) {
    const m = /^; thumbnail begin (\d+)x(\d+) \d+/.exec(ki[i]); if (!m) continue
    const uj = kepek.find(k => k.w === +m[1] && k.h === +m[2]); if (!uj) continue
    let j = i + 1; while (j < ki.length && !ki[j].startsWith('; thumbnail end')) j++
    const sorokB = []; for (let p = 0; p < uj.b64.length; p += 78) sorokB.push('; ' + uj.b64.slice(p, p + 78))
    ki.splice(i, j - i, `; thumbnail begin ${uj.w}x${uj.h} ${uj.b64.length}`, ...sorokB)
    i += sorokB.length
  }
  return ki
}
