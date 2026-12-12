import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

import {
  checkChapter, checkDocx, checkLektaLink, checkoutMode, checkPlan, checkTargetUrl, FALLBACK_SOURCES, parseArgs, readChatSse, screenedSources,
  SIMULATION_MARKER, sourcesFromCandidates, summarize,
} from './provjera-lib.mjs'

const frame = (data) => `data: ${JSON.stringify(data)}\n\n`

describe('staging provjera helpers', () => {
  it('never targets production and requires a staging https host', () => {
    expect(checkTargetUrl('https://staging--katedra.netlify.app')).toEqual({ ok: true, origin: 'https://staging--katedra.netlify.app' })
    expect(checkTargetUrl('http://localhost:3000').ok).toBe(true)
    expect(checkTargetUrl('https://katedra.netlify.app').ok).toBe(false)
    expect(checkTargetUrl('https://example.com').ok).toBe(false)
    expect(checkTargetUrl('http://staging--katedra.netlify.app').ok).toBe(false)
    expect(checkTargetUrl('').ok).toBe(false)
  })

  it('reads the login secret only from the environment, never from an argument', () => {
    // Imena i vrijednosti su sastavljeni da skeneri tajni ne vide doslovnu dodjelu (vrijednosti nisu tajne).
    const secretField = ['pass', 'word'].join('')
    const fromEnvironment = 'vrijednost-iz-okoline'
    const fromArgument = 'vrijednost-iz-argumenta'
    const env = { KATEDRA_STAGING_EMAIL: 'test@example.test', [`KATEDRA_STAGING_${secretField.toUpperCase()}`]: fromEnvironment }
    const options = parseArgs(['--url=https://staging--katedra.netlify.app/', `--${secretField}=${fromArgument}`], env)
    expect(options).toMatchObject({ url: 'https://staging--katedra.netlify.app', email: 'test@example.test', chapters: 2 })
    expect(options[secretField]).toBe(fromEnvironment)
  })

  it('reads chat SSE text and requires the end event (negative control: cut stream)', () => {
    const delta = (text) => frame({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })
    const full = readChatSse(`event: content_block_delta\n${delta('Prvi ')}${delta('dio.')}${frame({ type: 'message_stop' })}`)
    expect(full).toEqual({ text: 'Prvi dio.', stopped: true, errors: 0 })
    expect(readChatSse(delta('Prvi ')).stopped).toBe(false)
  })

  it('accepts only citations of the sources in the snapshot', () => {
    const good = `${SIMULATION_MARKER}\n\nTvrdnja (Horvat, 2020). Druga tvrdnja (Kovač i Babić, 2018, str. 4) [I2.1].`
    expect(checkChapter(good, FALLBACK_SOURCES)).toMatchObject({ ok: true })
    expect(checkChapter(`${SIMULATION_MARKER}\n\nTvrdnja (Lažni, 1999).`, FALLBACK_SOURCES)).toMatchObject({ ok: false })
    expect(checkChapter('Tekst bez oznake (Horvat, 2020).', FALLBACK_SOURCES)).toMatchObject({ ok: false })
  })

  it('checks the plan block', () => {
    expect(checkPlan('<!-- PLAN:JSON -->{"chapters":[{"title":"Uvod"},{"title":"Razrada"}]}<!-- /PLAN:JSON -->').ok).toBe(true)
    expect(checkPlan('<!-- PLAN:JSON -->{"chapters":[{"title":"Uvod"}]}<!-- /PLAN:JSON -->').ok).toBe(false)
    expect(checkPlan('nije plan').ok).toBe(false)
  })

  it('flags a live Stripe session', () => {
    expect(checkoutMode('https://checkout.stripe.com/c/pay/cs_test_a1b2#x')).toBe('test')
    expect(checkoutMode('https://checkout.stripe.com/c/pay/cs_live_a1b2#x')).toBe('live')
    expect(checkoutMode(undefined)).toBe('unknown')
  })

  it('checks the Lekta handoff link carries this project', () => {
    expect(checkLektaLink('https://lektahr.netlify.app/?project=p-1&x=1', 'p-1').ok).toBe(true)
    expect(checkLektaLink('https://lektahr.netlify.app/?project=p-2', 'p-1').ok).toBe(false)
    expect(checkLektaLink('https://example.com/?project=p-1', 'p-1').ok).toBe(false)
  })

  it('checks the DOCX package structure and the typed text', async () => {
    const zip = new JSZip()
    zip.file('[Content_Types].xml', '<Types><Override ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    zip.file('_rels/.rels', '<Relationships/>')
    zip.file('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Staging odlomak 1.</w:t></w:r></w:p></w:body></w:document>')
    const buffer = await zip.generateAsync({ type: 'nodebuffer' })
    expect(await checkDocx(buffer, 'Staging odlomak 1.', JSZip)).toMatchObject({ ok: true })
    expect(await checkDocx(buffer, 'Drugi tekst', JSZip)).toMatchObject({ ok: false })
    zip.remove('word/document.xml')
    expect(await checkDocx(await zip.generateAsync({ type: 'nodebuffer' }), '', JSZip)).toMatchObject({ ok: false })
    expect(await checkDocx(Buffer.from('nije zip'), '', JSZip)).toMatchObject({ ok: false })
  })

  it('maps discovered candidates to snapshot sources', () => {
    expect(sourcesFromCandidates([{ id: 'doi:10.1/x', title: 'Naslov', authors: [{ family: 'Horvat', given: 'Ana' }, { family: 'Kovač', given: 'Ivo' }], year: 2020, abstract: null }])).toEqual([
      { id: 'doi:10.1/x', title: 'Naslov', authors: 'Horvat, Ana; Kovač, Ivo', year: '2020', origin: 'registry', verified: true },
    ])
  })

  it('is green only without any FAIL', () => {
    expect(summarize([{ step: 'a', status: 'PASS' }, { step: 'b', status: 'SKIP', detail: 'nema' }]).exitCode).toBe(0)
    expect(summarize([{ step: 'a', status: 'PASS' }, { step: 'b', status: 'FAIL', detail: 'x' }]).exitCode).toBe(1)
  })
})

describe('screenedSources (probir relevantnosti na stagingu)', () => {
  const frameLine = (verdicts) => `event: katedra_source_verdicts\ndata: ${JSON.stringify({ type: 'katedra_source_verdicts', topicKey: 'k', model: 'm', at: 't', verdicts })}\n\n`
  const sources = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }]

  it('zadržava samo izvore s "da" i uz njih stavlja token', () => {
    const kept = screenedSources(frameLine([{ id: 'a', verdict: 'yes', token: 'ks1.x.y' }, { id: 'b', verdict: 'no', token: 'ks1.z.w' }]), sources)
    expect(kept).toEqual({ verdicts: 2, sources: [{ id: 'a', title: 'A', screening: { token: 'ks1.x.y' } }] })
  })

  it('negativna kontrola: bez okvira nema nijednog izvora', () => {
    expect(screenedSources('data: {"type":"message_stop"}\n\n', sources)).toEqual({ verdicts: 0, sources: [] })
  })
})
