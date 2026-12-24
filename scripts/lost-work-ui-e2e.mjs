// Preglednički dokaz da student ne gubi napisano: osvježavanje usred poglavlja, dvije kartice istog rada, vraćanje
// sigurnosne kopije i pohrana koja ne radi. Stvarna aplikacija, lažna prijava i AI odgovori (lost-work-kit.mjs).
// Pokretanje: aplikacija na KATEDRA_PISI_URL s NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:<port>, zatim ova skripta.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import JSZip from 'jszip'

import { baseUrl, defaultAnswer, editorOf, launch, manuscriptWithSource, openContext, savedSession, seed, stored } from './lost-work-kit.mjs'

const shots = process.env.KATEDRA_E2E_SHOTS
const browser = await launch()
const errors = []
const state = []
const wait = { timeout: 60_000 }
const shot = async (page, name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }) }
const watched = (page) => { page.on('pageerror', (error) => errors.push(String(error))); page.on('dialog', (dialog) => void dialog.accept().catch(() => undefined)); return page }
const open = async (context, manuscript) => { const page = watched(await context.newPage()); await page.goto(`${baseUrl}/pisi?projectId=${manuscript.projectId}`, { waitUntil: 'domcontentloaded', ...wait }); await editorOf(page).waitFor(wait); return page }
const seeded = async (context, projectId, change = (value) => value) => {
  const manuscript = change(await manuscriptWithSource(projectId))
  const page = watched(await context.newPage())
  await seed(page, manuscript)
  await page.close()
  return manuscript
}
const type = async (page, text) => { await page.bringToFront(); await editorOf(page).click(); await page.keyboard.type(text); await page.waitForTimeout(1200) }
const count = (chat, kind, part) => chat.calls.filter((call) => call.task.kind === kind && (part === undefined || call.task.part === part)).length
const openHistory = async (page) => {
  await page.getByRole('button', { name: 'Dodatne radnje' }).click()
  await page.getByRole('menuitem', { name: /^Alati/ }).click()
  await page.getByRole('button', { name: 'Povijest', exact: true }).click()
}
/** Na mobitelu je pokretanje pisanja iza kartice "Katedra". */
const startWriting = async (page, viewport) => {
  if (viewport.width < 700) await page.getByRole('button', { name: /Katedra$/u }).last().click(wait)
  await page.getByRole('button', { name: /^Napiši rad uživo/ }).first().click(wait)
}
const VIEWPORTS = [{ width: 1280, height: 900 }, { width: 375, height: 812 }]
const only = new RegExp(process.env.KATEDRA_E2E_ONLY || '', 'u')
const step = async (name, run) => { if (!only.test(name)) return; await run(); console.log(`PROLAZI: ${name}`) }

try {
  for (const viewport of VIEWPORTS) {
    await step(`osvježavanje usred poglavlja (${viewport.width} px)`, async () => {
      let slow = true
      const chat = { calls: [], answer: (body) => slow && body.task.kind === 'chapter_draft' && body.task.part === 2 ? { chunks: Array.from({ length: 300 }, (_, index) => `rijec${index} `), delay: 100 } : defaultAnswer(body) }
      const context = await openContext(browser, { chat, state, viewport })
      const manuscript = await seeded(context, `10000000-0000-4000-8000-0000000${viewport.width}`.padEnd(36, '0'))
      const page = watched(await context.newPage())
      await page.goto(`${baseUrl}/pisi?projectId=${manuscript.projectId}`, { waitUntil: 'domcontentloaded', ...wait })
      await startWriting(page, viewport)
      // Rad već ima poglavlja iz početnog sadržaja, a plan se i na mobitelu mora vidjeti i odobriti.
      const approve = page.getByRole('button', { name: /Odobri plan/i }).first()
      await approve.waitFor(wait)
      await shot(page, `plan-${viewport.width}`)

      // Osvježavanje dok plan čeka odobrenje: isti plan, bez drugog poziva modela.
      await page.waitForTimeout(1000)
      await page.reload()
      await page.getByRole('button', { name: 'Nastavi pisanje' }).first().click(wait)
      await approve.click(wait)
      assert.equal(count(chat, 'plan'), 1, 'gotov plan se ne smije platiti drugi put')

      await page.waitForFunction(() => /rijec5 /.test(document.body.innerText), null, wait)
      await page.waitForTimeout(1200)
      await page.reload()
      const notice = page.getByText('Pisanje je prekinuto, ali ništa nije izgubljeno.')
      await notice.waitFor(wait)
      await shot(page, `osvjezeno-${viewport.width}`)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      assert.ok(overflow <= 1, `vodoravni pomak ${overflow} px`)
      const before = chat.calls.length
      await page.waitForTimeout(1500)
      assert.equal(chat.calls.length, before, 'bez klika se ništa ne piše ni ne plaća')
      slow = false
      await page.getByRole('button', { name: 'Pregledaj napisano' }).click()
      await page.getByText(/Pisanje je prekinuto, pa je ovo samo dio poglavlja/).first().waitFor({ state: 'attached', ...wait })
      await shot(page, `prekinuto-${viewport.width}`)
      const retry = page.getByRole('button', { name: 'Pokušaj ponovno' }).first()
      await retry.scrollIntoViewIfNeeded(wait)
      await retry.click(wait)
      await page.waitForFunction(() => /Tekst dijela [^\n]*, potpoglavlje 2/.test(document.body.innerText), null, wait)
      for (let turn = 0; turn < 60 && count(chat, 'final_review') === 0; turn += 1) await page.waitForTimeout(500)
      assert.equal(count(chat, 'final_review'), 1, 'pisanje mora doći do kraja')
      assert.equal(count(chat, 'plan'), 1)
      assert.equal(count(chat, 'chapter_draft', 1), 1, 'dovršeno potpoglavlje se ne plaća drugi put')
      assert.equal(count(chat, 'chapter_draft', 2), 2, 'samo prekinuto potpoglavlje piše se ponovno')
      const whole = chat.calls.filter((call) => call.task.kind === 'chapter_draft' && call.task.part === undefined).map((call) => call.task.sectionId)
      assert.equal(new Set(whole).size, whole.length, 'nijedno poglavlje bez potpoglavlja ne piše se dvaput')
      await context.close()
    })
  }

  for (const viewport of VIEWPORTS) {
    await step(`"Popravljeno bez tebe" preživi osvježavanje (${viewport.width} px)`, async () => {
      const strong = 'Prihod od turizma se naglo oporavio u svim zemljama svijeta (Horvat, 2022).'
      const soft = 'Prihod od turizma se oporavio u svim zemljama svijeta (Horvat, 2022).'
      const chat = { calls: [], answer: (body) => {
        const { kind, part } = body.task
        if (kind === 'chapter_draft' && part === 1) return { chunks: [`Uvodna rečenica najavljuje temu potpoglavlja. ${strong} Završna rečenica zaokružuje misao.`] }
        if (kind === 'citation_check' && body.context.chapterText.includes(strong)) return { chunks: [`<!-- CITATI:JSON -->${JSON.stringify({ findings: [{ quote: strong, problem: 'izvor_ne_podupire', note: 'Izvor ne govori o svim zemljama.', severity: 'vazno' }] })}<!-- /CITATI:JSON -->`] }
        if (kind === 'source_repair') return { chunks: [JSON.stringify({ popravci: [{ id: 1, radnja: 'ublazi', odlomak: body.context.repairItems[0].passages.length ? 'P1' : null, recenica: 'Prihod od turizma se oporavio u svim zemljama svijeta ⟦1⟧.', traziti: false }] })] }
        // Bez id-a sekcije u tekstu: njegove znamenke lokalna provjera čita kao brojku bez izvora.
        return kind === 'chapter_draft' ? { chunks: ['Kratak odlomak bez tvrdnje.'] } : defaultAnswer(body)
      } }
      const context = await openContext(browser, { chat, state, viewport })
      const manuscript = await seeded(context, `60000000-0000-4000-8000-0000000${viewport.width}`.padEnd(36, '0'))
      const page = watched(await context.newPage())
      await page.goto(`${baseUrl}/pisi?projectId=${manuscript.projectId}`, { waitUntil: 'domcontentloaded', ...wait })
      await startWriting(page, viewport)
      await page.getByRole('button', { name: /Odobri plan/i }).first().click(wait)
      for (let turn = 0; turn < 120 && count(chat, 'final_review') === 0; turn += 1) await page.waitForTimeout(500)
      assert.equal(count(chat, 'source_repair'), 1)
      await page.waitForTimeout(1200)
      await page.reload()
      await page.getByRole('button', { name: 'Pregledaj napisano' }).click(wait)
      await page.getByRole('button', { name: /^Pregled rada/ }).first().click(wait)
      await page.getByRole('tab', { name: 'Provjera' }).click(wait)
      const repaired = page.getByRole('region', { name: 'Popravljeno bez tebe' })
      await repaired.waitFor(wait)
      await shot(page, `popravljeno-${viewport.width}`)
      const spent = await savedSession(page, manuscript.projectId)
      assert.ok(spent.session.repairBudget.calls >= 2, 'potrošena granica popravaka ostaje zapisana')
      const text = Object.values(spent.session.chapters).map((chapter) => chapter.text).join('\n')
      assert.ok(text.includes(soft) && !text.includes(strong))
      // Popravak se i nakon osvježavanja može vratiti.
      await repaired.getByRole('button', { name: /Vrati/ }).first().click(wait)
      await page.waitForTimeout(1200)
      assert.ok(Object.values((await savedSession(page, manuscript.projectId)).session.chapters).some((chapter) => chapter.text.includes(strong)))
      assert.equal(count(chat, 'source_repair'), 1, 'osvježavanje ne plaća popravak drugi put')
      await context.close()
    })

    await step(`umetnuta tablica preživi tipkanje (${viewport.width} px)`, async () => {
      const context = await openContext(browser, { state, viewport })
      const manuscript = await seeded(context, `70000000-0000-4000-8000-0000000${viewport.width}`.padEnd(36, '0'))
      const page = await open(context, manuscript)
      await type(page, 'Prije tablice.')
      if (viewport.width < 700) { await page.getByRole('button', { name: '+ Umetni' }).click(wait); await page.getByRole('dialog', { name: 'Umetni' }).getByRole('button', { name: /Tablica/ }).click(wait) }
      else await page.getByRole('button', { name: /Tablica$/ }).first().click(wait)
      const dialog = page.getByRole('dialog', { name: 'Nova tablica' })
      await dialog.getByLabel('Natpis').fill('Udio po godinama')
      await dialog.getByLabel('Tablica', { exact: true }).fill('Godina\tUdio\n2023\t12,5')
      await dialog.getByLabel('Izvor').fill('DZS (2024)')
      await dialog.getByRole('button', { name: 'Umetni tablicu' }).click(wait)
      await dialog.waitFor({ state: 'detached', ...wait })
      await page.keyboard.type('Tekst poslije tablice.')
      await page.waitForTimeout(1200)
      await shot(page, `tablica-${viewport.width}`)
      const first = JSON.parse((await stored(page, manuscript.projectId)).text).sections[0].content.content
      assert.ok(first.some((node) => node.type === 'dataTable'), 'tablica ne smije nestati tipkanjem')
      const at = first.findIndex((node) => node.type === 'dataTable')
      assert.match(JSON.stringify(first.slice(at + 1)), /Tekst poslije tablice\./)
      await page.reload()
      await editorOf(page).getByText('Tekst poslije tablice.').waitFor(wait)
      await editorOf(page).getByText('Udio po godinama').first().waitFor(wait)
      await context.close()
    })
  }

  for (const viewport of VIEWPORTS) await step(`alati predaje u stvarnoj aplikaciji (${viewport.width} px)`, async () => {
    const chat = { calls: [], answer: (body) => body.task.kind.startsWith('chapter') ? defaultAnswer(body) : { chunks: ['Poštovano povjerenstvo, rad govori o oporavku turizma (Uvod).'] } }
    const context = await openContext(browser, { chat, state, viewport })
    const copied = 'Prihod od turizma vratio se na razinu iz 2019. godine i tako potvrdio oporavak cijelog sektora usluga.'
    const doc = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
    const manuscript = await seeded(context, `80000000-0000-4000-8000-0000000${viewport.width}`.padEnd(36, '0'), (value) => ({
      ...value, sources: value.sources.map((source) => ({ ...source, abstract: `Ovo istraživanje prati turizam. ${copied}` })),
      sections: value.sections.map((section, index) => index === 0 ? { ...section, status: 'draft', content: doc(`${copied} Student zatim piše svoju rečenicu.`) } : section),
    }))
    const page = await open(context, manuscript)
    const fits = async (name) => {
      await shot(page, `${name}-${viewport.width}`)
      const wide = await page.evaluate(() => { const panel = document.querySelector('.pis-project-drawer'); return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, panel ? panel.scrollWidth - panel.clientWidth : 0) })
      assert.ok(wide <= 1, `${name}: vodoravni pomak ${wide} px`)
    }
    const tools = async (tab) => {
      if (!(await page.locator('.pis-project-drawer').count())) { await page.getByRole('button', { name: 'Dodatne radnje' }).click(wait); await page.getByRole('menuitem', { name: /^Alati/ }).click(wait) }
      await page.locator('.pis-project-drawer nav').getByRole('button', { name: tab, exact: true }).click(wait)
    }
    const drawer = page.locator('.pis-project-drawer')

    await tools('Pregled rada')
    await drawer.getByRole('button', { name: 'Usporedi s izvorima' }).click(wait)
    await drawer.getByText(/Mjesta za pregled: 1/).scrollIntoViewIfNeeded(wait)
    await fits('preklapanje')

    await tools('Obrana')
    await drawer.getByRole('button', { name: 'Napiši nacrt govora' }).click(wait)
    await drawer.getByText('Poštovano povjerenstvo').scrollIntoViewIfNeeded(wait)
    await fits('govor')
    await drawer.getByRole('button', { name: 'Zatvori projektne alate' }).click(wait)

    // Izvoz, izmjena u Wordu i povratak: ulazi samo odabrano, a prethodni tekst ostaje kao verzija.
    await page.getByRole('button', { name: 'Dodatne radnje' }).click(wait)
    await page.getByRole('menuitem', { name: /Word|DOCX/ }).click(wait)
    const dialog = page.getByRole('dialog', { name: 'Word prema pravilima fakulteta' })
    await dialog.getByLabel('Ime i prezime').fill('Test Student')
    const saved = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Preuzmi Word' }).click(wait)
    const zip = await JSZip.loadAsync(await readFile(await (await saved).path()))
    const xml = await zip.file('word/document.xml').async('string')
    assert.ok(xml.includes('Student zatim piše svoju rečenicu.'))
    zip.file('word/document.xml', xml.replace('Student zatim piše svoju rečenicu.', 'Mentor je ovu rečenicu promijenio.'))
    const returned = await zip.generateAsync({ type: 'nodebuffer' })
    await page.locator('.legal-modal-backdrop').getByRole('button', { name: 'Zatvori', exact: true }).click(wait)
    await tools('Povijest')
    await drawer.locator('[data-word-return] input[type=file]').setInputFiles({ name: 'vraceno.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: returned })
    await drawer.locator('[data-change] input[type=checkbox]').first().check(wait)
    await fits('povratak-iz-worda')
    await drawer.getByRole('button', { name: 'Unesi odabrano u rukopis' }).click(wait)
    await drawer.getByText('Uneseno promjena: 1.').waitFor(wait)
    await page.waitForTimeout(1200)
    const after = await stored(page, manuscript.projectId)
    assert.match(after.text, /Mentor je ovu rečenicu promijenio/)
    assert.ok(after.snapshots.some((copy) => copy.text.includes('Student zatim piše svoju rečenicu')))
    await drawer.getByRole('button', { name: 'Zatvori projektne alate' }).click(wait)

    if (viewport.width < 700) { await page.getByRole('button', { name: 'Dodatne radnje' }).click(wait); await page.getByRole('menuitem', { name: /^Literatura/ }).click(wait) }
    else await page.getByRole('button', { name: 'Literatura', exact: true }).first().click(wait)
    const bib = page.waitForEvent('download')
    await drawer.getByRole('button', { name: 'Preuzmi BibTeX (.bib)' }).click(wait)
    assert.match(await readFile(await (await bib).path(), 'utf8'), /Oporavak turizma/)
    await fits('izvoz-izvora')
    await context.close()
  })

  await step('ista radnja u dvije kartice: pisanje uživo teče samo u jednoj', async () => {
    const chat = { calls: [], answer: (body) => body.task.kind === 'chapter_draft' ? { chunks: Array.from({ length: 300 }, (_, index) => `rijec${index} `), delay: 100 } : defaultAnswer(body) }
    const context = await openContext(browser, { chat, state })
    const manuscript = await seeded(context, '20000000-0000-4000-8000-000000000001')
    const first = await open(context, manuscript)
    await first.getByRole('button', { name: /^Napiši rad uživo/ }).click(wait)
    await first.getByRole('button', { name: /Odobri plan/i }).first().click(wait)
    await first.waitForFunction(() => /rijec5 /.test(document.body.innerText), null, wait)
    await first.waitForTimeout(1000)
    const drafts = count(chat, 'chapter_draft')
    const second = await open(context, manuscript)
    await second.getByText(/otvoreno je u drugoj kartici/).waitFor(wait)
    await shot(second, 'pisanje-u-drugoj-kartici')
    await second.getByRole('button', { name: /^Napiši rad uživo/ }).click()
    await second.waitForTimeout(1000)
    assert.equal(count(chat, 'chapter_draft'), drafts)
    await first.close({ runBeforeUnload: false })
    await second.evaluate(() => window.dispatchEvent(new Event('focus')))
    await second.getByText('Pisanje je prekinuto, ali ništa nije izgubljeno.').waitFor(wait)
    await context.close()
  })

  await step('dvije kartice istog rada: ništa se ne prepisuje tiho', async () => {
    const context = await openContext(browser, { state })
    const manuscript = await seeded(context, '20000000-0000-4000-8000-000000000002')
    const [first, second] = [await open(context, manuscript), await open(context, manuscript)]
    await second.waitForTimeout(1200)
    await type(first, 'PRVA KARTICA napisala je ovaj odlomak.')
    // Kartica bez svojih izmjena sama preuzima noviju verziju.
    await second.bringToFront()
    await second.evaluate(() => window.dispatchEvent(new Event('focus')))
    await second.getByText(/učitana ta novija verzija/).waitFor(wait)
    await editorOf(second).getByText('PRVA KARTICA').waitFor(wait)
    // Obje imaju izmjene: druga dobiva pitanje, prva ostaje spremljena.
    await type(second, ' DRUGA KARTICA nastavlja.')
    assert.match((await stored(second, manuscript.projectId)).text, /DRUGA KARTICA/)
    await first.bringToFront()
    await editorOf(first).evaluate((element) => element.focus())
    await first.keyboard.type(' Prva dodaje svoje.')
    const dialog = first.getByRole('alertdialog')
    await dialog.waitFor(wait)
    await shot(first, 'sukob-1280')
    await first.setViewportSize({ width: 375, height: 812 }); await shot(first, 'sukob-375'); await first.setViewportSize({ width: 1280, height: 900 })
    assert.match((await stored(first, manuscript.projectId)).text, /DRUGA KARTICA/, 'dok student ne odluči, spremljena verzija ostaje')
    await dialog.getByRole('button', { name: 'Nastavi s ovom verzijom' }).click()
    await dialog.waitFor({ state: 'detached', ...wait })
    await first.waitForTimeout(1200)
    const after = await stored(first, manuscript.projectId)
    assert.match(after.text, /Prva dodaje svoje/)
    assert.ok(after.snapshots.some((copy) => copy.text.includes('DRUGA KARTICA')), 'zamijenjena verzija mora ostati kao kopija')

    // Zamijenjena verzija se vidi u Povijesti i može se vratiti.
    await openHistory(first)
    const row = first.getByRole('listitem').filter({ hasText: 'Verzija iz druge kartice' }).first()
    await row.waitFor(wait)
    await row.getByRole('button').click()
    await shot(first, 'povijest-1280')
    await first.getByRole('button', { name: 'Vrati ovu verziju' }).click()
    await first.getByRole('button', { name: 'Potvrdi vraćanje' }).click()
    await first.waitForTimeout(1500)
    assert.match((await stored(first, manuscript.projectId)).text, /DRUGA KARTICA/)
    await context.close()
  })

  await step('zatvaranje kartice u sukobu ostavlja kopiju', async () => {
    const context = await openContext(browser, { state })
    const manuscript = await seeded(context, '20000000-0000-4000-8000-000000000003')
    const [first, second] = [await open(context, manuscript), await open(context, manuscript)]
    await second.waitForTimeout(1200)
    await type(first, 'Prva kartica.')
    await second.evaluate(() => { document.querySelector('[contenteditable=true]')?.focus() })
    await second.keyboard.type('Nedovršena misao iz druge.')
    await second.reload()
    await first.waitForTimeout(500)
    const left = await stored(first, manuscript.projectId)
    assert.match(left.text, /Prva kartica/)
    assert.ok(left.snapshots.some((copy) => copy.text.includes('Nedovršena misao')), 'tekst zatvorene kartice mora ostati kao kopija')
    await context.close()
  })

  await step('osvježavanje odmah nakon tipkanja: zadnja rečenica ostaje u radu', async () => {
    const context = await openContext(browser, { state })
    const manuscript = await seeded(context, '20000000-0000-4000-8000-000000000004')
    const page = await open(context, manuscript)
    await page.waitForTimeout(900)
    await editorOf(page).click()
    await page.keyboard.type('Zadnja rečenica.')
    await page.reload()
    await editorOf(page).getByText('Zadnja rečenica.').waitFor(wait)
    assert.equal((await stored(page, manuscript.projectId)).snapshots.length, 0, 'nastavak iste verzije nije kopija')
    await context.close()
  })

  await step('rad iznad 400.000 znakova: kopija postoji, vidi se i vraća', async () => {
    const context = await openContext(browser, { state })
    const paragraph = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
    const manuscript = await seeded(context, '30000000-0000-4000-8000-000000000001', (value) => ({ ...value, sections: value.sections.map((section, index) => index === 0 ? { ...section, status: 'draft', content: paragraph('Uvod velikog rada.') } : index < 4 ? { ...section, status: 'draft', content: paragraph('riječ '.repeat(26_000)) } : section) }))
    const page = await open(context, manuscript)
    await openHistory(page)
    await page.getByRole('button', { name: 'Spremi verziju sada' }).click()
    const row = page.getByRole('listitem').filter({ hasText: 'Ručno spremljena verzija' }).first()
    await row.waitFor(wait)
    await page.getByRole('button', { name: 'Zatvori projektne alate' }).click()
    await editorOf(page).click()
    await page.keyboard.press('Control+A')
    await page.keyboard.type('Sve je obrisano.')
    await page.waitForTimeout(1200)
    assert.doesNotMatch((await stored(page, manuscript.projectId)).text, /Uvod velikog rada/)
    await openHistory(page)
    await row.getByRole('button').click(wait)
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Preuzmi ovu verziju' }).click()
    assert.match(await readFile(await (await download).path(), 'utf8'), /Uvod velikog rada/)
    await page.getByRole('button', { name: 'Vrati ovu verziju' }).click()
    await page.getByRole('button', { name: 'Potvrdi vraćanje' }).click()
    await page.waitForTimeout(2000)
    assert.match((await stored(page, manuscript.projectId)).text, /Uvod velikog rada/)
    await context.close()
  })

  await step('verzije iz localStoragea prelaze u IndexedDB jednom, i vraćanje prvo sprema trenutni tekst', async () => {
    const context = await openContext(browser, { state })
    const manuscript = await seeded(context, '30000000-0000-4000-8000-000000000002')
    const key = `katedra_manuscript_versions_v1:${manuscript.projectId}`
    const old = { ...manuscript, sections: manuscript.sections.map((section, index) => index ? section : { ...section, content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Tekst stare verzije.' }] }] } }) }
    const setup = watched(await context.newPage())
    await setup.goto(`${baseUrl}/privatnost`, { waitUntil: 'domcontentloaded', ...wait })
    await setup.evaluate(([name, value]) => localStorage.setItem(name, value), [key, JSON.stringify({ schemaVersion: 1, projectId: manuscript.projectId, versions: [{ id: 'stara-1', createdAt: '2026-01-02T10:00:00.000Z', reason: 'manual', label: 'Stara verzija', wordCount: 3, sectionCount: old.sections.length, fingerprint: 'x', manuscript: old }] })])
    await setup.close()
    const [page, second] = [await open(context, manuscript), await open(context, manuscript)]
    await page.waitForFunction((name) => localStorage.getItem(name) === null, key, wait)
    assert.equal((await stored(page, manuscript.projectId)).snapshots.length, 1, 'dvije kartice prenose istu verziju jednom')
    await second.close()
    await type(page, 'Tekst prije vraćanja.')
    await page.getByRole('status').getByText('Spremljeno na ovom uređaju').first().waitFor(wait)
    await openHistory(page)
    await page.getByRole('listitem').filter({ hasText: 'Stara verzija' }).first().getByRole('button').click(wait)
    await page.getByRole('button', { name: 'Vrati ovu verziju' }).click(wait)
    await shot(page, 'povijest-verzija-1280')
    await page.getByRole('button', { name: 'Potvrdi vraćanje' }).click()
    await editorOf(page).getByText('Tekst stare verzije.').waitFor(wait)
    await page.waitForTimeout(1500)
    const after = await stored(page, manuscript.projectId)
    assert.match(after.text, /Tekst stare verzije/)
    assert.ok(after.snapshots.some((copy) => copy.text.includes('Tekst prije vraćanja.')), 'tekst prije vraćanja mora ostati kao kopija')
    await context.close()
  })

  await step('puna pohrana: jasna poruka, izvoz i oporavak', async () => {
    const context = await openContext(browser, { state })
    const manuscript = await seeded(context, '40000000-0000-4000-8000-000000000001')
    const page = await open(context, manuscript)
    await page.waitForTimeout(1200)
    await page.evaluate(() => { window.__put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = () => { throw new DOMException('puno', 'QuotaExceededError') } })
    await type(page, 'Ovo ne stane.')
    await page.getByText('Pohrana preglednika je puna, pa se izmjene ne spremaju.').waitFor(wait)
    await shot(page, 'puna-pohrana-1280')
    await page.setViewportSize({ width: 375, height: 812 }); await shot(page, 'puna-pohrana-375'); await page.setViewportSize({ width: 1280, height: 900 })
    const backup = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Preuzmi sigurnosnu kopiju' }).click()
    assert.match(await readFile(await (await backup).path(), 'utf8'), /Ovo ne stane/)
    await page.evaluate(() => { IDBObjectStore.prototype.put = window.__put })
    await page.getByRole('button', { name: 'Pokušaj spremiti' }).click()
    await page.getByText('Pohrana preglednika je puna').waitFor({ state: 'detached', ...wait })
    assert.match((await stored(page, manuscript.projectId)).text, /Ovo ne stane/)
    await context.close()
  })

  await step('privatni način bez IndexedDB: poruka, prihvat poglavlja i Word rade', async () => {
    const chat = { calls: [] }
    const context = await openContext(browser, { chat, state })
    const { projectId } = await seeded(context, '40000000-0000-4000-8000-000000000002')
    await context.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { value: { open() { throw new DOMException('blokirano', 'SecurityError') } }, configurable: true }) })
    const page = await open(context, { projectId })
    await page.getByText('Preglednik ne dopušta spremanje na ovom uređaju.').waitFor(wait)
    await shot(page, 'privatni-nacin-1280')
    await type(page, 'Tekst u privatnom prozoru.')
    await page.getByRole('button', { name: 'Preuzmi Word' }).click()
    const dialog = page.getByRole('dialog', { name: 'Word prema pravilima fakulteta' })
    await dialog.getByLabel('Ime i prezime').fill('Test Student')
    const docx = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Preuzmi Word' }).click()
    assert.equal((await readFile(await (await docx).path())).subarray(0, 2).toString('latin1'), 'PK')
    await context.close()
  })

  await step('dvije kartice i spremanje na račun: zastarjela kartica ne prepisuje račun', async () => {
    const remote = { revision: 0, manuscript: null }
    const cloud = async (route, json) => {
      const request = route.request()
      const { pathname } = new URL(request.url())
      const row = () => ({ projectKey: remote.manuscript?.projectId, title: 'Rad', revision: remote.revision, hash: remote.hash ?? 'a'.repeat(64), updatedAt: new Date().toISOString(), bytes: 1 })
      if (pathname === '/api/manuscripts') return json(route, { manuscripts: remote.revision ? [row()] : [] })
      if (request.method() === 'PUT') {
        const body = request.postDataJSON()
        if (body.baseRevision !== remote.revision) return json(route, { status: 'conflict', revision: remote.revision, updatedAt: '' })
        remote.revision += 1; remote.manuscript = body.manuscript
        return json(route, { status: 'saved', revision: remote.revision, updatedAt: new Date().toISOString() })
      }
      return remote.revision ? json(route, { ...row(), manuscript: remote.manuscript }) : json(route, { code: 'not_found' }, 404)
    }
    const context = await openContext(browser, { cloud, state })
    await context.addInitScript(() => localStorage.setItem('katedra-manuscript-sync-consent:00000000-0000-4000-8000-000000000001', JSON.stringify({ version: 'manuscript-sync-v1', at: '2026-01-01T00:00:00.000Z' })))
    const manuscript = await seeded(context, '50000000-0000-4000-8000-000000000001')
    const first = await open(context, manuscript)
    await first.waitForTimeout(3000)
    const second = await open(context, manuscript)
    await second.waitForTimeout(3000)
    await type(first, 'PRVA KARTICA na računu.')
    await first.waitForTimeout(5500)
    assert.match(JSON.stringify(remote.manuscript), /PRVA KARTICA/)
    // Druga kartica tipka bez povratka u fokus, pa ne zna za prvu.
    await second.evaluate(() => { document.querySelector('[contenteditable=true]')?.focus() })
    await second.keyboard.type('Druga kartica.')
    await second.waitForTimeout(6500)
    assert.match(JSON.stringify(remote.manuscript), /PRVA KARTICA/, 'račun mora zadržati verziju iz prve kartice')
    await second.getByRole('alertdialog').getByRole('button', { name: 'Učitaj verziju iz druge kartice' }).click(wait)
    await second.waitForTimeout(6000)
    assert.match(JSON.stringify(remote.manuscript), /PRVA KARTICA/)
    assert.equal(await second.getByRole('alertdialog').count(), 0, 'nakon odluke nema novog sukoba')
    await context.close()
  })

  assert.ok(state.length > 0)
  assert.doesNotMatch(state.join('\n'), /KARTICA|rijec5|Tekst dijela|privatnom prozoru/, 'tekst rada ne smije ići u /api/state')
  assert.deepEqual(errors, [], `greške stranice:\n${errors.join('\n')}`)
  console.log('LOST_WORK_BROWSER_E2E_PASS')
} finally {
  await browser.close()
}
