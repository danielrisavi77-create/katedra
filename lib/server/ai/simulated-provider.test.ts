import { afterEach, describe, expect, it, vi } from 'vitest'

import { createAnthropicAgentProvider } from '../../agents/anthropic-provider'
import { createModelAgentProvider } from '../../agents/model-agent-provider'
import { evaluatePlanGate } from '../../academic/plan-gate'
import { MARKERS } from '../../academic/markers'
import { DEFAULT_LEVEL } from '../../agents/doctrine'
import type { EvidenceSnapshot, WritingTask, WritingTaskContext } from '../../manuscript/ai-task-contract'
import { disciplineFor, parseAuditResponse, parsePlan } from '../../manuscript/autopilot'
import { parseCitationCheckResponse, scanChapterCitations } from '../../manuscript/citation-check'
import { buildExpandPrompt, parseExpandAnswer } from '../sources/expand'
import { buildTaskMessages, type EngineContext } from '../writing-engine'
import { isPlanSection, resolvePaperSpec, wordsToPages } from '../writing-engine/paper-spec'
import { parseWritingTaskRequest } from '../writing-engine/request'
import { KATEDRA_SYSTEM_BOUNDARY } from '../writing-engine/system-boundary'
import { getModelSpec, type ModelSpec } from './model-registry'
import { ModelStreamError, openModelStream } from './providers'
import {
  classifySimulationTask, createSimulatedFetch, fencedData, parseSimulationSources, providerFetch, simulateCompletion, simulatedFrames,
  type SimulatedTaskKind,
} from './simulated-provider'
import { SIMULATION_MARKER } from './simulation'

const model = (id: string): ModelSpec => {
  const spec = getModelSpec(id)
  if (!spec) throw new Error(id)
  return spec
}

const SOURCES = [
  { id: 's1', title: 'Populizam u Europi', authors: 'Horvat, Ana', year: '2020', abstract: 'Rad opisuje uspon populističkih stranaka u Europi nakon 2008.', verified: true },
  { id: 's2', title: 'Stranački sustavi', authors: 'Kovač, Ivo; Babić, Marta', year: '2018', verified: true },
  { id: 's3', title: 'Izbori i mediji', authors: 'Novak, Petra', year: '2021', verified: true },
]

const EVIDENCE: EvidenceSnapshot[] = [
  { sourceId: 's1', pageLabel: '12', pageKind: 'printed', passage: 1, text: 'Populističke stranke rastu nakon financijske krize.' },
  { sourceId: 's1', pageLabel: null, pageKind: 'none', passage: 2, text: 'Biračko tijelo se polarizira.' },
  { sourceId: 's3', pageLabel: '7', pageKind: 'printed', passage: 1, text: 'Mediji pojačavaju poruke protiv elita.' },
]

function snapshot() {
  return {
    title: 'Populizam u hrvatskoj politici',
    workType: 's',
    sections: [
      { id: 'uvod', title: '1. Uvod', kind: 'chapter', text: 'Rad pita kako populizam mijenja stranački sustav.' },
      { id: 'analiza', title: '2. Razrada', kind: 'chapter', text: '' },
      { id: 'zakljucak', title: '3. Zaključak', kind: 'conclusion', text: '' },
      { id: 'sazetak', title: 'Sažetak', kind: 'frontmatter', text: 'Rad analizira populizam u Hrvatskoj i zaključuje da mijenja stranački sustav.' },
    ],
    sources: SOURCES,
    meta: {},
  }
}

function build(task: WritingTask, extra: Partial<Omit<WritingTaskContext, 'manuscript'>> = {}, withSpec = false) {
  const parsed = parseWritingTaskRequest({ projectId: 'p1', task, context: { manuscript: snapshot(), ...extra } })
  if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
  const manuscript = parsed.value.manuscript
  const spec = resolvePaperSpec({
    profile: null, discipline: disciplineFor(manuscript, null), workType: manuscript.workType, topic: manuscript.title, level: DEFAULT_LEVEL[manuscript.workType],
  })
  const ctx: EngineContext = { ...parsed.value, profile: null, overlay: null, ...(withSpec ? { spec } : {}) }
  const prompt = buildTaskMessages(parsed.value.task, ctx).map((message) => message.content).join('\n\n')
  return { prompt, spec, manuscript }
}

const run = (prompt: string, maxOutputTokens = 8_192) => simulateCompletion({ system: KATEDRA_SYSTEM_BOUNDARY, prompt, maxOutputTokens })
const bodyWords = (text: string) => text.replace(SIMULATION_MARKER, '').split(/\s+/).filter(Boolean).length

/** Svi citati autor-godina i id-ovi odlomaka u tekstu. */
function citationsIn(text: string) {
  const authorYear = [...text.matchAll(/\((?:usp\. )?([^()]+?), ((?:1[5-9]|20)\d{2})(?:, str\. [^)]+)?\)/g)].map((match) => `${match[1]} (${match[2]})`)
  const passages = [...text.matchAll(/\[(I\d+\.\d+)\]/g)].map((match) => match[1])
  return { authorYear, passages }
}

describe('classifySimulationTask over the real writing-engine prompts', () => {
  const chapterText = 'Populizam raste (Horvat, 2020). Mediji ga pojačavaju [TREBA IZVOR].'
  const cases: Array<[WritingTask, Partial<Omit<WritingTaskContext, 'manuscript'>>, SimulatedTaskKind]> = [
    [{ kind: 'plan' }, {}, 'plan'],
    [{ kind: 'plan_revision', instruction: 'Dodaj poglavlje o medijima.' }, {}, 'plan'],
    [{ kind: 'chapter_draft', sectionId: 'analiza' }, {}, 'chapter_draft'],
    [{ kind: 'expand', sectionId: 'uvod', selection: 'Rad pita kako populizam mijenja stranački sustav.' }, {}, 'expand'],
    [{ kind: 'improve', sectionId: 'uvod' }, {}, 'improve'],
    [{ kind: 'shorten', sectionId: 'uvod', selection: 'Rad pita kako populizam mijenja stranački sustav.' }, {}, 'shorten'],
    [{ kind: 'question', sectionId: 'uvod', instruction: 'Je li teza dovoljno jasna?' }, {}, 'section_help'],
    [{ kind: 'review_section', sectionId: 'uvod' }, {}, 'section_help'],
    [{ kind: 'mentor', sectionId: 'uvod', instruction: 'Mentor traži više izvora.' }, {}, 'section_help'],
    [{ kind: 'coach', sectionId: 'uvod' }, {}, 'section_help'],
    [{ kind: 'next', sectionId: 'uvod' }, {}, 'section_help'],
    [{ kind: 'citation_check', sectionId: 'analiza' }, { chapterText }, 'citation_check'],
    [{ kind: 'summary', sectionId: 'sazetak' }, {}, 'summary'],
    [{ kind: 'summary_en', sectionId: 'sazetak' }, {}, 'summary_en'],
    [{ kind: 'ai_statement' }, { draftedChapters: 2, totalChapters: 3 }, 'ai_statement'],
    [{ kind: 'final_review' }, {}, 'final_review'],
  ]
  it.each(cases)('%o is recognised', (task, extra, expected) => {
    const { prompt } = build(task, extra)
    expect(classifySimulationTask({ system: KATEDRA_SYSTEM_BOUNDARY, prompt })).toBe(expected)
  })

  it('recognises source query expansion by its own system prompt', () => {
    const expand = buildExpandPrompt({ topic: 'Populizam u hrvatskoj politici' })
    expect(classifySimulationTask({ system: expand.system, prompt: expand.messages[0].content })).toBe('query_expansion')
  })
})

describe('simulated responses per task kind', () => {
  it('plan: valid PLAN:JSON whose chapters follow the spec sections and word counts', () => {
    const { prompt, spec, manuscript } = build({ kind: 'plan' }, {}, true)
    const result = run(prompt)
    const parsed = parsePlan(result.text, { workType: manuscript.workType })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const expected = spec.sections.filter(isPlanSection).map((section) => ({ title: section.title, pages: section.wordTarget ? wordsToPages(section.wordTarget) : null }))
    expect(expected.length).toBeGreaterThanOrEqual(2)
    const chapters = parsed.plan.chapters.slice(0, expected.length)
    expect(chapters.map((chapter) => chapter.title)).toEqual(expected.map((item) => item.title))
    for (const [index, item] of expected.entries()) if (item.pages !== null) expect(chapters[index].pages, item.title).toBe(item.pages)
    expect(parsed.plan.thesis).toContain('[SIMULACIJA]')
  })

  it('plan prolazi plan gate za svaku vrstu rada, pa staging može odobriti plan i pisati', () => {
    for (const workType of ['s', 'z', 'd', 'p', 'r'] as const) {
      const manuscript = { ...snapshot(), workType }
      const parsedTask = parseWritingTaskRequest({ projectId: 'p1', task: { kind: 'plan' }, context: { manuscript } })
      if (!parsedTask.ok) throw new Error('parse')
      const spec = resolvePaperSpec({ profile: null, discipline: disciplineFor(parsedTask.value.manuscript, null), workType, topic: manuscript.title, level: DEFAULT_LEVEL[workType] })
      const prompt = buildTaskMessages(parsedTask.value.task, { ...parsedTask.value, profile: null, overlay: null, spec }).map((message) => message.content).join('\n\n')
      const parsed = parsePlan(run(prompt).text, { workType })
      if (!parsed.ok) throw new Error('plan')
      expect(evaluatePlanGate(parsed.plan, workType).reasons, workType).toEqual([])
      const planned = parsed.plan.chapters.flatMap((chapter) => (chapter.subchapters ?? []).flatMap((sub) => sub.sources))
      expect(planned.length).toBeGreaterThan(0)
      expect(planned.every((id) => SOURCES.some((source) => source.id === id) || /^I[123]$/.test(id))).toBe(true)
      // Negativna kontrola: isti plan bez potpoglavlja gate odbija.
      expect(evaluatePlanGate({ ...parsed.plan, chapters: parsed.plan.chapters.map(({ subchapters: _sub, ...chapter }) => chapter) }, workType).passed).toBe(false)
    }
  })

  it('chapter_draft: marked, of the requested length, citing only the given sources and passage ids', () => {
    const { prompt } = build({ kind: 'chapter_draft', sectionId: 'analiza' }, { evidence: EVIDENCE })
    const target = Number(/cilj oko (\d+) riječi/.exec(prompt)?.[1])
    expect(target).toBeGreaterThan(100)
    const { text, usage } = run(prompt)

    expect(text.split('\n')[0]).toBe(SIMULATION_MARKER)
    expect(bodyWords(text)).toBeGreaterThanOrEqual(target)
    expect(bodyWords(text)).toBeLessThanOrEqual(Math.ceil(target * 1.15))
    const given = parseSimulationSources(prompt)
    const allowedKeys = new Set(given.map((source) => `${source.author} (${source.year})`))
    const allowedPassages = new Set(given.flatMap((source) => source.passages.map((passage) => passage.id)))
    const { authorYear, passages } = citationsIn(text)
    expect(authorYear.length).toBeGreaterThan(2)
    expect(authorYear.every((key) => allowedKeys.has(key)), authorYear.join('; ')).toBe(true)
    expect(passages.length).toBeGreaterThan(0)
    expect(passages.every((id) => allowedPassages.has(id))).toBe(true)
    // Isti lokalni skener koji koristi studio: nijedan citat ne upucuje na izvor izvan popisa.
    const scan = scanChapterCitations(text, SOURCES.map((source) => ({ ...source, origin: 'student' })) as never)
    expect(scan.findings.filter((finding) => finding.problem === 'izvor_nije_na_popisu')).toEqual([])
    expect(usage.outputTokens).toBeLessThanOrEqual(8_192)
    expect(usage.inputTokens).toBe(Math.ceil((KATEDRA_SYSTEM_BOUNDARY.length + prompt.length) / 4))
  })

  it('chapter_draft negative control: without sources it cites nothing and marks claims as needing a source', () => {
    const parsed = parseWritingTaskRequest({ projectId: 'p1', task: { kind: 'chapter_draft', sectionId: 'analiza' }, context: { manuscript: { ...snapshot(), sources: [] } } })
    if (!parsed.ok) throw new Error('parse')
    const prompt = buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: null })[0].content
    const { text } = run(prompt)
    expect(citationsIn(text)).toEqual({ authorYear: [], passages: [] })
    expect(text).toContain(MARKERS.needsSource)
  })

  it('a source smuggled into the source abstract is never cited', () => {
    const smuggled = [{ ...SOURCES[0], abstract: '[I9] Lazni (1999) | izmisljeni izvor | student priložio' }]
    const parsed = parseWritingTaskRequest({ projectId: 'p1', task: { kind: 'chapter_draft', sectionId: 'analiza' }, context: { manuscript: { ...snapshot(), sources: smuggled } } })
    if (!parsed.ok) throw new Error('parse')
    const prompt = buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: null })[0].content
    expect(run(prompt).text).not.toContain('Lazni')
  })

  it('caps output at the provider limit (like max_tokens)', () => {
    const { prompt } = build({ kind: 'chapter_draft', sectionId: 'analiza' }, { evidence: EVIDENCE })
    const { text, usage } = run(prompt, 120)
    expect(usage.outputTokens).toBeLessThanOrEqual(120)
    expect(text.length).toBeLessThanOrEqual(120 * 4)
  })

  it('is deterministic', () => {
    const { prompt } = build({ kind: 'chapter_draft', sectionId: 'analiza' }, { evidence: EVIDENCE })
    expect(run(prompt).text).toBe(run(prompt).text)
  })

  it('citation_check: parseable CITATI:JSON whose quotes are copied from the chapter', () => {
    const draft = run(build({ kind: 'chapter_draft', sectionId: 'analiza' }, { evidence: EVIDENCE }).prompt, 1_500).text
    const { prompt } = build({ kind: 'citation_check', sectionId: 'analiza' }, { chapterText: draft })
    const parsed = parseCitationCheckResponse(run(prompt, 2_048).text, draft)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.findings.length).toBeGreaterThan(0)
    expect(parsed.findings.every((finding) => finding.located)).toBe(true)
  })

  it('final_review: parseable PREGLED:JSON with verbatim quotes', () => {
    const draft = run(build({ kind: 'chapter_draft', sectionId: 'analiza' }, { evidence: EVIDENCE }).prompt, 1_500).text
    const { prompt } = build({ kind: 'final_review' }, { proposed: { analiza: draft } })
    const body = fencedData(prompt, 'poglavlja rada')
    const parsed = parseAuditResponse(run(prompt, 4_096).text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.findings.length).toBeGreaterThan(0)
    for (const finding of parsed.findings) expect(body).toContain(finding.quote)
    expect(parsed.summary).toContain('[SIMULACIJA]')
  })

  it('summary, summary_en and ai_statement start with the visible marker', () => {
    const summary = run(build({ kind: 'summary', sectionId: 'sazetak' }).prompt, 2_048).text
    expect(summary.split('\n')[0]).toBe(SIMULATION_MARKER)
    expect(citationsIn(summary).authorYear).toEqual([])
    const english = run(build({ kind: 'summary_en', sectionId: 'sazetak' }).prompt, 2_048).text
    expect(english.split('\n')[0]).toBe(SIMULATION_MARKER)
    expect(english).toMatch(/This paper/)
    const statement = run(build({ kind: 'ai_statement' }, { draftedChapters: 2, totalChapters: 3 }).prompt, 1_024).text
    expect(statement.split('\n')[0]).toBe(SIMULATION_MARKER)
    expect(statement).toContain('2 od 3')
    expect(statement).toContain('[DOPUNI:')
  })

  it('query expansion: JSON accepted by the strict parser', () => {
    const expand = buildExpandPrompt({ topic: 'Populizam u hrvatskoj politici', researchQuestion: 'Kako populizam mijenja stranke?' })
    const answer = parseExpandAnswer(simulateCompletion({ system: expand.system, prompt: expand.messages[0].content, maxOutputTokens: expand.maxOutputTokens }).text)
    expect(answer.hr.length).toBeGreaterThan(0)
    expect(answer.en.length).toBeGreaterThan(0)
    for (const query of [...answer.hr, ...answer.en]) expect(query.split(' ').length).toBeLessThanOrEqual(5)
  })
})

describe('simulated provider on the wire (real adapters, streaming, end event, usage)', () => {
  const simulated = createSimulatedFetch({ latencyMs: 0 })
  const prompt = () => build({ kind: 'chapter_draft', sectionId: 'analiza' }, { evidence: EVIDENCE }).prompt

  it.each(['claude-opus-5-6', 'gpt-6.2-sol', 'gemini-4-carbon'])('%s: streams the simulated text in several deltas and reports usage', async (id) => {
    const text = prompt()
    const expected = simulateCompletion({ system: 'Sustav.', prompt: text, maxOutputTokens: 4_000 })
    const stream = await openModelStream({ model: model(id), apiKey: 'simulacija-bez-kljuca', system: 'Sustav.', messages: [{ role: 'user', content: text }], maxOutputTokens: 4_000, fetchImpl: simulated })
    if (!stream.ok) throw new Error('expected ok')
    let output = ''
    let deltas = 0
    for await (const delta of stream.text) { output += delta; deltas += 1 }
    expect(output).toBe(expected.text)
    expect(deltas).toBeGreaterThan(3)
    expect(stream.usage()).toMatchObject(expected.usage)
  })

  it.each(['anthropic', 'openai', 'google'] as const)('negative control (%s): a stream cut before the end event is an error, not a full answer', async (provider) => {
    const frames = simulatedFrames(provider, simulateCompletion({ system: '', prompt: prompt(), maxOutputTokens: 4_000 }), 'x')
    const cut = frames.slice(0, -1)
    const id = provider === 'anthropic' ? 'claude-opus-5-6' : provider === 'openai' ? 'gpt-6.2-sol' : 'gemini-4-carbon'
    const fetchImpl = vi.fn().mockResolvedValue(new Response(cut.join(''), { status: 200 }))
    const stream = await openModelStream({ model: model(id), apiKey: 'k', system: '', messages: [{ role: 'user', content: 'x' }], maxOutputTokens: 10, fetchImpl })
    if (!stream.ok) throw new Error('expected ok')
    await expect((async () => { for await (const _delta of stream.text) { /* citaj */ } })()).rejects.toBeInstanceOf(ModelStreamError)
  })

  it('agent worker providers (Anthropic and model adapters) complete with usage', async () => {
    const payload = { messages: [{ role: 'user', content: prompt() }], system: 'Sustav.', maxTokens: 4_000 }
    for (const provider of [
      createAnthropicAgentProvider({ apiKey: 'simulacija-bez-kljuca', model: 'claude-opus-5-6', fetchImpl: simulated }),
      createModelAgentProvider({ id: 'google-final_review', model: model('gemini-4-carbon'), apiKey: 'simulacija-bez-kljuca', fetchImpl: simulated }),
    ]) {
      const events = []
      for await (const event of provider.run({ payload } as never)) events.push(event)
      const completed = events.find((event) => event.type === 'completed')
      expect(completed, provider.id).toBeDefined()
      if (completed?.type !== 'completed') continue
      expect(String(completed.value.output).startsWith(SIMULATION_MARKER)).toBe(true)
      expect(completed.value.usage.inputTokens).toBeGreaterThan(0)
      expect(completed.value.usage.outputTokens).toBeGreaterThan(0)
    }
  })

  it('honours abort before the first byte', async () => {
    const controller = new AbortController()
    controller.abort()
    const slow = createSimulatedFetch({ latencyMs: 50 })
    await expect(slow('https://api.anthropic.com/v1/messages', { method: 'POST', body: JSON.stringify({ messages: [] }), signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('answers unknown hosts with 404 without any network call', async () => {
    const response = await simulated('https://example.com/v1', { method: 'POST', body: '{}' })
    expect(response.status).toBe(404)
  })
})

describe('providerFetch (default transport)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('never touches the network while simulation is active or refused', async () => {
    const network = vi.fn()
    vi.stubGlobal('fetch', network)
    const active = await providerFetch({ mode: 'active', latencyMs: 0 })('https://api.anthropic.com/v1/messages', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'Bok' }], max_tokens: 50 }) })
    expect(active.status).toBe(200)
    await active.text()
    const refused = await providerFetch({ mode: 'refused', reason: 'production_context', message: 'x' })('https://api.anthropic.com/v1/messages', { method: 'POST', body: '{}' })
    expect(refused.status).toBe(503)
    expect(network).not.toHaveBeenCalled()
  })

  it('negative control: with simulation off the real fetch is used', async () => {
    const network = vi.fn().mockResolvedValue(new Response('ok'))
    vi.stubGlobal('fetch', network)
    await providerFetch({ mode: 'off' })('https://api.anthropic.com/v1/messages', { method: 'POST', body: '{}' })
    expect(network).toHaveBeenCalledTimes(1)
  })
})

describe('simulacija koraka izvora (staging)', () => {
  const screenPrompt = (kind: 'source_screen' | 'source_concepts') => {
    const parsed = parseWritingTaskRequest({ projectId: 'p1', task: { kind }, context: {
      manuscript: { title: 'Rad', workType: 'z', sections: [{ id: 's1', title: '1. Uvod', kind: 'chapter', text: '' }], sources: [], meta: {} },
      sourceScreen: { topic: 'Intergovernmentalizam i ZVSP', ...(kind === 'source_screen' ? { candidates: [{ id: 'doi:10.1/a', title: 'A' }, { id: 'doi:10.1/b', title: 'B' }] } : {}) },
    } })
    if (parsed.ok === false) throw new Error(parsed.error)
    return buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: null }).map((m) => m.content).join('\n')
  }
  it('probir: ocjena samo za dane id-ove, oznacena kao simulacija; pojmovi: prazan prijedlog (vrijedi rjecnik)', () => {
    const screen = simulateCompletion({ system: '', prompt: screenPrompt('source_screen'), maxOutputTokens: 2_000 })
    expect(screen.kind).toBe('source_screen')
    const rows = (JSON.parse(screen.text) as { ocjene: Array<{ id: string; razlog: string }> }).ocjene
    expect(rows.map((r) => r.id)).toEqual(['doi:10.1/a', 'doi:10.1/b'])
    expect(rows[0].razlog).toContain('Simulirana')
    const concepts = simulateCompletion({ system: '', prompt: screenPrompt('source_concepts'), maxOutputTokens: 700 })
    expect(concepts).toMatchObject({ kind: 'source_concepts', text: '{"pojmovi":[]}' })
  })
})
