#!/usr/bin/env node
// Staging provjera Katedre od pocetka do kraja (docs/release/STAGING.md). Pravilo vlasnika 2026-12-11:
// API kljucevi tek nakon zelenog staginga. Provjera ide na staging sa simuliranim AI-jem i ispisuje
// PASS, FAIL ili SKIP po koraku; izlazni kod je 0 samo kad nema nijednog FAIL.
//
//   KATEDRA_STAGING_EMAIL=... KATEDRA_STAGING_PASSWORD=... node scripts/staging/provjera.mjs --url=https://staging--katedra.netlify.app
//
// Koraci: zdravlje, prijava, novi projekt, izvori, autopilot (plan, poglavlja, citati, sazetak, pregled,
// izjava) kroz /api/chat sa simulacijom, Word izvoz i struktura DOCX-a, poveznica za predaju u Lekti,
// Pass checkout u Stripe testnom nacinu (samo stvaranje sesije, bez placanja) i brisanje testnog projekta.
// Lozinka i kolacici se nikad ne ispisuju.
import { randomUUID } from 'node:crypto'

import {
  checkChapter, checkCitationCheck, checkDocx, checkLektaLink, checkMarkedText, checkoutMode, checkPlan, checkReview, checkTargetUrl,
  FALLBACK_SOURCES, helpText, parseArgs, readChatSse, screenedSources, SIMULATION_HEADER, sourcesFromCandidates, summarize, WITHDRAWAL_WAIVER_VERSION,
} from './provjera-lib.mjs'

const options = parseArgs(process.argv.slice(2), process.env)
if (options.help) {
  console.log(helpText())
  process.exit(0)
}
const target = checkTargetUrl(options.url)
if (!target.ok) {
  console.error(`FAIL  postavke: ${target.reason}`)
  process.exit(2)
}
if (!options.email || !options.password) {
  console.error('FAIL  postavke: postavi KATEDRA_STAGING_EMAIL i KATEDRA_STAGING_PASSWORD (testni račun na stagingu).')
  process.exit(2)
}

const BASE = target.origin
const TOPIC = `Staging provjera ${new Date().toISOString().slice(0, 10)} ${randomUUID().slice(0, 8)}`
const EDITOR_TEXT = `Staging odlomak za izvoz ${randomUUID().slice(0, 8)}.`
const results = []
const record = (step, status, detail = '') => {
  results.push({ step, status, detail })
  console.log(`${status.padEnd(4)}  ${step}${detail ? `: ${detail}` : ''}`)
}

const { chromium } = await import('playwright')
const JSZip = (await import('jszip')).default

async function launch() {
  // Sistemski Chrome kad postoji, inace Playwrightov Chromium.
  try {
    return await chromium.launch({ channel: 'chrome', headless: !options.headed })
  } catch {
    return chromium.launch({ headless: !options.headed })
  }
}

const browser = await launch()
const context = await browser.newContext({ acceptDownloads: true })
const page = await context.newPage()
const pageErrors = []
page.on('pageerror', (error) => pageErrors.push(String(error).slice(0, 200)))
const stateBodies = []
page.on('request', (request) => {
  if (new URL(request.url()).pathname === '/api/state' && request.method() === 'PUT') {
    try { stateBodies.push(JSON.parse(request.postData() || '{}')) } catch { /* nije JSON */ }
  }
})

// API pozivi dijele kolacice prijave; Origin je obvezan za izmjene (lib/http/request-origin.js).
const api = (method, path, data) => context.request.fetch(`${BASE}${path}`, {
  method,
  headers: { origin: BASE, 'content-type': 'application/json' },
  ...(data === undefined ? {} : { data: JSON.stringify(data) }),
  timeout: 120_000,
})

async function step(name, fn) {
  try {
    const outcome = await fn()
    if (outcome?.skip) record(name, 'SKIP', outcome.skip)
    else record(name, 'PASS', outcome?.detail ?? '')
    return outcome
  } catch (error) {
    record(name, 'FAIL', error instanceof Error ? error.message : String(error))
    return null
  }
}

async function chat(task, contextData, check) {
  const response = await api('POST', '/api/chat', { projectId, task, context: contextData })
  const raw = await response.text()
  if (response.status() === 402) throw new Error('402: testni račun nema Pass ili saldo za AI (vidi STAGING.md, korak testnog računa).')
  if (response.status() !== 200) throw new Error(`HTTP ${response.status()}: ${raw.slice(0, 200)}`)
  if (response.headers()[SIMULATION_HEADER] !== 'active') throw new Error('Odgovor nije iz simuliranog providera (nema zaglavlja simulacije). Zaustavi staging: možda zove pravi AI.')
  const sse = readChatSse(raw)
  if (!sse.stopped) throw new Error('Tok nije završio događajem message_stop.')
  if (sse.errors) throw new Error('Tok sadrži neispravne ili greške događaje.')
  const verdict = check(sse.text)
  if (!verdict.ok) throw new Error(verdict.detail)
  return { text: sse.text, raw, verdict, detail: `${verdict.detail}; model ${response.headers()['x-katedra-model'] ?? '?'}` }
}

let projectId = ''
let sources = FALLBACK_SOURCES
let plan = null
const proposed = {}

try {
  await step('zdravlje', async () => {
    for (const path of ['/', '/prijava']) {
      const response = await context.request.get(`${BASE}${path}`)
      if (response.status() !== 200) throw new Error(`${path} vraća HTTP ${response.status()}`)
    }
    const anonymous = await context.request.get(`${BASE}/api/state?projectId=${randomUUID()}`)
    if (anonymous.status() !== 401) throw new Error(`/api/state bez prijave vraća ${anonymous.status()}, očekivano 401`)
    return { detail: 'stranice 200, API bez prijave 401' }
  })

  const signedIn = await step('prijava', async () => {
    await page.goto(`${BASE}/prijava?redirect=/pisi`, { waitUntil: 'domcontentloaded' })
    await page.locator('input[type="email"]').fill(options.email)
    await page.locator('input[type="password"]').fill(options.password)
    await page.getByRole('button', { name: /Prijavi se/i }).click()
    await page.waitForURL(/\/pisi(?:\?|$)/, { timeout: 30_000 })
    return { detail: 'prijavljen u /pisi' }
  })

  if (signedIn) {
    await step('novi projekt', async () => {
      const newWork = page.getByRole('button', { name: /Novi rad/i })
      // /pisi najprije prikazuje zaslon ucitavanja (.pis-boot) dok se rukopis ne inicijalizira; tek
      // nakon njega se zna je li onboarding (gumb "Novi rad") ili vec otvoren projekt.
      await page.locator('.pis-boot').waitFor({ state: 'detached', timeout: 30_000 })
      if (await newWork.isVisible().catch(() => false)) {
        await newWork.click()
        await page.getByRole('button', { name: /Seminarski/i }).click()
        await page.getByLabel(/Fakultet ili ustanova/i).fill('FPZG')
        await page.getByRole('button', { name: /Dalje/i }).click()
        await page.getByRole('button', { name: /Imam temu/i }).click()
        await page.getByRole('button', { name: /Dalje/i }).click()
        await page.getByLabel(/Tema rada/i).fill(TOPIC)
        await page.getByRole('button', { name: /Dalje/i }).click()
        await page.getByRole('button', { name: /Otvori projekt/i }).click()
        await page.getByRole('button', { name: /Nastavi u projektu/i }).click().catch(() => {})
        await page.getByRole('button', { name: /Nastavi pisati/i }).click().catch(() => {})
      }
      const deadline = Date.now() + 30_000
      while (!projectId && Date.now() < deadline) {
        projectId = String(stateBodies.at(-1)?.projectId ?? '')
        if (!projectId) await page.waitForTimeout(500)
      }
      if (!projectId) throw new Error('Projekt nije spremljen na račun (nema PUT /api/state).')
      const state = await api('GET', `/api/state?projectId=${encodeURIComponent(projectId)}`)
      if (state.status() !== 200) throw new Error(`GET /api/state vraća ${state.status()}`)
      return { detail: `projekt ${projectId.slice(0, 8)}…` }
    })
  }

  if (projectId) {
    await step('izvori (otkrivanje)', async () => {
      const response = await api('POST', '/api/sources/discover', { projectId, topic: 'populizam u hrvatskoj politici', discipline: 'drustvene', workType: 's', limit: 10 })
      if (response.status() === 404) return { skip: 'ruta /api/sources/discover ne postoji na ovom deployu' }
      const body = await response.json().catch(() => ({}))
      if (response.status() !== 200) throw new Error(`HTTP ${response.status()}: ${String(body.error ?? '').slice(0, 160)}`)
      const found = sourcesFromCandidates(body.candidates)
      if (!found.length) throw new Error('Otkrivanje nije vratilo nijednog kandidata.')
      sources = found
      return { detail: `${body.candidates.length} kandidata, ${found.length} u radu` }
    })

    let checkoutUrl = ''
    await step('Pass checkout (Stripe testni način)', async () => {
      const response = await api('POST', '/api/checkout', {
        projectId, package: options.pass, topic: TOPIC, lockConfirmation: true, withdrawalWaiver: true, withdrawalWaiverVersion: WITHDRAWAL_WAIVER_VERSION,
      })
      const body = await response.json().catch(() => ({}))
      if (response.status() !== 200) throw new Error(`HTTP ${response.status()}: ${String(body.error ?? body.code ?? '').slice(0, 160)}`)
      const mode = checkoutMode(body.url)
      if (mode === 'live') throw new Error('STRIPE ŽIVI KLJUČ NA STAGINGU: sesija je cs_live_. Odmah zamijeni STRIPE_SECRET_KEY testnim ključem za granu staging.')
      if (mode !== 'test') throw new Error('Checkout adresa nije prepoznata kao Stripe testna sesija (cs_test_).')
      checkoutUrl = body.url
      return { detail: 'sesija cs_test_ stvorena' }
    })

    await step('Pass aktivacija testnom karticom', async () => {
      if (!options.payTest) return { skip: 'bez --plati-testno; AI koraci tada traže Pass koji projekt već ima' }
      if (checkoutMode(checkoutUrl) !== 'test') throw new Error('Nema testne checkout sesije; ne plaćam.')
      await page.goto(checkoutUrl, { waitUntil: 'domcontentloaded' })
      await page.locator('input[autocomplete="cc-number"], input[name="cardNumber"]').first().fill('4242424242424242')
      await page.locator('input[autocomplete="cc-exp"], input[name="cardExpiry"]').first().fill('12/34')
      await page.locator('input[autocomplete="cc-csc"], input[name="cardCvc"]').first().fill('123')
      const name = page.locator('input[autocomplete="cc-name"], input[name="billingName"]').first()
      if (await name.count()) await name.fill('Katedra Staging')
      await page.getByRole('button', { name: /Pay|Plati|Plać/i }).click()
      await page.waitForURL(/\/pisi\?placeno=1/, { timeout: 90_000 })
      // Pass nastaje tek webhookom; kratko pricekaj da Stripe isporuci dogadaj.
      await page.waitForTimeout(5_000)
      return { detail: 'testno plaćanje 4242 dovršeno, Pass čeka webhook' }
    })

    const manuscript = (sections) => ({ title: TOPIC, workType: 's', sections, sources, meta: { institution: 'FPZG' } })
    const baseSections = [
      { id: 'uvod', title: '1. Uvod', kind: 'chapter', text: '' },
      { id: 'razrada', title: '2. Razrada', kind: 'chapter', text: '' },
      { id: 'zakljucak', title: '3. Zaključak', kind: 'conclusion', text: '' },
    ]

    // Probir relevantnosti (odluka vlasnika 2026-12-12): server koristi samo izvore s potpisanom presudom "da" za temu
    // rada (naslov), pa plan i poglavlja bez ovog koraka dobivaju 409. Izvori bez "da" ne idu dalje.
    await step('izvori: probir relevantnosti (potpisane presude)', async () => {
      const candidates = sources.map((source) => ({ id: source.id, title: source.title.slice(0, 300), ...(Number(source.year) ? { year: Number(source.year) } : {}), ...(source.origin === 'student' ? { origin: 'student' } : {}) }))
      const result = await chat({ kind: 'source_screen' }, { manuscript: manuscript(baseSections), sourceScreen: { topic: TOPIC, candidates } }, () => ({ ok: true, detail: 'odgovor probira' }))
      const kept = screenedSources(result.raw, sources)
      if (!kept.verdicts) throw new Error('Odgovor probira nema okvir potpisanih presuda (katedra_source_verdicts).')
      sources = kept.sources
      return { detail: `${kept.verdicts} presuda, ${sources.length} izvora s "da"; ${result.detail}` }
    })

    const planned = await step('autopilot: plan', async () => {
      const result = await chat({ kind: 'plan' }, { manuscript: manuscript(baseSections) }, checkPlan)
      plan = result.verdict.plan
      return result
    })

    const sections = plan
      ? plan.chapters
        .map((chapter, index) => ({ id: `p${index + 1}`, title: chapter.title, role: chapter.role, kind: chapter.role === 'zakljucak' ? 'conclusion' : chapter.role === 'sazetak' || chapter.role === 'summary' ? 'frontmatter' : 'chapter', text: '' }))
        .filter((section) => section.role !== 'literatura')
        .map(({ role: _role, ...section }) => section)
      : baseSections
    const planForContext = plan ? { ...plan, origin: 'ai', chapters: plan.chapters.map((chapter, index) => ({ ...chapter, kind: 'chapter', sectionId: `p${index + 1}` })) } : null
    const writable = sections.filter((section) => section.kind !== 'frontmatter')
    const toWrite = options.chapters === 0 ? writable : writable.slice(0, options.chapters)

    let previous = null
    for (const section of planned ? toWrite : []) {
      const drafted = await step(`autopilot: poglavlje "${section.title}"`, () => chat(
        { kind: 'chapter_draft', sectionId: section.id },
        { manuscript: manuscript(sections), plan: planForContext, ...(previous ? { previousChapter: previous } : {}) },
        (text) => checkChapter(text, sources),
      ))
      if (!drafted) continue
      proposed[section.id] = drafted.text
      previous = { title: section.title, text: drafted.text.slice(-1_400) }
      await step(`autopilot: citati "${section.title}"`, () => chat(
        { kind: 'citation_check', sectionId: section.id },
        { manuscript: manuscript(sections), chapterText: drafted.text },
        checkCitationCheck,
      ))
    }

    if (Object.keys(proposed).length) {
      const summarySection = { id: 'sazetak', title: 'Sažetak', kind: 'frontmatter', text: '' }
      await step('autopilot: sažetak', async () => {
        const result = await chat({ kind: 'summary', sectionId: 'sazetak' }, { manuscript: manuscript([...sections, summarySection]), plan: planForContext, proposed }, checkMarkedText)
        proposed.sazetak = result.text
        return result
      })
      await step('autopilot: završni pregled', () => chat({ kind: 'final_review' }, { manuscript: manuscript(sections), plan: planForContext, proposed }, checkReview))
      await step('autopilot: izjava o AI-ju', () => chat({ kind: 'ai_statement' }, { manuscript: manuscript(sections), draftedChapters: Object.keys(proposed).length, totalChapters: writable.length }, checkMarkedText))
    }

    await step('Word izvoz i struktura DOCX-a', async () => {
      await page.goto(`${BASE}/pisi`, { waitUntil: 'domcontentloaded' })
      const editor = page.locator('.pis-prosemirror').first()
      await editor.waitFor({ state: 'visible', timeout: 30_000 })
      await editor.click()
      await page.keyboard.type(EDITOR_TEXT)
      await page.getByRole('button', { name: /Izvezi DOCX/i }).first().click()
      const downloadPromise = page.waitForEvent('download', { timeout: 60_000 })
      await page.getByRole('button', { name: 'Preuzmi Word' }).click()
      const download = await downloadPromise
      const path = await download.path()
      if (!path) throw new Error('Preuzimanje nije spremljeno.')
      const { readFile } = await import('node:fs/promises')
      const verdict = await checkDocx(await readFile(path), EDITOR_TEXT, JSZip)
      if (!verdict.ok) throw new Error(verdict.detail)
      return { detail: `${download.suggestedFilename()}, ${verdict.detail}` }
    })

    await step('poveznica za predaju u Lekti', async () => {
      const link = page.getByRole('link', { name: /Provjeri u Lekti/i }).first()
      await link.waitFor({ state: 'visible', timeout: 15_000 })
      const verdict = checkLektaLink(await link.getAttribute('href'), projectId)
      if (!verdict.ok) throw new Error(verdict.detail)
      return { detail: verdict.detail }
    })

    await step('brisanje testnog projekta', async () => {
      const response = await api('DELETE', `/api/manuscripts/${encodeURIComponent(projectId)}`)
      const body = await response.json().catch(() => ({}))
      const cloud = response.status() === 200 ? 'kopija rukopisa obrisana' : body.code === 'disabled' ? 'sinkronizacija rukopisa isključena' : `DELETE /api/manuscripts vraća ${response.status()}`
      // Katedra nema API za brisanje samog projekta (katedra_projects, academic_projects): to je
      // nedostatak proizvoda, ne staginga, i ostaje crveno dok se ne odluči gdje brisanje živi.
      throw new Error(`${cloud}; projekt sam ostaje jer Katedra nema API za brisanje projekta (vidi STAGING.md, poznati nedostaci).`)
    })
  }
} finally {
  if (pageErrors.length) record('greške u pregledniku', 'FAIL', pageErrors.slice(0, 3).join(' | '))
  await browser.close()
}

const summary = summarize(results)
console.log(`\n${summary.text}`)
process.exit(summary.exitCode)
