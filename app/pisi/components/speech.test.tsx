// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createManuscript, plainTextDocument } from '../../../lib/manuscript/model'
import { narrationNotes } from '../../../lib/speech/narration'
import { oralDefenseRequest } from '../../../lib/speech/oral-defense'
import { readingSentences } from '../../../lib/speech/reading'
import { DefensePractice } from './defense-practice'
import { DictationButton } from './dictation-button'
import { ListenPanel } from './listen-panel'
import { NarratePanel } from './narrate-panel'

class Utterance {
  lang = ''; rate = 1; voice = null
  onend: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(public text: string) {}
}
const spoken: Utterance[] = []
const synthesis = { speak: (utterance: Utterance) => { spoken.push(utterance) }, cancel: vi.fn(), getVoices: () => [] }

class Recognition {
  static last: Recognition | null = null
  lang = ''; continuous = false; interimResults = false
  onresult: ((event: unknown) => void) | null = null
  onerror: ((event: { error: string }) => void) | null = null
  onend: (() => void) | null = null
  start = vi.fn(); stop = vi.fn(); abort = vi.fn()
  constructor() { Recognition.last = this }
}

const result = (text: string, isFinal: boolean) => ({ isFinal, 0: { transcript: text } })

beforeEach(() => {
  spoken.length = 0
  Recognition.last = null
  localStorage.clear()
  vi.stubGlobal('speechSynthesis', synthesis)
  vi.stubGlobal('SpeechSynthesisUtterance', Utterance)
  vi.stubGlobal('SpeechRecognition', Recognition)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const section = { title: 'Uvod', content: plainTextDocument('Odaziv pada (Horvat, 2020, str. 4). Rat (vidi dolje) traje. Kovač (2019) tvrdi isto [12].') }

describe('čitanje poglavlja', () => {
  it('preskače samo citate, a obične zagrade ostavlja', () => {
    expect(readingSentences(section.content, { skipCitations: true })).toEqual(['Odaziv pada.', 'Rat (vidi dolje) traje.', 'Kovač tvrdi isto.'])
    expect(readingSentences(section.content, { skipCitations: false })[0]).toContain('(Horvat, 2020, str. 4)')
  })

  it('čita redom, ističe rečenicu, pauzira i mijenja brzinu', () => {
    render(<ListenPanel section={section} />)
    fireEvent.click(screen.getByRole('button', { name: 'Slušaj rad' }))
    fireEvent.click(screen.getByRole('button', { name: 'Čitaj' }))
    expect(spoken[0].text).toBe('Odaziv pada.')
    expect(spoken[0].lang).toBe('hr-HR')
    act(() => spoken[0].onend?.())
    expect(screen.getByRole('listitem', { current: true }).textContent).toBe('Rat (vidi dolje) traje.')
    fireEvent.click(screen.getByRole('button', { name: 'Pauza' }))
    // Zakašnjeli end prekinute izreke ne smije nastaviti čitanje.
    act(() => spoken[1].onend?.())
    expect(spoken).toHaveLength(2)
    fireEvent.change(screen.getByLabelText('Brzina'), { target: { value: '1.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Čitaj' }))
    expect(spoken[2]).toMatchObject({ text: 'Rat (vidi dolje) traje.', rate: 1.5 })
  })

  it('bez čitanja naglas to kaže i ne nudi gumbe', () => {
    vi.stubGlobal('speechSynthesis', undefined)
    render(<ListenPanel section={section} />)
    fireEvent.click(screen.getByRole('button', { name: 'Slušaj rad' }))
    expect(screen.getByText('Ovaj preglednik ne može čitati naglas.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Čitaj' })).toBeNull()
  })
})

describe('glasovni unos', () => {
  it('prije prvog snimanja upozorava i svaki komad dodaje jednom', () => {
    const onText = vi.fn()
    render(<DictationButton onText={onText} />)
    fireEvent.click(screen.getByRole('button', { name: 'Govori' }))
    expect(screen.getByText(/može slati zvuk/)).toBeTruthy()
    expect(Recognition.last).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'U redu, snimaj' }))
    const recognition = Recognition.last!
    expect(recognition.lang).toBe('hr-HR')
    act(() => recognition.onresult?.({ resultIndex: 0, results: [result('prva', true), result('dru', false)] }))
    act(() => recognition.onresult?.({ resultIndex: 0, results: [result('prva', true), result('druga', true)] }))
    expect(onText.mock.calls.map((call) => call[0])).toEqual(['prva', 'druga'])
    act(() => recognition.onerror?.({ error: 'not-allowed' }))
    expect(screen.getByRole('alert').textContent).toContain('Mikrofon nije dopušten')
  })

  it('bez podrške preglednika ostaje tipkanje', () => {
    vi.stubGlobal('SpeechRecognition', undefined)
    render(<NarratePanel sectionId="a" sectionTitle="Uvod" busy={false} onDraft={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ispričaj poglavlje' }))
    expect(screen.getByText(/Glasovni unos nije dostupan/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Govori' })).toBeNull()
    expect(screen.getByLabelText('Prijepis')).toBeTruthy()
  })
})

describe('ispričaj poglavlje', () => {
  it('šalje ispravljen prijepis tek na zahtjev i čuva ga po poglavlju', () => {
    const onDraft = vi.fn()
    const view = render(<NarratePanel sectionId="a" sectionTitle="Uvod" busy={false} onDraft={onDraft} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ispričaj poglavlje' }))
    const send = screen.getByRole('button', { name: 'Složi nacrt iz mojih riječi' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Prijepis'), { target: { value: 'Ovo je moja tvrdnja o odazivu birača u Hrvatskoj.' } })
    expect(onDraft).not.toHaveBeenCalled()
    view.rerender(<NarratePanel sectionId="b" sectionTitle="Metoda" busy={false} onDraft={onDraft} />)
    expect((screen.getByLabelText('Prijepis') as HTMLTextAreaElement).value).toBe('')
    view.rerender(<NarratePanel sectionId="a" sectionTitle="Uvod" busy={false} onDraft={onDraft} />)
    fireEvent.click(screen.getByRole('button', { name: 'Složi nacrt iz mojih riječi' }))
    expect(onDraft).toHaveBeenCalledWith('Ovo je moja tvrdnja o odazivu birača u Hrvatskoj.')
  })

  it('javlja dodane brojke i citate, a vjeran nacrt ne', () => {
    const said = 'Odaziv je 46 posto i to je malo.'
    expect(narrationNotes(said, 'Odaziv iznosi 46 %, što je malo [TREBA IZVOR].')).toEqual([])
    const notes = narrationNotes(said, 'Odaziv iznosi 46 %, a 2020. bio je 61 % (Horvat, 2021).')
    expect(notes.join(' ')).toMatch(/2020, 61, 2021/)
    expect(notes.join(' ')).toContain('(Horvat, 2021)')
  })
})

describe('glasovna obrana', () => {
  const base = createManuscript({ projectId: 'p', workType: 'd' })
  const manuscript = { ...base, sections: base.sections.map((item, index) => ({ ...item, content: plainTextDocument(`Tekst dijela ${index}.`) })) }

  it('gradi zadatak nad poglavljem s odgovorom, ostatak rada ide kao materijal', () => {
    const target = manuscript.sections[2]
    const request = oralDefenseRequest(manuscript, 'Zašto ova metoda?', 'Zato što. '.repeat(600), target.title)
    expect(request.task.kind).toBe('question')
    expect(request.task.sectionId).toBe(target.id)
    expect(request.task.instruction.length).toBeLessThanOrEqual(4000)
    expect(request.task.instruction).toContain('Ne ocjenjuj naglasak')
    expect(request.materials.some((item) => item.name === `Rad: ${target.title}`)).toBe(false)
    expect(request.materials.length).toBeGreaterThan(0)
  })

  it('čita pitanje, šalje utipkani odgovor i pokazuje povratnu informaciju', async () => {
    const stream = 'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Dobro polazište."}}\n\n'
    const fetchMock = vi.fn(async () => new Response(stream, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<DefensePractice manuscript={manuscript} questions={[{ question: 'Koja su ograničenja?' }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Vježbaj obranu naglas' }))
    expect(spoken[0].text).toBe('Koja su ograničenja?')
    expect(fetchMock).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Tvoj odgovor'), { target: { value: 'Uzorak je mali.' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Usporedi s radom' })) })
    expect(await screen.findByText('Dobro polazište.')).toBeTruthy()
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body)).task).toMatchObject({ kind: 'question' })
  })
})
