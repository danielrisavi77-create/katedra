import { describe, expect, it } from 'vitest'

import { chatResponseFailure, readBudgetHeaders, readResearchHeaders } from './chat-stream'
import { classifyChatError } from '../../app/pisi/components/live-writing/use-chat-live-writing'
import { ChatStreamError } from './chat-stream'
import { budgetNote } from '../../app/pisi/components/live-writing/live-writing-studio'

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

describe('proracun Passa u klijentu (Lekta 0219)', () => {
  it('402 budget nosi poruku posluzitelja i razlog, ne "Aktiviraj Pass"', async () => {
    const failure = await chatResponseFailure(reply(402, { error: 'Iskorišten je proračun ovog paketa za AI pisanje.', reason: 'budget' }))
    expect(failure).toEqual({ message: 'Iskorišten je proračun ovog paketa za AI pisanje.', reason: 'budget' })
  })

  it('negativna kontrola: 402 bez razloga budget ostaje poziv na Pass', async () => {
    const failure = await chatResponseFailure(reply(402, { error: 'x', reason: 'no-pass' }))
    expect(failure.message).toBe('Aktiviraj Pass za ovaj projekt.')
  })

  it('studio: budget nudi dokup i kad poruka nosi referencu, obicni 402 je billing', async () => {
    const failure = await chatResponseFailure(reply(402, { error: 'Iskorišten je proračun ovog paketa.', reason: 'budget' }, { 'x-request-id': 'abc-1' }))
    expect(failure.message).toMatch(/Referenca: abc-1$/)
    expect(classifyChatError(new ChatStreamError(failure.message, 402, failure.reason)).kind).toBe('budget')
    expect(classifyChatError(new ChatStreamError('Aktiviraj Pass za ovaj projekt.', 402, 'no-pass')).kind).toBe('billing')
  })

  it('preostali proracun iz zaglavlja i redak u studiju', () => {
    const ok = new Response('', { headers: { 'x-katedra-budget-scope': 'pass', 'x-katedra-budget-total': '1000000', 'x-katedra-budget-remaining': '863000' } })
    const budget = readBudgetHeaders(ok)
    expect(budget).toEqual({ scope: 'pass', total: 1_000_000, remaining: 863_000 })
    expect(budgetNote(budget)).toBe('Preostalo u paketu: 86 % proračuna za AI pisanje.')
  })

  it('negativna kontrola: bez zaglavlja, neispravna vrijednost ili dnevni strop nema retka', () => {
    expect(readBudgetHeaders(new Response(''))).toBeNull()
    expect(readBudgetHeaders(new Response('', { headers: { 'x-katedra-budget-scope': 'pass', 'x-katedra-budget-total': '0', 'x-katedra-budget-remaining': '5' } }))).toBeNull()
    expect(budgetNote({ scope: 'daily', total: 100_000, remaining: 10 })).toBeNull()
  })
})

describe('readResearchHeaders', () => {
  const response = (headers: Record<string, string>) => new Response('', { headers })
  it('čita vrstu istraživanja i dekodira obrazloženje s hrvatskim slovima', () => {
    expect(readResearchHeaders(response({ 'x-katedra-research-kind': 'teorijski', 'x-katedra-research-basis': encodeURIComponent('struka bez uzorka (čitanje)') }))).toEqual({ kind: 'teorijski', basis: 'struka bez uzorka (čitanje)' })
  })
  it('kontrola: bez zaglavlja ili s nepoznatom vrstom vraća null', () => {
    expect(readResearchHeaders(response({}))).toBeNull()
    expect(readResearchHeaders(response({ 'x-katedra-research-kind': 'mjesoviti' }))).toBeNull()
  })
})
