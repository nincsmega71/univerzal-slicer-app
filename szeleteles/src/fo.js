// Univerzal Slicer – szeletelő képernyő (főszál)
import { modellOsszeallit, elrendez, festesAtir, asztalBeallit } from './modell.js'
import { aktivGep, gepCsomag, gepAsztal, talcaTipus, TALCA_TIPUSOK, isCC2, gepCimke, CC2_AZON } from './gep.js'
import { idoSzoveg } from './utofeldolgozas.js'

const VERZIO = '1.2.0'
const $ = s => document.querySelector(s)
const allapot = { fajlok: [], modell: null, profilok: null, gcode: null, eredmeny: null, retegIndex: null, munkas: null }

// ------------------------------------------------------------------ segédek
function uzen(szoveg, ms = 3500) {
  const t = $('#uzenet'); t.textContent = szoveg; t.classList.add('lathato')
  clearTimeout(uzen.t); uzen.t = setTimeout(() => t.classList.remove('lathato'), ms)
}
const tarol = {
  get(k, d) { try { const v = localStorage.getItem('szelet.' + k); return v === null ? d : JSON.parse(v) } catch { return d } },
  set(k, v) { try { localStorage.setItem('szelet.' + k, JSON.stringify(v)) } catch { } },
}
const elso = v => Array.isArray(v) ? v[0] : v
const REKESZ = [1, 2, 3, 4]
// a kiválasztott nyomtató (Műhely → Nyomtató): asztal, tálcák száma, CC2-e
let A = { x0: 0, y0: 0, szel: 256, mely: 256, mag: 256 }
const talcak = () => allapot.gep?.talcak || 4
const rk = r => Math.min(Math.max(1, r || 1), talcak())
const aktivRekeszek = () => REKESZ.filter(r => r <= talcak())
const gepAzon = () => allapot.gep?.azon || CC2_AZON
const kozepX = () => A.x0 + A.szel / 2, kozepY = () => A.y0 + A.mely / 2

// ------------------------------------------------------------------ profilok
// ------------------------------------------------------------------ más gyártók filamentjei (SpoolmanDB, mint a CC2-Távvezérlőben)
// Érték a rekesz-listában: "DB:<gyártó>:<termékindex>". A szeletelési profil a típushoz illő Elegoo CC2 profil,
// a gyártó hőfoktartományára igazított fúvókahővel; a gyártó, a típus és a név a G-code-ba is ennek megfelelően kerül.
const ELEGOO_GY = 'Elegoo (CC2 profilok)'  // belső érték: „a gép saját profiljai”
let filamentDb = []
async function filamentDbBetolt() {
  try { const r = await fetch('szeletel/filamentek.json'); filamentDb = (await r.json()).gyartok || [] } catch (e) { filamentDb = [] }
}
function alapProfilNev(anyag) {
  const a = String(anyag || '').toUpperCase(), P = allapot.profilok.szalak
  const sz = [
    [/^PLA-?CF/, 'Elegoo PLA-CF @ECC2'], [/^PLA\+|^PLA PLUS/, 'Elegoo PLA+ @ECC2'], [/WOOD/, 'Elegoo PLA Wood @ECC2'], [/^PLA|^PVA|^PVB/, 'Elegoo PLA @ECC2'],
    [/^PETG-?CF/, 'Elegoo PETG-CF @ECC2'], [/^PETG-?GF/, 'Elegoo PETG-GF @ECC2'], [/^PET-?CF/, 'Elegoo PET-CF @ECC2'], [/^PETG|^PCTG|^PET/, 'Elegoo PETG @ECC2'],
    [/^ASA-?CF/, 'Elegoo ASA-CF @ECC2'], [/^ASA/, 'Elegoo ASA @ECC2'], [/^ABS-?CF/, 'Elegoo ABS-CF @ECC2'], [/^PC\+ABS|^PC-?CF|^PC/, 'Elegoo PC @ECC2'], [/^ABS|^HIPS/, 'Elegoo ABS @ECC2'],
    [/^TPU|^TPE/, 'Elegoo TPU 95A @ECC2'], [/^PA612/, 'Elegoo PA612-CF @ECC2'], [/^PAHT/, 'Elegoo PAHT-CF @ECC2'], [/^PA/, 'Elegoo PA6-CF @ECC2'],
  ]
  for (const [re, nev] of sz) if (re.test(a) && P[nev]) return nev
  // más gép: a csomag azonos típusú szála (elsőként a „Generic”, majd a gyártóé)
  const tip = gepTipus(anyag), nevek = Object.keys(P)
  const azonos = nevek.filter(n => String([].concat(P[n].filament_type ?? '')[0]).toUpperCase() === tip)
  return azonos.find(n => /generic/i.test(n)) || azonos[0] || alapSzal()
}
const GEP_TIPUS = ['PLA', 'PETG', 'ABS', 'ASA', 'TPU', 'PA', 'PC', 'PVA', 'HIPS', 'PCTG', 'PLA-CF', 'PETG-CF']
function gepTipus(anyag) {
  const a = String(anyag || '').toUpperCase().trim()
  if (GEP_TIPUS.includes(a)) return a
  return GEP_TIPUS.filter(t => a.startsWith(t)).sort((x, y) => y.length - x.length)[0] || (a.includes('PETG') ? 'PETG' : 'PLA')
}
const dbTermek = kulcs => { const m = /^DB:(.*):(\d+)$/.exec(kulcs || ''); if (!m) return null; const g = filamentDb.find(x => x[0] === m[1]); const t = g?.[1]?.[+m[2]]; return t ? { gy: m[1], t } : null }
const termekNev = t => (t[0].toUpperCase().includes(String(t[1]).toUpperCase()) ? t[0] : `${t[0]} ${t[1]}`).trim()
/** A rekesz filamentjének megjelenő neve (a G-code-ba és a fájlnévbe). */
function szalNev(r) {
  const v = $('#szal' + r).value, d = dbTermek(v)
  return d ? `${d.gy} ${termekNev(d.t)}` : v
}
/** Profil egy adatbázis-termékhez: a típus Elegoo-profilja, hőfok a gyártó tartományán belül. */
function dbProfil(kulcs) {
  const d = dbTermek(kulcs); if (!d) return null
  const [nev, anyag, minHo, maxHo] = d.t
  const alap = allapot.profilok.szalak[alapProfilNev(anyag)] || {}
  const p = JSON.parse(JSON.stringify(alap))
  const igazit = k => { const v = +(Array.isArray(p[k]) ? p[k][0] : p[k]); if (!(v > 0)) return; const u = v < minHo || v > maxHo ? Math.round((minHo + maxHo) / 2 / 5) * 5 : v; p[k] = [String(Math.min(maxHo, Math.max(minHo, u)))] }
  if (minHo > 0 && maxHo >= minHo) { igazit('nozzle_temperature'); igazit('nozzle_temperature_initial_layer'); p.nozzle_temperature_range_low = [String(minHo)]; p.nozzle_temperature_range_high = [String(maxHo)] }
  const teljes = `${d.gy} ${termekNev(d.t)}`
  p.name = teljes; p.filament_settings_id = [teljes]; p.filament_vendor = [d.gy]; p.filament_type = [gepTipus(anyag)]
  delete p.filament_id
  return p
}
/** A gyártóválasztó és a terméklista egy rekeszhez. */
function gyartoLista(r) {
  const sel = $('#gy' + r); sel.innerHTML = ''
  const o0 = document.createElement('option'); o0.value = ELEGOO_GY; o0.textContent = isCC2(allapot.gep) ? 'Elegoo' : `${allapot.gep?.gyarto ?? ''} – gépprofilok`; sel.appendChild(o0)
  const g = document.createElement('optgroup'); g.label = 'Más gyártók (SpoolmanDB)'
  for (const [gy] of filamentDb) { const o = document.createElement('option'); o.value = gy; o.textContent = gy; g.appendChild(o) }
  if (filamentDb.length) sel.appendChild(g)
}
function termekLista(r, gy) {
  const sel = $('#szal' + r); sel.innerHTML = ''
  const csoport = (cim, elemek) => {
    if (!elemek.length) return
    const g = document.createElement('optgroup'); g.label = cim
    elemek.forEach(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; g.appendChild(o) })
    sel.appendChild(g)
  }
  if (gy === ELEGOO_GY) {
    const P = allapot.profilok, sajat = P.sajat || [], szalak = Object.keys(P.szalak)
    csoport('Saját', szalak.filter(n => sajat.includes(n)).map(n => [n, n.replace(' @ECC2', '')]))
    csoport(isCC2(allapot.gep) ? 'Elegoo (CC2)' : gepCimke(allapot.gep), szalak.filter(n => !sajat.includes(n)).sort().map(n => [n, n.replace(' @ECC2', '').replace(' @System', '')]))
  } else {
    const g = filamentDb.find(x => x[0] === gy)
    const tipusok = new Map()
    ;(g?.[1] || []).forEach((t, i) => { const k = gepTipus(t[1]); if (!tipusok.has(k)) tipusok.set(k, []); tipusok.get(k).push([`DB:${gy}:${i}`, `${termekNev(t)} · ${t[2]}–${t[3]} °C`]) })
    for (const [k, el] of [...tipusok].sort((a, b) => a[0].localeCompare(b[0]))) csoport(k, el)
  }
}
function szinLista(r) {
  const sel = $('#szn' + r), d = dbTermek($('#szal' + r).value)
  sel.innerHTML = ''
  const szinek = d?.t?.[4] || []
  sel.hidden = !szinek.length
  if (!szinek.length) return
  const o0 = document.createElement('option'); o0.value = ''; o0.textContent = `Gyári szín (${szinek.length})…`; sel.appendChild(o0)
  for (const [nev, hex] of szinek) { const o = document.createElement('option'); o.value = '#' + String(hex).toLowerCase(); o.textContent = `${nev} · #${String(hex).toUpperCase()}`; sel.appendChild(o) }
}
/** Rekesz filamentje névvel (Elegoo-profil vagy DB-kulcs); a gyártóválasztót is igazítja. */
function szalBeallit(r, ertek) {
  const d = dbTermek(ertek), gy = d ? d.gy : ELEGOO_GY
  if (!d && !allapot.profilok.szalak[ertek]) return false
  $('#gy' + r).value = gy; termekLista(r, gy); $('#szal' + r).value = ertek; szinLista(r)
  return $('#szal' + r).value === ertek
}

/** A gép alapértelmezett szála / nyomtatási beállítása (gépprofil default_*), különben egy PLA / „0.20mm Standard”. */
function alapSzal() {
  const P = allapot.profilok, nevek = Object.keys(P.szalak)
  const d = [].concat(P.gep.default_filament_profile ?? [])[0]
  if (P.szalak['Elegoo PLA @ECC2']) return 'Elegoo PLA @ECC2'
  if (d && P.szalak[d]) return d
  return nevek.find(n => /\bPLA\b/.test(n) && !/CF|Silk|Matte|Wood|Glow|Marble/i.test(n)) || nevek[0]
}
function alapFolyamat() {
  const P = allapot.profilok, nevek = Object.keys(P.folyamatok)
  const d = [].concat(P.gep.default_print_profile ?? [])[0]
  if (d && P.folyamatok[d]) return d
  return nevek.find(n => /0\.20mm Standard/.test(n)) || nevek.find(n => /0\.20mm/.test(n)) || nevek[0]
}
async function profilokBetolt() {
  allapot.gep = await aktivGep()
  allapot.profilok = await gepCsomag(allapot.gep)
  A = gepAsztal(allapot.profilok.gep); asztalBeallit(A)
  $('#gepNev').textContent = gepCimke(allapot.gep)
  $('#cc2Gomb').hidden = !isCC2(allapot.gep)
  $('#halGomb').hidden = isCC2(allapot.gep)
  document.querySelectorAll('.rekesz').forEach(el => { el.hidden = +el.dataset.r > talcak() })
  $('#canvasCim').textContent = isCC2(allapot.gep) ? 'CANVAS rekeszek' : talcak() > 1 ? 'Szálak (tálcák)' : 'Szál'
  const tt = $('#talcaTipus'); tt.innerHTML = ''
  for (const [v, t] of TALCA_TIPUSOK) { const o = document.createElement('option'); o.value = v; o.textContent = t; tt.appendChild(o) }
  tt.value = talcaTipus(allapot.profilok.gep)
  tt.addEventListener('change', () => tarol.set('talcaTipus', tt.value))
  await filamentDbBetolt()
  const P = allapot.profilok
  const folySel = $('#folyamat')
  const szalSelek = REKESZ.map(r => $('#szal' + r))
  const sajat = P.sajat || []
  const szalak = Object.keys(P.szalak)
  const csoport = (cim, nevek, sel) => {
    if (!nevek.length) return
    const g = document.createElement('optgroup'); g.label = cim
    nevek.forEach(n => { const o = document.createElement('option'); o.value = n; o.textContent = n.replace(' @ECC2', ''); g.appendChild(o) })
    sel.appendChild(g)
  }
  const foly = Object.keys(P.folyamatok).sort()
  csoport('Saját', foly.filter(n => sajat.includes(n)), folySel)
  csoport(gepCimke(allapot.gep), foly.filter(n => !sajat.includes(n)), folySel)
  szalSelek.forEach((sel, i) => {
    const r = i + 1
    gyartoLista(r)
    const mentett = isCC2(allapot.gep) ? tarol.get('szal' + r, i === 0 ? tarol.get('szal', 'Elegoo PLA @ECC2') : 'Elegoo PLA @ECC2') : tarol.get(`szal${r}@${gepAzon()}`, alapSzal())
    if (!szalBeallit(r, mentett)) szalBeallit(r, alapSzal())
    $('#gy' + r).addEventListener('change', () => { termekLista(r, $('#gy' + r).value); szinLista(r); sel.dispatchEvent(new Event('change')) })
    sel.addEventListener('change', () => { szinLista(r); tarol.set(isCC2(allapot.gep) ? 'szal' + r : `szal${r}@${gepAzon()}`, sel.value) })
    $('#szn' + r).addEventListener('change', () => {
      const h = $('#szn' + r).value; if (!h) return
      $('#szin' + r).value = h; $('#szin' + r).dispatchEvent(new Event('input')); $('#szin' + r).dispatchEvent(new Event('change'))
    })
  })
  folySel.value = isCC2(allapot.gep) ? tarol.get('folyamat', '0.20mm Standard @Elegoo CC2 0.4 nozzle') : tarol.get('folyamat@' + gepAzon(), alapFolyamat())
  if (!folySel.value) folySel.value = alapFolyamat()
  if (!folySel.value) folySel.selectedIndex = 0
  folyamatAlapok()
  for (const id of ['tamasz', 'perem', 'torony']) { const v = tarol.get(id, null); if (v !== null) $('#' + id).value = v }
}

function folyamatAlapok() {
  const f = aktFolyamat()
  $('#kitoltes').value = parseFloat(elso(f.sparse_infill_density) ?? '15') || 15
  $('#falak').value = +(elso(f.wall_loops) ?? 2) || 2
  retegInfoFrissit()
}
function retegInfoFrissit() {
  const f = aktFolyamat()
  const rv = $('#retegVastag')?.value
  $('#retegInfo').textContent = `${rv || (elso(f.layer_height) ?? '?')} mm réteg${rv ? ' (felülírva)' : ''} · első ${elso(f.initial_layer_print_height) ?? '?'} mm` +
    (rv && +rv < 0.08 ? ' · 0,08 mm alatt kísérleti: a gép profilja 0,08–0,28 mm-t enged, a nyomtatás sokszor tovább tart' : '')
}

/** A modellben használt CANVAS-rekeszek (1–4), növekvő sorrendben. */
function hasznaltRekeszek() {
  const m = allapot.modell
  if (!m) return [1]
  // festett 3MF: a festésben szereplő projekt-szálak azonos számú rekeszbe mennek; az alkatrész saját szála csak akkor
  // kell, ha marad festetlen felülete
  return [...new Set([...m.reszek.filter(r => r.alap !== false).map(r => rk(r.szal)), ...(m.festSzalak ?? []).map(sz => szalRekesz(m, sz))])].sort((a, b) => rang(a) - rang(b))
  // festett 3MF: a motor a projekt szálsorrendjében kapja a rekeszeket (a rétegenkénti váltási sorrend így az
  // ElegooSlicerével egyezik – a rekesz-sorrend szerint mérve 12-vel több váltás lett a „dog”-on)
  function rang(r) { if (m.szalTerkep) for (let p = 1; p <= 4; p++) if (szalRekesz(m, p) === r) return p; return r + 10 }
}
/** Festett 3MF: a projekt n. szála melyik CANVAS-rekeszből nyomtat (alapból színegyezés szerint). */
const szalRekesz = (m, sz) => rk((m?.szalTerkep?.[Math.min(4, sz)]) || Math.min(4, sz))
const hexRgb = c => { const n = parseInt(String(c).slice(1, 7), 16); return [n >> 16, (n >> 8) & 255, n & 255] }
/** A projekt színeit a rekeszek beállított színeihez rendeli: a legközelebbi színpárok előre, minden rekesz egyszer. */
function szalTerkepAuto(m) {
  const proj = m.projSzinek || [], hasznalt = [...new Set([...(m.festSzalak ?? []), ...m.reszek.map(r => r.projSzal ?? r.szal)])].filter(sz => sz >= 1 && sz <= 4)
  const t = [0, 1, 2, 3, 4]
  if (!proj.length) return t
  const parok = []
  for (const sz of hasznalt) {
    if (!proj[sz - 1]) continue
    const a = hexRgb(proj[sz - 1])
    for (const r of aktivRekeszek()) { const b = hexRgb(rekeszSzin(r)); parok.push([Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), sz, r]) }
  }
  parok.sort((x, y) => x[0] - y[0] || (x[1] === x[2] ? -1 : 0))
  const kesz = new Set(), foglalt = new Set()
  for (const [, sz, r] of parok) if (!kesz.has(sz) && !foglalt.has(r)) { t[sz] = r; kesz.add(sz); foglalt.add(r) }
  return t
}
/** Lapokénti megjelenítési szál (festett háromszögnél a festés színe). */
const lapSzal = (m, i) => (m.festElo && m.festElo[i] && szalRekesz(m, m.festElo[i])) || m.festes[i] || 1
const rekeszSzin = r => $('#szin' + r).value
/** Színkód → '#rrggbb' (kisbetűs) vagy null. Elfogad: #RRGGBB, RRGGBB, #RGB, RGB. */
function szinKod(s) {
  const t = String(s ?? '').trim().replace(/^#/, '')
  if (/^[0-9a-f]{6}$/i.test(t)) return '#' + t.toLowerCase()
  if (/^[0-9a-f]{3}$/i.test(t)) return '#' + t.toLowerCase().split('').map(c => c + c).join('')
  return null
}
// a sötét szál a sötét háttéren nem látszana: világosítás (csak a kijelzőn)
const lathato = c => { const n = parseInt(c.slice(1, 7), 16); const l = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; return l < 0.28 ? '#8a99a8' : c }
const rekeszSzal = r => { const v = $('#szal' + r).value; return dbTermek(v) ? dbProfil(v) : allapot.profilok.szalak[v] }
/**
 * A kiválasztott folyamat beállításai. Ha a megnyitott 3MF projekt ugyanezzel a folyamatnévvel készült, a projektbe
 * mentett értékek érvényesek (mint az ElegooSlicerben): egy azonos nevű, de más értékű helyi profil („… – Másolat”)
 * nem írhatja felül a projektet. Csak a folyamatprofilban is szereplő kulcsokat vesszük át.
 */
function aktFolyamat() {
  const nev = $('#folyamat').value, proc = allapot.profilok.folyamatok[nev] || {}
  const pb = allapot.modell?.projektBeall
  if (!pb || pb.print_settings_id !== nev) return proc
  const ki = { ...proc }
  for (const k of Object.keys(proc)) if (pb[k] !== undefined && k !== 'enable_prime_tower') ki[k] = pb[k]
  return ki
}

/** Öblítési térfogat (mm³) becslése színpárra – sötétről világosra több kell (ElegooSlicer-szerű tartomány). */
function oblitesBecsles(honnan, hova) {
  const rgb = c => { const n = parseInt(c.slice(1, 7), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] }
  const a = rgb(honnan), b = rgb(hova)
  const vil = v => 0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2]
  const tav = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / Math.sqrt(3)
  if (tav < 0.02) return 107
  return Math.round(Math.min(900, 140 + 620 * Math.max(0, vil(b) - vil(a)) + 330 * tav))
}

/** A megadott rekeszek (1–4) szálankénti beállításai listaként, a rekeszek sorrendjében. */
function szalListak(rekeszek, s1) {
  const sz = rekeszek.map(r => rekeszSzal(r))
  const ki = {}
  for (const k of Object.keys(s1)) if (Array.isArray(s1[k])) ki[k] = sz.map(s => (Array.isArray(s?.[k]) ? s[k] : s1[k])[0])
  ki.filament_settings_id = rekeszek.map(r => szalNev(r))
  const szinek = rekeszek.map(rekeszSzin)
  ki.filament_colour = szinek
  ki.filament_map = rekeszek.map(() => '1')
  // öblítési mátrix: a projektből, ha a rekeszek színe a projektével egyezik; különben a színekből becsülve
  const pb = allapot.modell?.projektBeall, n = rekeszek.length
  const pbSzin = Array.isArray(pb?.filament_colour) ? pb.filament_colour.map(c => c.slice(0, 7).toLowerCase()) : []
  const pm = pb?.flush_volumes_matrix, m = pbSzin.length
  // rekesz → projektszál: a hozzárendelés (festett 3MF) vagy az azonos szín
  const mo = allapot.modell
  const projSzal = (r, i) => {
    for (let p = 1; p <= m; p++) if (mo?.szalTerkep && szalRekesz(mo, p) === r && pbSzin[p - 1] === szinek[i].toLowerCase()) return p
    return r <= m && pbSzin[r - 1] === szinek[i].toLowerCase() ? r : 0
  }
  const ps = rekeszek.map(projSzal)
  const projektbol = n > 1 && Array.isArray(pm) && pm.length === m * m && ps.every(p => p > 0)
  const fm = []
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++)
    fm.push(i === j ? '0' : projektbol ? String(pm[(ps[i] - 1) * m + ps[j] - 1]) : String(oblitesBecsles(szinek[i], szinek[j])))
  // szerszámváltós gép (pl. Snapmaker U1): minden szálnak saját feje van, nincs mit kiöblíteni
  ki.flush_volumes_matrix = n > 1 ? (allapot.gep?.szerszamvalto ? fm.map(() => '0') : fm) : ['0']
  return ki
}

/**
 * { motor, config }: a motor tömören kapja a használt rekeszeket (0., 1., … szál – a G-code T-számait utána a
 * valódi rekeszre írjuk át), a G-code CONFIG_BLOCK-ja viszont rekesz szerint indexelt listákat kap (1…legnagyobb
 * használt rekesz), hogy a fájl színlistája a T0–T3 számozással egyezzen.
 */
function beallitasok() {
  const P = allapot.profilok
  const proc = aktFolyamat()
  const hasznalt = hasznaltRekeszek()
  const s1 = rekeszSzal(hasznalt[0])
  const b = { ...P.alap, ...P.gep, ...proc, ...s1, ...szalListak(hasznalt, s1) }
  const t = $('#tamasz').value
  b.enable_support = t === 'nincs' ? '0' : '1'
  if (t !== 'nincs') b.support_type = t
  b.brim_type = $('#perem').value
  b.sparse_infill_density = `${Math.max(0, Math.min(100, +$('#kitoltes').value || 0))}%`
  b.wall_loops = String(Math.max(1, Math.min(20, +$('#falak').value || 2)))
  // falátlépés kerülése KIKAPCSOLVA: bekapcsolva a motor kb. 1650 utazás elől elhagyja a visszahúzást (és vele a Z-emelést),
  // a fülek közötti, alkatrészen kívüli átmeneteknél is – valós nyomtatáson hosszú szálak és karcok lettek (1.0.0)
  b.reduce_crossing_wall = '0'
  // rétegvastagság felülírása (az első réteg marad a folyamaté); a gép profilja 0,08–0,28 mm-t enged, alatta kísérleti
  const rv = $('#retegVastag').value
  if (rv) { b.layer_height = rv; if (+rv < +elso(b.min_layer_height ?? 0.08)) b.min_layer_height = rv }
  // varrat: véletlen helyen (nem egy függőleges vonalban gyűlik a varratdudor)
  b.seam_position = 'random'
  b.curr_bed_type = $('#talcaTipus').value || 'Textured PEI Plate'
  // rétegjelölő: az utófeldolgozás, a rétegelőnézet és a vizsgáló a „;LAYER:n” sorokra épít; az Elegoo-profilok
  // maguk írják, a többi gép profiljába a rétegváltó G-kód elejére tesszük
  const lc = String(elso(b.layer_change_gcode) ?? '')
  if (!/;LAYER:\{?layer_num/.test(lc)) b.layer_change_gcode = ';LAYER:{layer_num+1}\n' + lc
  b.enable_prime_tower = '0'
  if (window.AUTOTESZT && window.__beall) Object.assign(b, window.__beall)  // csak gépi teszthez
  const teljes = REKESZ.slice(0, Math.max(...hasznalt))
  const config = { ...b, ...szalListak(teljes, s1) }
  return { motor: b, config }
}

// ------------------------------------------------------------------ fájlok fogadása (Android-híd)
window.receiveFiles = async (b64) => {
  try {
    const lista = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), c => c.charCodeAt(0))))
    $('#modellNev').textContent = 'Beolvasás…'
    const fajlok = []
    for (const f of lista) {
      const r = await fetch(f.url)
      if (!r.ok) throw new Error('Nem olvasható: ' + f.name)
      fajlok.push({ nev: f.name, adat: await r.arrayBuffer() })
    }
    modellBeallit(fajlok)
  } catch (e) { $('#modellNev').textContent = 'Nincs modell'; uzen(e.message || String(e), 6000) }
}
window.fileCancelled = () => {}
window.handleBack = () => { if (!$('#cc2Lap').hidden) { cc2Bezar(); return true } if (!$('#halLap').hidden) { if (!hal.fut) halBezar(); return true } return false }

function modellBeallit(fajlok) {
  const m = modellOsszeallit(fajlok)
  allapot.fajlok = fajlok; allapot.modell = m; allapot.gcode = null; allapot.eredmeny = null
  const nev = fajlok.map(f => f.nev).join(', ')
  $('#modellNev').textContent = nev
  const [x0, y0, x1, y1] = m.teglalap
  $('#modellInfo').textContent = `${(x1 - x0).toFixed(1)} × ${(y1 - y0).toFixed(1)} × ${m.zMax.toFixed(1)} mm · ${m.haromszog.toLocaleString('hu-HU')} háromszög`
  // STL-nél az előző rekesz-kiosztás megmarad, ha ugyanazok a fájlok jönnek
  m.csakStl = fajlok.every(f => /\.stl$/i.test(f.nev))
  if (m.csakStl) { const k = tarol.get('kiosztas', {}); m.reszek.forEach(r => { if (k[r.nev] >= 1 && k[r.nev] <= 4) r.szal = rk(k[r.nev]) }); festesFrissit() }
  if (m.projektBeall) {
    const pc = m.projektBeall.filament_colour
    m.projSzinek = (Array.isArray(pc) ? pc : pc ? String(pc).split(';') : []).map(c => String(c).slice(0, 7))
    m.reszek.forEach(r => { r.projSzal = r.szal })
    m.szalTerkep = szalTerkepAuto(m)
    m.reszek.forEach(r => { r.szal = szalRekesz(m, r.projSzal) })
    festesFrissit()
    projektAtvetel(m.projektBeall)
  }
  // a gép kevesebb tálcát kezel: a fölösleges szálak az utolsó tálcára kerülnek
  if (talcak() < 4 && m.reszek.some(r => r.szal > talcak())) { m.reszek.forEach(r => { r.szal = rk(r.szal) }); festesFrissit() }
  if (talcak() === 1 && (hasznaltRekeszek().length > 1 || m.festSzalak?.length > 1)) uzen('A választott nyomtató egy szálas: a modell minden része egy színnel készül.', 7000)
  if (m.tobbExtruder) uzen('A projekt 4-nél több szálat használ; az 5. és további szálak a 4. rekeszre kerültek.', 7000)
  reszListaRajz()
  // elhelyezés: a betöltéskori állapot az alap, ehhez képest forgatunk és mozgatunk
  allapot.alapStl = m.stl
  allapot.helyzet = { rx: 0, ry: 0, rz: 0, x: (m.teglalap[0] + m.teglalap[2]) / 2, y: (m.teglalap[1] + m.teglalap[3]) / 2 }
  elhelyezesInit()
  if (!m.asztalon) uzen(`Figyelem: a modell kilóg a ${A.szel} × ${A.mely} × ${A.mag} mm-es tálcáról.`, 6000)
  $('#szeletel').disabled = !m.asztalon
  $('#eredmeny').hidden = true
  asztalRajz()
  if (window.AUTOTESZT) setTimeout(szeletel, 300)
}

/** ElegooSlicer/Orca 3MF-projekt beállításainak átvétele (ha a profil nálunk is megvan). */
function projektAtvetel(pb) {
  const atvett = []
  const valaszt = (id, ertek) => {
    const sel = $('#' + id); if (ertek == null) return false
    if ([...sel.options].some(o => o.value === ertek)) { sel.value = ertek; return true }
    return false
  }
  const fs = Array.isArray(pb.filament_settings_id) ? pb.filament_settings_id : [pb.filament_settings_id]
  let szDb = 0
  // a szálprofil a hozzárendelt rekeszhez kerül; a rekeszek színe a nyomtatóban lévő szálé marad (nem írjuk felül)
  const m = allapot.modell
  fs.slice(0, 4).forEach((f, i) => { if (f && szalBeallit(szalRekesz(m, i + 1), f)) szDb++ })
  if (szDb) atvett.push(szDb > 1 ? `${szDb} szál` : 'szál')
  if (valaszt('folyamat', pb.print_settings_id)) { atvett.push('folyamat'); folyamatAlapok() }
  if (pb.enable_support !== undefined) { $('#tamasz').value = pb.enable_support === '1' ? (valaszt('tamasz', pb.support_type) ? pb.support_type : 'tree(auto)') : 'nincs'; atvett.push('támasz') }
  if (valaszt('perem', pb.brim_type)) atvett.push('perem')
  if (pb.sparse_infill_density) { $('#kitoltes').value = parseFloat(pb.sparse_infill_density) || 15; atvett.push('kitöltés') }
  if (pb.wall_loops) { $('#falak').value = +pb.wall_loops || 2; atvett.push('falak') }
  if (atvett.length) uzen('A projekt beállításai átvéve: ' + atvett.join(', '))
}

// ------------------------------------------------------------------ részek → CANVAS-rekesz
function festesFrissit() {
  const m = allapot.modell; if (!m) return
  for (const r of m.reszek) m.festes.fill(r.szal, r.kezd, r.kezd + r.db)
}
function rekeszJeloles() {
  const h = hasznaltRekeszek()
  document.querySelectorAll('.rekesz').forEach(el => el.classList.toggle('hasznalt', h.includes(+el.dataset.r)))
  $('#hasznaltInfo').textContent = h.length > 1 ? `${h.length} színnel: ${[...h].sort((a, b) => a - b).join(', ')}. rekesz` : `A modell a ${h[0]}. rekeszből nyomtat`
}
function reszListaRajz() {
  const m = allapot.modell, el = $('#reszLista')
  el.innerHTML = ''
  if (!m) { el.hidden = true; rekeszJeloles(); return }
  el.hidden = false
  const fej = document.createElement('div'); fej.className = 'reszFej'
  fej.innerHTML = `<span>${m.reszek.length > 1 ? m.reszek.length + ' rész' : 'Rész'}</span><span>Rekesz (koppints)</span>`
  el.appendChild(fej)
  // festett 3MF: a modell színei → rekesz (a CC2-ben lévő szálak szerint)
  if (m.projSzinek?.length && m.festSzalak?.length) {
    const szalak = [...new Set([...m.festSzalak, ...m.reszek.filter(r => r.alap !== false).map(r => r.projSzal)])].filter(sz => sz >= 1 && sz <= 4).sort((a, b) => a - b)
    for (const sz of szalak) {
      const sor = document.createElement('div'); sor.className = 'resz'
      const nev = document.createElement('span'); nev.className = 'rnev'
      const minta = document.createElement('i'); minta.style.cssText = `display:inline-block;width:14px;height:14px;border-radius:3px;vertical-align:middle;margin-right:6px;border:1px solid #fff6;background:${m.projSzinek[sz - 1] || '#888'}`
      nev.appendChild(minta); nev.appendChild(document.createTextNode(`Modell ${sz}. színe`))
      sor.appendChild(nev)
      const gombok = document.createElement('span'); gombok.className = 'gombok'
      for (const k of aktivRekeszek()) {
        const b = document.createElement('button'); b.textContent = k; b.style.background = rekeszSzin(k)
        b.setAttribute('aria-label', `Modell ${sz}. színe: ${k}. rekesz`)
        if (szalRekesz(m, sz) === k) b.classList.add('ki')
        b.addEventListener('click', () => {
          m.szalTerkep[sz] = k
          m.reszek.forEach(r => { if (r.projSzal === sz) r.szal = k }); festesFrissit()
          allapot.gcode = null; $('#eredmeny').hidden = true
          reszListaRajz(); asztalRajz()
        })
        gombok.appendChild(b)
      }
      sor.appendChild(gombok); el.appendChild(sor)
    }
  }
  m.reszek.forEach((r, i) => {
    const sor = document.createElement('div'); sor.className = 'resz'
    const nev = document.createElement('span'); nev.className = 'rnev'
    nev.textContent = r.festett ? `${r.nev} · festett (${m.festSzalak.map(sz => szalRekesz(m, sz)).join(', ')}. rekesz)` : r.nev
    sor.appendChild(nev)
    const gombok = document.createElement('span'); gombok.className = 'gombok'
    for (const k of aktivRekeszek()) {
      const b = document.createElement('button'); b.textContent = k; b.style.background = rekeszSzin(k)
      b.setAttribute('aria-label', `${r.nev}: ${k}. rekesz`)
      if (r.szal === k) b.classList.add('ki')
      b.addEventListener('click', () => {
        r.szal = k; festesFrissit()
        if (m.csakStl) { const t = tarol.get('kiosztas', {}); t[r.nev] = k; tarol.set('kiosztas', t) }
        allapot.gcode = null; $('#eredmeny').hidden = true
        reszListaRajz(); asztalRajz()
      })
      gombok.appendChild(b)
    }
    sor.appendChild(gombok); el.appendChild(sor)
  })
  rekeszJeloles()
}

// ------------------------------------------------------------------ tálca-nézet (felülnézet)
let pontKep = null
function asztalRajz(eltolas = [0, 0]) {
  const cv = $('#asztal'), g = cv.getContext('2d')
  const W = cv.width = cv.clientWidth * devicePixelRatio, H = cv.height = cv.clientWidth * devicePixelRatio
  const sc = W / Math.max(A.szel, A.mely)
  g.fillStyle = '#0b121a'; g.fillRect(0, 0, W, H)
  g.save(); g.translate(-A.x0 * sc, A.y0 * sc)  // a tálca bal alsó sarka a gép x0/y0-ja
  g.fillStyle = '#141f2b'; g.fillRect(A.x0 * sc, H - (A.y0 + A.mely) * sc, A.szel * sc, A.mely * sc)
  g.strokeStyle = '#263746'; g.lineWidth = 1
  for (let i = 0; i <= A.szel; i += 16) { g.beginPath(); g.moveTo((A.x0 + i) * sc, H - A.y0 * sc); g.lineTo((A.x0 + i) * sc, H - (A.y0 + A.mely) * sc); g.stroke() }
  for (let i = 0; i <= A.mely; i += 16) { g.beginPath(); g.moveTo(A.x0 * sc, H - (A.y0 + i) * sc); g.lineTo((A.x0 + A.szel) * sc, H - (A.y0 + i) * sc); g.stroke() }
  const m = allapot.modell
  if (!m) { g.restore(); return }
  const dv = new DataView(m.stl)
  const n = dv.getUint32(80, true)
  const szin = REKESZ.map(r => lathato(rekeszSzin(r)))
  if (n > 150000) {
    // sűrű (pl. festett, több milliós) háló: felülnézeti pontkép – képpontonként a legmagasabb csúcs színe;
    // húzás közben a tárolt képet toljuk el, nem számolunk újra
    const kulcs = [m.stl, W, ...szin].join('|')
    if (eltolas[0] || eltolas[1]) {
      if (pontKep?.kulcs === kulcs && pontKep.stl === m.stl) { g.drawImage(pontKep.cv, eltolas[0] * sc, -eltolas[1] * sc) } 
    } else {
    const kep = g.createImageData(W, H), px = kep.data, zb = new Float32Array(W * H).fill(-1e9)
    const rgb = szin.map(c => { const e = document.createElement('canvas').getContext('2d'); e.fillStyle = c; e.fillRect(0, 0, 1, 1); return e.getImageData(0, 0, 1, 1).data })
    for (let i = 0; i < n; i++) {
      const c = rgb[lapSzal(m, i) - 1]
      for (let k = 0; k < 3; k++) {
        const o = 84 + i * 50 + 12 + k * 12
        const x = ((dv.getFloat32(o, true) + eltolas[0]) * sc) | 0, y = (H - (dv.getFloat32(o + 4, true) + eltolas[1]) * sc) | 0
        if (x < 0 || y < 0 || x >= W || y >= H) continue
        const z = dv.getFloat32(o + 8, true), j = y * W + x
        if (z > zb[j]) { zb[j] = z; px[j * 4] = c[0]; px[j * 4 + 1] = c[1]; px[j * 4 + 2] = c[2]; px[j * 4 + 3] = 255 }
      }
    }
    const cv2 = document.createElement('canvas'); cv2.width = W; cv2.height = H; cv2.getContext('2d').putImageData(kep, 0, 0)
    pontKep = { kulcs, stl: m.stl, cv: cv2 }
    g.drawImage(cv2, 0, 0)
    }
  } else for (let i = 0; i < n; i++) {
    const o = 84 + i * 50 + 12
    const p = [0, 1, 2].map(k => [(dv.getFloat32(o + k * 12, true) + eltolas[0]) * sc, H - (dv.getFloat32(o + k * 12 + 4, true) + eltolas[1]) * sc])
    g.fillStyle = szin[lapSzal(m, i) - 1]
    g.globalAlpha = 0.55
    g.beginPath(); g.moveTo(...p[0]); g.lineTo(...p[1]); g.lineTo(...p[2]); g.closePath(); g.fill()
  }
  g.globalAlpha = 1
  // befoglaló keret: piros, ha kilóg a tálcáról
  const [x0, y0, x1, y1] = m.teglalap.map((v, i) => v + eltolas[i % 2])
  const kint = x0 < A.x0 || y0 < A.y0 || x1 > A.x0 + A.szel || y1 > A.y0 + A.mely || m.zMax > A.mag
  g.strokeStyle = kint ? '#ff6b6b' : '#65efd2'; g.lineWidth = Math.max(1, devicePixelRatio); g.setLineDash([6 * devicePixelRatio, 4 * devicePixelRatio])
  g.strokeRect(x0 * sc, H - y1 * sc, (x1 - x0) * sc, (y1 - y0) * sc); g.setLineDash([])
  g.restore()
}

// ------------------------------------------------------------------ elhelyezés: forgatás X/Y/Z körül, mozgatás a tálcán
const SZOGEK = []; for (let a = -165; a <= 180; a += 15) SZOGEK.push(a)
const normSzog = a => { a = ((a % 360) + 360) % 360; return a > 180 ? a - 360 : a }
function elhelyezesInit() {
  for (const t of ['rx', 'ry', 'rz']) {
    const sel = $('#' + t); sel.innerHTML = ''
    for (const a of SZOGEK) { const o = document.createElement('option'); o.value = a; o.textContent = (a > 0 ? '+' : '') + a + '°'; sel.appendChild(o) }
    sel.value = '0'
  }
  $('#elhelyezes').hidden = false
  helyFrissit()
}
function helyFrissit() {
  const m = allapot.modell, h = allapot.helyzet; if (!m) return
  for (const t of ['rx', 'ry', 'rz']) $('#' + t).value = String(normSzog(h[t]))
  const [x0, y0, x1, y1] = m.teglalap
  $('#modellInfo').textContent = `${(x1 - x0).toFixed(1)} × ${(y1 - y0).toFixed(1)} × ${m.zMax.toFixed(1)} mm · ${m.haromszog.toLocaleString('hu-HU')} háromszög`
  const info = $('#helyInfo')
  info.textContent = m.asztalon ? `közép X ${h.x.toFixed(1).replace('.', ',')} · Y ${h.y.toFixed(1).replace('.', ',')} mm` : '⚠ kilóg a tálcáról'
  info.classList.toggle('kint', !m.asztalon)
  $('#szeletel').disabled = !m.asztalon
}
/** A helyzet alkalmazása: az alap-STL forgatása és mozgatása, majd minden függő adat frissítése. */
function helyAlkalmaz() {
  const m = allapot.modell; if (!m || !allapot.alapStl) return
  const r = elrendez(allapot.alapStl, allapot.helyzet)
  m.stl = r.stl; m.teglalap = r.teglalap; m.zMax = r.zMax; m.asztalon = r.asztalon
  allapot.gcode = null; allapot.eredmeny = null; allapot.retegIndex = null
  $('#eredmeny').hidden = true
  helyFrissit(); asztalRajz()
}
function forgat(t, szog) { allapot.helyzet[t] = normSzog(szog); helyAlkalmaz() }
function mozgat(dx, dy) { allapot.helyzet.x += dx; allapot.helyzet.y += dy; helyAlkalmaz() }
function huzasInit() {
  const cv = $('#asztal'); let huz = null
  const mm = ev => { const r = cv.getBoundingClientRect(), M = Math.max(A.szel, A.mely); return [A.x0 + (ev.clientX - r.left) / r.width * M, A.y0 + (1 - (ev.clientY - r.top) / r.height) * M] }
  cv.addEventListener('pointerdown', ev => {
    const m = allapot.modell; if (!m) return
    const [x, y] = mm(ev), [x0, y0, x1, y1] = m.teglalap, t = 8
    if (x < x0 - t || x > x1 + t || y < y0 - t || y > y1 + t) return
    huz = { x, y, dx: 0, dy: 0 }; cv.setPointerCapture(ev.pointerId); ev.preventDefault()
  })
  cv.addEventListener('pointermove', ev => {
    if (!huz) return
    const [x, y] = mm(ev); huz.dx = x - huz.x; huz.dy = y - huz.y
    asztalRajz([huz.dx, huz.dy])
    $('#helyInfo').textContent = `közép X ${(allapot.helyzet.x + huz.dx).toFixed(1).replace('.', ',')} · Y ${(allapot.helyzet.y + huz.dy).toFixed(1).replace('.', ',')} mm`
  })
  const vege = () => { if (!huz) return; const { dx, dy } = huz; huz = null; if (Math.hypot(dx, dy) > 0.2) mozgat(dx, dy); else asztalRajz() }
  cv.addEventListener('pointerup', vege); cv.addEventListener('pointercancel', vege)
}
function elhelyezesEsemenyek() {
  for (const t of ['rx', 'ry', 'rz']) $('#' + t).addEventListener('change', ev => forgat(t, +ev.target.value))
  document.querySelectorAll('#elhelyezes [data-t]').forEach(b => b.addEventListener('click', () => forgat(b.dataset.t, allapot.helyzet[b.dataset.t] + +b.dataset.d)))
  document.querySelectorAll('#elhelyezes [data-mx], #elhelyezes [data-my]').forEach(b => b.addEventListener('click', () => {
    const l = +$('#lepes').value; mozgat((+b.dataset.mx || 0) * l, (+b.dataset.my || 0) * l)
  }))
  $('#kozepre').addEventListener('click', () => { allapot.helyzet.x = kozepX(); allapot.helyzet.y = kozepY(); helyAlkalmaz() })
  $('#alaphelyzet').addEventListener('click', () => {
    const m = allapot.modell; if (!m) return
    allapot.helyzet.rx = allapot.helyzet.ry = allapot.helyzet.rz = 0; helyAlkalmaz()
  })
  huzasInit()
}

// ------------------------------------------------------------------ szeletelés
function munkas() {
  if (!allapot.munkas) {
    allapot.munkas = new Worker('szeletel/munkas.js', { type: 'module' })
    allapot.munkas.postMessage({ cmd: 'elo' })
  }
  return allapot.munkas
}

function szeletel() {
  if (!allapot.modell) return
  ;['folyamat', 'tamasz', 'perem', 'torony'].forEach(id => tarol.set(id, $('#' + id).value))
  for (const r of REKESZ) { tarol.set('szal' + r, $('#szal' + r).value); tarol.set('szin' + r, $('#szin' + r).value) }
  const { motor: beall, config: configBeall } = beallitasok()
  const w = munkas()
  $('#szeletel').disabled = true
  $('#folyamatSav').hidden = false; $('#eredmeny').hidden = true
  $('#allapotSzoveg').textContent = 'A motor betöltése…'
  $('#sav').style.width = '0%'
  const t0 = performance.now()
  w.onmessage = (ev) => {
    const d = ev.data
    if (d.tipus === 'halado') {
      $('#sav').style.width = (100 * d.kesz / d.ossz).toFixed(1) + '%'
      $('#allapotSzoveg').textContent = `Szeletelés: ${d.kesz} / ${d.ossz} réteg`
    } else if (d.tipus === 'utofeldolgozas') {
      $('#allapotSzoveg').textContent = 'Időbecslés, előnézeti kép…'
    } else if (d.tipus === 'kesz') {
      $('#szeletel').disabled = false; $('#folyamatSav').hidden = true
      allapot.gcode = new Uint8Array(d.gcode); allapot.eredmeny = d; allapot.retegIndex = null
      const ossz = (performance.now() - t0) / 1000
      eredmenyMutat(d, ossz)
      if (window.AUTOTESZT && window.FormaAndroid?.cc2Beallitas) { try { console.log('CC2_HID ' + window.FormaAndroid.cc2Beallitas()) } catch (x) { console.log('CC2_HID_HIBA ' + x) } }
      if (window.AUTOTESZT) window.__gcode = allapot.gcode
      if (window.AUTOTESZT) console.log('SZELETELES_EREDMENY ' + JSON.stringify({ ido_s: Math.round(d.ido), anyag_g: +d.anyagG.toFixed(2), szinvaltas: d.szinvaltas, obliteses_m: +(d.obliteseMm / 1000).toFixed(2), anyag_mm: Math.round(d.anyagMm), retegek: d.retegek, szelet_ms: Math.round(d.szeletIdoMs), ossz_s: +ossz.toFixed(1), meret: allapot.gcode.length, szintezes: d.szintezes, szerszamok: [...new Set(new TextDecoder().decode(allapot.gcode).match(/^T\d(?=\s*$)/gm) || [])], indulas: (new TextDecoder().decode(allapot.gcode.subarray(0, 400000)).match(/^M6211 A1 .*$/m) || [''])[0], fejlec: new TextDecoder().decode(allapot.gcode.subarray(0, 400)) }))
    } else if (d.tipus === 'hiba') {
      $('#szeletel').disabled = false; $('#folyamatSav').hidden = true
      uzen('Szeletelési hiba: ' + d.uzenet, 8000)
      if (window.AUTOTESZT) console.log('SZELETELES_HIBA ' + d.uzenet)
    }
  }
  w.onerror = (e) => { $('#szeletel').disabled = false; $('#folyamatSav').hidden = true; uzen('A szeletelő nem indult el: ' + (e.message || 'ismeretlen hiba'), 8000); if (window.AUTOTESZT) console.log('SZELETELES_HIBA ' + e.message) }
  const h = hasznaltRekeszek()
  // tömör szálindex (1…h.length) lapokként; a terkep a motor T-számát a CANVAS-rekeszre (1–4) fordítja
  const mo = allapot.modell
  const tomor = h.length > 1 ? Int8Array.from(mo.festes, (_, i) => h.indexOf(lapSzal(mo, i)) + 1) : null
  // a motornak: lapindex + TriangleSelector-kód a tömör szálindexekkel (festett 3MF-nél a részletes festés is)
  let festesKod = null
  if (h.length > 1) {
    const idx = [], hex = [], gyors = new Map()
    const egyszeru = k => k === 1 ? '4' : k === 2 ? '8' : (k - 3).toString(16).toUpperCase() + 'C'
    for (let i = 0; i < mo.festes.length; i++) {
      const k = mo.festKod?.[i]
      if (k) {
        const kulcs = k + '|' + mo.festes[i]
        let uj = gyors.get(kulcs)
        if (uj === undefined) {
          const alap = h.indexOf(mo.festes[i]) + 1
          try { uj = festesAtir(k, sz => sz === 0 ? alap : h.indexOf(szalRekesz(mo, sz)) + 1) } catch { uj = egyszeru(tomor[i] || 1) }
          gyors.set(kulcs, uj)
        }
        if (uj !== '4') { idx.push(i); hex.push(uj) }
      } else if (tomor[i] > 1) { idx.push(i); hex.push(egyszeru(tomor[i])) }
    }
    festesKod = { idx: Int32Array.from(idx), hex: hex.join('\n') }
  }
  const meta = { torony: h.length > 1 && $('#torony')?.value !== '0', szin: rekeszSzin(h[0]), modellTeglalap: mo.teglalap, verzio: VERZIO, festes: tomor, festesKod, szinek: h.map(rekeszSzin), terkep: h, configBeall }
  w.postMessage({ cmd: 'szelet', stl: allapot.modell.stl, beall, meta })
}

function fajlNev() {
  const m = (allapot.fajlok[0]?.nev || 'modell').replace(/\.(stl|3mf)$/i, '')
  const h = hasznaltRekeszek()
  const sz = h.length > 1 ? `${h.length}szin` : szalNev(h[0]).replace(' @ECC2', '').replace(' @System', '')
  const lh = $('#retegVastag').value || elso(aktFolyamat().layer_height)
  const s = Math.round(allapot.eredmeny.ido / 60), ido = `${Math.floor(s / 60)}h${s % 60}m`
  const elotag = isCC2(allapot.gep) ? 'ECC2_0.4' : `${allapot.gep?.nev ?? 'gep'}_${allapot.gep?.fuvoka ?? ''}`
  return `${elotag}_${m}_${sz}_${lh}_${ido}.gcode`.replace(/[^\p{L}\p{N}_. -]/gu, '_')
}

function eredmenyMutat(d, osszS) {
  $('#eredmeny').hidden = false
  $('#rIdo').textContent = idoSzoveg(d.ido)
  $('#rAnyag').textContent = `${d.anyagG.toFixed(1)} g · ${(d.anyagMm / 1000).toFixed(2)} m`
  $('#rRetegek').textContent = d.retegek
  $('#rSzelet').textContent = `${osszS.toFixed(1)} s`
  const figy = []
  if (d.figyelmeztetesek?.length) figy.push('Figyelmeztetés: ' + d.figyelmeztetesek.join(', '))
  // fatámasz: a motor fatámasza lassabb az ElegooSlicerénél (a Konzol A-n +41%)
  if ($('#tamasz').value === 'tree(auto)') figy.push('Fatámasz: ezzel a motorral a nyomtatás kb. 40%-kal tovább tarthat, mint az ElegooSlicerrel. Próbáld a Normál támaszt, ha az idő fontos.')
  // vegyes anyag: eltérő asztalhőfok-igény – a motor a legmagasabbat állítja be (G-code M140)
  const h = hasznaltRekeszek()
  if (h.length > 1) {
    const asztal = h.map(r => +[].concat(rekeszSzal(r)?.textured_plate_temp ?? rekeszSzal(r)?.hot_plate_temp ?? 0)[0])
    if (Math.max(...asztal) - Math.min(...asztal) > 5) figy.push(`Vegyes anyag: a szálak asztalhőfoka ${h.map((r, i) => `${r}. ${asztal[i]} °C`).join(', ')}; az asztal ${d.asztalHo || Math.max(...asztal)} °C lesz. Az alacsonyabb hőfokú anyag ezen puhább lehet – figyeld az első rétegeket.`)
  }
  if (d.szalG && h.length > 1) figy.push('Anyag rekeszenként: ' + d.szalG.map((g, i) => g > 0.005 ? `${i + 1}. ${g.toFixed(1)} g` : null).filter(Boolean).join(', ') + '.')
  if (d.szinvaltas) figy.push(`${d.szinvaltas} színváltás, ebből öblítés ${(d.obliteseMm / 1000).toFixed(1)} m. Nyomtatáskor a G-code T0–T3 szálai az 1–4. CANVAS-rekeszt jelentik.`)
  $('#figy').textContent = figy.join(' ')
  const sl = $('#retegCsuszka'); sl.max = d.retegek; sl.value = 1
  retegRajz()
  $('#eredmeny').scrollIntoView({ behavior: window.AUTOTESZT ? 'auto' : 'smooth', block: 'start' })
}

// ------------------------------------------------------------------ rétegelőnézet
const SZINEK = { support: '#6fdc6f', 'skirt/brim': '#4f8cff', skirt: '#4f8cff', ironing: '#ff9f80' }
const MODELL_TIPUSOK = ['gap-fill', 'bridge', 'perimeter', 'outer', 'inner', 'infill', 'solid', 'top', 'bottom', 'wall']
function retegIndexEpit() {
  const g = allapot.gcode, idx = []
  const keres = new TextEncoder().encode(';LAYER:')
  for (let i = 0; i < g.length - 8; i++) {
    if (g[i] === 59 && g[i + 1] === 76 && g[i + 2] === 65 && (i === 0 || g[i - 1] === 10)) {
      let ok = true; for (let k = 0; k < keres.length; k++) if (g[i + k] !== keres[k]) { ok = false; break }
      if (ok) idx.push(i)
    }
  }
  idx.push(g.length)
  allapot.retegIndex = idx
}
function retegRajz() {
  if (!allapot.gcode) return
  if (!allapot.retegIndex) retegIndexEpit()
  const n = +$('#retegCsuszka').value
  const idx = allapot.retegIndex
  const szoveg = new TextDecoder().decode(allapot.gcode.subarray(idx[n] ?? 0, idx[n + 1] ?? idx[n]))
  const cv = $('#reteg'), g = cv.getContext('2d')
  const W = cv.width = cv.clientWidth * devicePixelRatio, H = cv.height = cv.clientWidth * devicePixelRatio
  g.fillStyle = '#0f1a25'; g.fillRect(0, 0, W, H)
  const [x0, y0, x1, y1] = allapot.modell.teglalap
  const marg = 12, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, meret = Math.max(x1 - x0, y1 - y0) + 2 * marg
  const sc = W / meret, px = x => (x - cx) * sc + W / 2, py = y => H / 2 - (y - cy) * sc
  let x = null, y = null, tip = 'modell', z = '', szerszam = 0
  const szinek = REKESZ.map(r => lathato(rekeszSzin(r)))
  // a réteg magassága: az első extrudáló mozgás Z-je (a Z-emelés nem számít)
  { let zAkt = null; for (const m of szoveg.matchAll(/\nG[01] ([^\n;]*)/g)) { const zz = /Z(-?\d+\.?\d*)/.exec(m[1]); if (zz) zAkt = +zz[1]; const e = /E(\d*\.?\d+)/.exec(m[1]); if (e && +e[1] > 0 && /[XY]/.test(m[1])) { if (zAkt == null) { const el = new TextDecoder().decode(allapot.gcode.subarray(Math.max(0, (idx[n] ?? 0) - 200000), idx[n] ?? 0)).match(/\nG[01] [^\n]*Z(\d+\.?\d*)/g); if (el) zAkt = +/Z(\d+\.?\d*)/.exec(el[el.length - 1])[1] } if (zAkt != null) z = zAkt.toFixed(2); break } } }
  // a szakasz elején érvényes szerszám: az előtte lévő utolsó T-parancs
  const elotte = new TextDecoder().decode(allapot.gcode.subarray(Math.max(0, (idx[n] ?? 0) - 400000), idx[n] ?? 0))
  const tT = elotte.match(/\nT(\d)\b/g); if (tT) szerszam = +tT[tT.length - 1].slice(2)
  g.lineCap = 'round'
  for (const s of szoveg.split('\n')) {
    if (s[0] === 'T' && /^T\d\b/.test(s)) { szerszam = +s[1]; continue }
    if (s.startsWith('; ')) {
      const t = s.slice(2).toLowerCase()
      if (t.startsWith('layer ')) { /* a következő réteg megjegyzése */ }
      else if (MODELL_TIPUSOK.some(k => t.startsWith(k))) tip = 'modell'
      else for (const k of Object.keys(SZINEK)) if (t.startsWith(k)) { tip = k; break }
      continue
    }
    if (s[0] !== 'G') continue
    const mx = /X(-?[\d.]+)/.exec(s), my = /Y(-?[\d.]+)/.exec(s), me = /E(-?[\d.]+)/.exec(s)
    const nx = mx ? +mx[1] : x, ny = my ? +my[1] : y
    if (me && +me[1] > 0 && x !== null && (mx || my)) {
      g.strokeStyle = SZINEK[tip] || szinek[szerszam] || szinek[0]; g.lineWidth = Math.max(1, 0.42 * sc)
      g.beginPath(); g.moveTo(px(x), py(y)); g.lineTo(px(nx), py(ny)); g.stroke()
    }
    x = nx; y = ny
  }
  $('#retegSzam').textContent = `${n}. réteg${z ? ' · Z ' + z.replace('.', ',') + ' mm' : ''}`
}

// ------------------------------------------------------------------ küldés más gépekre (helyi hálózat)
const hal = { fut: false }
const HAL_MEGJ = {
  moonraker: 'Klipper-gép (pl. Snapmaker U1, Voron, SV08, Neptune 4, QIDI): a nyomtató IP-címe elég. Port nélkül előbb a 80-ast (Mainsail/Fluidd), majd a 7125-öst próbálja. API-kulcs csak akkor kell, ha a gépen be van kapcsolva.',
  prusalink: 'Prusa: a kijelzőn Beállítások → Hálózat → PrusaLink alatt látod az IP-címet és a jelszót (felhasználó: maker), vagy add meg az API-kulcsot. A fájl a pendrive-ra kerül.',
  octoprint: 'OctoPrint: IP-cím (port, ha nem 80), és az API-kulcs (OctoPrint → Beállítások → Application Keys vagy API).',
}
function halKulcs() { return 'kuldes@' + (allapot.gep?.azon || '') }
function halBeall() {
  return { tipus: $('#halTipus').value, cim: $('#halCim1').value.trim(), apiKulcs: $('#halKulcs').value.trim(), felhasznalo: $('#halFelh').value.trim(), jelszo: $('#halJelszo').value }
}
function halMezok() {
  const t = $('#halTipus').value
  $('#halMegj').textContent = HAL_MEGJ[t] || ''
  $('#halFelhSor').hidden = t !== 'prusalink'
  $('#halKulcs').placeholder = t === 'octoprint' ? 'kötelező' : t === 'prusalink' ? 'vagy felhasználó + jelszó' : 'ha a nyomtató kér'
  halGombok()
}
function halGombok() {
  const nincs = !$('#halCim1').value.trim() || !window.FormaAndroid?.finishHalozat
  $('#halFeltolt').disabled = $('#halIndit').disabled = hal.fut || nincs
  $('#halProba').disabled = hal.fut || nincs
}
function halAllapot(szoveg, tipus = '') { const el = $('#halAllapot'); el.textContent = szoveg; el.className = 'megj nyujt' + (tipus ? ' cc2' + tipus : '') }
function halNyit() {
  if (!allapot.gcode) return
  const g = allapot.gep || {}
  $('#halCim').textContent = 'Küldés: ' + gepCimke(g)
  const b = tarol.get(halKulcs(), null) || {}
  $('#halTipus').value = b.tipus || g.kuldes || 'moonraker'
  $('#halCim1').value = b.cim || ''; $('#halKulcs').value = b.apiKulcs || ''; $('#halFelh').value = b.felhasznalo || ''; $('#halJelszo').value = b.jelszo || ''
  $('#halHalad').hidden = true; $('#halEredmeny').hidden = true
  if (!g.kuldes) halAllapot('Ennek a gépnek a gyári hálózati felülete zárt (pl. Bambu, Anycubic, Creality, Flashforge): használd a Mentést / Megosztást. Ha OctoPrintet vagy Moonrakert telepítettél rá, válaszd ki fent.', 'Figy')
  else if (!window.FormaAndroid?.finishHalozat) halAllapot('A küldés csak az Android appban működik.', 'Hiba')
  else halAllapot('A telefon és a nyomtató legyen ugyanazon a Wi-Fi-hálózaton.')
  halMezok()
  $('#halLap').hidden = false
}
function halBezar() { $('#halLap').hidden = true }
function halMent() { tarol.set(halKulcs(), halBeall()) }
function halProba() {
  const F = window.FormaAndroid; if (!F?.halozatProba) return
  halMent(); hal.fut = true; halGombok(); halAllapot('Kapcsolódás…')
  F.halozatProba(JSON.stringify(halBeall()))
}
async function halKuld(indit) {
  const F = window.FormaAndroid; if (!F?.finishHalozat || !allapot.gcode) return
  halMent(); hal.fut = true; halGombok()
  $('#halHalad').hidden = false; $('#halEredmeny').hidden = true; $('#halSav').style.width = '0%'; $('#halHaladSzoveg').textContent = 'Előkészítés…'
  const ok = await atad(F, p => { $('#halHaladSzoveg').textContent = `Előkészítés… ${Math.round(p * 100)}%` })
  if (!ok || !F.finishHalozat(fajlNev(), JSON.stringify({ ...halBeall(), indit }))) {
    hal.fut = false; halGombok(); $('#halHaladSzoveg').textContent = 'Az előkészítés nem sikerült.'; return
  }
  $('#halHaladSzoveg').textContent = 'Feltöltés…'
}
window.halozatEsemeny = (json) => {
  let e; try { e = JSON.parse(json) } catch { return }
  if (e.tipus === 'proba') { hal.fut = false; halGombok(); halAllapot((e.ok ? '✅ ' : '❌ ') + e.uzenet, e.ok ? 'Ok' : 'Hiba') }
  else if (e.tipus === 'halad') {
    const p = e.ossz ? 100 * e.kesz / e.ossz : 0
    $('#halSav').style.width = p.toFixed(1) + '%'
    $('#halHaladSzoveg').textContent = `Feltöltés: ${p.toFixed(0)}% (${(e.kesz / 1048576).toFixed(1)} / ${(e.ossz / 1048576).toFixed(1)} MB)`
  } else if (e.tipus === 'kesz') {
    hal.fut = false; halGombok()
    if (e.ok) { $('#halSav').style.width = '100%'; $('#halHaladSzoveg').textContent = '' }
    const el = $('#halEredmeny'); el.hidden = false; el.className = 'megj cc2' + (e.ok ? (e.allapot === 'elindult' || e.allapot === 'feltoltve' ? 'Ok' : 'Figy') : 'Hiba')
    el.textContent = (e.ok ? '✅ ' : '❌ ') + e.uzenet
    if (e.ok) uzen(e.uzenet, 5000)
  }
}

// ------------------------------------------------------------------ mentés / megosztás
function b64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s) }
/** A kész G-code átadása az Android-oldalnak darabokban (startSave/appendSave). */
async function atad(F, halad) {
  if (!F.startSave()) { uzen('Egy előző mentés még folyamatban van.'); return false }
  const D = 196608
  for (let o = 0; o < allapot.gcode.length; o += D) {
    if (!F.appendSave(b64(allapot.gcode.subarray(o, o + D)))) { uzen('A fájl túl nagy vagy a mentés megszakadt.'); return false }
    if ((o / D) % 16 === 15) { halad?.(o / allapot.gcode.length); await new Promise(r => setTimeout(r)) }
  }
  return true
}
async function kiad(megoszt) {
  if (!allapot.gcode) return
  const nev = fajlNev(), F = window.FormaAndroid
  if (!F) { // böngészős próba
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([allapot.gcode])); a.download = nev; a.click(); return
  }
  if (!await atad(F)) return
  const ok = megoszt ? F.finishShare(nev) : F.finishSave(nev, 'application/octet-stream')
  if (!ok) uzen('A mentés nem sikerült.')
}

// ------------------------------------------------------------------ közvetlen küldés a CC2-re
const cc2 = { talcak: [], kapcsolodva: false, nyomtat: false, valaszt: {}, fut: false, mod: 'kozvetlen' }
const cc2Hasznalt = () => hasznaltRekeszek()
function cc2Allapot(szoveg, tipus = '') {
  const el = $('#cc2Allapot'); el.textContent = szoveg; el.className = 'megj' + (tipus ? ' cc2' + tipus[0].toUpperCase() + tipus.slice(1) : '')
}
function cc2Nyit() {
  if (!allapot.gcode) return
  $('#cc2Lap').hidden = false
  $('#cc2Eredmeny').hidden = true; $('#cc2Halad').hidden = true
  const F = window.FormaAndroid
  // fő út: ha a CC2-Távvezérlő (3.2+) telepítve van, neki adjuk át – ő a saját meglévő kapcsolatával tölt fel
  // (a CC2 legfeljebb 4 klienst enged, így nem foglalunk újabb helyet)
  cc2.mod = F?.cc2Tavvezerlo?.() ? 'tavvezerlo' : 'kozvetlen'
  const tv = cc2.mod === 'tavvezerlo'
  for (const id of ['#cc2Kapcs', '#cc2Opciok']) $(id).hidden = tv
  $('#cc2Allapot').parentElement.hidden = tv
  $('#cc2Talcak').hidden = true
  if (tv) {
    $('#cc2Mod').innerHTML = 'A fájlt a <b>CC2-Távvezérlő</b> tölti fel a saját kapcsolatával, és megnyitja a <b>Nyomtatás indítása</b> képernyőt. A tálcákat, a szintezést és a timelapse-et ott választod – az n. rekesz alapból az n. tálca.'
    $('#cc2Feltolt').disabled = false; $('#cc2Indit').disabled = false; $('#cc2Indit').textContent = 'Feltöltés és nyomtatás'
    return
  }
  $('#cc2Mod').textContent = F?.cc2Beallitas ? 'Közvetlen kapcsolat a helyi hálózaton (csak amíg ez a lap nyitva van).' : ''
  if (!F?.cc2Beallitas) { cc2Allapot('A közvetlen küldés csak az Android appban működik.', 'hiba'); return }
  let b = {}; try { b = JSON.parse(F.cc2Beallitas()) } catch { }
  $('#cc2Ip').value = b.ip || ''; $('#cc2Kod').value = b.kod || ''; $('#cc2Sn').value = b.sn || ''
  $('#cc2Szint').checked = b.szintezes !== false; $('#cc2Tl').checked = !!b.timelapse
  $('#cc2Kapcs').hidden = false; $('#cc2Modosit').hidden = true
  cc2.kapcsolodva = false; cc2.talcak = []; cc2Gombok()
  if (b.ip) cc2Kapcsolodj()
  else cc2Allapot('Add meg a nyomtató IP-címét (a nyomtatón: Beállítások → Hálózat). A nyomtatón legyen bekapcsolva a LAN Only mód.')
}
function cc2Bezar() {
  $('#cc2Lap').hidden = true
  if (cc2.mod === 'kozvetlen') { window.FormaAndroid?.cc2Bont?.(); if (!cc2.fut) cc2.kapcsolodva = false }
}
/** A két gomb állapota (közvetlen út): indítás csak kapcsolattal, és ha minden használt szálnak van töltött tálcája. */
function cc2Gombok(hiba = false) {
  if (cc2.mod !== 'kozvetlen') return
  const indit = $('#cc2Indit')
  indit.disabled = cc2.fut || cc2.nyomtat || !cc2.kapcsolodva || hiba
  indit.textContent = cc2.nyomtat ? 'A nyomtató foglalt' : !cc2.kapcsolodva ? 'Indításhoz kapcsolódj' : 'Feltöltés és nyomtatás'
  $('#cc2Feltolt').disabled = cc2.fut || !$('#cc2Ip').value.trim()
}
function cc2Kapcsolodj() {
  const ip = $('#cc2Ip').value.trim()
  if (!/^[\w.-]+$/.test(ip)) { cc2Allapot('Hibás IP-cím.', 'hiba'); return }
  cc2Allapot(`Kapcsolódás: ${ip}…`); $('#cc2Kapcsolodj').disabled = true
  window.FormaAndroid.cc2Kapcsolodj(JSON.stringify({ ip, kod: $('#cc2Kod').value.trim(), sn: $('#cc2Sn').value.trim() }))
}
const szalTipus = r => String([].concat(rekeszSzal(r)?.filament_type ?? '')[0] || '').toUpperCase()
const tavolsag = (a, b) => { const x = parseInt(a.slice(1, 7), 16), y = parseInt(b.slice(1, 7), 16); return Math.hypot((x >> 16) - (y >> 16), ((x >> 8) & 255) - ((y >> 8) & 255), (x & 255) - (y & 255)) }
/** Alapértelmezett tálca a rekeszhez: azonos sorszámú tálca, ha van benne szál; különben a legközelebbi színű töltött tálca. */
function cc2Javaslat(r, foglalt) {
  const azonos = cc2.talcak.find(t => t.canvasId === 0 && t.trayId === r - 1)
  if (azonos && !azonos.ures && !foglalt.has(talcaKulcs(azonos))) return azonos
  const toltott = cc2.talcak.filter(t => !t.ures && !foglalt.has(talcaKulcs(t)))
  if (!toltott.length) return null  // nincs szabad, töltött tálca: a felhasználó válasszon
  return toltott.reduce((a, t) => (tavolsag(rekeszSzin(r), t.szin) + (t.tipus.toUpperCase() === szalTipus(r) ? 0 : 400) < tavolsag(rekeszSzin(r), a.szin) + (a.tipus.toUpperCase() === szalTipus(r) ? 0 : 400) ? t : a))
}
const talcaKulcs = t => `${t.canvasId}/${t.trayId}`
function cc2Lista() {
  const el = $('#cc2Lista'); el.innerHTML = ''
  $('#cc2Talcak').hidden = false
  const h = cc2Hasznalt(), figy = []
  // érvényes meglévő választások megtartása, a többi javaslat (az azonos sorszámú rekeszeké elsőként)
  for (const r of h) if (cc2.valaszt[r] && !cc2.talcak.some(t => talcaKulcs(t) === cc2.valaszt[r])) cc2.valaszt[r] = ''
  for (const r of [...h].sort((a, b) => (cc2.talcak.some(t => t.trayId === a - 1 && !t.ures) ? 0 : 1) - (cc2.talcak.some(t => t.trayId === b - 1 && !t.ures) ? 0 : 1))) {
    if (cc2.valaszt[r] !== undefined && cc2.valaszt[r] !== null && cc2.valaszt[r] !== '__ures') { if (cc2.valaszt[r]) continue }
    const foglalt = new Set(h.filter(q => q !== r && cc2.valaszt[q]).map(q => cc2.valaszt[q]))
    const j = cc2Javaslat(r, foglalt); cc2.valaszt[r] = j ? talcaKulcs(j) : ''
  }
  for (const r of h) {
    const sor = document.createElement('div'); sor.className = 'hozza'
    const forras = document.createElement('span'); forras.className = 'forras'
    forras.innerHTML = `<i class="folt" style="background:${rekeszSzin(r)}"></i><span>T${r - 1} · ${r}. rekesz<br><small>${szalTipus(r) || '?'}</small></span>`
    const sel = document.createElement('select'); sel.setAttribute('aria-label', `A(z) ${r}. rekesz szála ebből a tálcából`)
    for (const t of cc2.talcak) {
      const o = document.createElement('option'); o.value = talcaKulcs(t)
      o.textContent = `${t.cimke} · ${t.ures ? 'üres' : [t.tipus, t.nev && t.nev !== t.tipus ? t.nev : '', t.marka].filter(Boolean).join(' ')}`
      sel.appendChild(o)
    }
    if (!cc2.talcak.length || !cc2.valaszt[r]) { const o = document.createElement('option'); o.textContent = cc2.talcak.length ? '— válassz tálcát —' : 'Nincs CANVAS-adat'; o.value = ''; sel.prepend(o) }
    sel.value = cc2.valaszt[r]
    const t = cc2.talcak.find(x => talcaKulcs(x) === sel.value)
    const folt = document.createElement('i'); folt.className = 'folt'; folt.style.background = t && !t.ures ? t.szin : 'transparent'
    const jobb = document.createElement('span'); jobb.className = 'sor'; jobb.append(folt, sel); sel.style.flex = '1'
    sel.addEventListener('change', () => { cc2.valaszt[r] = sel.value; cc2Lista() })
    sor.append(forras, jobb); el.appendChild(sor)
    if (t?.ures) figy.push(`${r}. rekesz → ${t.cimke}: a tálca üres.`)
    else if (t && t.tipus && szalTipus(r) && t.tipus.toUpperCase() !== szalTipus(r)) figy.push(`${r}. rekesz: ${szalTipus(r)}-re szeletelve, de a ${t.cimke}ban ${t.tipus} van.`)
    else if (t && tavolsag(rekeszSzin(r), t.szin) > 120) figy.push(`${r}. rekesz: a ${t.cimke} színe eltér a szeleteléskor beállítottól.`)
  }
  const ismetlodo = h.filter((r, i) => cc2.valaszt[r] && h.findIndex(q => cc2.valaszt[q] === cc2.valaszt[r]) !== i)
  if (ismetlodo.length) figy.push('Két szál ugyanarra a tálcára van állítva.')
  const nincs = h.filter(r => !cc2.talcak.some(t => talcaKulcs(t) === cc2.valaszt[r]))
  const uresek = h.filter(r => cc2.talcak.find(t => talcaKulcs(t) === cc2.valaszt[r])?.ures)
  if (nincs.length) figy.push(`Nincs tálca: ${nincs.map(r => r + '. rekesz').join(', ')}.`)
  if (figy.length) { const f = document.createElement('small'); f.className = 'cc2Figy'; f.textContent = '⚠ ' + figy.join(' ') + (nincs.length || uresek.length || ismetlodo.length ? ' Így a nyomtatás nem indítható.' : ''); el.appendChild(f) }
  cc2Gombok(nincs.length > 0 || uresek.length > 0 || ismetlodo.length > 0)
}
async function cc2Kuld(indit) {
  const F = window.FormaAndroid
  if (!allapot.gcode || cc2.fut) return
  if (cc2.mod === 'tavvezerlo') {
    if (!F?.finishTavvezerlo) return
    cc2.fut = true; $('#cc2Feltolt').disabled = $('#cc2Indit').disabled = true
    $('#cc2Halad').hidden = false; $('#cc2Sav').style.width = '0%'; $('#cc2HaladSzoveg').textContent = 'Átadás a CC2-Távvezérlőnek…'
    const ok = await atad(F, p => { $('#cc2Sav').style.width = (p * 100).toFixed(0) + '%' }) && F.finishTavvezerlo(fajlNev(), !!indit)
    cc2.fut = false; $('#cc2Feltolt').disabled = $('#cc2Indit').disabled = false
    if (ok) { $('#cc2Sav').style.width = '100%'; cc2Bezar(); uzen(indit ? 'Átadva a CC2-Távvezérlőnek – ott indítod a nyomtatást.' : 'Átadva a CC2-Távvezérlőnek feltöltésre.', 5000) }
    else $('#cc2HaladSzoveg').textContent = 'Az átadás nem sikerült.'
    return
  }
  if (!F?.finishCc2) return
  const h = cc2Hasznalt()
  const slotMap = h.map(r => { const t = cc2.talcak.find(x => talcaKulcs(x) === cc2.valaszt[r]); return t ? { t: r - 1, canvasId: t.canvasId, trayId: t.trayId } : null }).filter(Boolean)
  if (indit && slotMap.length < h.length) { cc2Eredmeny('❌ Minden használt rekeszhez válassz tálcát – a nyomtatás nem indult el.', 'Hiba'); return }
  cc2.fut = true; cc2.indit = indit; cc2Gombok()
  $('#cc2Halad').hidden = false; $('#cc2Eredmeny').hidden = true; $('#cc2Sav').style.width = '0%'; $('#cc2HaladSzoveg').textContent = 'Előkészítés…'
  const ok = await atad(F, p => { $('#cc2HaladSzoveg').textContent = `Előkészítés… ${Math.round(p * 100)}%` })
  const opciok = { indit, szintezes: $('#cc2Szint').checked, timelapse: $('#cc2Tl').checked, slotMap, hasznaltT: h.map(r => r - 1),
    ip: $('#cc2Ip').value.trim(), kod: $('#cc2Kod').value.trim() }
  if (!ok || !F.finishCc2(fajlNev(), JSON.stringify(opciok))) {
    cc2.fut = false; cc2Gombok(); $('#cc2HaladSzoveg').textContent = 'Az előkészítés nem sikerült.'; return
  }
  $('#cc2HaladSzoveg').textContent = indit ? 'Feltöltés…' : 'Feltöltés (kapcsolódás nélkül, HTTP)…'
}
function cc2Eredmeny(html, tipus) { const el = $('#cc2Eredmeny'); el.hidden = false; el.className = 'megj' + (tipus ? ' cc2' + tipus : ''); el.innerHTML = html }
window.cc2Esemeny = (json) => {
  let e; try { e = JSON.parse(json) } catch { return }
  if (e.tipus === 'kapcsolat') {
    $('#cc2Kapcsolodj').disabled = false
    cc2.kapcsolodva = !!e.ok
    if (!e.ok) { $('#cc2Kapcs').hidden = false; $('#cc2Modosit').hidden = true; $('#cc2Talcak').hidden = true; cc2Gombok(); cc2Allapot('❌ ' + (e.uzenet || 'Nem sikerült kapcsolódni.'), 'hiba'); return }
    cc2.talcak = e.talcak || []; cc2.nyomtat = !!e.nyomtat
    $('#cc2Kapcs').hidden = true; $('#cc2Modosit').hidden = false
    cc2Allapot(`✅ Kapcsolódva${e.gep ? ': ' + e.gep : ''}` + (e.nyomtat ? ` – most nyomtat: ${e.fajl || ''} (${e.haladas || 0}%)` : ''), e.nyomtat ? 'figy' : 'ok')
    cc2Lista()
  } else if (e.tipus === 'halad') {
    const p = e.ossz ? 100 * e.kesz / e.ossz : 0
    $('#cc2Sav').style.width = p.toFixed(1) + '%'; $('#cc2HaladSzoveg').textContent = `Feltöltés: ${p.toFixed(0)}% (${(e.kesz / 1048576).toFixed(1)} / ${(e.ossz / 1048576).toFixed(1)} MB)`
  } else if (e.tipus === 'feltoltve') {
    $('#cc2Sav').style.width = '100%'; $('#cc2HaladSzoveg').textContent = `✅ Feltöltve: ${e.nev}`
    // ellenőrzés: a nyomtató ugyanazokat a színeket olvasta-e ki a fájlból (CONFIG_BLOCK → color_map)
    const h = cc2Hasznalt(), szinek = e.szinek || []
    if (!e.ellenorizve) { cc2Eredmeny('✅ Feltöltve. (Kapcsolat nélkül a nyomtató színlistája nem kérhető le – a nyomtató kijelzőjén, vagy a Távvezérlőben látod.)', 'Ok'); if (!cc2.indit) { cc2.fut = false; cc2Gombok() } return }
    const lista = szinek.map(sz => `<i class="folt" style="background:${sz.szin}"></i> T${sz.t}${sz.nev ? ' ' + sz.nev : ''}`).join('&nbsp;&nbsp; ')
    const jo = szinek.length && h.every(r => szinek.some(sz => sz.t === r - 1 && tavolsag(sz.szin, rekeszSzin(r)) < 30))
    cc2Eredmeny(szinek.length
      ? `${jo ? '✅' : '⚠'} A nyomtató ezeket a színeket olvasta ki a fájlból: ${lista}${jo ? '' : '<br>Nem egyezik a szeletelő színeivel – ellenőrizd a tálcákat indítás előtt.'}`
      : '⚠ A nyomtató nem adott vissza színlistát a fájlhoz.', jo ? 'Ok' : 'Figy')
    if (!cc2.indit) { cc2.fut = false; cc2Gombok() } else $('#cc2HaladSzoveg').textContent = `✅ Feltöltve: ${e.nev} – nyomtatás indítása…`
  } else if (e.tipus === 'bontva') {
    cc2.kapcsolodva = false; cc2.talcak = []
    $('#cc2Talcak').hidden = true; $('#cc2Kapcs').hidden = false; $('#cc2Modosit').hidden = true
    cc2Allapot('Kapcsolat bontva – nem foglal helyet a nyomtató 4 kliense közül.'); cc2Gombok()
  } else if (e.tipus === 'elindult') {
    cc2.fut = false; cc2Gombok()
    $('#cc2HaladSzoveg').textContent = '▶ A nyomtatás elindult.'
    uzen('A nyomtatás elindult a CC2-n.', 5000)
  } else if (e.tipus === 'hiba') {
    cc2.fut = false; if (cc2.kapcsolodva) cc2Lista(); else cc2Gombok()
    $('#cc2HaladSzoveg').textContent = ''
    cc2Eredmeny('❌ ' + e.uzenet, 'Hiba')
  }
}

// ------------------------------------------------------------------ indulás
addEventListener('DOMContentLoaded', async () => {
  const alapSzin = ['#808040', '#FFFFFF', '#E03030', '#2060E0']
  for (const r of REKESZ) $('#szin' + r).value = tarol.get('szin' + r, alapSzin[r - 1])
  try { await profilokBetolt() } catch (e) { uzen('A profilok nem töltődtek be: ' + e.message, 8000) }
  $('#folyamat').addEventListener('change', folyamatAlapok)
  $('#retegVastag').addEventListener('change', retegInfoFrissit)
  $('#megnyit').addEventListener('click', () => window.FormaAndroid ? window.FormaAndroid.choose() : $('#fajlInput').click())
  $('#fajlInput').addEventListener('change', async (e) => {
    const fajlok = await Promise.all([...e.target.files].map(async f => ({ nev: f.name, adat: await f.arrayBuffer() })))
    try { modellBeallit(fajlok) } catch (er) { uzen(er.message, 6000) }
  })
  $('#szeletel').addEventListener('click', szeletel)
  $('#retegCsuszka').addEventListener('input', retegRajz)
  $('#ment').addEventListener('click', () => kiad(false))
  $('#megoszt').addEventListener('click', () => kiad(true))
  $('#cc2Gomb').addEventListener('click', cc2Nyit)
  $('#halGomb').addEventListener('click', halNyit)
  $('#halBezar').addEventListener('click', () => { if (!hal.fut) halBezar() })
  $('#halLap').addEventListener('click', e => { if (e.target.id === 'halLap' && !hal.fut) halBezar() })
  $('#halTipus').addEventListener('change', halMezok)
  $('#halCim1').addEventListener('input', halGombok)
  $('#halProba').addEventListener('click', halProba)
  $('#halFeltolt').addEventListener('click', () => halKuld(false))
  $('#halIndit').addEventListener('click', () => halKuld(true))
  elhelyezesEsemenyek()
  $('#vizsgaloba').addEventListener('click', async () => {
    const F = window.FormaAndroid
    if (!allapot.gcode) return
    if (!F?.openVizsgalo) { window.open('vizsgalo.html', '_blank'); return }
    if (await atad(F) && !F.openVizsgalo(fajlNev())) uzen('A vizsgáló nem nyitható meg.')
  })
  $('#cc2Bezar').addEventListener('click', cc2Bezar)
  $('#cc2Lap').addEventListener('click', e => { if (e.target.id === 'cc2Lap' && !cc2.fut) cc2Bezar() })
  $('#cc2Kapcsolodj').addEventListener('click', cc2Kapcsolodj)
  $('#cc2Modosit').addEventListener('click', () => { $('#cc2Kapcs').hidden = false; $('#cc2Modosit').hidden = true })
  $('#cc2Frissit').addEventListener('click', () => window.FormaAndroid?.cc2Frissit?.())
  $('#cc2Feltolt').addEventListener('click', () => cc2Kuld(false))
  $('#cc2Ip').addEventListener('input', () => cc2Gombok())
  $('#cc2Indit').addEventListener('click', () => cc2Kuld(true))
  $('#vissza').addEventListener('click', () => window.FormaAndroid?.closeSlicer ? window.FormaAndroid.closeSlicer() : history.back())
  for (const r of REKESZ) $('#szin' + r).addEventListener('input', () => { $('#kod' + r).value = $('#szin' + r).value.toUpperCase(); $('#kod' + r).classList.remove('hibas'); tarol.set('szin' + r, $('#szin' + r).value); asztalRajz(); reszListaRajz() })
  // egyedi szín színkóddal: #RRGGBB, RRGGBB vagy rövid #RGB
  for (const r of REKESZ) {
    const kod = $('#kod' + r)
    kod.value = $('#szin' + r).value.toUpperCase()
    const atvesz = (vegleges) => {
      const h = szinKod(kod.value)
      kod.classList.toggle('hibas', !h && (vegleges || kod.value.replace('#', '').length >= 6))
      if (!h) { if (vegleges) { kod.value = $('#szin' + r).value.toUpperCase(); kod.classList.remove('hibas') } return }
      if ($('#szin' + r).value.toLowerCase() !== h) {
        $('#szin' + r).value = h
        $('#szin' + r).dispatchEvent(new Event('input')); $('#szin' + r).dispatchEvent(new Event('change'))
      }
      if (vegleges) kod.value = h.toUpperCase()
    }
    kod.addEventListener('input', () => atvesz(false))
    kod.addEventListener('change', () => atvesz(true))
    kod.addEventListener('keydown', (e) => { if (e.key === 'Enter') { atvesz(true); kod.blur() } })
  }
  addEventListener('resize', () => { asztalRajz(); retegRajz() })
  asztalRajz()
  munkas() // a motor előtöltése a háttérben
  if (window.FormaAndroid?.slicerReady) window.FormaAndroid.slicerReady()
})
