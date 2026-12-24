// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resetProfileHintCache } from '../../../lib/academic/profile-hint-client'
import { RuleCoverageNotice } from './rule-coverage-notice'

const pack = {
  units: [{ id: 'x', name: 'Fakultet X' }],
  profiles: [
    { id: 'x-d', unitId: 'x', status: 'verified', workTypes: ['graduate'], wordMin: 10000, wordMax: 15000, minReferences: 20, citation: 'apa7', sections: ['Uvod', 'Zaključak'] },
    { id: 'x-z', unitId: 'x', status: 'verified', workTypes: ['final'], citation: 'apa7' },
    { id: 'x-z2', unitId: 'x', status: 'verified', workTypes: ['final'], citation: 'apa7' },
  ],
}
beforeEach(() => { resetProfileHintCache(); vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => pack }))) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const situation = (container: HTMLElement) => container.querySelector('[data-rule-coverage]')?.getAttribute('data-rule-coverage') ?? null

describe('RuleCoverageNotice', () => {
  it('bez profila za vrstu rada: kaže da pravila nema i koji se doprinos očekuje', async () => {
    const { container } = render(<RuleCoverageNotice workType="p" unitId="x" />)
    await waitFor(() => expect(situation(container)).toBe('bez_profila'))
    expect(screen.getByText('Za specijalistički rad na ustanovi Fakultet X nemamo pravila s potvrđenim izvorom, pa Katedra koristi opća.')).toBeTruthy()
    expect(container.textContent).toContain('izvoran znanstveni doprinos nije uvjet')
    cleanup()
    const start = render(<RuleCoverageNotice workType="p" unitId="x" short />)
    await waitFor(() => expect(start.container.querySelectorAll('p')).toHaveLength(2))
    expect(start.container.textContent).toContain('Provjeri opseg, dijelove rada, broj izvora i način citiranja')
  })

  it('više studija traži odabir; profil druge vrste rada ne vrijedi', async () => {
    const { container, rerender } = render(<RuleCoverageNotice workType="z" unitId="x" />)
    await waitFor(() => expect(situation(container)).toBe('odaberi_studij'))
    rerender(<RuleCoverageNotice workType="r" unitId="x" profileId="x-d" />)
    await waitFor(() => expect(situation(container)).toBe('bez_profila'))
  })

  it('djelomičan profil imenuje što nedostaje, a potpuno potvrđen ne prikazuje ništa', async () => {
    const { container, rerender } = render(<RuleCoverageNotice workType="z" unitId="x" profileId="x-z" />)
    await waitFor(() => expect(container.textContent).toContain('Nemamo potvrđen izvor za ovo: opseg, dijelovi rada i broj izvora.'))
    rerender(<RuleCoverageNotice workType="d" unitId="x" profileId="x-d" />)
    await waitFor(() => expect(situation(container)).toBeNull())
  })
})
