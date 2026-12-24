// @vitest-environment jsdom

import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { PassDialog, isPassSellable } from './pass-dialog'
import { WITHDRAWAL_WAIVER_COPY_VERSION } from '../../../lib/stripe/withdrawal-waiver'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const ALL = ['seminarski', 'zavrsni', 'diplomski']

describe('PassDialog', () => {
  it('does not redirect after the purchase dialog is replaced while checkout is pending', async () => {
    const user = userEvent.setup()
    let finish!: (response: Response) => void
    const fetcher = vi.fn(() => new Promise<Response>(resolve => { finish = resolve }))
    vi.stubGlobal('fetch', fetcher)
    const redirect = vi.fn()
    const props = { open: true, projectId: 'project-1', workType: 's' as const, onClose: vi.fn(), onRedirect: redirect }
    const view = render(<PassDialog sellablePasses={ALL} {...props} />)
    for (const checkbox of screen.getAllByRole('checkbox')) await user.click(checkbox)
    await user.click(screen.getByRole('button', { name: /nastavi na sigurno plaćanje/i }))
    view.rerender(<PassDialog sellablePasses={ALL} {...props} projectId="project-2" />)
    await act(async () => { finish(Response.json({ url: 'https://checkout.stripe.test/old-session' })) })
    expect(redirect).not.toHaveBeenCalled()
    expect(screen.getAllByRole('checkbox').every(checkbox => !(checkbox as HTMLInputElement).checked)).toBe(true)
  })

  it('uz potrošen Pass objašnjava dokup, a prvoj kupnji ne', () => {
    const props = { open: true, projectId: 'project-1', workType: 's' as const, onClose: vi.fn(), sellablePasses: ALL }
    const view = render(<PassDialog {...props} topUp />)
    expect(screen.getByText(/još jedan proračun/)).toBeTruthy()
    for (const next of [<PassDialog key="a" {...props} />, <PassDialog key="b" {...props} topUp sellablePasses={[]} />]) {
      view.rerender(next)
      expect(screen.queryByText(/još jedan proračun/)).toBeNull()
    }
  })

  it('keeps keyboard focus in the legal summary and closes only the inner dialog', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<PassDialog sellablePasses={ALL} open projectId="project-1" workType="s" onClose={onClose} />)
    const trigger = screen.getByRole('button', { name: 'Uvjete korištenja' })
    await user.click(trigger)
    const dialog = screen.getByRole('dialog', { name: 'Sažetak uvjeta korištenja' })
    await user.tab({ shift: true })
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Zatvori' }))
    await user.tab()
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Zatvori sažetak' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Sažetak uvjeta korištenja' })).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(trigger)
  })

  it.each(['reopen', 'project', 'topic', 'package'])('requires fresh consent after purchase context changes: %s', async (change) => {
    const user = userEvent.setup()
    const props = { open: true, projectId: 'project-1', workType: 's' as const, projectTitle: 'Original', onClose: vi.fn() }
    const view = render(<PassDialog sellablePasses={ALL} {...props} />)
    for (const checkbox of screen.getAllByRole('checkbox')) await user.click(checkbox)
    expect((screen.getByRole('button', { name: /nastavi na sigurno plaćanje/i }) as HTMLButtonElement).disabled).toBe(false)
    if (change === 'reopen') {
      view.rerender(<PassDialog sellablePasses={ALL} {...props} open={false} />)
      view.rerender(<PassDialog sellablePasses={ALL} {...props} />)
    } else {
      view.rerender(<PassDialog sellablePasses={ALL} {...props} projectId={change === 'project' ? 'project-2' : props.projectId} projectTitle={change === 'topic' ? 'Changed' : props.projectTitle} workType={change === 'package' ? 'd' : props.workType} />)
    }
    expect(screen.getAllByRole('checkbox').every(checkbox => !(checkbox as HTMLInputElement).checked)).toBe(true)
    expect((screen.getByRole('button', { name: /nastavi na sigurno plaćanje/i }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('requires explicit consent and checks out the package for the manuscript type', async () => {
    const user = userEvent.setup()
    const redirect = vi.fn()
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ url: 'https://checkout.stripe.test/session' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <PassDialog
        sellablePasses={ALL}
        open
        projectId="project-1"
        workType="d"
        projectTitle="Digitalizacija javne uprave"
        institution="FPZG"
        program="Politologija"
        mentor="Dr. Ime Prezime"
        deadline="2026-12-01"
        onClose={vi.fn()}
        onRedirect={redirect}
      />,
    )

    const submit = screen.getByRole('button', { name: /nastavi na sigurno plaćanje/i })
    expect((submit as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(/129,90/)).toBeTruthy()
    expect(screen.getByText('Digitalizacija javne uprave')).toBeTruthy()
    expect(screen.getByRole('heading', { name: /Diplomski Pass za ovaj projekt/i })).toBeTruthy()
    expect(screen.getByText(/Tema ovog projekta bit će zaključana nakon naplate/i)).toBeTruthy()
    expect(screen.queryByText(/odaberi jedan od tri nepovezana/i)).toBeNull()
    expect(screen.getByText(/tema se nakon naplate/i)).toBeTruthy()

    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(3)
    await user.click(checkboxes[0])
    expect((submit as HTMLButtonElement).disabled).toBe(true)
    await user.click(checkboxes[1])
    expect((submit as HTMLButtonElement).disabled).toBe(true)
    await user.click(checkboxes[2])
    await user.click(submit)

    expect(fetchMock).toHaveBeenCalledWith('/api/checkout', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        package: 'diplomski',
        projectId: 'project-1',
        topic: 'Digitalizacija javne uprave',
        lockConfirmation: true,
        withdrawalWaiver: true,
        withdrawalWaiverVersion: WITHDRAWAL_WAIVER_COPY_VERSION,
      }),
    }))
    expect(redirect).toHaveBeenCalledWith('https://checkout.stripe.test/session')
  })

  it('shows an unticked withdrawal waiver linked to /uvjeti and blocks checkout until it is ticked', async () => {
    const user = userEvent.setup()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(<PassDialog sellablePasses={ALL} open projectId="project-1" workType="s" onClose={vi.fn()} />)

    const waiver = screen.getByRole('checkbox', { name: /gubim pravo na jednostrani raskid ugovora/i }) as HTMLInputElement
    expect(waiver.checked).toBe(false)
    expect(screen.getByText(/izričito tražim da isporuka passa/i)).toBeTruthy()
    const link = screen.getByRole('link', { name: /pravo na odustajanje/i }) as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('/uvjeti#s5')
    expect(link.getAttribute('target')).toBe('_blank')

    const [terms, lock] = screen.getAllByRole('checkbox')
    await user.click(terms)
    await user.click(lock)
    const submit = screen.getByRole('button', { name: /nastavi na sigurno plaćanje/i }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    expect(screen.getByText(/potvrdi sva tri polja/i)).toBeTruthy()
    await user.click(submit)
    expect(fetchMock).not.toHaveBeenCalled()

    await user.click(waiver)
    expect(submit.disabled).toBe(false)
  })

  it('closes exactly once when Escape is pressed', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<PassDialog sellablePasses={ALL} open projectId="project-1" workType="z" onClose={onClose} />)

    await user.keyboard('{Escape}')

    expect(onClose).toHaveBeenCalledOnce()
  })
  it('hides checkout and marks the Pass as "Uskoro" when it is not on the allowlist (default: nothing sellable)', () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    // eslint-disable-next-line react/jsx-props-no-spreading
    render(<PassDialog open projectId="project-1" workType="s" onClose={vi.fn()} />)
    expect(screen.getAllByText(/uskoro/i).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /nastavi na sigurno plaćanje/i })).toBeNull()
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    expect(screen.queryByText('29,90 €')).toBeNull()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('states exactly where the text lives and the 72 h limit, not "ostaje lokalno na ovom uređaju"', () => {
    render(<PassDialog open projectId="project-1" workType="s" onClose={vi.fn()} />)
    const copy = document.getElementById('pis-pass-description')?.textContent ?? ''
    expect(copy).not.toMatch(/ostaje lokalno na ovom uređaju/i)
    expect(copy).toMatch(/lokalnoj pohrani ovog preglednika/)
    expect(copy).toMatch(/72 sata/)
  })

  it('does not claim the text stays local when saving to the account is on', () => {
    render(<PassDialog open cloudSync projectId="project-1" workType="s" onClose={vi.fn()} />)
    const copy = document.getElementById('pis-pass-description')?.textContent ?? ''
    expect(copy).toMatch(/zadnja verzija i na tvom računu/)
    expect(copy).not.toMatch(/ne sinkronizira se/)
    expect(copy).toMatch(/72 sata/)
    cleanup()
    // Negativna kontrola: bez spremanja na račun vrijedi obrnuto.
    render(<PassDialog open projectId="project-1" workType="s" onClose={vi.fn()} />)
    expect(document.getElementById('pis-pass-description')?.textContent).toMatch(/ne sinkronizira se s računom/)
  })

  it('shows checkout only for allowlisted Passes', () => {
    render(<PassDialog open projectId="project-1" workType="z" sellablePasses={['seminarski']} onClose={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /nastavi na sigurno plaćanje/i })).toBeNull()
    cleanup()
    render(<PassDialog open projectId="project-1" workType="s" sellablePasses={['seminarski']} onClose={vi.fn()} />)
    expect(screen.getByRole('button', { name: /nastavi na sigurno plaćanje/i })).toBeTruthy()
  })
})

describe('PassDialog za specijalisticki i doktorski rad', () => {
  it('prikazuje naziv i cijenu Passa po vrsti rada', () => {
    const { unmount } = render(<PassDialog sellablePasses={['specijalisticki', 'doktorski']} open projectId="project-1" workType="p" onClose={vi.fn()} />)
    expect(screen.getAllByText(/Specijalistički Pass/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/200,00 €/).length).toBeGreaterThan(0)
    unmount()
    render(<PassDialog sellablePasses={['specijalisticki', 'doktorski']} open projectId="project-1" workType="r" onClose={vi.fn()} />)
    expect(screen.getAllByText(/Doktorski Pass/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/500,00 €/).length).toBeGreaterThan(0)
  })

  it('ostaje nekupljiv dok kljuc nije na popisu prodaje (negativna kontrola)', () => {
    expect(isPassSellable('p')).toBe(false)
    expect(isPassSellable('r')).toBe(false)
    expect(isPassSellable('r', ['specijalisticki'])).toBe(false)
    expect(isPassSellable('p', ['specijalisticki'])).toBe(true)
    expect(isPassSellable('r', ['doktorski'])).toBe(true)
    expect(isPassSellable('d', ['doktorski'])).toBe(false)
  })
})
