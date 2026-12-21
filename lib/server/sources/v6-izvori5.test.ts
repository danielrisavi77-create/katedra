// Sesti val, izvori (test engina 2026-12-21, out7 i out8): upiti u osnovnom obliku, suzeni pojam, puni tekst drugog
// rada, los OCR i naslov web pogotka koji je samo domena. Svaka provjera ima negativnu kontrolu.
import { describe, expect, it } from 'vitest'
import { buildPdf } from '../../evidence/test-pdf'
import type { EvidencePassage } from '../../evidence/types'
import { webUrlKey } from '../../manuscript/source-web'
import { conceptQueries, topicConcepts } from './concepts'
import { ingestOpenFullText } from './fulltext'
import { belongsToWork, isNoisyOcr } from './fulltext-quality'
import { buildQueries, englishTerms, nominativeGroup } from './queries'
import { testClient, type FakeRoute } from './testing'
import { buildWebSearchPrompt, validateWebSearchAnswer } from './web-search'

const FPZG = { topic: 'Kako korištenje društvenih mreža povezano s izlaznošću i političkim angažmanom mladih birača u Hrvatskoj nakon 2015.', researchQuestion: 'Je li intenzitet političkog sadržaja na društvenim mrežama povezan s vjerojatnošću izlaska mladih na izbore u Hrvatskoj?' }
const PRAVO = { topic: 'Granice nadzora poslodavca nad zaposlenicima u hrvatskom pravu i praksi nakon stupanja na snagu GDPR-a.', researchQuestion: 'Gdje su granice dopuštenog nadzora poslodavca nad zaposlenicima prema GDPR-u i hrvatskom Zakonu o radu?' }
const EFOS = { topic: 'Primjena alata digitalnog marketinga u malim i srednjim poduzećima u istočnoj Hrvatskoj.', researchQuestion: 'Koje alate digitalnog marketinga mala i srednja poduzeća u Osječko-baranjskoj županiji najčešće koriste i s kojim učinkom?' }

describe('upiti u osnovnom obliku', () => {
  it('imenicka skupina ide u nominativ, zavisni genitiv ostaje; nepoznata imenica ostaje netaknuta', () => {
    const nom = (s: string) => nominativeGroup(s.split(' ')).join(' ')
    expect(nom('digitalnog marketinga')).toBe('digitalni marketing')
    expect(nom('društvenih mreža')).toBe('društvene mreže')
    expect(nom('nadzora poslodavca')).toBe('nadzor poslodavca')
    expect(nom('izlaznošću političkim angažmanom mladih')).toBe('izlaznost politički angažman mladih')
    expect(nom('društvenu participaciju')).toBe('društvena participacija')
    expect(nom('zelenog vodika')).toBe('zelenog vodika')
  })

  it('upiti iz tema testa nemaju odrezanih genitiva', () => {
    const hr = [FPZG, PRAVO, EFOS].flatMap((c) => buildQueries(c).hr)
    expect(hr).toEqual(expect.arrayContaining(['društvene mreže', 'nadzor poslodavca', 'gdpr hrvatski zakon o radu', 'digitalni marketing']))
    for (const q of hr) expect(q).not.toMatch(/^(?:digitalnog|društvenih|nadzora)\b|hrvatskom (?:pravu|zakonu)/)
  })

  it('isti pojam u temi i pitanju ne pada na opcu rjecnicku rijec', () => {
    const en = englishTerms(`${EFOS.topic} ${EFOS.researchQuestion}`)
    expect(en).toContain('small and medium-sized enterprises')
    expect(en).not.toContain('firms')
    expect(englishTerms('Poduzeća u Hrvatskoj')).toContain('firms')
  })
})

describe('suzeni pojam pitanja', () => {
  const dm = { hr: 'digitalni marketing', en: 'digital marketing', strong: true }

  it('"alati digitalnog marketinga" ostaje uz "digitalni marketing", kao slab pojam', () => {
    const t = topicConcepts(EFOS.topic, EFOS.researchQuestion, [dm, { hr: 'alati digitalnog marketinga', en: 'digital marketing tools', strong: true }])
    expect(t.groups.find((g) => g.hr === 'alati digitalnog marketinga')).toMatchObject({ strong: false })
    expect(conceptQueries(t).hr).toContain('alati digitalnog marketinga')
    expect(conceptQueries(t).hr.join(' | ')).not.toContain('marketing alati digitalnog')
  })

  it('negativna kontrola: drugi zapis pokrivenog pojma ("video nadzor" uz videonadzor) ne ulazi dvaput', () => {
    const t = topicConcepts('Videonadzor zaposlenika i video nadzor na radnom mjestu', '', [{ hr: 'video nadzor na radnom mjestu', en: 'workplace video surveillance', strong: false }])
    expect(t.groups.filter((g) => /video ?nadzor/i.test(g.hr))).toHaveLength(1)
  })
})

const record = (...texts: string[]) => ({ passages: texts.map((text, i) => ({ text, passage: i + 1 }) as EvidencePassage) })
const ABRAHA = { title: 'Regulating algorithmic employment decisions through data protection law', families: ['Abraha'], doi: '10.1177/20319525231167317' }
const STEIN = 'Workers Collective Data Access Rights Adding Context to Worker Data Protection JAKE STEIN, University of Oxford DAN CALACCI, MIT Media Lab'

describe('odlomci pripadaju djelu', () => {
  it('PDF drugog rada se odbija; vlastiti naslov, DOI ili autor uz rijeci naslova prolaze', () => {
    expect(belongsToWork(record(STEIN), ABRAHA)).toBe(false)
    expect(belongsToWork(record('Regulating algorithmic employ-\nment decisions through data protection law Halefom Abraha'), ABRAHA)).toBe(true)
    expect(belongsToWork(record(`${STEIN} https://doi.org/10.1177/20319525231167317`), ABRAHA)).toBe(true)
    expect(belongsToWork(record('Halefom H Abraha. Algorithmic decisions at work and data protection.'), ABRAHA)).toBe(true)
    // Bez upotrebljivog naslova nema na cemu temeljiti odbijanje.
    expect(belongsToWork(record(STEIN), { title: '' })).toBe(true)
  })

  const LINE = 'Workers collective data access rights add context to worker data protection across digital labour platforms.'
  const pdf = buildPdf([{ paragraphs: [Array.from({ length: 24 }, () => LINE)] }, { paragraphs: [Array.from({ length: 24 }, () => LINE)] }])
  const routes = (title: string): FakeRoute[] => [
    { match: 'api.openalex.org/works/doi:10.1000%2Fa?select=title', body: { title, authorships: [{ author: { display_name: 'Halefom Abraha' } }] } },
    { match: 'api.openalex.org', body: { best_oa_location: { is_oa: true, pdf_url: 'https://repo.example.org/a.pdf', version: 'publishedVersion' } } },
    { match: 'repo.example.org/robots.txt', status: 404, body: '' },
    { match: 'repo.example.org/a.pdf', body: pdf },
  ]
  const fetchByDoi = (title: string) => ingestOpenFullText({ doi: '10.1000/a', oaPdfUrl: null, title: '' }, { http: testClient(routes(title)), env: {} })

  it('ruta koja zna samo DOI uzima naslov iz registra i javlja wrong_work', async () => {
    expect(await fetchByDoi(ABRAHA.title)).toMatchObject({ ok: false, code: 'wrong_work' })
    expect(await fetchByDoi('Workers collective data access rights')).toMatchObject({ ok: true })
  })
})

describe('los OCR sloj', () => {
  const sentence = 'The employer may monitor the use of internet and email at work within legal limits. '
  it('sken s izdvojenim slovima je nepouzdan; uredan tekst sa statistikom i inicijalima nije', () => {
    expect(isNoisyOcr(record(`${sentence}t he r ight f or d ata `.repeat(30)))).toBe(true)
    expect(isNoisyOcr(record(`${sentence}The correlation (r = 0.4, p < .05) was reported by J. Smith s obzirom k tome. `.repeat(30)))).toBe(false)
    expect(isNoisyOcr(record('t r f d'))).toBe(false)
  })
})

describe('naslov web pogotka koji je samo domena', () => {
  const url = 'https://repozitorij.aukos.unios.hr/islandora/object/aukos:880/datastream/PDF/view'
  const title = 'Utjecaj digitalnog marketinga na poslovanje malih i srednjih poduzeća'
  const run = (searchTitle: string) => validateWebSearchAnswer(
    JSON.stringify({ kandidati: [{ url, naslov: title, autori: ['Sušac, Ena'], godina: 2021, vrsta: 'ocjenski_rad' }] }),
    new Map([[webUrlKey(url) as string, { url, title: searchTitle, pageAge: null }]]),
  ).hits[0].title

  it('domena ili poveznica za preskakanje izbornika ne zamjenjuju naslov rada', () => {
    expect(run('repozitorij.aukos.unios.hr')).toBe(title)
    expect(run('Skoči na glavni sadržaj')).toBe(title)
  })

  it('negativna kontrola: stvarni naslov rezultata i dalje ima prednost pred prepravljenim', () => {
    expect(run('Sasvim drugi rad o turizmu')).toBe('Sasvim drugi rad o turizmu')
  })
})

describe('primarni i sluzbeni izvori', () => {
  it('uputa web pretrage trazi barem jednu pretragu sluzbenih izvora i ne nudi ih kao clanke', () => {
    const { system } = buildWebSearchPrompt({ topic: EFOS.topic })
    expect(system).toContain('Barem jedna pretraga traži primarne i službene izvore')
    expect(system).toContain('"vrsta" izvjestaj')
  })
})
