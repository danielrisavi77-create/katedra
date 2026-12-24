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

  it.each([
    ['nepoznat fakultet', 'pmf', 'd', 'nije nam poznato'],
    ['nije odabran', undefined, 'd', 'Fakultet nije odabran'],
    ['druga vrsta rada', 'fpzg', 'r', 'ne govori izrijekom o ovoj vrsti rada'],
  ] as const)('jasno kaže kad pravila nema: %s', async (_label, unit, type, text) => {
    const AiRuleNotice = await notice()
    render(<AiRuleNotice unitId={unit} workType={type} />)
    expect((await screen.findByRole('note')).textContent).toContain(text)
  })

  it('neuspjelo učitavanje ne prikazuje kao da pravila nema', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })))
    const AiRuleNotice = await notice()
    render(<AiRuleNotice unitId="fpzg" workType="d" />)
    expect((await screen.findByRole('note')).textContent).toContain('ne može učitati')
  })
})
