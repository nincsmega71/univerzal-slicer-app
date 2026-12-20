// A szeletelő képernyő összeállítása az app assets mappájába
import * as esbuild from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'

const KI = path.resolve('../app/src/main/assets/szeletel')
fs.rmSync(KI, { recursive: true, force: true })
fs.mkdirSync(KI, { recursive: true })
const kozos = { bundle: true, format: 'esm', platform: 'browser', target: ['chrome100'], minify: true, legalComments: 'none', external: ['node:*'], logLevel: 'info' }
await esbuild.build({ ...kozos, entryPoints: { fo: 'src/fo.js', vizsgalo: 'src/vizsgalo.js', nyomtato: 'src/nyomtato.js' }, outdir: KI })
await esbuild.build({ ...kozos, entryPoints: { munkas: 'src/munkas.js' }, outdir: KI, splitting: true, chunkNames: 'r-[hash]' })
fs.copyFileSync('node_modules/three-slicer/engine/src/slicer_core.wasm', path.join(KI, 'slicer_core.wasm'))
fs.copyFileSync('src/szeletel.css', path.join(KI, 'szeletel.css'))
fs.copyFileSync('szeletel.html', path.resolve('../app/src/main/assets/szeletel.html'))
fs.copyFileSync('vizsgalo.html', path.resolve('../app/src/main/assets/vizsgalo.html'))
fs.copyFileSync('nyomtato.html', path.resolve('../app/src/main/assets/nyomtato.html'))
fs.cpSync('gepek', path.join(KI, 'gepek'), { recursive: true })  // beépített gépcsomagok (eszkozok/gepcsomag.mjs)
for (const f of ['LICENSE.txt', 'THIRD-PARTY-NOTICES.md']) fs.copyFileSync('node_modules/three-slicer/' + f, path.join(KI, 'three-slicer-' + f))
if (fs.existsSync('cc2_profilok.json')) fs.copyFileSync('cc2_profilok.json', path.join(KI, 'cc2_profilok.json'))
if (fs.existsSync('filamentek.json')) fs.copyFileSync('filamentek.json', path.join(KI, 'filamentek.json'))  // SpoolmanDB (MIT) – a CC2-Távvezérlő appal közös
for (const f of fs.readdirSync(KI)) console.log(String(fs.statSync(path.join(KI, f)).size).padStart(9), f)
