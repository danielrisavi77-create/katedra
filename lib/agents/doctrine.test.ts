import { stripInternalRefs } from '../server/writing-engine/internal-refs'
import { describe, expect, it } from 'vitest'

import { readFileSync } from 'node:fs'
import path from 'node:path'

import { AGENT_IDS } from './contracts'
import { DEFAULT_LEVEL, DOCTRINE_BY_AGENT, DOCTRINE_COMMON, MARKERS, buildAgentSystemPrompt, levelBlock } from './doctrine'
import { LEVEL_FOR_WORK_TYPE, LEVEL_REGISTRY, levelPromptLines } from '../academic/level-registry'
import { TYPOGRAPHY_PROMPT_LINE } from '../language/prompt-line'
import { WRITING_DOCTRINE_LINES } from '../server/writing-engine/writing-doctrine'

const FORBIDDEN_DASHES = /[\u2013\u2014]/

describe('doctrine: granica proizvoda', () => {
  it('svaki agent dobiva granicu prema Lekti i pravilo da se ništa ne izmišlja', () => {
    for (const agent of AGENT_IDS) {
      const prompt = buildAgentSystemPrompt(agent, { workType: 'd' })
      expect(prompt).toContain('Lekta je jedini autoritet')
      expect(prompt).toContain('Ništa se ne izmišlja')
      expect(prompt).toContain(MARKERS.needsSource)
    }
  })

  it('nijedan agent ne obećava tehničku provjeru dokumenta', () => {
    for (const agent of AGENT_IDS) {
      const text = DOCTRINE_BY_AGENT[agent].toLowerCase()
      expect(text).not.toMatch(/provjerio sam margine|provjeri margine|font je ispravan|compliance score/)
    }
  })

  it('doktrina nema dugih crtica (kućni stil vlasnika)', () => {
    expect(DOCTRINE_COMMON).not.toMatch(FORBIDDEN_DASHES)
    for (const agent of AGENT_IDS) expect(DOCTRINE_BY_AGENT[agent]).not.toMatch(FORBIDDEN_DASHES)
  })
})

describe('doctrine: razina i profil', () => {
  it('tip rada bira zadanu razinu iz registra', () => {
    expect(DEFAULT_LEVEL).toBe(LEVEL_FOR_WORK_TYPE)
    expect(buildAgentSystemPrompt('writing', { workType: 's' })).toContain(`RAZINA: ${LEVEL_REGISTRY.razine['preddiplomski-1-2'].naziv}.`)
    expect(buildAgentSystemPrompt('writing', { workType: 'z' })).toContain(`RAZINA: ${LEVEL_REGISTRY.razine['preddiplomski-3'].naziv}.`)
    expect(buildAgentSystemPrompt('writing', { workType: 'd' })).toContain(`RAZINA: ${LEVEL_REGISTRY.razine.diplomski.naziv}.`)
  })

  it('bez profila traži provjeru u službenim uputama umjesto pogađanja', () => {
    const prompt = buildAgentSystemPrompt('planning', { workType: 'z' })
    expect(prompt).toContain('PROFIL FAKULTETA: nije zadan')
    expect(prompt).toContain('provjeri u službenim uputama')
  })

  it('poznat citatni dijalekt iz packa prevodi se u konkretan oblik', () => {
    const prompt = buildAgentSystemPrompt('writing', { workType: 'd', profile: { citation: 'fpzg', label: 'FPZG · diplomski' } })
    expect(prompt).toContain('(Lindblom, 1959: 81)')
    expect(prompt).toContain('informativno')
  })

  it('nepoznat dijalekt ne pogađa oblik', () => {
    const prompt = buildAgentSystemPrompt('writing', { workType: 'd', profile: { citation: 'nesto-novo' } })
    expect(prompt).toContain('ne pogađaj')
  })

  it('partial profil traži oznaku "za potvrdu"', () => {
    const prompt = buildAgentSystemPrompt('structure', { workType: 'z', profile: { status: 'partial', sections: ['sažetak', 'literatura'] } })
    expect(prompt).toContain('status "partial"')
    expect(prompt).toContain('sažetak, literatura')
  })
})

describe('doctrine: politika i način rada', () => {
  it('policyBlocked mijenja samo writing i export', () => {
    const blocked = buildAgentSystemPrompt('writing', { workType: 'd', policyBlocked: true })
    expect(blocked).toContain('INSTITUCIJSKA AI POLITIKA')
    const review = buildAgentSystemPrompt('review', { workType: 'd', policyBlocked: true })
    expect(review).not.toContain('INSTITUCIJSKA AI POLITIKA')
  })

  it('autonomous ne preskače odobrenje plana', () => {
    const prompt = buildAgentSystemPrompt('planning', { workType: 'd', runMode: 'autonomous' })
    expect(prompt).toContain('ne preskače izričito odobrenje plana prije poglavlja')
  })

  it('gatePhase najavljuje deterministički gate', () => {
    const prompt = buildAgentSystemPrompt('writing', { workType: 'd', gatePhase: 'pisanje' })
    expect(prompt).toContain('gate faze "pisanje"')
  })
})

describe('doctrine: veličina', () => {
  it('system prompt ostaje ispod 20k znakova po agentu', () => {
    for (const agent of AGENT_IDS) {
      const prompt = buildAgentSystemPrompt(agent, { workType: 'd', profile: { citation: 'fpzg', status: 'verified' }, runMode: 'guided', gatePhase: 'audit' })
      expect(prompt.length).toBeLessThan(20_000)
    }
  })
})


// RP11: jedini izvor teksta. Ulomci koji se ne smiju pojaviti doslovno u doctrine.ts (druga kopija).
const DOCTRINE_SOURCE = readFileSync(path.join(__dirname, 'doctrine.ts'), 'utf8')
function copiedFragments(source: string, fragments: readonly string[]): string[] {
  return fragments.filter((fragment) => fragment.length >= 24 && source.includes(fragment))
}
const SINGLE_SOURCE_FRAGMENTS: string[] = [
  ...WRITING_DOCTRINE_LINES,
  TYPOGRAPHY_PROMPT_LINE,
  ...Object.values(LEVEL_REGISTRY.razine).flatMap((entry) => [entry.doprinos, entry.smije_se_pretpostaviti, entry.pojmovi.definiraj, entry['rečenica']]),
  ...Object.values(LEVEL_REGISTRY.citatelji).map((entry) => entry.posljedica),
]

describe('doctrine: jedini izvor teksta (RP11)', () => {
  it('doktrina pisanja, tipografija i razina dolaze iz svojih modula, doslovno', () => {
    for (const agent of AGENT_IDS) {
      const prompt = buildAgentSystemPrompt(agent, { workType: 'd', reader: 'komisija' })
      for (const line of WRITING_DOCTRINE_LINES) expect(prompt).toContain(line)
      expect(prompt).toContain(TYPOGRAPHY_PROMPT_LINE)
      // Putanja interne reference (references/rasprava.md) ne smije procuriti u prompt: razina se ubacuje bez nje.
      for (const line of levelPromptLines('diplomski', { hasData: false, reader: 'komisija' })) expect(prompt).toContain(stripInternalRefs(line))
    }
  })

  it('doctrine.ts ne nosi drugu kopiju teksta doktrine pisanja, tipografije ni registra razine', () => {
    expect(copiedFragments(DOCTRINE_SOURCE, SINGLE_SOURCE_FRAGMENTS)).toEqual([])
    // Stari tekst razine (prije registra) je druga kopija s drugim omjerima.
    expect(DOCTRINE_SOURCE).not.toContain('omjer teorija naspram analize oko')
  })

  it('negativna kontrola: kopija retka doktrine u izvoru se otkrije', () => {
    const tampered = `${DOCTRINE_SOURCE}\nconst X = '${WRITING_DOCTRINE_LINES[2]}'\nconst Y = '${LEVEL_REGISTRY.razine.diplomski.doprinos}'`
    expect(copiedFragments(tampered, SINGLE_SOURCE_FRAGMENTS)).toEqual([WRITING_DOCTRINE_LINES[2], LEVEL_REGISTRY.razine.diplomski.doprinos])
  })
})

describe('doctrine: odluke vlasnika (RP11)', () => {
  it('crtice prema glas_fpzg §7: nema zabrane svih crtica, en crtica u rasponima ostaje', () => {
    for (const agent of AGENT_IDS) {
      const prompt = buildAgentSystemPrompt(agent, { workType: 'z' })
      expect(prompt).not.toContain('Bez dugih crtica')
      expect(prompt).not.toMatch(/bez (dugih )?crtica \(em ili en\)/i)
      expect(prompt).toContain('en crtica u rasponima')
    }
  })

  it('ravni navodnici: nijedan prompt nema tipografske navodnike, ni iz doslovnog registra', () => {
    for (const workType of ['s', 'z', 'd'] as const) {
      for (const hasData of [false, true]) {
        for (const agent of AGENT_IDS) expect(buildAgentSystemPrompt(agent, { workType, hasData })).not.toMatch(/[\u201A\u201E\u201C\u201D\u2018\u2019]/)
      }
    }
    expect(buildAgentSystemPrompt('planning', { workType: 'z', hasData: true })).toContain('"autorov izračun prema')
  })

  it('negativna kontrola: doslovni registar završne razine nosi tipografske navodnike koje retci razine ispravljaju', () => {
    expect(LEVEL_REGISTRY.razine['preddiplomski-3'].doprinos).toMatch(/[\u201E\u201D]/)
    // Jedan izvor za oba puta (doktrina agenta i plan autopilota): levelPromptLines.
    expect(levelPromptLines('preddiplomski-3', { hasData: true }).join('\n')).not.toMatch(/[\u201E\u201D]/)
    expect(levelBlock('preddiplomski-3', undefined, { hasData: true })).not.toMatch(/[\u201E\u201D]/)
  })

  it('student izričito odobrava plan prije poglavlja, u svakom načinu rada', () => {
    expect(DOCTRINE_COMMON).toContain('Plan odobrava student, izričito i prije prvog poglavlja')
    expect(DOCTRINE_BY_AGENT.writing).toContain('Bez odobrenog plana poglavlje se ne piše')
    for (const runMode of ['guided', 'accelerated', 'autonomous'] as const) {
      expect(buildAgentSystemPrompt('writing', { workType: 's', runMode })).toContain('Pokretanje runa, potpun PLAN blok ni odgovor modela nisu odobrenje')
    }
    for (const agent of AGENT_IDS) expect(buildAgentSystemPrompt(agent, { workType: 'd' })).not.toMatch(/ne odobrava plan unaprijed/i)
  })

  it('vlastita tablica ili izračun samo uz podatke studenta', () => {
    const withoutData = buildAgentSystemPrompt('planning', { workType: 'z' })
    expect(withoutData).toContain('student nije priložio skup podataka')
    expect(withoutData).not.toContain('planiraj barem jedan vlastiti prikaz ili izračun nad njima')
    const withData = buildAgentSystemPrompt('planning', { workType: 'z', hasData: true })
    expect(withData).toContain('planiraj barem jedan vlastiti prikaz ili izračun nad njima')
    expect(withData).not.toContain('student nije priložio skup podataka')
    expect(DOCTRINE_BY_AGENT.planning).not.toContain('rad bez ijedne vlastite tablice čita se kao seminar')
    expect(DOCTRINE_BY_AGENT.planning).toContain('samo nad podacima koje je student priložio')
    // Prva i druga godina: registar ne očekuje vlastiti izračun, pa nema ni retka PODACI.
    expect(buildAgentSystemPrompt('planning', { workType: 's' })).not.toContain('PODACI:')
  })

  it('pojas ocjene samo iz artefakata, ključni kriterij bez artefakta daje nepoznato', () => {
    const review = DOCTRINE_BY_AGENT.review
    expect(review).toContain('Pojas ocjene ne izvodiš iz dojma')
    expect(review).toContain('pojas je "nepoznato"')
    expect(review).toContain('nikad "ispunjeno"')
    expect(review).not.toContain('Na kraju pojas ocjene s obrazloženjem')
  })
})

describe('doctrine: kratki blok razine za brief pisanja', () => {
  it('nosi naziv i pojmove iz registra, bez doprinosa i bez zahtjeva za vlastitom tablicom', () => {
    for (const level of ['preddiplomski-1-2', 'preddiplomski-3', 'diplomski'] as const) {
      const entry = LEVEL_REGISTRY.razine[level]
      const compact = levelBlock(level, undefined, { compact: true })
      expect(compact).toContain(`RAZINA: ${entry.naziv}.`)
      expect(compact).toContain(entry.pojmovi.definiraj)
      expect(compact).not.toContain('DOPRINOS')
      expect(compact).not.toMatch(/vlastit\w* (tablic|prikaz|izračun)/)
      expect(compact.length).toBeLessThan(levelBlock(level).length)
    }
  })
})

describe('doctrine: uvod i teorija prate uvjete writing-enginea', () => {
  const structure = DOCTRINE_BY_AGENT.structure
  const writing = DOCTRINE_BY_AGENT.writing

  it('šest elemenata vrijedi za uvod u cjelini; razbijen uvod dijeli elemente, a zaseban teorijski dio je dopušten', () => {
    expect(structure).toContain('Uvod u cjelini nosi šest elemenata')
    expect(structure).toContain('razbijen u potpoglavlja')
    expect(structure).toContain('zaseban teorijski dio')
    expect(writing).toContain('Ako je uvod razbijen u potpoglavlja')
  })

  it('negativna kontrola: nema bezuvjetne tvrdnje "Uvod mora imati šest elemenata" ni zabrane odvojene teorije', () => {
    expect(structure).not.toContain('Uvod mora imati šest elemenata')
    expect(structure).not.toContain('Razrada: teorija povezana s analizom, ne dva bloka')
  })
})
