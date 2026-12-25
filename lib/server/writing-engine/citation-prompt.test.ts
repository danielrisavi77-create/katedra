// RP8 (katedra-pkg rad-audit faza D, katedra-lite pisanje_dokazi.md §2.1): provjera citata dobiva građu izvora
// koje dio poglavlja citira (izvadak sažetka, odlomke), redom citiranja i u proračunu, umjesto popisa uz
// "nemaš pristup njihovu sadržaju". RP3 nalaz: FPZG pravilo prve stranice dolazi do produkcijske upute.
import { describe, expect, it } from 'vitest'

import { sourceSnapshots } from '../../manuscript/ai-task-client'
import type { EvidenceSnapshot, WritingTask } from '../../manuscript/ai-task-contract'
import { citationCheckParts } from '../../manuscript/citation-chunks'
import type { ManuscriptSourceV1 } from '../../manuscript/types'
import { fitToCap, type ContextLimits } from './budget'
import { buildCitationCheckMessages } from './citation-prompt'
import { buildTaskMessages, CITATION_ORDER, engineOverlay, TASK_INPUT_CAP } from './index'
import { parseWritingTaskRequest } from './request'
import { METADATA_ONLY } from './source-context'

const SARDELIC_ABSTRACT = 'SAZETAK-SARDELIC The article examines Roma minority politics in Croatia and the representation of minorities in parliament.'
const BOBBA_ABSTRACT = 'SAZETAK-BOBBA Populism is defined as a thin ideology and a communication style on Facebook.'
const NEUCITIRAN_ABSTRACT = 'SAZETAK-NECITIRAN Electoral volatility in Central Europe rose after 2008.'

const SOURCES: ManuscriptSourceV1[] = [
  { id: 'bobba', title: 'Social media populism', authors: 'Bobba, Giuliano', year: '2019', type: 'article', abstract: BOBBA_ABSTRACT, origin: 'registry', verified: false },
  { id: 'necitiran', title: 'Electoral volatility', authors: 'Kovač, Ivo', year: '2018', type: 'article', abstract: NEUCITIRAN_ABSTRACT, origin: 'registry', verified: false },
  { id: 'sardelic', title: 'Roma minority politics', authors: 'Sardelić, Julija', year: '2020', type: 'article', abstract: SARDELIC_ABSTRACT, origin: 'registry', verified: false },
]

const CHAPTER = 'Populizam je tanka ideologija (Sardelić, 2020). Komunikacijski stil prevladava na Facebooku (Bobba, 2019).'

function prompt(options: { chapterText?: string; sources?: ManuscriptSourceV1[]; evidence?: EvidenceSnapshot[]; unitId?: string; kind?: WritingTask['kind'] } = {}): string {
  const kind = options.kind ?? 'citation_check'
  const parsed = parseWritingTaskRequest({
    projectId: 'p-rp8',
    task: { kind, sectionId: 'teorija' },
    context: {
      manuscript: {
        title: 'Populizam na parlamentarnim izborima u Hrvatskoj 2024.', workType: 'z',
        sections: [{ id: 'uvod', title: 'Uvod', kind: 'chapter', text: '' }, { id: 'teorija', title: 'Teorijski okvir', kind: 'chapter', text: '' }],
        sources: sourceSnapshots(options.sources ?? SOURCES),
        meta: options.unitId ? { unitId: options.unitId } : {},
      },
      ...(kind === 'citation_check' ? { chapterText: options.chapterText ?? CHAPTER } : {}),
      ...(options.evidence ? { evidence: options.evidence } : {}),
    },
  })
  if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
  return buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: engineOverlay(parsed.value.manuscript.meta) }).map((message) => message.content).join('\n')
}

describe('uputa provjere citata nosi građu citiranih izvora (RP8)', () => {
  it('sažetak samo citiranih izvora, redom citiranja; necitirani ostaje redak bez sažetka', () => {
    const text = prompt()
    expect(text).not.toContain('nemaš pristup')
    expect(text).toContain(SARDELIC_ABSTRACT)
    expect(text).toContain(BOBBA_ABSTRACT)
    expect(text.indexOf('[I3] Sardelić (2020)')).toBeLessThan(text.indexOf('[I1] Bobba (2019)'))
    expect(text).not.toContain('SAZETAK-NECITIRAN')
    expect(text).toMatch(/OSTALI IZVORI S POPISA[^\n]*\n[^\n]*\n\[I2\] Kovač \(2018\) \| Electoral volatility/)
    expect(text).toContain('contextualizes (ista tema, ali građa ne nosi baš ovu tvrdnju')
    // Prvi živi test: bez supports u shemi nalaz "samo stranica" uz izvor koji tvrdnju nosi završavao je kao unknown.
    expect(text).toContain('"relation":"supports|contextualizes|contradicts|unknown"')
    expect(text).toContain('uz provjeri_stranicu kad je nepotvrđena samo stranica')
    expect(text).toContain('"supports" samo uz provjeri_stranicu')
  })

  it('negativna kontrola: kad tekst citira i treći izvor, dobiva i njegov sažetak', () => {
    const text = prompt({ chapterText: `${CHAPTER} Volatilnost je porasla (Kovač, 2018).` })
    expect(text).toContain(NEUCITIRAN_ABSTRACT)
    expect(text).not.toContain('OSTALI IZVORI S POPISA')
  })

  it('odlomci punog teksta ulaze samo za citirane izvore', () => {
    const evidence: EvidenceSnapshot[] = [
      { sourceId: 'bobba', pageLabel: '12', pageKind: 'printed', passage: 1, text: 'ODLOMAK-BOBBA style of communication' },
      { sourceId: 'necitiran', pageLabel: '3', pageKind: 'printed', passage: 1, text: 'ODLOMAK-NECITIRAN volatility' },
    ]
    const text = prompt({ evidence })
    expect(text).toContain('[I1.1, str. 12] "ODLOMAK-BOBBA style of communication"')
    expect(text).toContain('puni tekst pročitan')
    expect(text).not.toContain('ODLOMAK-NECITIRAN')
  })

  it('citirani izvor bez sažetka nosi oznaku samo metapodaci (potpora se ne procjenjuje)', () => {
    const text = prompt({ sources: SOURCES.map((source) => (source.id === 'sardelic' ? { ...source, abstract: undefined } : source)) })
    expect(text).toMatch(new RegExp(`\\[I3\\] Sardelić \\(2020\\)[^\\n]*\\| ${METADATA_ONLY}`))
  })

  it('zamišljeni primjer i već označena rečenica nisu nalaz, a stvarna brojka bez izvora jest', () => {
    const text = prompt()
    expect(text).toContain('Nisu nalaz: zamišljeni primjer i račun iz njegovih brojki')
    expect(text).toContain('objašnjenje riječi u umetku')
    expect(text).toContain('Rečenicu s oznakom [TREBA IZVOR] ne ponavljaj')
    expect(text).toContain('Stvarna brojka, definicija ili nalaz bez izvora jest nalaz')
  })

  it('stranica: provjera zna isto pravilo kao pisac, a fakultet sa stranicom uz svaki citat nema iznimku', () => {
    const usual = prompt()
    expect(usual).toMatch(/takva se tvrdnja citira bez stranice i bez oznake, i kad je članak tiskan|parafraza bez stranice je ispravna/)
    const fpzg = prompt({ unitId: 'fpzg' })
    expect(fpzg).not.toMatch(/takva se tvrdnja citira bez stranice i bez oznake|parafraza bez stranice je ispravna/)
    for (const text of [usual, fpzg]) expect(text).toContain('Kad uz citat već stoji [PROVJERI STR.]')
    expect(usual).toContain('te sekundarni navod "(autor, godina, prema nositelj, godina)" čiji je nositelj na popisu')
  })

  it('dokument bez stranica: navod bez stranice nije nalaz, jer ga tako traži uputa za pisanje', () => {
    const rule = 'Odlomak s oznakom "dokument bez stranica" nema stranicu'
    const evidence: EvidenceSnapshot[] = [{ sourceId: 'bobba', pageLabel: null, pageKind: 'none', passage: 1, text: 'ODLOMAK-BOBBA style of communication' }]
    const report = SOURCES.map((source) => (source.id === 'bobba' ? { ...source, type: 'report' as const } : source))
    expect(prompt({ sources: report, evidence })).toContain(rule)
    // Negativna kontrola: članak ima tiskanu stranicu i kad je pročitani tekst ne nosi.
    expect(prompt({ evidence })).not.toContain(rule)
  })

  it('dugo poglavlje: svaki dio stane pod granicu, popis necitiranih reže se prije sažetaka citiranih', () => {
    // Prezimena samo od slova: "Prezime1" i "Prezime0" bila bi isto prezime za parser citata.
    const surname = (index: number) => `Prezime${'abcdefghijklmnopqrstuvwxyz'[index % 26]}${'xyz'[Math.floor(index / 26)]}`
    const many: ManuscriptSourceV1[] = Array.from({ length: 40 }, (_, index) => ({
      id: `s${index}`, title: `Naslov izvora ${index} o populizmu i medijima`, authors: `${surname(index)}, Ime`, year: '2020', type: 'article',
      abstract: `SAZ${index}-${'Populism and media in Europe. '.repeat(90)}`, origin: 'registry', verified: false,
    }))
    const paragraphs = Array.from({ length: 120 }, (_, n) => Array.from({ length: 8 }, (_, s) => `Tvrdnja ${n}.${s} o populizmu na društvenim mrežama (${surname((n * 8 + s) % 40)}, 2020).`).join(' '))
    const parts = citationCheckParts(paragraphs.join('\n\n'))
    expect(parts.length).toBeGreaterThan(1)
    for (const part of parts) {
      const text = prompt({ chapterText: part, sources: many })
      expect(text.length).toBeLessThanOrEqual(TASK_INPUT_CAP)
      expect(text).toContain(part)
      const first = many.findIndex((source) => source.authors?.startsWith(part.match(/\((Prezime\w+), 2020\)/)?.[1] ?? '-'))
      expect(first).toBeGreaterThanOrEqual(0)
      expect(text, `prvi citirani izvor ${first}`).toContain(`SAZ${first}-`)
    }
    // Poglavlje koje ostavlja malo mjesta uz uputu i citira jedan izvor: sažetak citiranog ostaje, popis ostalih ode.
    const single = Array.from({ length: 1_000 }, (_, n) => `Tvrdnja ${n} o populizmu na društvenim mrežama (${surname(0)}, 2020).`).join(' ').slice(0, TASK_INPUT_CAP - 6_000)
    const tight = prompt({ chapterText: single, sources: many })
    expect(tight.length).toBeLessThanOrEqual(TASK_INPUT_CAP)
    expect(tight).toContain('SAZ0-')
    expect(tight).not.toContain(`[I40] ${surname(39)}`)
    // Negativna kontrola: obrnuti redoslijed rezanja (građa citiranih prva) gubi sažetak citiranog izvora.
    const parsed = parseWritingTaskRequest({ projectId: 'p', task: { kind: 'citation_check', sectionId: 'teorija' }, context: { manuscript: { title: 'T', workType: 'z', sections: [{ id: 'teorija', title: 'Teorijski okvir', kind: 'chapter', text: '' }], sources: sourceSnapshots(many), meta: {} }, chapterText: single } })
    if (parsed.ok === false) throw new Error(parsed.error)
    const manuscript = parsed.value.manuscript
    const build = (limits: Readonly<ContextLimits>) => buildCitationCheckMessages({ manuscript, sectionId: 'teorija', chapterText: single, sourcesChars: limits.sourcesChars, listChars: limits.metadataOnlyChars })
    expect(fitToCap(build, CITATION_ORDER)[0].content).toContain('SAZ0-')
    expect(fitToCap(build, ['sourcesChars', 'metadataOnlyChars'])[0].content).not.toContain('SAZ0-')
  })
})

describe('FPZG pravilo prve stranice u produkcijskoj uputi (RP3 nalaz)', () => {
  const withPage = SOURCES.map((source) => (source.id === 'bobba' ? { ...source, firstPage: '338' } : source))

  it('unitId iz rukopisa i prva stranica iz metapodataka dolaze do upute poglavlja i provjere citata', () => {
    const chapter = prompt({ kind: 'chapter_draft', sources: withPage, unitId: 'fpzg' })
    expect(chapter).toContain('[I1] Bobba (2019) | Social media populism | članak | prva str. 338 |')
    expect(chapter).toContain('citira stranicu N (sažetak je na prvoj stranici članka)')
    const check = prompt({ sources: withPage, unitId: 'fpzg' })
    expect(check).toContain('| prva str. 338 |')
    expect(check).toContain('smije citirati stranicu N')
  })

  it('negativne kontrole: bez prve stranice, druga ustanova ili nevaljan zapis stranice ostaju na markeru', () => {
    for (const text of [prompt({ kind: 'chapter_draft', unitId: 'fpzg' }), prompt({ kind: 'chapter_draft', sources: withPage, unitId: 'efzg' }), prompt({ kind: 'chapter_draft', sources: SOURCES.map((source) => ({ ...source, firstPage: 'n/a' })), unitId: 'fpzg' })]) {
      expect(text).not.toContain('| prva str.')
      expect(text).not.toContain('citira stranicu N')
    }
    expect(prompt({ unitId: 'fpzg' })).not.toContain('smije citirati stranicu N')
  })
})

describe('tvrdnja pripisana izvoru bez građe (test s modelom, 19. 12. 2026.)', () => {
  it('uputa traži nalaz kad rečenica izvoru bez građe pripisuje sadržaj, a samo spominjanje nije nalaz', () => {
    const text = prompt()
    expect(text).toContain('kad rečenica takvom izvoru pripisuje određen sadržaj (što autor tvrdi, pokazuje, nalazi ili kritizira), prijavi izvor_ne_podupire s relation unknown')
    expect(text).toContain('samo spominjanje izvora kao postojeće literature ili pristupa kojem pripada nije nalaz')
  })
})
