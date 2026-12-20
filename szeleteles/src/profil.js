// OrcaSlicer-családú profilok (machine / process / filament) öröklődésének feloldása.
// Közös a gépcsomag-építő eszközzel (eszkozok/gepcsomag.mjs) és az app későbbi profil-letöltésével.
// Egy profil gyakran csak néhány értéket ír felül; a többit az `inherits` szülőtől kapja (rekurzívan).

const META = new Set(['inherits', 'from', 'instantiation', 'setting_id', 'is_custom_defined', 'version', 'renamed_from', 'description'])

/** Profilok név szerinti indexe: [{...json}] → Map(név → json). Azonos névnél az utolsó nyer. */
export function profilIndex(lista) {
  const m = new Map()
  for (const p of lista) if (p && typeof p.name === 'string') m.set(p.name, p)
  return m
}

/** Feloldott profil: a szülőlánc mezői, a gyerek felülírásaival. Körkörös hivatkozás ellen védett. */
export function feloldott(index, nev, gyorsito = new Map(), ut = new Set()) {
  if (gyorsito.has(nev)) return gyorsito.get(nev)
  const p = index.get(nev)
  if (!p) return null
  if (ut.has(nev)) throw new Error('körkörös öröklés: ' + [...ut, nev].join(' → '))
  ut.add(nev)
  const szulo = p.inherits ? feloldott(index, p.inherits, gyorsito, ut) : null
  ut.delete(nev)
  const ki = { ...(szulo || {}) }
  for (const [k, v] of Object.entries(p)) if (!META.has(k)) ki[k] = v
  ki.name = p.name
  gyorsito.set(nev, ki)
  return ki
}

/** Megjeleníthető (példányosítható) profil-e. */
export const peldany = p => String(p?.instantiation ?? 'false') === 'true'

/**
 * Illik-e a profil a géphez: compatible_printers (névlista), különben compatible_printers_condition
 * (pl. printer_notes=~ /MK4S/ and nozzle_diameter[0]==0.4), különben mindenhez.
 * gep: a feloldott gépprofil (vagy csak a neve – akkor a feltételt nem tudjuk kiértékelni, igaznak vesszük).
 */
export function illik(profil, gep) {
  const nev = typeof gep === 'string' ? gep : gep?.name
  const cp = profil.compatible_printers
  if (Array.isArray(cp) && cp.length) return cp.includes(nev)
  const f = String(profil.compatible_printers_condition ?? '').trim()
  if (!f || typeof gep === 'string') return true
  try { return !!feltetel(f, gep) } catch { return false }
}

/** Orca/PrusaSlicer feltétel-kifejezés kiértékelése a gépprofil változóival. */
export function feltetel(kif, valtozok) {
  const t = []
  const re = /\s*(\/(?:\\.|[^/])*\/|"(?:\\.|[^"])*"|=~|!~|==|!=|<=|>=|<|>|\(|\)|\[|\]|!|and\b|or\b|not\b|true\b|false\b|-?\d+(?:\.\d+)?|[A-Za-z_][A-Za-z0-9_]*)/y
  let m; re.lastIndex = 0
  while (re.lastIndex < kif.length) { m = re.exec(kif); if (!m) { if (/^\s*$/.test(kif.slice(re.lastIndex))) break; throw new Error('feltétel: ' + kif.slice(re.lastIndex)) } t.push(m[1]) }
  let i = 0
  const nez = () => t[i], vesz = () => t[i++]
  const ertekOf = v => { const n = parseFloat(v); return Number.isFinite(n) && String(v).trim() !== '' && !isNaN(v) ? n : v }
  function elemi() {
    const x = vesz()
    if (x === '(') { const v = vagy(); vesz(); return v }
    if (x === '!' || x === 'not') return !elemi()
    if (x === 'true') return true
    if (x === 'false') return false
    if (x[0] === '"') return x.slice(1, -1)
    if (x[0] === '/') return new RegExp(x.slice(1, -1))
    if (/^-?\d/.test(x)) return parseFloat(x)
    let v = valtozok[x]
    if (nez() === '[') { vesz(); const k = elemi(); vesz(); v = Array.isArray(v) ? v[k] : v }
    else if (Array.isArray(v)) v = v[0]
    return v == null ? '' : ertekOf(v)
  }
  function hasonlit() {
    let a = elemi()
    const op = nez()
    if (['=~', '!~', '==', '!=', '<', '>', '<=', '>='].includes(op)) {
      vesz(); const b = elemi()
      switch (op) {
        case '=~': return b instanceof RegExp && b.test(String(a))
        case '!~': return !(b instanceof RegExp && b.test(String(a)))
        case '==': return typeof a === 'number' || typeof b === 'number' ? Math.abs(+a - +b) < 1e-9 : String(a) === String(b)
        case '!=': return typeof a === 'number' || typeof b === 'number' ? Math.abs(+a - +b) >= 1e-9 : String(a) !== String(b)
        case '<': return +a < +b
        case '>': return +a > +b
        case '<=': return +a <= +b
        case '>=': return +a >= +b
      }
    }
    return a
  }
  function es() { let v = hasonlit(); while (nez() === 'and') { vesz(); const w = hasonlit(); v = v && w } return v }
  function vagy() { let v = es(); while (nez() === 'or') { vesz(); const w = es(); v = v || w } return v }
  const v = vagy()
  return v
}

/** Szám az Orca-értékből (sokszor szöveges tömb): ertek(["0.4"]) → 0.4; idx: extruder/filament sorszáma. */
export function ertek(v, idx = 0) {
  const x = Array.isArray(v) ? (v[idx] ?? v[0]) : v
  const n = parseFloat(x)
  return Number.isFinite(n) ? n : x
}

/** Asztal-befoglaló a printable_area-ból (["0x0","256x0",…]) → {x0,y0,x1,y1,szel,mely}. */
export function asztalMeret(printableArea) {
  const pts = (Array.isArray(printableArea) ? printableArea : String(printableArea || '').split(','))
    .map(s => String(s).split('x').map(Number)).filter(p => p.length === 2 && p.every(Number.isFinite))
  if (!pts.length) return null
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  return { x0, y0, x1, y1, szel: x1 - x0, mely: y1 - y0 }
}
