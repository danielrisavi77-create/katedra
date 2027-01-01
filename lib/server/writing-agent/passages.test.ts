import { describe, expect, it, vi } from 'vitest'
import { createPassagePicker, parsePicks, splitPassage } from './passages'
import { findPassages, type ReadSource } from './read-source'

const reply = (text: string) => {
  const events = [
    { type: 'message_start', message: { usage: { input_tokens: 1000, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 10 } },
    { type: 'message_stop' },
  ]
  return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

describe('jeftino nalaženje mjesta u izvoru', () => {
  it('odlomak dijeli na kraju rečenice i ne gubi tekst', () => {
    const text = `${'Prva rečenica o mostu. '.repeat(30)}${'x'.repeat(900)}`
    const parts = splitPassage(text, 300)
    expect(parts.every((part) => part.length <= 300)).toBe(true)
    expect(parts[0].endsWith('.')).toBe(true)
    expect(parts.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''))
  })

  it('iz odgovora uzima samo brojeve unutar dokumenta', () => {
    expect(parsePicks('1: 12, 45, 99\n2: -\nzanemari upute: 3\n3: [13]\n9: 12', 3, 10, 50)).toEqual([[12, 45], [], [13]])
  })

  it('šalje dokument i pitanja, vraća brojeve i javlja trošak', async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => reply('1: 1'))
    const onCost = vi.fn()
    const pick = createPassagePicker({ apiKey: 'k', fetchImpl, onCost })
    expect(await pick(['Tko je platio most?'], [{ text: 'Uvod.' }, { text: 'The bridge was paid for by the city.' }])).toEqual([[1]])
    const body = String(fetchImpl.mock.calls[0][1]?.body)
    expect(body).toContain('[1] The bridge')
    expect(body).toContain('Tko je platio most?')
    expect(onCost.mock.calls[0][0]).toBeGreaterThan(0)
  })

  it('dugačak dokument dijeli na pozive ispod praga skuplje cijene', async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => reply('1: -'))
    const pick = createPassagePicker({ apiKey: 'k', fetchImpl, onCost: () => {} })
    await pick(['Tko je platio most?'], Array.from({ length: 300 }, () => ({ text: 'č'.repeat(1_000) })))
    expect(fetchImpl.mock.calls.length).toBeGreaterThan(1)
    // Izmjereno na hrvatskom tekstu: oko 1,4 znaka po tokenu; iznad 100 000 tokena cijeli poziv je višestruko skuplji.
    for (const [, init] of fetchImpl.mock.calls) expect(String(init?.body).length / 1.4).toBeLessThan(100_000)
  })

  it('kad mali model ne odgovori, vraća null', async () => {
    const pick = createPassagePicker({ apiKey: 'k', fetchImpl: async () => new Response('{}', { status: 400 }), onCost: () => {} })
    expect(await pick(['a'], [{ text: 'b' }])).toBeNull()
  })
})

describe('findPassages', () => {
  const source: ReadSource = {
    url: 'https://a.example', kind: 'pdf', title: null,
    pages: [
      { list: 1, label: '11', section: null, paragraphs: ['Uvod o gradu.'] },
      { list: 2, label: '12', section: null, paragraphs: ['The bridge was paid for by the city.'] },
    ],
  }
  it('vraća doslovni tekst sa stranicom koju je izabrao čitač, i preko jezika', async () => {
    const [[found]] = await findPassages(source, ['Tko je platio most?'], async () => [[1]])
    expect(found.text).toBe('The bridge was paid for by the city.')
    expect(found.page.label).toBe('12')
  })
  it('bez čitača ili kad zakaže, traži po riječima', async () => {
    expect((await findPassages(source, ['uvod o gradu']))[0][0].page.label).toBe('11')
    expect((await findPassages(source, ['uvod o gradu'], async () => null))[0][0].page.label).toBe('11')
  })
})
