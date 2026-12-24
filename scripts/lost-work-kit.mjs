// Zajednički dio preglednickog dokaza da student ne gubi napisano (lost-work-ui-e2e.mjs). Stvarna aplikacija /pisi u
// Chromiumu; samo su prijava i AI odgovori lažni: sesija je u kolačiću, a /api/chat i ostale rute odgovara ova skripta.
// Ništa ne ide na mrežu, ništa se ne naplaćuje i nema tajni. Supabase adresa aplikacije mora biti http://127.0.0.1:<port>.
import { build } from 'esbuild'
import { chromium } from 'playwright'

export const baseUrl = String(process.env.KATEDRA_PISI_URL || 'http://localhost:3000').replace(/\/$/u, '')

export const PLAN = `<!-- PLAN:JSON -->{"thesis":"Oporavak je vrijednosni.","question":"Je li?","perspectives":[{"label":"A","position":"a","why":"zašto a"},{"label":"B","position":"b","why":"zašto b"}],"chapters":[
{"title":"Sažetak","role":"sazetak","pages":0.5,"content":"s"},
{"title":"Uvod","role":"uvod","pages":2,"content":"Kontekst i pitanje."},
{"title":"Analiza","role":"analiza","pages":4,"content":"Nalazi o prihodu.","subchapters":[{"title":"Prihod","words":600,"content":"Prihod po godinama.","sources":["I1"],"additionalSources":["[E] statistika prihoda"]},{"title":"Gosti","words":600,"content":"Broj gostiju.","sources":["I1"],"additionalSources":["[E] statistika dolazaka"]}]},
{"title":"Zaključak","role":"zakljucak","pages":2,"content":"Odgovor."}]}<!-- /PLAN:JSON -->`
const EMPTY_CHECK = '<!-- CITATI:JSON -->{"findings":[]}<!-- /CITATI:JSON -->'
const EMPTY_AUDIT = '<!-- PREGLED:JSON -->{"summary":"","findings":[]}<!-- /PREGLED:JSON -->'

/** Čisti moduli aplikacije (bez servera), da skripta gradi isti rukopis kao aplikacija. */
export async function appModules() {
  const bundle = await build({
    stdin: { contents: "export * from './lib/manuscript/model'; export { topicKey } from './lib/manuscript/source-verdict'", resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  })
  return import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)
}

export async function manuscriptWithSource(projectId, title = 'Turizam i oporavak') {
  const { createManuscript, topicKey } = await appModules()
  return {
    ...createManuscript({ projectId, title, workType: 'z' }),
    // Odgovor na "Imaš li podatke?" je već dan, pa pisanje kreće bez dijaloga.
    meta: { studentData: { schemaVersion: 1, status: 'prikupit_cu', at: '2026-12-01T00:00:00.000Z' } },
    sources: [{ id: 'izvor-1', title: 'Oporavak turizma', authors: 'Horvat, Ana', year: '2022', verified: true, origin: 'registry', abstract: 'Prihod od turizma vratio se na razinu iz 2019. godine.', screening: { token: 'ks1.a.b', verdict: 'yes', reason: 'Izravno o temi.', topicKey: topicKey(title), at: '2026-12-01T00:00:00.000Z' } }],
  }
}

const session = () => {
  const user = { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', email: 'student@example.test', is_anonymous: false, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
  const value = { access_token: 'e2e.e2e.e2e', refresh_token: 'e2e', token_type: 'bearer', expires_in: 360000, expires_at: Math.floor(Date.now() / 1000) + 360000, user }
  return `base64-${Buffer.from(JSON.stringify(value)).toString('base64url')}`
}

/**
 * Kontekst preglednika s prijavom i lažnim rutama. `chat.answer(body)` vraća { chunks, delay, status }; svaki poziv
 * modela bilježi se u `chat.calls`, preko svih kartica i osvježavanja, pa se vidi što bi se naplatilo.
 */
export async function openContext(browser, { chat, cloud, state = [], viewport = { width: 1280, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport, bypassCSP: true, acceptDownloads: true })
  await context.addCookies([{ name: 'sb-127-auth-token', value: session(), url: baseUrl }])
  const calls = chat?.calls ?? []
  await context.exposeBinding('__e2eChat', async (_source, raw) => {
    const body = JSON.parse(raw)
    calls.push(body)
    return chat?.answer?.(body, calls.length - 1) ?? defaultAnswer(body)
  })
  await context.addInitScript(() => {
    const real = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (!new URL(url, location.href).pathname.startsWith('/api/chat')) return real(input, init)
      const answer = await window.__e2eChat(String(init?.body ?? '{}'))
      if (answer.status && answer.status !== 200) return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status })
      const encoder = new TextEncoder()
      const signal = init?.signal
      return new Response(new ReadableStream({
        async start(controller) {
          for (const text of answer.chunks) {
            if (signal?.aborted) { controller.error(new DOMException('Aborted', 'AbortError')); return }
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { text } })}\n\n`))
            await new Promise((done) => setTimeout(done, answer.delay ?? 0))
          }
          controller.close()
        },
      }), { status: 200 })
    }
  })
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  await context.route('**/api/**', async (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname.startsWith('/api/manuscripts')) return cloud ? cloud(route, json) : json(route, { error: 'off' }, 404)
    if (pathname === '/api/state') state.push(route.request().postData() ?? '')
    if (pathname === '/api/state') return json(route, { projectId: route.request().postDataJSON?.()?.projectId ?? '' })
    if (pathname === '/api/balance') return json(route, { hasPass: true, adminOverride: false, balance: 0 })
    if (pathname === '/api/sources/discover') return json(route, { candidates: [], reserve: [], maybe: [], queries: [], warnings: [], concepts: [], minSources: 1, quotaNeeds: null })
    return json(route, { error: 'e2e' }, 404)
  })
  return context
}

export function defaultAnswer(body) {
  const kind = body.task.kind
  if (kind === 'plan' || kind === 'plan_revision') return { chunks: [PLAN] }
  if (kind === 'citation_check') return { chunks: [EMPTY_CHECK] }
  if (kind === 'final_review') return { chunks: [EMPTY_AUDIT] }
  if (kind === 'chapter_draft' || kind === 'summary') return { chunks: [`Tekst dijela ${body.task.sectionId}${body.task.part ? `, potpoglavlje ${body.task.part}` : ''}.`] }
  return { chunks: ['[]'] }
}

/** Rad je već postavljen na ovom uređaju (rukopis u IndexedDB, oznake u localStorage). */
export async function seed(page, manuscript) {
  await page.goto(`${baseUrl}/privatnost`, { waitUntil: 'domcontentloaded' })
  await page.evaluate(async (value) => {
    for (const prefix of ['katedra_manuscript_ready:', 'katedra_project_setup_v1:']) localStorage.setItem(prefix + value.projectId, '1')
    localStorage.setItem(`katedra_project_mode_v1:${value.projectId}`, 'manual')
    localStorage.setItem(`katedra_workspace_view_v2:${value.projectId}`, 'writing')
    localStorage.setItem('rp_manifest', JSON.stringify({ v: 1, projectId: value.projectId, topic: value.title, workType: value.workType }))
    const db = await new Promise((done, fail) => {
      const open = indexedDB.open('katedra-manuscripts', 1)
      open.onupgradeneeded = () => { open.result.createObjectStore('manuscripts', { keyPath: 'projectId' }); open.result.createObjectStore('snapshots', { keyPath: 'id' }) }
      open.onsuccess = () => done(open.result); open.onerror = () => fail(open.error)
    })
    await new Promise((done, fail) => { const tx = db.transaction('manuscripts', 'readwrite'); tx.objectStore('manuscripts').put(value); tx.oncomplete = done; tx.onerror = () => fail(tx.error) })
    db.close()
  }, manuscript)
}

/** Što je stvarno spremljeno na uređaju. */
export async function stored(page, projectId) {
  return page.evaluate(async (id) => {
    const db = await new Promise((done, fail) => { const open = indexedDB.open('katedra-manuscripts', 1); open.onsuccess = () => done(open.result); open.onerror = () => fail(open.error) })
    const get = (request) => new Promise((done, fail) => { request.onsuccess = () => done(request.result); request.onerror = () => fail(request.error) })
    const manuscript = await get(db.transaction('manuscripts').objectStore('manuscripts').get(id))
    const snapshots = await get(db.transaction('snapshots').objectStore('snapshots').getAll())
    db.close()
    return { text: JSON.stringify(manuscript ?? null), snapshots: snapshots.filter((item) => item.projectId === id).map((item) => ({ reason: item.reason, text: JSON.stringify(item.manuscript) })) }
  }, projectId)
}

/** Spremljeno pisanje uživo (live-session-store). */
export async function savedSession(page, projectId) {
  return page.evaluate(async (id) => {
    const db = await new Promise((done, fail) => { const open = indexedDB.open('katedra-live-sessions', 1); open.onsuccess = () => done(open.result); open.onerror = () => fail(open.error) })
    const value = await new Promise((done, fail) => { const get = db.transaction('sessions').objectStore('sessions').get(id); get.onsuccess = () => done(get.result); get.onerror = () => fail(get.error) })
    db.close()
    return value
  }, projectId)
}

export const editorOf = (page) => page.getByLabel(/^Tekst sekcije /).first()

export async function launch() {
  return chromium.launch({ headless: true, ...(process.env.KATEDRA_CHROME ? { executablePath: process.env.KATEDRA_CHROME, args: ['--no-sandbox'] } : {}) })
}
