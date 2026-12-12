// Ciste pomocne funkcije staging provjere (scripts/staging/provjera.mjs). Bez mreze i bez preglednika,
// da ih testovi mogu provjeriti (provjera-lib.test.js).

export const SIMULATION_MARKER = '[SIMULACIJA: tekst nije napisao AI]'
export const SIMULATION_HEADER = 'x-katedra-ai-simulation'
export const PLAN_OPEN = '<!-- PLAN:JSON -->'
export const PLAN_CLOSE = '<!-- /PLAN:JSON -->'
export const AUDIT_OPEN = '<!-- PREGLED:JSON -->'
export const AUDIT_CLOSE = '<!-- /PREGLED:JSON -->'
export const CITATION_OPEN = '<!-- CITATI:JSON -->'
export const CITATION_CLOSE = '<!-- /CITATI:JSON -->'
/** lib/stripe/withdrawal-waiver.js; checkout ga trazi doslovno. */
export const WITHDRAWAL_WAIVER_VERSION = 'uvjeti-s5-2026-11-29'
/** Produkcijska Katedra: provjera stvara projekte i checkout sesije, pa nikad ne ide na produkciju. */
export const PRODUCTION_HOSTS = new Set(['katedra.netlify.app'])

const HELP = `Staging provjera Katedre (docs/release/STAGING.md)

  KATEDRA_STAGING_EMAIL=... KATEDRA_STAGING_PASSWORD=... \\
    node scripts/staging/provjera.mjs --url=https://staging--katedra.netlify.app

Opcije:
  --url=<adresa>        staging adresa (ili KATEDRA_STAGING_URL)
  --poglavlja=<broj>    koliko poglavlja plana pisati (zadano 2, 0 = sva)
  --paket=<kljuc>       Pass za checkout (zadano seminarski)
  --plati-testno        dovrši checkout Stripe testnom karticom 4242 (samo cs_test_ sesija),
                        da projekt dobije Pass i AI koraci prođu; bez toga se plaćanje ne izvodi
  --vidljivo            preglednik s prozorom (zadano bez prozora)
  --pomoc               ova poruka

Lozinka se nikad ne prima kao argument (povijest ljuske): samo iz okoline.`

export function parseArgs(argv, env = {}) {
  const value = (name) => argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
  const chapters = Number(value('poglavlja') ?? 2)
  return {
    help: argv.includes('--pomoc') || argv.includes('--help'),
    url: String(value('url') ?? env.KATEDRA_STAGING_URL ?? '').trim().replace(/\/+$/, ''),
    email: String(env.KATEDRA_STAGING_EMAIL ?? '').trim(),
    password: String(env.KATEDRA_STAGING_PASSWORD ?? ''),
    chapters: Number.isInteger(chapters) && chapters >= 0 ? chapters : 2,
    pass: value('paket') ?? 'seminarski',
    headed: argv.includes('--vidljivo'),
    payTest: argv.includes('--plati-testno'),
  }
}

export function helpText() {
  return HELP
}

/** Smije li provjera na ovu adresu: samo https staging ili lokalni razvoj, nikad produkcija. */
export function checkTargetUrl(raw) {
  let url
  try { url = new URL(raw) } catch { return { ok: false, reason: 'Nedostaje ili je neispravna --url adresa.' } }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (PRODUCTION_HOSTS.has(url.hostname)) return { ok: false, reason: `${url.hostname} je produkcija; provjera radi samo na stagingu.` }
  if (!local && url.protocol !== 'https:') return { ok: false, reason: 'Staging adresa mora biti https.' }
  if (!local && !/staging/i.test(url.hostname)) return { ok: false, reason: 'Adresa ne izgleda kao staging (u imenu hosta nema "staging").' }
  return { ok: true, origin: url.origin }
}

/** Tekst i zavrsni dogadaj iz SSE odgovora /api/chat (Anthropic-kompatibilni okviri). */
export function readChatSse(raw) {
  let text = ''
  let stopped = false
  let errors = 0
  for (const line of String(raw).replace(/\r/g, '').split('\n')) {
    if (!line.startsWith('data:')) continue
    let event
    try { event = JSON.parse(line.slice(5).trim()) } catch { errors += 1; continue }
    if (event?.type === 'content_block_delta' && typeof event.delta?.text === 'string') text += event.delta.text
    if (event?.type === 'message_stop') stopped = true
    if (event?.type === 'error') errors += 1
  }
  return { text, stopped, errors }
}

function jsonBetween(text, open, close) {
  const start = text.indexOf(open)
  const end = text.indexOf(close)
  if (start < 0 || end < start) return null
  try { return JSON.parse(text.slice(start + open.length, end).trim()) } catch { return null }
}

export function checkPlan(text) {
  const plan = jsonBetween(text, PLAN_OPEN, PLAN_CLOSE)
  if (!plan || !Array.isArray(plan.chapters)) return { ok: false, detail: 'Plan nije PLAN:JSON s poglavljima.' }
  const chapters = plan.chapters.filter((chapter) => chapter && typeof chapter.title === 'string' && chapter.title.trim())
  if (chapters.length < 2) return { ok: false, detail: 'Plan ima manje od dva poglavlja.' }
  return { ok: true, plan: { ...plan, chapters }, detail: `${chapters.length} poglavlja` }
}

/** Kljucevi autor (godina) koje nacrt smije citirati: isti oblik kao u uputi modelu (source-context.ts). */
export function allowedCitationKeys(sources) {
  const keys = new Set()
  for (const source of sources) {
    const families = String(source.authors ?? '').split(';').map((part) => part.split(',')[0].trim()).filter(Boolean)
    if (!families.length || !/^\d{4}/.test(String(source.year ?? ''))) continue
    const key = families.length > 3 ? `${families[0]} i sur.` : families.length === 1 ? families[0] : `${families.slice(0, -1).join(', ')} i ${families[families.length - 1]}`
    keys.add(`${key} (${String(source.year).slice(0, 4)})`)
  }
  return keys
}

export function checkChapter(text, sources) {
  if (!text.startsWith(SIMULATION_MARKER)) return { ok: false, detail: 'Nacrt ne počinje oznakom simulacije.' }
  const words = text.replace(SIMULATION_MARKER, '').split(/\s+/).filter(Boolean).length
  const allowed = allowedCitationKeys(sources)
  const cited = [...text.matchAll(/\((?:usp\. )?([^()]+?), ((?:1[5-9]|20)\d{2})(?:, str\. [^)]+)?\)/g)].map((match) => `${match[1]} (${match[2]})`)
  const foreign = cited.filter((key) => !allowed.has(key))
  if (foreign.length) return { ok: false, detail: `Citat izvan popisa izvora: ${[...new Set(foreign)].join('; ')}` }
  return { ok: true, detail: `${words} riječi, ${cited.length} citata` }
}

export function checkCitationCheck(text) {
  const data = jsonBetween(text, CITATION_OPEN, CITATION_CLOSE)
  if (!data || !Array.isArray(data.findings)) return { ok: false, detail: 'Provjera citata nije CITATI:JSON.' }
  return { ok: true, detail: `${data.findings.length} nalaza` }
}

export function checkReview(text) {
  const data = jsonBetween(text, AUDIT_OPEN, AUDIT_CLOSE)
  if (!data || !Array.isArray(data.findings)) return { ok: false, detail: 'Završni pregled nije PREGLED:JSON.' }
  return { ok: true, detail: `${data.findings.length} nalaza` }
}

export function checkMarkedText(text) {
  return text.startsWith(SIMULATION_MARKER) ? { ok: true, detail: `${text.length} znakova` } : { ok: false, detail: 'Tekst ne počinje oznakom simulacije.' }
}

/** Stripe checkout adresa: testni nacin ima cs_test_ sesiju, zivi cs_live_. */
export function checkoutMode(url) {
  const value = String(url ?? '')
  if (/\/cs_live_/.test(value)) return 'live'
  if (/\/cs_test_/.test(value)) return 'test'
  return 'unknown'
}

/** Poveznica za predaju u Lekti nosi isti projekt. */
export function checkLektaLink(href, projectId) {
  let url
  try { url = new URL(href) } catch { return { ok: false, detail: 'Poveznica na Lektu nije valjana adresa.' } }
  if (!/lekta/i.test(url.hostname)) return { ok: false, detail: `Poveznica ne vodi na Lektu (${url.hostname}).` }
  if (url.searchParams.get('project') !== projectId) return { ok: false, detail: 'Poveznica na Lektu ne nosi ID ovog projekta.' }
  return { ok: true, detail: url.origin }
}

/** Struktura DOCX paketa: obvezni dijelovi i ocekivani tekst u tijelu dokumenta. */
export async function checkDocx(buffer, expectedText, JSZip) {
  let zip
  try { zip = await JSZip.loadAsync(buffer) } catch { return { ok: false, detail: 'Datoteka nije ZIP paket.' } }
  const missing = ['[Content_Types].xml', '_rels/.rels', 'word/document.xml'].filter((name) => !zip.file(name))
  if (missing.length) return { ok: false, detail: `Nedostaju dijelovi: ${missing.join(', ')}` }
  const types = await zip.file('[Content_Types].xml').async('string')
  if (!types.includes('wordprocessingml.document.main+xml')) return { ok: false, detail: 'Content types ne opisuju Word dokument.' }
  const document = await zip.file('word/document.xml').async('string')
  if (!document.includes('<w:body')) return { ok: false, detail: 'word/document.xml nema tijelo.' }
  const plain = document.replace(/<[^>]+>/g, '')
  if (expectedText && !plain.includes(expectedText)) return { ok: false, detail: 'Upisani tekst nije u dokumentu.' }
  return { ok: true, detail: `${Object.keys(zip.files).length} dijelova` }
}

/**
 * Izvori s potpisanom presudom "da" iz odgovora probira (okvir `katedra_source_verdicts`), u obliku snimke za /api/chat:
 * token ide uz izvor, izvori bez "da" ispadaju. `verdicts` je broj presuda u okviru (0 kad okvira nema).
 */
export function screenedSources(raw, sources) {
  let frame = null
  for (const line of String(raw).replace(/\r/g, '').split('\n')) {
    if (!line.startsWith('data:')) continue
    try {
      const event = JSON.parse(line.slice(5).trim())
      if (event?.type === 'katedra_source_verdicts' && Array.isArray(event.verdicts)) frame = event
    } catch { /* drugi okviri */ }
  }
  if (!frame) return { verdicts: 0, sources: [] }
  const yes = new Map(frame.verdicts.filter((row) => row.verdict === 'yes' && typeof row.token === 'string').map((row) => [row.id, row.token]))
  return { verdicts: frame.verdicts.length, sources: sources.filter((source) => yes.has(source.id)).map((source) => ({ ...source, screening: { token: yes.get(source.id) } })) }
}

/** Izvori iz otkrivanja (SourceCandidate) u obliku snimke rukopisa za /api/chat. */
export function sourcesFromCandidates(candidates, max = 3) {
  return (Array.isArray(candidates) ? candidates : []).slice(0, max).map((candidate) => ({
    id: String(candidate.id),
    title: String(candidate.title ?? '').slice(0, 900),
    authors: (Array.isArray(candidate.authors) ? candidate.authors : []).map((author) => [author.family, author.given].filter(Boolean).join(', ')).filter(Boolean).join('; ').slice(0, 900),
    year: candidate.year ? String(candidate.year) : '',
    ...(candidate.abstract ? { abstract: String(candidate.abstract).slice(0, 2_000) } : {}),
    origin: 'registry',
    verified: true,
  }))
}

export const FALLBACK_SOURCES = [
  { id: 'staging-1', title: 'Simulirani izvor za staging', authors: 'Horvat, Ana', year: '2020', abstract: 'Izmišljeni sažetak samo za staging provjeru toka.', origin: 'student', verified: false },
  { id: 'staging-2', title: 'Drugi simulirani izvor', authors: 'Kovač, Ivo; Babić, Marta', year: '2018', origin: 'student', verified: false },
]

/** Ispis koraka i izlazni kod: zeleno samo kad nema nijednog FAIL. */
export function summarize(results) {
  const lines = results.map((result) => `${result.status.padEnd(4)}  ${result.step}${result.detail ? `: ${result.detail}` : ''}`)
  const failed = results.filter((result) => result.status === 'FAIL').length
  lines.push('', failed ? `CRVENO: ${failed} od ${results.length} koraka nije prošlo.` : `ZELENO: svih ${results.length} koraka prošlo (SKIP se ne broji kao kvar).`)
  return { text: lines.join('\n'), exitCode: failed ? 1 : 0 }
}
