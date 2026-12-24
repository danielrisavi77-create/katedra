// @vitest-environment jsdom
import { readFileSync } from 'node:fs'

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const body = readFileSync('public/katedra-ai-rules.json', 'utf8')
const notice = async () => (await import('./ai-rule-notice')).AiRuleNotice

beforeEach(() => { vi.resetModules(); vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 200 }))) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('AiRuleNotice', () => {
  it('student FPZG-a vidi pravilo iz čl. 8, izvor i datum', async () => {
    const AiRuleNotice = await notice()
    render(<AiRuleNotice unitId="fpzg" workType="d" />)
    const note = await screen.findByRole('note')
    expect(note.textContent).toContain('generiranje dijelova rada navodi kao neprimjerenu uporabu')
    expect(note.textContent).toContain('čl. 8. st. 4.')
    expect(note.textContent).toContain('21. 5. 2026.')
    expect(note.textContent).toContain('Provjereno 24. 12. 2026.')
    expect(note.querySelector('a')?.getAttribute('href')).toMatch(/^https:\/\/www\.fpzg\.unizg\.hr\//)
    // Obavijest, a ne brava: nema potvrde ni gumba koji bi trebalo proći prije pisanja.
    expect(note.querySelector('button, input')).toBeNull()
  })

  it('Algebra: završni pokazuje oba dokumenta, i obrazac i izjavu', async () => {
    const AiRuleNotice = await notice()
    render(<AiRuleNotice unitId="algebra" workType="z" />)
    const note = await screen.findByRole('note')
    for (const text of ['propisanom obrascu', 'nijedan dio nije generirao AI', '21. 10. 2026.', '19. 5. 2025.']) expect(note.textContent).toContain(text)
    expect([...note.querySelectorAll('a')].map((link) => new URL(link.href).hostname)).toEqual(['www.algebra.hr', 'www.algebra.hr'])
  })

  it.each([
    ['nepoznat fakultet', 'muza', 'd', 'nije nam poznato'],
    ['nije odabran', undefined, 'd', 'Fakultet nije odabran'],
    ['druga vrsta rada', 'fpzg', 'r', 'ne govori izrijekom o ovoj vrsti rada'],
  ] as const)('jasno kaže kad pravila nema: %s', async (_label, unit, type, text) => {
    const AiRuleNotice = await notice()
    render(<AiRuleNotice unitId={unit} workType={type} />)
    expect((await screen.findByRole('note')).textContent).toContain(text)
  })

  it('pravilo jednog studija kaže za koga vrijedi i ne predstavlja se kao pravilo fakulteta', async () => {
    const AiRuleNotice = await notice()
    render(<AiRuleNotice unitId="efzg" workType="d" />)
    const text = (await screen.findByRole('note')).textContent
    expect(text).toContain('za cijeli tvoj fakultet nije nam poznato')
    expect(text).toContain('Vrijedi samo za diplomski rad na studiju Ekonomija.')
    expect(text).toContain('bez datuma.')
    expect(text).not.toContain('Pravilo fakulteta o AI-ju.')
  })

  it('uz pravilo fakulteta stoji i strože pravilo odsjeka, s jasnom granicom', async () => {
    const AiRuleNotice = await notice()
    render(<AiRuleNotice unitId="ffzg" workType="d" />)
    const text = (await screen.findByRole('note')).textContent
    expect(text).toContain('Pravilo fakulteta o AI-ju.')
    expect(text).toContain('Vrijedi samo za završne i diplomske radove na Odsjeku za informacijske i komunikacijske znanosti.')
  })

  it('neuspjelo učitavanje ne prikazuje kao da pravila nema', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })))
    const AiRuleNotice = await notice()
    render(<AiRuleNotice unitId="fpzg" workType="d" />)
    expect((await screen.findByRole('note')).textContent).toContain('ne može učitati')
  })
})
