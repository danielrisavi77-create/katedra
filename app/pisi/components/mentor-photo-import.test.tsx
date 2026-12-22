// @vitest-environment jsdom

import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ChatStreamError } from '../../../lib/manuscript/chat-stream'
import { MentorPhotoError, type PhotoRemark } from '../../../lib/manuscript/mentor-photo'
import { plainTextDocument } from '../../../lib/manuscript/model'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { MentorPhotoImport } from './mentor-photo-import'

const manuscript = { projectId: 'p', title: 'Rad', sources: [], meta: {}, sections: [{ id: 'u', title: 'Uvod', kind: 'chapter', order: 0, status: 'draft', updatedAt: '', content: plainTextDocument('Tekst uvoda.') }] } as unknown as ManuscriptV1
const remark = (extra: Partial<PhotoRemark> = {}): PhotoRemark => ({ text: 'Izvor!', printed: '', sectionId: 'u', suggestion: 'Dodaj izvor.', confidence: 'visoka', ...extra })
const file = (name: string) => new File(['x'], name, { type: 'image/jpeg' })
const revoke = vi.fn()

beforeEach(() => { let n = 0; Object.assign(URL, { createObjectURL: () => `blob:${n++}`, revokeObjectURL: revoke }) })
afterEach(() => { cleanup(); vi.clearAllMocks() })

function setup(read: ReturnType<typeof vi.fn>, prepare = vi.fn(async () => ({ base64: 'QQ==', blob: new Blob() }))) {
  const onImport = vi.fn((items: unknown[]) => items.length)
  const view = render(<MentorPhotoImport manuscript={manuscript} onImport={onImport} read={read as never} prepare={prepare as never} />)
  const [camera, files] = Array.from(view.container.querySelectorAll<HTMLInputElement>('input[type=file]'))
  return { user: userEvent.setup({ applyAccept: false }), onImport, prepare, camera, files, ...view }
}
const send = () => screen.findByRole('button', { name: /Pošalji AI-ju i pročitaj/ })

describe('MentorPhotoImport', () => {
  it('kaže kamo slika ide i ništa ne šalje bez izričitog klika', async () => {
    const read = vi.fn(async () => ({ remarks: [remark()], more: false }))
    const { user, camera, files, onImport } = setup(read)
    expect(screen.getByText(/vanjskom AI pružatelju/).textContent).toMatch(/lokaciju.*Katedra je ne sprema/)
    expect([camera.getAttribute('capture'), files.multiple]).toEqual(['environment', true])
    await user.upload(files, [file('a.jpg'), file('b.jpg')])
    await screen.findByRole('button', { name: 'Pošalji AI-ju i pročitaj (2)' })
    expect(read).not.toHaveBeenCalled()
    await user.click(await send())
    await screen.findByText(/Pronađeno primjedbi: 2/)
    expect(read).toHaveBeenCalledTimes(2)
    expect(onImport).not.toHaveBeenCalled()
  })

  it('sprema tek ispravljeno i potvrđeno; nesigurno nije unaprijed odabrano i ostaje za pregled', async () => {
    const { user, files, onImport } = setup(vi.fn(async () => ({ remarks: [remark(), remark({ text: 'Skrati', confidence: 'srednja' })], more: false })))
    await user.upload(files, file('a.jpg'))
    await user.click(await send())
    const first = within(await screen.findByRole('group', { name: 'Primjedba 1' }))
    expect((within(screen.getByRole('group', { name: 'Primjedba 2' })).getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
    await user.clear(first.getByLabelText('Što piše'))
    await user.type(first.getByLabelText('Što piše'), 'Izvor za tezu!')
    await user.selectOptions(first.getByLabelText('Dio rada'), '')
    await user.click(screen.getByRole('button', { name: 'Dodaj na popis (1)' }))
    expect(onImport).toHaveBeenCalledExactlyOnceWith([{ text: 'Izvor za tezu!', origin: 'slika', sectionId: '', suggestion: 'Dodaj izvor.' }])
    expect(screen.getByRole('status').textContent).toBe('Dodano zadataka: 1. Za pregled je ostalo: 1.')
    expect(screen.getByDisplayValue('Skrati')).toBeTruthy()
    expect(revoke).not.toHaveBeenCalled()
  })

  it('potpuno nečitka primjedba ne može na popis dok je student ne upiše', async () => {
    const { user, files } = setup(vi.fn(async () => ({ remarks: [remark({ text: '[nečitko]', suggestion: '', confidence: 'niska' })], more: false })))
    await user.upload(files, file('a.jpg'))
    await user.click(await send())
    const box = await screen.findByRole('checkbox') as HTMLInputElement
    expect(box.disabled).toBe(true)
    await user.clear(screen.getByLabelText('Što piše'))
    await user.type(screen.getByLabelText('Što piše'), 'Predugo')
    expect(box.disabled).toBe(false)
    await user.click(box)
    expect((screen.getByRole('button', { name: 'Dodaj na popis (1)' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('neuspjela slika ostaje za ponovni pokušaj, a pročitana se ne šalje dvaput', async () => {
    const read = vi.fn().mockResolvedValueOnce({ remarks: [remark()], more: false }).mockRejectedValueOnce(new MentorPhotoError('Odgovor nije potpun.')).mockResolvedValueOnce({ remarks: [], more: false })
    const { user, files } = setup(read)
    await user.upload(files, [file('a.jpg'), file('b.jpg')])
    await user.click(await send())
    expect((await screen.findByRole('alert')).textContent).toBe('Odgovor nije potpun.')
    await user.click(await screen.findByRole('button', { name: 'Pošalji AI-ju i pročitaj (1)' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('bez Passa staje nakon prve slike', async () => {
    const read = vi.fn().mockRejectedValue(new ChatStreamError('Aktiviraj Pass za ovaj projekt.', 402))
    const { user, files } = setup(read)
    await user.upload(files, [file('a.jpg'), file('b.jpg')])
    await user.click(await send())
    await screen.findByText('Aktiviraj Pass za ovaj projekt.')
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('neispravna datoteka ne ruši ostale, a zatvaranje prekida čitanje i oslobađa slike', async () => {
    const prepare = vi.fn().mockRejectedValueOnce(new MentorPhotoError('Ovu sliku nije moguće otvoriti.')).mockResolvedValueOnce({ base64: 'QQ==', blob: new Blob() })
    let signal: AbortSignal | undefined
    const { user, files, unmount } = setup(vi.fn((input: { signal: AbortSignal }) => { signal = input.signal; return new Promise(() => {}) }), prepare)
    await user.upload(files, [file('x.heic'), file('b.jpg')])
    expect((await screen.findByText(/x\.heic: Ovu sliku/)).getAttribute('role')).toBe('status')
    await user.click(await send())
    unmount()
    expect(signal?.aborted).toBe(true)
    expect(revoke).toHaveBeenCalledWith('blob:0')
  })
})
