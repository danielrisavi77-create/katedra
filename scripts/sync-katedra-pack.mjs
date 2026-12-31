// Jedini izvor je Lektin dist-packs/katedra-pack.json. Bez --write samo pregled.
import { readFile, writeFile, rename, mkdtemp, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const root = fileURLToPath(new URL('../', import.meta.url))
const id = value => typeof value === 'string' && value.trim().length > 0
function index(rows, count, label) {
  if (!Array.isArray(rows) || !rows.length || rows.length !== count) throw Error('Neispravan broj: ' + label)
  const map = new Map()
  for (const row of rows) {
    if (!id(row?.id) || map.has(row.id)) throw Error('Neispravan ili ponovljen ID: ' + row?.id)
    map.set(row.id, row)
  }
  return map
}
export function validatePack(pack) {
  if (pack?.meta?.schemaVersion !== 1) throw Error('Nepoznata shema')
  const units = index(pack.units, pack.meta.counts?.units, 'units')
  const profiles = index(pack.profiles, pack.meta.counts?.profiles, 'profiles')
  for (const u of units.values()) {
    if (!id(u.name) || !Array.isArray(u.profiles) || new Set(u.profiles).size !== u.profiles.length ||
        u.profiles.some(key => profiles.get(key)?.unitId !== u.id)) throw Error('Neispravna jedinica: ' + u.id)
  }
  for (const p of profiles.values()) {
    if (!id(p.label) || !units.get(p.unitId)?.profiles.includes(p.id) || !['partial', 'verified'].includes(p.status) ||
        (p.workTypes != null && (!Array.isArray(p.workTypes) || !p.workTypes.every(id))) ||
        (p.citation != null && !id(p.citation))) throw Error('Neispravan profil: ' + p.id)
    for (const key of ['word', 'page', 'char']) {
      const lo = p[key+'Min'], hi = p[key+'Max']
      if ([lo,hi].some(n => n != null && (!Number.isFinite(n) || n < 0)) ||
          (lo != null && hi != null && lo > hi)) throw Error('Neispravan raspon: ' + p.id)
    }
  }
  return profiles
}

export function changes(before, after) {
  const added = [], removed = [], changed = []
  for (const [key, p] of after) {
    const old = before.get(key)
    if (!old) added.push(key)
    else {
      const fields = [...new Set([...Object.keys(p), ...Object.keys(old)])].filter(k => !isDeepStrictEqual(p[k],old[k]))
      if (fields.length) changed.push({ id:key, fields })
    }
  }
  for (const key of before.keys()) if (!after.has(key)) removed.push(key)
  return { added, removed, changed }
}

async function main(args) {
  const src = args.find(arg => !arg.startsWith('--')) || resolve(root,'../Lekta/dist-packs/katedra-pack.json')
  const url = /^https:\/\//.test(src)
  let raw, revision
  if (url) {
    const response = await fetch(src, { signal: AbortSignal.timeout(30000) })
    if (!response.ok) throw Error('Lekta HTTP ' + response.status)
    raw = await response.text()
    revision = src.match(/\/([0-9a-f]{40})\//)?.[1]
  } else {
    raw = await readFile(src,'utf8')
    const git = (...params) => execFileSync('git',['-C',dirname(resolve(src)),...params],{ encoding:'utf8' }).trim()
    const path = relative(git('rev-parse','--show-toplevel'),resolve(src))
    revision = git('rev-parse','HEAD')
    if (git('rev-parse',revision+':'+path) !== git('hash-object',resolve(src))) throw Error('Lektin paket ima nepotvrđene promjene')
  }
  const pack = JSON.parse(raw)
  const dest = join(root,'public/katedra-pack.json')
  const old = await readFile(dest,'utf8')
  const delta = changes(validatePack(JSON.parse(old)),validatePack(pack))
  const substantive = delta.changed.filter(x => x.fields.some(f => !['verifiedAt','sources'].includes(f)))
  console.log(pack.meta.counts,{ added:delta.added.length, removed:delta.removed.length, changed:delta.changed.length, substantive })
  if (args.includes('--json')) console.log(JSON.stringify(delta))
  if (!args.includes('--write') && !args.includes('--check')) return
  if (!revision) throw Error('Za objavu treba verzionirani izvor')
  if (delta.removed.length && !args.includes('--allow-removal')) throw Error('Pregledaj uklonjene profile prije --allow-removal')
  const digest = createHash('sha256').update(raw).digest('hex')
  const facts = '// Generira scripts/sync-katedra-pack.mjs iz Lektine projekcije.\n' +
    'export const PACK_UNIT_COUNT = '+pack.units.length+'\nexport const PACK_PROFILE_COUNT = '+pack.profiles.length+
    "\nexport const PACK_REVISION = '"+revision+"'\nexport const PACK_SHA256 = '"+digest+"'\n"
  const factsPath = join(root,'lib/academic/pack-facts.ts')
  if (args.includes('--check')) {
    if (old !== raw || await readFile(factsPath,'utf8') !== facts) throw Error('Paket nije sinkroniziran')
    return
  }
  const tmp = await mkdtemp(join(root,'.sync-'))
  try {
    await writeFile(join(tmp,'pack'),raw)
    await writeFile(join(tmp,'facts'),facts)
    await rename(join(tmp,'pack'),dest)
    await rename(join(tmp,'facts'),factsPath)
  } finally { await rm(tmp,{recursive:true,force:true}) }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2))
