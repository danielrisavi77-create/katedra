// Sinkronizira Lektinu projekciju pravila (dist-packs/katedra-pack.json) u public/katedra-pack.json.
// Lekta je jedini izvor profila; Katedra ih samo čita (PRODUCT_CONSTITUTION §3).
// Upotreba: node scripts/sync-katedra-pack.mjs [putanja-ili-url]
import { readFile, writeFile } from 'node:fs/promises'

const DEFAULT_URL = 'https://raw.githubusercontent.com/danielrisavi77-create/lekta/master/dist-packs/katedra-pack.json'
const source = process.argv[2] || DEFAULT_URL
const raw = /^https?:\/\//.test(source) ? await (await fetch(source)).text() : await readFile(source, 'utf8')
const pack = JSON.parse(raw)
if (!Array.isArray(pack.profiles) || pack.profiles.length < 100) throw new Error(`Neispravan pack: ${pack.profiles?.length ?? 0} profila`)
await writeFile(new URL('../public/katedra-pack.json', import.meta.url), JSON.stringify(pack, null, 2) + '\n')
console.log(`katedra-pack: ${pack.profiles.length} profila, ${pack.units?.length ?? 0} jedinica`)
