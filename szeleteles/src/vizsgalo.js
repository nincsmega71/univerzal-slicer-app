let vizsgaloCc2 = null
// G-code vizsgáló – külön lap: kiolvas (kép, összefoglaló, rétegek, minden beállítás) és biztonságosan módosít
import { elemez, modosit, utvonalak, kepCsere, PALETTA, szinNev, hex, csoport, CIMKEK, listaBont, SEBESSEG_LEHETOSEG, HUTES_LEHETOSEG, idoMp } from './gcode_elemzo.js'

const $ = s => document.querySelector(s)
function uzen(szoveg, ms = 3500) {
  const t = $('#uzenet'); t.textContent = szoveg; t.classList.add('lathato')
  clearTimeout(uzen.t); uzen.t = setTimeout(() => t.classList.remove('lathato'), ms)
}
const ures = () => ({ szin: {}, rekesz: {}, fuvoka: {}, asztal: 0, hutes: 100, sebesseg: 100, retegValtas: [] })
const A = { e: null, u: null, nev: '', meret: 0, valt: ures(), fut: false }
const TIPUS_SZIN = ['', '#6fdc6f', '#4f8cff', '#ff9f80']  // modell (szál színe), támasz, perem, vasalás
const szam = (x, t = 1) => (+x).toLocaleString('hu-HU', { maximumFractionDigits: t })
const opt = (sel, lista, ertek) => {
  sel.innerHTML = ''
  for (const [v, sz] of lista) { const o = document.createElement('option'); o.value = String(v); o.textContent = sz; sel.appendChild(o) }
  if (ertek !== undefined) sel.value = String(ertek)
}
const lathato = c => { const n = parseInt(hex(c).slice(1), 16); const l = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; return l < 0.28 ? '#8a99a8' : hex(c) }

// ------------------------------------------------------------------ betöltés
async function betolt(nev, adat) {
  try {
    A.nev = nev; A.meret = adat.byteLength; A.valt = ures()
    $('#fajlNev').textContent = nev + ' – elemzés…'
    await new Promise(r => setTimeout(r, 30))
    const szoveg = new TextDecoder().decode(adat)
    if (!/^(G[0-3]|M\d|T\d|;)/m.test(szoveg.slice(0, 20000))) throw new Error('Ez nem G-code fájl.')
    A.e = elemez(szoveg)
    A.u = null
    $('#fajlNev').textContent = nev
    osszegzes(); szalak(); nyomtatas(); uvAlap(); beallitasok(); valtozasok()
    $('#ures').hidden = true; $('#osszegzes').hidden = false; $('#tartalom').hidden = false
    setTimeout(() => {
      A.u = utvonalak(A.e.sorok); const cs = $('#retegCsuszka'); cs.max = A.u.retegek.length; cs.value = Math.max(1, Math.round(A.u.retegek.length / 2)); reteg()
      if (window.AUTOTESZT) autoteszt()
    }, 20)
  } catch (e) { $('#fajlNev').textContent = 'Nincs megnyitott G-code'; uzen(e.message || String(e), 6000) }
}
window.receiveFiles = async (b64) => {
  try {
    const lista = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), c => c.charCodeAt(0))))
    const f = lista.find(x => /\.(gcode|gco|g)$/i.test(x.name)) ?? lista[0]
    if (!f) return
    const r = await fetch(f.url); if (!r.ok) throw new Error('Nem olvasható: ' + f.name)
    await betolt(f.name, await r.arrayBuffer())
  } catch (e) { uzen(e.message || String(e), 6000) }
}

// ------------------------------------------------------------------ 1. összefoglaló
function osszegzes() {
  const e = A.e, l = k => e.lista(k)
  const kep = [...e.kepek].filter(k => k.png).sort((a, b) => b.w - a.w)[0]
  $('#kep').hidden = !kep; if (kep) $('#kep').src = 'data:image/png;base64,' + kep.b64
  $('#kepFelirat').textContent = kep ? `${kep.w}×${kep.h} – ezt mutatja a nyomtató kijelzője` : 'Nincs előnézeti kép a fájlban'
  const g = (e.stat['total filament used [g]'] ?? (e.stat['filament used [g]'] ?? '').split(',').reduce((a, b) => a + +b, 0)) || 0
  const sorok = [
    ['Készítette', e.generalo || '—'],
    ['Nyomtató', e.ertek('printer_settings_id') ?? '—'],
    ['Folyamat', e.ertek('print_settings_id') ?? '—'],
    ['Rétegmagasság', e.ertek('layer_height') ? szam(e.ertek('layer_height'), 2) + ' mm' : '—'],
    ['Rétegek', e.retegek.length], ['Magasság', szam(e.zMax, 2) + ' mm'],
    ['Becsült idő', e.ido || '—'], ['Anyag', g ? szam(g, 1) + ' g' : '—'],
    ['Szálak', e.szalak.map(s => `T${s.t} ${s.tipus}`).join(', ')], ['Színváltások', e.valtasok.length],
    ['Asztal', e.asztalHo.length ? Math.max(...e.asztalHo) + ' °C' : '—'], ['Fájlméret', szam(A.meret / 1048576, 1) + ' MB'],
  ]
  const dl = $('#adatok'); dl.innerHTML = ''
  for (const [k, v] of sorok) { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; dl.append(dt, dd) }
  if (!e.vanConfig) uzen('A fájlban nincs beállításblokk (nem ElegooSlicer/OrcaSlicer): csak a hőfok, a hűtés és a sebesség módosítható.', 7000)
}

// ------------------------------------------------------------------ 3. szálak és színek
const szinOpciok = eredeti => [['', `eredeti – ${szinNev(eredeti)}`], ...PALETTA.map(([h, n]) => [h, n])]
function aktSzin(t) { return hex(A.valt.szin[t] ?? A.e.szalak.find(s => s.t === t)?.szin ?? A.valt.retegValtas.find(v => v.hova === t)?.szin ?? '#808080') }
function szalak() {
  const el = $('#szalLista'); el.innerHTML = ''
  for (const s of A.e.szalak) {
    const sor = document.createElement('div'); sor.className = 'vizsSzal'
    const fej = document.createElement('div'); fej.className = 'sor'
    const folt = document.createElement('i'); folt.className = 'folt nagy'; folt.style.background = aktSzin(s.t)
    const nev = document.createElement('span'); nev.className = 'nyujt'
    nev.innerHTML = `<b>T${s.t} · ${s.t + 1}. rekesz</b><br><small>${[s.tipus, s.nev.replace(/"/g, ''), s.gyarto].filter(Boolean).join(' · ')}${s.gramm ? ' · ' + szam(s.gramm, 1) + ' g' : ''}</small>`
    fej.append(folt, nev)
    const racs = document.createElement('div'); racs.className = 'racs vizsRacs3'
    const lab = (szoveg, sel) => { const l = document.createElement('label'); l.textContent = szoveg; l.appendChild(sel); return l }
    const szSel = document.createElement('select'); opt(szSel, szinOpciok(s.szin), A.valt.szin[s.t] ?? '')
    szSel.disabled = !A.e.vanConfig
    szSel.addEventListener('change', () => { if (szSel.value) A.valt.szin[s.t] = szSel.value; else delete A.valt.szin[s.t]; folt.style.background = aktSzin(s.t); valtozasok(); reteg() })
    const rkSel = document.createElement('select'); opt(rkSel, [0, 1, 2, 3].map(r => [r, `${r + 1}. rekesz${r === s.t ? ' (eredeti)' : ''}`]), A.valt.rekesz[s.t] ?? s.t)
    rkSel.disabled = !A.e.vanConfig
    rkSel.addEventListener('change', () => { if (+rkSel.value !== s.t) A.valt.rekesz[s.t] = +rkSel.value; else delete A.valt.rekesz[s.t]; valtozasok() })
    const fuSel = document.createElement('select')
    const alap = s.fuvoka || 0, elso = s.fuvokaElso || alap, [lo, hi] = s.tartomany
    // csak olyan eltolás, amivel a normál és az első rétegi hőfok is a szál tartományán belül marad (az M6211 R = range_high)
    const jo = [-20, -15, -10, -5, 0, 5, 10, 15, 20].filter(d => !alap || (alap + d >= lo && alap + d <= hi && elso + d >= lo && elso + d <= hi))
    opt(fuSel, jo.map(d => [d, alap ? `${alap + d} °C${d ? '' : ' ✓'}` : `${d > 0 ? '+' : ''}${d} °C`]), A.valt.fuvoka[s.t] ?? 0)
    fuSel.title = alap ? `A szál tartománya: ${lo}–${hi} °C` : ''
    fuSel.addEventListener('change', () => { if (+fuSel.value) A.valt.fuvoka[s.t] = +fuSel.value; else delete A.valt.fuvoka[s.t]; valtozasok() })
    racs.append(lab('Szín', szSel), lab('Rekesz', rkSel), lab('Fúvóka', fuSel))
    sor.append(fej, racs); el.appendChild(sor)
  }
}

// ------------------------------------------------------------------ 4. nyomtatás
function nyomtatas() {
  const alap = A.e.asztalHo.length ? Math.max(...A.e.asztalHo) : 0
  const minAsztal = A.e.asztalHo.length ? Math.min(...A.e.asztalHo) : 0
  const asztalJo = [-15, -10, -5, 0, 5, 10, 15].filter(d => !alap || (alap + d <= 110 && minAsztal + d >= 0))  // a CC2 legfeljebb 110 °C
  opt($('#asztal'), asztalJo.map(d => [d, alap ? `${alap + d} °C${d ? ` (${d > 0 ? '+' : ''}${d})` : ' (eredeti)'}` : `${d > 0 ? '+' : ''}${d} °C`]), A.valt.asztal)
  opt($('#hutes'), HUTES_LEHETOSEG.map(p => [p, p === 100 ? '100% (eredeti)' : p + '%']), A.valt.hutes)
  opt($('#sebesseg'), SEBESSEG_LEHETOSEG.map(p => [p, p === 100 ? '100% (eredeti)' : p + '% (lassítás)']), A.valt.sebesseg)
}

// ------------------------------------------------------------------ 5. színváltás rétegnél
/** A rétegnél aktív szál (a már felvett váltásokkal együtt) és a foglalt rekeszek: amit a fájl BÁRHOL használ,
 *  vagy egy már felvett rétegközi váltás célja (egy rekeszben egy orsó van, ezért ezek nem választhatók). */
function retegSzerszamok(retegN) {
  const e = A.e
  const ri = e.retegek.findIndex(r => r.n === retegN)
  let akt = (ri >= 0 ? e.retegek[ri].szerszam : null) ?? e.kezdoSzerszam
  for (const v of [...A.valt.retegValtas].sort((x, y) => x.reteg - y.reteg)) if (v.reteg <= retegN && v.aktEredeti === akt) akt = v.hova
  const foglalt = new Set([e.kezdoSzerszam, ...e.szalak.map(s => s.t), ...e.valtasok.map(v => v.hova), ...A.valt.retegValtas.map(v => v.hova)])
  return { akt, kesobb: foglalt }
}
function uvAlap() {
  const r = A.e.retegek.filter((x, i) => i > 0)
  opt($('#uvReteg'), r.map(x => [x.n, `${x.n}. réteg · Z ${x.z != null ? szam(x.z, 2) : '?'} mm`]), r[Math.floor(r.length / 2)]?.n)
  opt($('#uvSzin'), PALETTA.map(([h, n]) => [h, n]), PALETTA[4][0])
  uvRekeszek(); uvLista()
  const tiltott = !A.e.vanConfig || !A.e.retegek.length
  for (const id of ['#uvReteg', '#uvRekesz', '#uvSzin', '#uvHozzaad']) $(id).disabled = tiltott
}
function uvRekeszek() {
  const n = +$('#uvReteg').value, { akt, kesobb } = retegSzerszamok(n)
  const lista = [0, 1, 2, 3].filter(t => t !== akt && !kesobb.has(t)).map(t => [t, `${t + 1}. rekesz (T${t})`])
  opt($('#uvRekesz'), lista.length ? lista : [['', 'nincs szabad (üres) rekesz']])
  $('#uvHozzaad').disabled = !lista.length || !A.e.vanConfig
}
function uvLista() {
  const el = $('#uvLista'); el.innerHTML = ''
  for (const v of [...A.valt.retegValtas].sort((a, b) => a.reteg - b.reteg)) {
    const sor = document.createElement('div'); sor.className = 'sor'
    sor.innerHTML = `<i class="folt" style="background:${v.szin}"></i><span class="nyujt">${v.reteg}. rétegtől: T${v.aktEredeti} → ${v.hova + 1}. rekesz, ${szinNev(v.szin)}</span>`
    const b = document.createElement('button'); b.className = 'masodik kicsiGomb'; b.textContent = 'Törlés'
    b.addEventListener('click', () => { A.valt.retegValtas = A.valt.retegValtas.filter(x => x !== v); uvLista(); uvRekeszek(); valtozasok(); reteg() })
    sor.appendChild(b); el.appendChild(sor)
  }
}
function uvHozzaad() {
  const rn = +$('#uvReteg').value, hova = $('#uvRekesz').value
  if (hova === '') return
  if (A.valt.retegValtas.some(v => v.reteg === rn)) { uzen('Ennél a rétegnél már van színváltás.'); return }
  const { akt } = retegSzerszamok(rn)
  A.valt.retegValtas.push({ reteg: rn, hova: +hova, szin: $('#uvSzin').value, aktEredeti: akt })
  uvLista(); uvRekeszek(); valtozasok(); reteg()
}

// ------------------------------------------------------------------ 6. változások
function valtKi() {
  const v = A.valt, ki = {}
  if (Object.keys(v.szin).length) ki.szin = v.szin
  if (Object.keys(v.rekesz).length) ki.rekesz = v.rekesz
  if (Object.keys(v.fuvoka).length) ki.fuvoka = v.fuvoka
  if (v.asztal) ki.asztal = v.asztal
  if (v.hutes !== 100) ki.hutes = v.hutes
  if (v.sebesseg !== 100) ki.sebesseg = v.sebesseg
  if (v.retegValtas.length) ki.retegValtas = v.retegValtas.map(({ reteg, hova, szin }) => ({ reteg, hova, szin }))
  // a rétegnél induló szál ugyanaz az anyag: örökli a folytatott szál hőfok-eltolását
  for (const x of v.retegValtas) if (v.fuvoka[x.aktEredeti] && ki.fuvoka?.[x.hova] == null) (ki.fuvoka ??= {})[x.hova] = v.fuvoka[x.aktEredeti]
  return ki
}
function valtozasok() {
  const v = A.valt, lis = []
  for (const [t, c] of Object.entries(v.szin)) lis.push(`T${t} színe: ${szinNev(A.e.szalak.find(s => s.t === +t)?.szin)} → ${szinNev(c)}`)
  for (const [t, r] of Object.entries(v.rekesz)) lis.push(`T${t} → ${r + 1}. rekesz`)
  for (const [t, d] of Object.entries(v.fuvoka)) lis.push(`T${t} fúvóka ${d > 0 ? '+' : ''}${d} °C`)
  if (v.asztal) lis.push(`Asztal ${v.asztal > 0 ? '+' : ''}${v.asztal} °C`)
  if (v.hutes !== 100) lis.push(`Hűtés ${v.hutes}%`)
  if (v.sebesseg !== 100) lis.push(`Sebesség ${v.sebesseg}%`)
  for (const x of v.retegValtas) lis.push(`Színváltás a ${x.reteg}. rétegnél → ${x.hova + 1}. rekesz (${szinNev(x.szin)})`)
  // rekesz-ütközés azonnal
  const celok = A.e.szalak.map(s => v.rekesz[s.t] ?? s.t)
  const hiba = new Set(celok).size !== celok.length ? 'Két szál ugyanarra a rekeszre van állítva.' : ''
  const ul = $('#valtLista'); ul.innerHTML = ''
  for (const s of lis.length ? lis : ['Még nincs változtatás – a fájl változatlanul is menthető vagy küldhető.']) { const li = document.createElement('li'); li.textContent = s; ul.appendChild(li) }
  if (hiba) { const li = document.createElement('li'); li.className = 'cc2Hiba'; li.textContent = '⚠ ' + hiba; ul.appendChild(li) }
  if (lis.length) lis.push('Mentéskor újraszámolva: öblítés, idő, statisztika, beállításblokk, előnézeti kép.')
  for (const id of ['#ment', '#megoszt', '#cc2Kuld']) $(id).disabled = !!hiba || A.fut
  $('#visszaallit').disabled = !lis.length
}

// ------------------------------------------------------------------ 2. rétegek
/** A réteg idx-nél a szál → tényleges szál leképezés (a felvett színváltások szerint). */
function retegTerkep(ri) {
  const m = new Map()
  for (const v of [...A.valt.retegValtas].sort((a, b) => a.reteg - b.reteg)) if (ri + 1 >= v.reteg) m.set(v.aktEredeti, v.hova)
  return t => m.has(t) ? m.get(t) : t
}
function reteg() {
  if (!A.u) return
  const ri = +$('#retegCsuszka').value - 1, seg = A.u.retegek[ri]
  const cv = $('#reteg'), g = cv.getContext('2d')
  const W = cv.width = cv.clientWidth * devicePixelRatio, H = cv.height = cv.clientWidth * devicePixelRatio
  g.fillStyle = '#0f1a25'; g.fillRect(0, 0, W, H)
  const [x0, y0, x1, y1] = A.u.teglalap, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, meret = Math.max(x1 - x0, y1 - y0) + 16
  const sc = W / meret, px = x => (x - cx) * sc + W / 2, py = y => H / 2 - (y - cy) * sc
  const tk = retegTerkep(ri)
  g.lineCap = 'round'; g.lineWidth = Math.max(1, 0.42 * sc)
  // az előző réteg halványan
  if (ri > 0) { g.strokeStyle = '#ffffff14'; g.beginPath(); const p = A.u.retegek[ri - 1]; for (let i = 0; i < p.length; i += 6) { g.moveTo(px(p[i]), py(p[i + 1])); g.lineTo(px(p[i + 2]), py(p[i + 3])) } g.stroke() }
  let utolso = ''
  for (let i = 0; i < (seg?.length ?? 0); i += 6) {
    const sz = seg[i + 5] ? TIPUS_SZIN[seg[i + 5]] : lathato(aktSzin(tk(seg[i + 4])))
    if (sz !== utolso) { g.stroke(); g.strokeStyle = sz; g.beginPath(); utolso = sz }
    g.moveTo(px(seg[i]), py(seg[i + 1])); g.lineTo(px(seg[i + 2]), py(seg[i + 3]))
  }
  g.stroke()
  const r = A.e.retegek[ri]
  $('#retegSzam').textContent = `${ri + 1}. réteg / ${A.u.retegek.length}${r?.z != null ? ' · Z ' + szam(r.z, 2) + ' mm' : ''}`
}

// ------------------------------------------------------------------ előnézeti kép a szerszámpályából
function kepRajz(w, h, terkepFn, szinFn) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h
  const g = cv.getContext('2d')
  const C = Math.cos(Math.PI / 6), S = Math.sin(Math.PI / 6)
  const zs = A.e.retegek.map(r => r.z ?? 0)
  // vetület és határok
  let mnx = 1e9, mny = 1e9, mxx = -1e9, mxy = -1e9
  const P = (x, y, z) => [(x - y) * C, -(x + y) * S - z]
  A.u.retegek.forEach((s, ri) => { const z = zs[ri] ?? 0; for (let i = 0; i < s.length; i += 6 * 7) { const [a, b] = P(s[i], s[i + 1], z); if (a < mnx) mnx = a; if (a > mxx) mxx = a; if (b < mny) mny = b; if (b > mxy) mxy = b } })
  const sc = 0.9 * Math.min(w / (mxx - mnx || 1), h / (mxy - mny || 1)), ox = w / 2 - sc * (mnx + mxx) / 2, oy = h / 2 - sc * (mny + mxy) / 2
  g.lineCap = 'round'; g.lineWidth = Math.max(1, sc * 0.45)
  const n = A.u.retegek.length
  A.u.retegek.forEach((s, ri) => {
    const z = zs[ri] ?? 0, tk = terkepFn(ri), arny = 0.55 + 0.45 * (ri + 1) / n
    let utolso = ''
    for (let i = 0; i < s.length; i += 6) {
      if (s[i + 5] === 1 || s[i + 5] === 2) continue  // támasz és perem nélkül
      const c = hex(szinFn(tk(s[i + 4]))), k = parseInt(c.slice(1), 16)
      const sz = `rgb(${Math.round((k >> 16) * arny)},${Math.round(((k >> 8) & 255) * arny)},${Math.round((k & 255) * arny)})`
      if (sz !== utolso) { g.stroke(); g.strokeStyle = sz; g.beginPath(); utolso = sz }
      const [a, b] = P(s[i], s[i + 1], z), [c2, d] = P(s[i + 2], s[i + 3], z)
      g.moveTo(ox + sc * a, oy + sc * b); g.lineTo(ox + sc * c2, oy + sc * d)
    }
    g.stroke()
  })
  return cv.toDataURL('image/png').split(',')[1]
}

// ------------------------------------------------------------------ mentés / küldés
function b64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s) }
function kiNev(modositott, ujIdo) {
  let alap = A.nev.replace(/\.(gcode|gco|g)$/i, '').replace(/_mod$/, '')
  if (ujIdo) {  // az időrész (pl. _1h58m) frissítése
    const h = Math.floor(ujIdo / 3600), m = Math.round((ujIdo % 3600) / 60)
    alap = alap.replace(/_(\d+d)?(\d+h)?\d+m(?=$|_)/, `_${h ? h + 'h' : ''}${m}m`)
  }
  return (modositott ? alap + '_mod' : alap) + '.gcode'
}
async function kimenet(mod) {
  if (!A.e || A.fut) return
  A.fut = true; valtozasok()
  const halad = $('#vizsHalad'); halad.hidden = false; halad.className = 'megj'; halad.textContent = 'Módosítás…'
  try {
    await new Promise(r => setTimeout(r, 30))
    const v = valtKi(), van = Object.keys(v).length > 0
    let szoveg, ujIdo = null
    if (van) {
      const r = modosit(A.e, v)
      ujIdo = r.idoMp
      let sorok = r.sorok
      if (r.ujKep && A.u && A.e.kepek.length) {
        halad.textContent = 'Előnézeti kép…'; await new Promise(x => setTimeout(x, 10))
        const tk = ri => { const f = retegTerkep(ri); return t => (v.rekesz?.[f(t)] ?? f(t)) }
        const szinVeg = t => r.szin[t] ?? '#808080'
        const kepek = [...new Set(A.e.kepek.filter(k => k.png).map(k => k.w + 'x' + k.h))].map(m => { const [w, h] = m.split('x').map(Number); return { w, h, b64: kepRajz(w, h, tk, szinVeg) } })
        sorok = kepCsere(sorok, kepek)
      }
      szoveg = sorok.join('\n')
    } else szoveg = A.e.sorok.join('\n')
    const bajt = new TextEncoder().encode(szoveg), nev = kiNev(van, ujIdo)
    const F = window.FormaAndroid
    if (!F) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bajt])); a.download = nev; a.click(); halad.textContent = '✅ Letöltve: ' + nev; return }
    halad.textContent = 'Átadás…'
    if (!F.startSave()) throw new Error('Egy előző mentés még folyamatban van.')
    const D = 196608
    for (let o = 0; o < bajt.length; o += D) {
      if (!F.appendSave(b64(bajt.subarray(o, o + D)))) throw new Error('A fájl túl nagy vagy a mentés megszakadt.')
      if ((o / D) % 16 === 15) { halad.textContent = `Átadás… ${Math.round(100 * o / bajt.length)}%`; await new Promise(r => setTimeout(r)) }
    }
    let ok
    if (mod === 'cc2') {
      const rekeszSzerint = /^(3D|Univerzal) Slicer/.test(A.e.generalo) || Object.keys(v.rekesz ?? {}).length > 0 || (v.retegValtas?.length ?? 0) > 0
      // közvetlen feltöltés a CC2-re a szeletelőben megadott IP-címmel (kapcsolódás nélkül, HTTP); indítás a nyomtatón
      let cb = {}; try { cb = JSON.parse(F.cc2Beallitas?.() || '{}') } catch { }
      if (!F.finishCc2 || !cb.ip) { F.finishShare(nev); uzen('Előbb add meg a CC2 IP-címét a szeletelőben (Küldés a CC2-re) – addig a megosztást nyitottam meg.', 7000); ok = true }
      else {
        ok = F.finishCc2(nev, JSON.stringify({ indit: false, ip: cb.ip, kod: cb.kod || '' }))
        if (ok) { halad.className = 'megj'; halad.textContent = `Feltöltés a CC2-re (${cb.ip})…`; vizsgaloCc2 = halad; return }
      }
    } else ok = mod === 'megoszt' ? F.finishShare(nev) : F.finishSave(nev, 'application/octet-stream')
    if (!ok) throw new Error('Nem sikerült.')
    halad.className = 'megj cc2Ok'; halad.textContent = `✅ ${nev}${van ? ' – a módosítások benne vannak' : ''}`
  } catch (e) {
    halad.className = 'megj cc2Hiba'; halad.textContent = '❌ ' + (e.message || String(e))
  } finally { A.fut = false; valtozasok() }
}

// ------------------------------------------------------------------ emulátoros próba (adb --ez autoteszt true)
function autoteszt() {
  try {
    const t0 = performance.now(), e = A.e, kozep = e.retegek[Math.floor(e.retegek.length / 2)]?.n
    const szabad = [0, 1, 2, 3].find(t => !e.szalak.some(s => s.t === t))
    const m = { szin: { [e.szalak[0].t]: '#1E6FD9' }, fuvoka: { [e.szalak[0].t]: 5 }, hutes: 80, sebesseg: 80, retegValtas: szabad != null && kozep ? [{ reteg: kozep, hova: szabad, szin: '#FFFFFF' }] : [] }
    const r = modosit(e, m), e2 = elemez(r.szoveg)
    console.log('VIZSGALO_EREDMENY ' + JSON.stringify({
      retegek: e.retegek.length, szalak: e.szalak.map(s => `T${s.t} ${s.tipus}`), kep: e.kepek.length, beallitasok: e.cfg.ertek.size,
      valtozas: r.valtozasok.length, utanaSzalak: e2.szalak.map(s => `T${s.t} ${s.szin}`), utanaValtas: e2.valtasok.length, ido: [e.ido, e2.ido],
      ms: Math.round(performance.now() - t0),
    }))
  } catch (x) { console.log('VIZSGALO_HIBA ' + (x.message || x)) }
}

// ------------------------------------------------------------------ 7. beállítások
function beallitasok() {
  const e = A.e, el = $('#beallitasok'), q = $('#kereso').value.trim().toLowerCase()
  el.innerHTML = ''
  if (!e.vanConfig) { el.innerHTML = '<small class="megj">A fájl nem tartalmaz beállításblokkot.</small>'; $('#beallDb').textContent = ''; return }
  const csop = new Map()
  for (const [k, v] of e.cfg.ertek) {
    const cim = CIMKEK[k] ?? k
    if (q && !k.toLowerCase().includes(q) && !cim.toLowerCase().includes(q) && !v.toLowerCase().includes(q)) continue
    const c = csoport(k); (csop.get(c) ?? csop.set(c, []).get(c)).push([k, cim, v])
  }
  let db = 0
  for (const nev of ['Szál', 'Rétegek, falak, kitöltés', 'Támasz és perem', 'Sebességek', 'Nyomtató', 'Egyéb', 'G-code sablonok']) {
    const sorok = csop.get(nev); if (!sorok) continue
    sorok.sort((a, b) => (CIMKEK[a[0]] ? 0 : 1) - (CIMKEK[b[0]] ? 0 : 1) || a[1].localeCompare(b[1]))
    const d = document.createElement('details'); if (q || nev === 'Szál') d.open = true
    const s = document.createElement('summary'); s.textContent = `${nev} (${sorok.length})`; d.appendChild(s)
    const dl = document.createElement('dl'); dl.className = 'beallLista'
    for (const [k, cim, v] of sorok) {
      const dt = document.createElement('dt'); dt.textContent = cim; if (cim !== k) dt.title = k
      const dd = document.createElement('dd')
      const lista = listaBont(v).tagok
      let sz = /_gcode$/.test(k) ? v.replace(/\\n/g, '\n') : lista.length > 1 && lista.length <= 4 ? lista.map(x => x.replace(/^"|"$/g, '')).join('  |  ') : v
      if (sz.length > 140) { const teljes = sz; sz = sz.slice(0, 140) + ' …'; dd.addEventListener('click', () => { dd.textContent = teljes; dd.classList.add('teljes') }, { once: true }) }
      dd.textContent = sz
      dl.append(dt, dd); db++
    }
    d.appendChild(dl); el.appendChild(d)
  }
  $('#beallDb').textContent = `${db} beállítás`
}

// ------------------------------------------------------------------ indulás
window.handleBack = () => false
addEventListener('DOMContentLoaded', () => {
  $('#vissza').addEventListener('click', () => window.FormaAndroid?.closeSlicer ? window.FormaAndroid.closeSlicer() : history.back())
  // Androidon az app saját fájlválasztója (a WebView <input type=file>-t nem nyit meg); a választott fájl a receiveFiles-ba érkezik
  $('#nyit').addEventListener('click', () => window.FormaAndroid?.choose ? window.FormaAndroid.choose() : $('#fajlInput').click())
  $('#fajlInput').addEventListener('change', async ev => { const f = ev.target.files[0]; if (f) await betolt(f.name, await f.arrayBuffer()); ev.target.value = '' })
  $('#retegCsuszka').addEventListener('input', reteg)
  $('#asztal').addEventListener('change', ev => { A.valt.asztal = +ev.target.value; valtozasok() })
  $('#hutes').addEventListener('change', ev => { A.valt.hutes = +ev.target.value; valtozasok() })
  $('#sebesseg').addEventListener('change', ev => { A.valt.sebesseg = +ev.target.value; valtozasok() })
  $('#uvReteg').addEventListener('change', uvRekeszek)
  $('#uvHozzaad').addEventListener('click', uvHozzaad)
  $('#visszaallit').addEventListener('click', () => { A.valt = ures(); szalak(); nyomtatas(); uvAlap(); valtozasok(); reteg() })
  $('#ment').addEventListener('click', () => kimenet('ment'))
  $('#megoszt').addEventListener('click', () => kimenet('megoszt'))
  $('#cc2Kuld').addEventListener('click', () => kimenet('cc2'))
window.cc2Esemeny = (json) => {
  let e; try { e = JSON.parse(json) } catch { return }
  const el = vizsgaloCc2; if (!el) return
  if (e.tipus === 'halad') el.textContent = `Feltöltés a CC2-re: ${Math.round(100 * e.kesz / (e.ossz || 1))}%`
  else if (e.tipus === 'feltoltve') { el.className = 'megj cc2Ok'; el.textContent = `✅ Feltöltve a CC2-re: ${e.nev} – a nyomtató kijelzőjén indíthatod.`; vizsgaloCc2 = null }
  else if (e.tipus === 'hiba') { el.className = 'megj cc2Hiba'; el.textContent = '❌ ' + e.uzenet; vizsgaloCc2 = null }
}
  let kt; $('#kereso').addEventListener('input', () => { clearTimeout(kt); kt = setTimeout(beallitasok, 200) })
  addEventListener('resize', () => reteg())
  if (window.FormaAndroid?.slicerReady) window.FormaAndroid.slicerReady()
})
