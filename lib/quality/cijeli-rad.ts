// Cijeli rad od teme do Worda, bez troška: isti moduli kao u aplikaciji (upute servera, adapter modela, čitanje plana,
// writeCheckedChapter, prihvat u rukopis, izvoz), samo je mreža prema AI-ju zamijenjena simulacijom. Hvata ono što
// testovi pojedinih koraka ne vide: rad koji se ne može dovršiti, izgubljen tekst i trag alata u predanom dokumentu.
// Ne govori ništa o kvaliteti rečenica: simulirani tekst nije napisao AI.
import { Packer } from 'docx'
import mammoth from 'mammoth'

import { writeCheckedChapter } from '../../app/pisi/components/live-writing/checked-chapter'
import { splitAnswerNotes } from '../academic/answer-notes'
import { resolveDocumentFormat, type DocumentFacts } from '../academic/document-format'
import { evaluatePlanGate, approvePlan } from '../academic/plan-gate'
import { sectionRole } from '../academic/section-roles'
import { workLanguage } from '../academic/work-language'
import { priorChapterText, worstCategory } from '../agents/autopilot-checks'
import { manuscriptCitationStyle } from '../academic/citation-style'
import type { EvidenceSnapshot, WritingTask, WritingTaskContext } from '../manuscript/ai-task-contract'
import { inlineFootnotes } from '../manuscript/footnote-citations'
import { priorFootnotes } from '../manuscript/footnotes'
import { manuscriptSnapshot } from '../manuscript/ai-task-client'
import { applyPlanToManuscript, chapterSectionsToWrite, disciplineFor, parseAuditResponse, parsePlan, planTotalPages, summarySectionsToWrite, type AutopilotPlan } from '../manuscript/autopilot'
import { checkCitationsInParts } from '../manuscript/citation-chunks'
import { parseCitationCheckResponse, scanChapterCitations } from '../manuscript/citation-check'
import { buildManuscriptDocument, stripHeadingNumber } from '../manuscript/docx-document'
import { docxMammothOptions } from '../manuscript/docx-import'
import { acceptLiveChaptersInto } from '../manuscript/live-acceptance'
import { createManuscript, documentText } from '../manuscript/model'
import type { LegacyWorkType, ManuscriptMetaV1, ManuscriptSourceV1, ManuscriptV1 } from '../manuscript/types'
import { getModelSpec } from '../server/ai/model-registry'
import { openModelStream } from '../server/ai/providers'
import { createSimulatedFetch } from '../server/ai/simulated-provider'
import { SIMULATION_API_KEY, SIMULATION_MARKER } from '../server/ai/simulation'
import { buildTaskMessages, resolveEngineProfile, taskOutputTokens } from '../server/writing-engine'
import { parseWritingTaskRequest } from '../server/writing-engine/request'
import { MAX_PART_WORDS } from '../server/writing-engine/output-cap'
import { KATEDRA_SYSTEM_BOUNDARY } from '../server/writing-engine/system-boundary'

const NOW = '2026-12-24T10:00:00.000Z'
const AUTHORS = ['Horvat, Ana', 'Kovač, Ivo; Babić, Marta', 'Novak, Petra', 'Marić, Luka', 'Jurić, Ivana', 'Perić, Tomislav', 'Knežević, Maja', 'Vuković, Damir']

/** Izmišljeni izvori; nijedan stvarni rad ni osoba. */
export const TEST_SOURCES: ManuscriptSourceV1[] = AUTHORS.map((authors, index) => ({
  id: `izvor-${index + 1}`, title: `Izmišljeni izvor broj ${index + 1}`, authors, year: String(2015 + index), venue: 'Izmišljeni časopis', type: 'article',
  abstract: `Rad opisuje ${index + 1}. skup nalaza o temi i uspoređuje dva stajališta iz literature.`, verified: true, origin: 'student',
}))

const AUTHORS_EN = ['Smith, Anna', 'Brown, John; Taylor, Mary', 'Wilson, Petra', 'Evans, Luke', 'Walker, Joan', 'Harris, Thomas', 'Clarke, Maya', 'Turner, Damian']

/** Za rad na engleskom: isti izvori s engleskim podacima, da u Wordu svaki hrvatski znak dolazi iz aplikacije. */
export const TEST_SOURCES_EN: ManuscriptSourceV1[] = TEST_SOURCES.map((source, index) => ({
  ...source, title: `Invented source number ${index + 1}`, authors: AUTHORS_EN[index], venue: 'Invented Journal',
  abstract: `The paper describes finding set ${index + 1} on the topic and compares two positions from the literature.`,
}))

const evidenceOf = (sources: ManuscriptSourceV1[], text: (index: number, passage: number) => string): EvidenceSnapshot[] => sources.flatMap((source, index) => [1, 2].map((passage) => ({
  sourceId: source.id, pageLabel: String(10 + index + passage), pageKind: 'printed' as const, passage, text: text(index, passage),
})))
const TEST_EVIDENCE = evidenceOf(TEST_SOURCES, (index, passage) => `Izvor ${index + 1} u odlomku ${passage} opisuje nalaz o temi i njegova ograničenja.`)
const TEST_EVIDENCE_EN = evidenceOf(TEST_SOURCES_EN, (index, passage) => `Source ${index + 1}, passage ${passage}, describes a finding on the topic and its limitations.`)

/** Stalni hrvatski nizovi aplikacije koji u radu na engleskom ne smiju stići u Word. */
const CROATIAN_TRACE = /[čćšžđ]|\b(Uvod|Literatura|Analiza|Metodologija|Rezultati|Rasprava|Popis|Tablica|Slika|Grafikon|Dijagram|Izvor|Mentor:|Pristupljeno|Diplomski rad|str\.|i dr)(?![\p{L}])/iu

/** Oznake koje aplikacija čita i student ih rješava prije predaje; ostaju iste u svakom radu. */
const APP_MARKERS = /\[(?:TREBA IZVOR|PROVJERI|PODATAK|DOPUNI)[^\]]*\]/gi

/** Hrvatski tragovi u dokumentu rada na engleskom, bez onoga što smije ostati hrvatsko (ustanova i hrvatski sažetak). */
export function croatianTraces(docxText: string, allowed: readonly string[]): string[] {
  const norm = (value: string) => flat(value.replace(APP_MARKERS, ' ')).toLocaleLowerCase('hr')
  let rest = norm(docxText)
  // Redom dokumenta, svaki jednom: isti hrvatski tekst drugdje u radu i dalje je nalaz.
  let from = 0
  for (const item of allowed.map(norm).filter(Boolean)) {
    const at = rest.indexOf(item, from)
    if (at < 0) continue
    rest = `${rest.slice(0, at)} ${rest.slice(at + item.length)}`
    from = at
  }
  return [...rest.matchAll(new RegExp(CROATIAN_TRACE.source, 'giu'))].slice(0, 5).map((hit) => rest.slice(Math.max(0, hit.index - 40), hit.index + 40))
}

export interface WholeWorkInput {
  workType: LegacyWorkType
  title: string
  meta: ManuscriptMetaV1
  facts: DocumentFacts
  /** Zamjena teksta modela prije čitanja; samo negativne kontrole. */
  tamper?: (text: string, task: WritingTask) => string
  /** Zamjena teksta izvezenog dokumenta; samo negativne kontrole. */
  tamperDocx?: (text: string) => string
}

export interface WholeWorkResult {
  /** Prazno: rad je prošao cijeli put. */
  problems: string[]
  manuscript: ManuscriptV1
  plan: AutopilotPlan | null
  docxText: string
  calls: number
}

const flat = (text: string) => text.replace(/\s+/g, ' ').trim()

/** Oznake alata koje ne smiju stići u dokument za predaju. */
const TOOL_TRACES: ReadonlyArray<readonly [string, RegExp]> = [
  ['ključ odlomka', /\[I\d+(?:\.\d+)?\]/], ['JSON modela', /<!--|-->|"chapters"\s*:/], ['nerazriješena vrijednost', /\bundefined\b|\[object Object\]|\bNaN\b/], ['ključ citata', /\[@[^\]]*\]|\^\[/], ['markdown naslov', /(?:^|\n)#{1,6} /],
]

export async function writeWholeWork(input: WholeWorkInput): Promise<WholeWorkResult> {
  const problems: string[] = []
  const engine = await resolveEngineProfile({ profileId: input.meta.profileId, unitId: input.meta.unitId })
  const model = getModelSpec('claude-opus-5-6')
  if (!model) throw new Error('Model nije u registru.')
  const fetchImpl = createSimulatedFetch({ latencyMs: 0 })
  const english = workLanguage(engine.profile?.writing) === 'en'
  const testSources = english ? TEST_SOURCES_EN : TEST_SOURCES
  const testEvidence = english ? TEST_EVIDENCE_EN : TEST_EVIDENCE
  let manuscript: ManuscriptV1 = { ...createManuscript({ projectId: 'cijeli-rad', title: input.title, workType: input.workType, now: NOW }), sources: testSources, meta: input.meta }
  let calls = 0

  const ask = async (task: WritingTask, context: Omit<WritingTaskContext, 'manuscript'> = {}): Promise<string> => {
    const parsed = parseWritingTaskRequest(JSON.parse(JSON.stringify({ projectId: manuscript.projectId, task, context: { ...context, manuscript: manuscriptSnapshot(manuscript) } })))
    if (parsed.ok === false) throw new Error(`server odbija zahtjev ${task.kind}: ${parsed.error}`)
    const engineContext = { ...parsed.value, ...engine }
    const messages = buildTaskMessages(parsed.value.task, engineContext)
    const opened = await openModelStream({
      model, apiKey: SIMULATION_API_KEY, system: KATEDRA_SYSTEM_BOUNDARY, messages, fetchImpl,
      maxOutputTokens: taskOutputTokens(parsed.value.task, engineContext, { base: 8_192, ceiling: 32_000, inputChars: messages.reduce((sum, message) => sum + message.content.length, 0) }),
    })
    if (opened.ok === false) throw new Error(`model nije odgovorio na ${task.kind}: ${opened.code}`)
    let text = ''
    for await (const delta of opened.text) text += delta
    calls += 1
    return input.tamper ? input.tamper(text, task) : text
  }
  const done = (plan: AutopilotPlan | null, docxText = ''): WholeWorkResult => ({ problems, manuscript, plan, docxText, calls })

  // 1. Plan: čitljiv, prolazi vrata plana i student ga može odobriti.
  const parsedPlan = parsePlan(await ask({ kind: 'plan' }), { workType: input.workType, profile: engine.profile })
  if (parsedPlan.ok === false) { problems.push(`plan nije čitljiv: ${parsedPlan.reason}`); return done(null) }
  const gate = evaluatePlanGate(parsedPlan.plan, input.workType)
  const approved = approvePlan(parsedPlan.plan, input.workType, NOW)
  if (!gate.passed || !approved) { problems.push(`plan se ne može odobriti: ${gate.reasons.join('; ')}`); return done(parsedPlan.plan) }
  const applied = applyPlanToManuscript(manuscript, approved, NOW)
  const long = approved.chapters.flatMap((chapter) => (chapter.subchapters?.length ? chapter.subchapters.map((sub) => ({ title: `${chapter.title}: ${sub.title}`, words: sub.words })) : [{ title: chapter.title, words: chapter.pages * 300 }])).filter((item) => item.words > MAX_PART_WORDS * 1.2)
  if (long.length) problems.push(`plan traži dio koji ne stane u jedan poziv modela: "${long[0].title}", ${long[0].words} riječi`)
  if (!applied.applied) problems.push('plan nije postavio strukturu praznog rada')
  manuscript = applied.manuscript
  const plan = applied.plan
  const citationStyle = manuscriptCitationStyle(manuscript.meta, engine.profile, engine.overlay).key

  // 2. Poglavlja redom, kao u studiju.
  const proposed: Record<string, string> = {}
  let previousChapter: { title: string; text: string } | null = null
  for (const section of chapterSectionsToWrite(manuscript)) {
    const result = await writeCheckedChapter({
      section, plan, previousChapter, evidence: testEvidence, fullTextIds: testSources.map((source) => source.id), sources: manuscript.sources, proposed: { ...proposed }, citationStyle,
      priorFootnotes: priorFootnotes(manuscript.sections, section.id, proposed), priorText: priorChapterText(manuscript.sections, section.id, proposed),
      discipline: disciplineFor(manuscript, engine.profile), isFatal: () => true, show: () => {}, stream: ask,
    })
    if (result.kind !== 'done' || !result.text.trim()) { problems.push(`poglavlje "${section.title}" nije napisano (${result.kind === 'needs_author' ? result.checks.questions.join(' ') : result.kind === 'partial' ? String(result.error) : result.kind})`); continue }
    if (worstCategory(result.checks.hard)) problems.push(`poglavlje "${section.title}" staje: ${result.checks.hard.map((item) => item.message).join('; ')}`)
    const unknown = scanChapterCitations(result.text, manuscript.sources).findings.filter((finding) => finding.problem === 'izvor_nije_na_popisu')
    if (unknown.length) problems.push(`poglavlje "${section.title}" citira izvor kojeg nema: ${unknown[0].quote}`)
    const checked = await checkCitationsInParts(result.text, (chapterText) => ask({ kind: 'citation_check', sectionId: section.id }, { chapterText }))
    if (!checked.ok || !parseCitationCheckResponse(checked.raw, result.text).ok) problems.push(`provjera citata "${section.title}" nije čitljiva`)
    proposed[section.id] = result.text
    previousChapter = { title: section.title, text: result.text.slice(-1_400) }
  }

  // 3. Sažeci, završni pregled i izjava.
  for (const { section, role } of summarySectionsToWrite(manuscript)) {
    const text = splitAnswerNotes(await ask({ kind: role === 'summary' ? 'summary_en' : 'summary', sectionId: section.id }, { plan, proposed })).body.trim()
    if (text) proposed[section.id] = text
    else problems.push(`sažetak "${section.title}" je prazan`)
  }
  if (!parseAuditResponse(await ask({ kind: 'final_review' }, { plan, proposed })).ok) problems.push('završni pregled nije čitljiv')
  if (!(await ask({ kind: 'ai_statement' }, { draftedChapters: Object.keys(proposed).length, totalChapters: Object.keys(proposed).length })).trim()) problems.push('izjava o korištenju AI-ja je prazna')

  // 4. Prihvat: svako poglavlje ulazi točno jednom, ponovljeni prihvat ne mijenja ništa.
  const items = Object.entries(proposed).map(([sectionId, text]) => ({ sectionId, text }))
  const accepted = acceptLiveChaptersInto(manuscript, items, NOW)
  if (accepted.ok === false) { problems.push(`prihvat nije uspio: ${accepted.reason}`); return done(plan) }
  manuscript = accepted.manuscript
  const again = acceptLiveChaptersInto(manuscript, items, NOW)
  if (again.ok === false || again.appended.length) problems.push('ponovljeni prihvat udvostručuje tekst')
  const written = Object.values(proposed).join(' ').split(/\s+/).length
  const planned = planTotalPages(plan) * 300
  if (written < planned * 0.7 || written > planned * 1.5) problems.push(`opseg ${written} riječi, plan traži oko ${planned}`)

  // 5. Word: otvara se, ima svaki dio i svaki odlomak, nema tragova alata.
  const { document } = buildManuscriptDocument(manuscript, resolveDocumentFormat(input.facts, manuscript.meta), { institution: input.facts.institution, unitName: input.facts.unitName, author: 'Ime Prezime', mentor: 'Mentor', city: 'Zagreb', year: '2026' })
  const buffer = await Packer.toBuffer(document)
  const [raw, html] = await Promise.all([mammoth.extractRawText({ buffer }), mammoth.convertToHtml({ buffer }, docxMammothOptions(mammoth))])
  const docxText = input.tamperDocx ? input.tamperDocx(raw.value) : raw.value
  const word = flat(docxText).toLocaleLowerCase('hr')
  let notes = 0
  for (const section of manuscript.sections) {
    const role = sectionRole(section.title, section.kind)
    const text = documentText(section.content)
    if (text.trim() && !word.includes(flat(stripHeadingNumber(section.title)).toLocaleLowerCase('hr'))) problems.push(`u Wordu nema naslova "${section.title}"`)
    if (role === 'literatura') continue
    notes += inlineFootnotes(text).length
    // Citati se pri izvozu pretvaraju (ključ u broj, ^[...] u fusnotu), pa se uspoređuje tekst između njih, redom.
    let at = 0
    const lost = text.split(/\n+|\[@[^\]]*\]|\^\[[^\]]*\]/).map((piece) => flat(stripHeadingNumber(piece)).toLocaleLowerCase('hr')).filter((piece) => piece.length > 20).filter((piece) => {
      const found = word.indexOf(piece, at)
      if (found >= 0) at = found + piece.length
      return found < 0
    })
    if (lost.length) problems.push(`u Wordu nedostaje ili je premješteno ${lost.length} dijelova teksta iz "${section.title}": ${lost[0].slice(0, 90)}`)
  }
  const wordNotes = (html.value.match(/<li id="[^"]*footnote-\d+"/g) ?? []).length
  if (wordNotes !== notes) problems.push(`u Wordu je ${wordNotes} fusnota, a u radu ${notes}`)
  const body = Object.values(proposed).join('\n').toLocaleLowerCase('hr')
  const unlisted = testSources.filter((source) => {
    const surname = (source.authors ?? '').split(',')[0].toLocaleLowerCase('hr')
    const cited = body.includes(surname) || body.includes(`[@${surname.normalize('NFD').replace(/[\u0300-\u036f]/g, '')}`)
    return cited && !word.slice(word.lastIndexOf(english ? 'references' : 'literatura')).includes(source.title.toLocaleLowerCase('hr'))
  })
  if (unlisted.length) problems.push(`u popisu literature nema ${unlisted.length} citiranih izvora: ${unlisted[0].title}`)
  for (const [name, pattern] of TOOL_TRACES) { const hit = pattern.exec(docxText); if (hit) problems.push(`u Wordu je ${name}: ${docxText.slice(Math.max(0, hit.index - 40), hit.index + 40).replace(/\s+/g, ' ')}`) }
  if (english) {
    const croatianAbstract = manuscript.sections.filter((section) => sectionRole(section.title, section.kind) === 'sazetak').flatMap((section) => [section.title, ...documentText(section.content).split(/\n+/)])
    for (const hit of croatianTraces(docxText, [input.facts.institution ?? '', input.facts.unitName ?? '', ...croatianAbstract])) problems.push(`rad je na engleskom, a u Wordu je hrvatski tekst: ${hit}`)
  }
  return done(plan, docxText)
}
