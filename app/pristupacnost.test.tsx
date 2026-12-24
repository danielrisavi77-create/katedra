// @vitest-environment jsdom
// Axe provjere glavnih zaslona u pregledniku bez iscrtavanja (jsdom). Kontrast i veličina dodira traže pravi
// preglednik, pa ih ovaj test ne pokriva; hvata nazive kontrola, uloge, naslove, popise i oznake polja.
import axe from 'axe-core'
import { act, cleanup, render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: {} }) }))

import type { DocumentFacts } from '../lib/academic/document-format'
import { createAcademicCatalog } from '../lib/manuscript/academic-catalog'
import { createManuscript, plainTextDocument } from '../lib/manuscript/model'
import LandingPage from './page'
import { DocxExportDialog } from './pisi/components/docx-export-dialog'
import { MentorFeedbackPanel } from './pisi/components/mentor-feedback-panel'
import { MobileStart } from './pisi/components/mobile-start'
import { OnboardingFlow } from './pisi/components/onboarding-flow'
import { PaperReviewPanel } from './pisi/components/paper-review-panel'
import { ProjectHome } from './pisi/components/project-home'
import PrijavaPage from './prijava/page'
import PrivatnostPage from './privatnost/page'
import RegistracijaPage from './registracija/page'
import { ThemeProvider } from './theme-provider'
import UvjetiPage from './uvjeti/page'
import ZaboravljenaLozinkaPage from './zaboravljena-lozinka/page'

const none = () => {}
const FACTS: DocumentFacts = { profileFound: true, status: 'verified', profileLabel: 'FPZG, završni', font: 'Times New Roman', size: 12, spacing: 1.5, unitName: 'Fakultet političkih znanosti', institution: 'Sveučilište u Zagrebu' }
const base = createManuscript({ projectId: 'p1', title: 'Mediji i mladi', workType: 'z' })
const manuscript = { ...base, sections: base.sections.map((section, index) => index ? section : { ...section, content: plainTextDocument('Prvi odlomak rada.') }) }
const catalog = createAcademicCatalog({ meta: {}, units: [], profiles: [] } as unknown as Parameters<typeof createAcademicCatalog>[0])

async function violations(node: ReactElement): Promise<string[]> {
  const { container } = render(<ThemeProvider>{node}</ThemeProvider>)
  // Dovrši učitavanja koja zaslon pokreće pri otvaranju, da se provjerava ono što student stvarno vidi.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
  const result = await axe.run(container, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'],
    // Kontrast traži iscrtavanje; "region" i "landmark" pravila vrijede za cijelu stranicu, a ovdje su i samostalni dijelovi.
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false }, 'page-has-heading-one': { enabled: false } },
  })
  return result.violations.flatMap((violation) => violation.nodes.map((item) => `${violation.id}: ${item.html.slice(0, 160)}`))
}

const SCREENS: Array<[string, () => ReactElement]> = [
  ['naslovnica', () => <LandingPage />],
  ['prijava', () => <PrijavaPage />],
  ['registracija', () => <RegistracijaPage />],
  ['zaboravljena lozinka', () => <ZaboravljenaLozinkaPage />],
  ['uvjeti', () => <UvjetiPage />],
  ['privatnost', () => <PrivatnostPage />],
  ['početak rada', () => <OnboardingFlow onComplete={none} />],
  ['početak rada na mobitelu', () => <MobileStart catalog={catalog} catalogLoading={false} onComplete={none} />],
  ['početna projekta', () => <ProjectHome manuscript={manuscript} passActive={false} syncStatus="local_only" onNavigate={none} />],
  ['pregled rada', () => <PaperReviewPanel manuscript={manuscript} weakPoints />],
  ['primjedbe mentora', () => <MentorFeedbackPanel manuscript={manuscript} tasks={[]} onAdd={none} onToggle={none} onImport={() => 0} />],
  ['izvoz u Word', () => <DocxExportDialog manuscript={manuscript} onClose={none} loadFacts={async () => FACTS} exportDocx={vi.fn()} />],
]

afterEach(cleanup)

describe('pristupačnost glavnih zaslona', () => {
  it('nalazi gumb i polje bez naziva (negativna kontrola)', async () => {
    const found = await violations(<main><button type="button" /><input type="text" /></main>)
    expect(found.some((line) => line.startsWith('button-name'))).toBe(true)
    expect(found.some((line) => line.startsWith('label'))).toBe(true)
  })

  it.each(SCREENS)('%s nema nalaza', async (_name, screen) => {
    expect(await violations(screen())).toEqual([])
  })
})
