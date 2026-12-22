import { useEffect } from 'react'
import type { Mock } from 'vitest'

import type { ScreenCandidateSnapshot } from '../../../../lib/manuscript/ai-task-contract'
import { screenedSource, TEST_BINDING, TEST_SCREENING_KEY } from '../../../../lib/server/sources/__fixtures__/signed-screen'
import { encodeVerdictFrame, signScreenAnswer } from '../../../../lib/server/sources/verdict-token'

const encoder = new TextEncoder()
const sse = (text: string) => encoder.encode(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { text } })}\n\n`)

export const streamOf = (...parts: string[]) => new Response(new ReadableStream<Uint8Array>({ start(controller) { for (const part of parts) controller.enqueue(sse(part)); controller.close() } }), { status: 200 })
export const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

export type CallKind = 'plan' | 'statement' | 'audit' | 'check' | 'repair' | 'draft'

/** Tijelo zahtjeva za /api/chat: zadatak i podaci rada, bez prompta. */
export type TaskBody = {
  projectId: string
  task: { kind: string; sectionId?: string; instruction?: string; selection?: string; part?: number }
  context: {
    manuscript: { sections: Array<{ id: string; title: string; text: string }> }
    plan?: { thesis?: string; chapters?: Array<{ content?: string }> } | null
    proposed?: Record<string, string>
    previousChapter?: { title: string; text: string } | null
    chapterText?: string
    [key: string]: unknown
  }
  [key: string]: unknown
}
type Handler = (index: number, body: TaskBody) => Response | Promise<Response>

export function kindOfTask(kind: string): CallKind {
  if (kind === 'plan' || kind === 'plan_revision') return 'plan'
  if (kind === 'final_review') return 'audit'
  if (kind === 'ai_statement') return 'statement'
  if (kind === 'citation_check') return 'check'
  if (kind === 'source_repair') return 'repair'
  return 'draft'
}

export const EMPTY_CHECK = '<!-- CITATI:JSON -->{"findings":[]}<!-- /CITATI:JSON -->'
export const EMPTY_AUDIT = '<!-- PREGLED:JSON -->{"summary":"","findings":[]}<!-- /PREGLED:JSON -->'

/** Section title a task targets, from its own manuscript snapshot. */
export const sectionTitleOf = (body: TaskBody) => body.context.manuscript.sections.find((section) => section.id === body.task.sectionId)?.title

/**
 * Plan koji prolazi PLAN GATE za seminarski, završni i diplomski rad (teza, dvije perspektive s razlogom,
 * potpoglavlje s opisom i izvorom). Poglavlja su kanonska struktura društvenih znanosti za završni.
 */
export const APPROVABLE_PLAN = `<!-- PLAN:JSON -->{"thesis":"Oporavak je vrijednosni, ne volumni.","question":"Je li oporavak vrijednosni?","perspectives":[{"label":"Ekonomska","position":"Prihod raste.","why":"Mjeri vrijednost."},{"label":"Okolišna","position":"Pritisak raste.","why":"Mjeri trošak."}],"chapters":[
{"title":"Uvod","role":"uvod","pages":2,"content":"Kontekst i pitanje."},
{"title":"Teorijski okvir","role":"teorija","pages":4,"content":"Pojmovi.","subchapters":[{"title":"Pojam oporavka","words":600,"content":"Vrijednosni i volumni oporavak.","sources":["I1"],"additionalSources":["[D] pregledni članak o oporavku turizma"]}]},
{"title":"Analiza","role":"analiza","pages":4,"content":"Nalazi o prihodu.","subchapters":[{"title":"Prihod i broj gostiju","words":600,"content":"Usporedba prihoda i dolazaka.","sources":["I1"],"additionalSources":["[E] službena statistika dolazaka"]}]},
{"title":"Zaključak","role":"zakljucak","pages":2,"content":"Odgovor."}]}<!-- /PLAN:JSON -->`

/**
 * Izvor sa sažetkom (I1) za rukopise u testovima tijeka. Bez ikakve građe tijelo rada staje prije pisanja (pokrivenost
 * dokazima, treba autora), pa test koji provjerava redoslijed pisanja treba barem sažetak planiranog izvora.
 */
export const TEST_SOURCE = {
  id: 'src-test', title: 'Turizam i oporavak', authors: 'Horvat, Ana', year: '2020', verified: true,
  abstract: 'Rad analizira oporavak turizma nakon krize i razlikuje vrijednosni od volumnog oporavka na podacima o prihodu i dolascima gostiju.',
}

/** Studentovo odobrenje u testovima: čim plan čeka odluku, host ga odobri (kao klik na "Odobri plan"). */
export function useApprovedPlan<T extends { awaitingPlanApproval: boolean; approvePlan: () => boolean }>(live: T): T {
  const { awaitingPlanApproval, approvePlan } = live
  useEffect(() => { if (awaitingPlanApproval) approvePlan() }, [awaitingPlanApproval, approvePlan])
  return live
}

/** Routes /api/chat mock calls by task kind. Defaults: approvable plan, short statement, empty check and audit. */
export function routeFetch(mock: Mock, handlers: Partial<Record<CallKind, Handler>> = {}) {
  const counts: Record<CallKind, number> = { plan: 0, statement: 0, audit: 0, check: 0, repair: 0, draft: 0 }
  const defaults: Record<CallKind, Handler> = {
    plan: () => streamOf(APPROVABLE_PLAN),
    statement: () => streamOf('Izjava.'),
    audit: () => streamOf(EMPTY_AUDIT),
    check: () => streamOf(EMPTY_CHECK),
    // Bez prijedloga: popravak izvora ne mijenja tekst.
    repair: () => streamOf('{"popravci":[]}'),
    draft: () => streamOf('Tekst.'),
  }
  mock.mockImplementation(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as TaskBody
    const kind = kindOfTask(body.task.kind)
    return (handlers[kind] ?? defaults[kind])(counts[kind]++, body)
  })
  return counts
}

export const callsOf = (mock: Mock, kind: CallKind) => mock.mock.calls
  .map((call) => JSON.parse(String((call[1] as RequestInit).body)) as TaskBody)
  .filter((body) => kindOfTask(body.task.kind) === kind)

/**
 * Odgovor /api/chat na source_screen kakav daje ruta: tekst modela pa okvir potpisanih presuda (testni ključ, tema je
 * naslov rukopisa iz zahtjeva). Bez okvira klijent ne dodaje nijedan izvor.
 */
export function screenStream(task: TaskBody, answer: string): Response {
  const manuscript = task.context.manuscript as unknown as { title: string }
  const candidates = ((task.context.sourceScreen as { candidates?: ScreenCandidateSnapshot[] } | undefined)?.candidates ?? [])
  const frame = signScreenAnswer({ key: TEST_SCREENING_KEY, binding: { ...TEST_BINDING, title: manuscript.title }, candidates, answer, model: 'claude-haiku-test', at: '2026-12-12T10:00:00.000Z' })
  return new Response(new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(sse(answer))
    controller.enqueue(encoder.encode(encodeVerdictFrame(frame)))
    controller.close()
  } }), { status: 200 })
}

/** TEST_SOURCE s presudom "da" za naslov rada (kao da je prošao probir na serveru). */
export const screenedTestSource = (title: string) => screenedSource({ ...TEST_SOURCE }, title)
