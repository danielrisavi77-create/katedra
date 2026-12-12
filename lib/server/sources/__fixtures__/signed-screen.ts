// Samo testovi: "server" probira koji odgovor modela potpisuje istim kodom kao /api/chat (verdict-token.ts), uz testni
// ključ. Klijentski testovi tako dobivaju pravi okvir presuda, a ne rukom složen.
import type { SourceScreenSnapshot } from '../../../manuscript/ai-task-contract'
import { sourceOrigin, topicKey, type ManuscriptSourceScreeningV1, type ScreenVerdict } from '../../../manuscript/source-verdict'
import type { ManuscriptSourceV1 } from '../../../manuscript/types'
import { screeningKey, signScreenAnswer, signVerdict } from '../verdict-token'

export const TEST_SCREENING_ENV = { SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key-za-potpis-presuda' }
export const TEST_SCREENING_KEY = screeningKey(TEST_SCREENING_ENV) as Buffer
export const TEST_BINDING = { userId: 'user-test', projectId: 'project-test' }

/** Omot oko funkcije koja vraća sirovi odgovor modela: vraća i potpisan okvir presuda (tema = naslov rada). */
export function signedScreen(raw: (snapshot: SourceScreenSnapshot) => Promise<string>, binding: { userId: string; projectId: string } = TEST_BINDING) {
  return async (snapshot: SourceScreenSnapshot) => {
    const answer = await raw(snapshot)
    const frame = signScreenAnswer({ key: TEST_SCREENING_KEY, binding: { ...binding, title: snapshot.topic }, candidates: snapshot.candidates ?? [], answer, model: 'claude-haiku-test', at: '2026-12-12T10:00:00.000Z' })
    return { raw: answer, frame }
  }
}

/** Izvor s potpisanom presudom za naslov rada (testni ključ), kao da je prošao probir na serveru. */
export function screenedSource<T extends ManuscriptSourceV1>(source: T, title: string, verdict: ScreenVerdict = 'yes', binding: { userId: string; projectId: string } = TEST_BINDING): T & { screening: ManuscriptSourceScreeningV1 } {
  const origin = sourceOrigin(source)
  const token = signVerdict(TEST_SCREENING_KEY, { ...binding, title }, { id: source.id, title: source.title, year: source.year ?? null, origin }, verdict, 'claude-haiku-test', '2026-12-12T10:00:00.000Z')
  return { ...source, screening: { token, verdict, reason: 'teorijski okvir teme rada', topicKey: topicKey(title), model: 'claude-haiku-test', at: '2026-12-12T10:00:00.000Z' } }
}
