import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const baseUrl = String(process.env.KATEDRA_PISI_URL || 'http://localhost:3000').replace(/\/$/u, '')
const browser = await chromium.launch({ headless: true })
const context = await browser.newContext()
const page = await context.newPage()
const errors = []
page.on('pageerror', (error) => errors.push(String(error)))

try {
  await page.goto(`${baseUrl}/pisi?tip=z`, { waitUntil: 'domcontentloaded' })
  const newWork = page.getByRole('button', { name: /Novi rad/i })
  await newWork.waitFor({ state: 'visible' })
  if (await newWork.isVisible().catch(() => false)) {
    await newWork.click()
    await page.getByLabel(/Fakultet ili ustanova/i).fill('FPZG')
    await page.getByRole('button', { name: /Dalje/i }).click()
    await page.getByRole('button', { name: /Imam temu/i }).click()
    await page.getByRole('button', { name: /Dalje/i }).click()
    await page.getByLabel(/Tema rada/i).fill('Stvarni produkcijski rukopis')
    await page.getByRole('button', { name: /Dalje/i }).click()
    await page.getByRole('button', { name: /Otvori projekt/i }).click()
    await page.getByRole('button', { name: /Nastavi u projektu/i }).click()
    await page.getByRole('button', { name: 'Pisanje', exact: true }).click()
  }

  await page.getByLabel('Pitaj Katedru').waitFor({ state: 'visible' })
  const requestType = page.getByRole('group', { name: 'Vrsta zahtjeva' })
  await requestType.waitFor({ state: 'visible' })
  assert.equal(await requestType.getByRole('button', { name: 'Postavi pitanje' }).getAttribute('aria-pressed'), 'true')
  assert.ok(await requestType.getByRole('button', { name: 'Napiši nacrt sekcije' }).count(), 'composer should expose an explicit draft action')
  const uploader = page.getByLabel('Dodaj materijal u chat')
  await uploader.waitFor({ state: 'visible' })
  await uploader.setInputFiles({ name: 'upute.txt', mimeType: 'text/plain', buffer: Buffer.from('Mentorove upute za uvod.') })
  await page.getByText('upute.txt', { exact: true }).waitFor({ state: 'visible' })
  await page.waitForFunction(() => Object.keys(localStorage).some((key) => key.startsWith('katedra_composer_materials_v1:')))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByLabel('Pitaj Katedru').waitFor({ state: 'visible' })
  await page.getByText('upute.txt', { exact: true }).waitFor({ state: 'visible' })
  await page.getByRole('button', { name: 'Predloži sljedeći korak' }).waitFor({ state: 'visible' })
  assert.equal(await page.getByText('Interaktivni prototip').count(), 0)

  // Synthetic local metadata exercises the real History/export UI. This is
  // not an authenticated chat/provider or billing integration assertion.
  await page.evaluate(() => {
    const readyKey = Object.keys(localStorage).find(key => key.startsWith('katedra_manuscript_ready:'))
    if (!readyKey) throw new Error('Synthetic workspace project was not persisted')
    const projectId = readyKey.slice('katedra_manuscript_ready:'.length)
    localStorage.setItem(`katedra_ai_ledger_v1:${projectId}`, JSON.stringify({
      schemaVersion: 1, projectId, entries: [{
        projectId, proposalId: 'browser-proposal-1', sectionId: 'browser-section-1', action: 'draft',
        requestedAt: '2026-09-08T00:00:00.000Z', outcome: 'requested', decision: 'none',
        prompt: 'SYNTHETIC_PRIVATE_PROMPT', output: 'SYNTHETIC_PRIVATE_OUTPUT',
      }],
    }))
  })
  await page.getByRole('button', { name: 'Dodatne radnje' }).click()
  await page.getByRole('menuitem', { name: /^Alati/ }).click()
  await page.getByRole('button', { name: 'Povijest', exact: true }).click()
  await page.getByRole('heading', { name: 'Lokalna povijest projekta' }).waitFor()
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Izvezi AI evidenciju' }).click()
  const download = await downloadPromise
  const exported = await readFile(await download.path(), 'utf8')
  assert.doesNotMatch(exported, /SYNTHETIC_PRIVATE/)
  assert.equal(JSON.parse(exported).entries[0].outcome, 'requested')
  assert.equal(JSON.parse(exported).entries[0].billing, 'unknown')
  await page.getByRole('button', { name: 'Zatvori projektne alate' }).click()

  // Word po fakultetu: dijalog prijavljuje podrijetlo vrijednosti, preuzima pravi DOCX i nudi
  // provjeru u Lekti. Katedra ne provjerava dokument i ne prikazuje ocjenu.
  const editor = page.getByLabel(/^Tekst sekcije /).first()
  await editor.click()
  await page.keyboard.type('Prvi odlomak rada za izvoz.')
  const exportButton = page.getByRole('button', { name: /Izvezi DOCX/ }).first()
  await exportButton.waitFor({ state: 'visible' })
  await page.waitForFunction(() => !document.querySelector('.pis-export-button')?.hasAttribute('disabled'))
  await exportButton.click()
  const exportDialog = page.getByRole('dialog', { name: 'Word prema pravilima fakulteta' })
  await exportDialog.waitFor()
  await exportDialog.getByText(/to radi samo Lekta/).waitFor()
  assert.ok(await exportDialog.getByText('zadano, provjeri s mentorom').count(), 'fallback values must be labelled for the student')
  assert.doesNotMatch(await exportDialog.innerText(), /\/100|ocjena/i)
  await exportDialog.getByLabel('Ime i prezime').fill('Test Student')
  const docxDownload = page.waitForEvent('download')
  await exportDialog.getByRole('button', { name: 'Preuzmi Word' }).click()
  const docxBytes = await readFile(await (await docxDownload).path())
  assert.equal(docxBytes.subarray(0, 2).toString('latin1'), 'PK', 'export must be a ZIP package')
  assert.ok(docxBytes.includes(Buffer.from('word/document.xml')), 'export must contain word/document.xml')
  const lektaLink = page.getByRole('link', { name: 'Provjeri u Lekti' })
  await lektaLink.waitFor()
  assert.ok(new URL(await lektaLink.getAttribute('href')).searchParams.get('project'), 'Lekta link must stay project-bound')
  await page.getByRole('button', { name: 'Zatvori', exact: true }).click()

  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: width < 800 ? 844 : 900 })
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    assert.ok(overflow <= 1, `${width}px viewport has horizontal overflow of ${overflow}px`)
  }

  assert.deepEqual(errors, [], `browser page errors:\n${errors.join('\n')}`)
  console.log('PISI_WORKSPACE_BROWSER_E2E_PASS')
} finally {
  await browser.close()
}
